//! 改写别人家配置文件的公共原语：版本号、遮住密钥、行级差异、安全读取与带守卫的原子写。
//!
//! Codex、其他智能体、旧接管恢复、内容采样与 Claude 状态行都用这一份。这些文件不是我们的：
//! 符号链接、非普通文件与过大的文件一律不动；写入时沿用原文件权限，新文件是 `0600`。

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::ops::Range;
use std::path::Path;

/// 被接管的配置文件最大 256 KB，更大的不读也不写。
pub(crate) const MAX_CONFIG_BYTES: usize = 256 * 1024;
/// 文件不存在时的版本号。
pub(super) const MISSING: &str = "missing";
const DIFF_CONTEXT: usize = 2;
const MAX_DIFF_LINES: usize = 4000;

/// 内容的 SHA-256，用来发现预览之后别人改过文件。
pub(crate) fn version(bytes: Option<&[u8]>) -> String {
    match bytes {
        Some(bytes) => crate::stable_hash::sha256_hex(bytes),
        None => MISSING.to_string(),
    }
}

/// `text` 里每一处 `http://127.0.0.1:<端口>`：端口所在的字节范围，以及它对应的网关地址。
fn local_addresses(text: &str) -> impl Iterator<Item = (Range<usize>, String)> + '_ {
    const ORIGIN: &str = "http://127.0.0.1:";
    text.match_indices(ORIGIN).filter_map(move |(at, _)| {
        let start = at + ORIGIN.len();
        let digits = text[start..].bytes().take_while(u8::is_ascii_digit).count();
        let port: u16 = text[start..start + digits].parse().ok()?;
        Some((start..start + digits, format!("{ORIGIN}{port}/v1")))
    })
}

/// 配置是否指向本机网关用过的某个端口。`points(base)` 由各格式自己判断。
pub(super) fn points_to_any_port(text: &str, points: impl Fn(&str) -> bool) -> bool {
    local_addresses(text).any(|(_, base)| points(&base))
}

/// 把接入地址的端口换成 `base_url` 的端口，其余字节原样。只换真正起作用的那一处：
/// 换之前 `points(text, 旧地址)`、换之后 `points(text, base_url)` 都成立才算；
/// 用户在注释或别的条目里写的同一地址不动。找不到就是 `None`。
pub(super) fn readdress(
    text: &str,
    base_url: &str,
    points: impl Fn(&str, &str) -> bool,
) -> Option<String> {
    let (port, _) = local_addresses(base_url).next()?;
    local_addresses(text).find_map(|(range, old)| {
        let mut moved = text.to_string();
        moved.replace_range(range, &base_url[port.clone()]);
        (points(text, &old) && points(&moved, base_url)).then_some(moved)
    })
}

/// `text` 里有没有本应用写入的本地 token（`tl-` 加一长串十六进制）。
pub(super) fn holds_local_token(text: &str) -> bool {
    text.match_indices("tl-").any(|(at, prefix)| {
        let rest = text[at + prefix.len()..].bytes();
        rest.take_while(u8::is_ascii_hexdigit).count() >= 32
    })
}

/// 把 `text` 里出现的 `token` 换成只留末四位的样子。
pub(super) fn mask(text: &str, token: &str) -> String {
    if token.is_empty() {
        return text.to_string();
    }
    let suffix: String = token
        .chars()
        .rev()
        .take(4)
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    let replacement = if token.chars().count() >= 8 {
        format!("tl-…{suffix}")
    } else {
        msg!("[已隐藏]", "[hidden]")
    };
    text.replace(token, &replacement)
}

/// A unified-style line diff ("- " removed, "+ " added, "  " context) with
/// hunks separated by "…".
pub(crate) fn line_diff(before: &str, after: &str) -> String {
    let old: Vec<&str> = before.lines().collect();
    let new: Vec<&str> = after.lines().collect();
    let prefix = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
    let suffix = old[prefix..]
        .iter()
        .rev()
        .zip(new[prefix..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let (old_mid, new_mid) = (
        &old[prefix..old.len() - suffix],
        &new[prefix..new.len() - suffix],
    );
    let mut ops: Vec<(char, &str)> = old[..prefix].iter().map(|line| (' ', *line)).collect();
    if old_mid.len() * new_mid.len() > MAX_DIFF_LINES * MAX_DIFF_LINES / 4 {
        ops.extend(old_mid.iter().map(|line| ('-', *line)));
        ops.extend(new_mid.iter().map(|line| ('+', *line)));
    } else {
        let mut lcs = vec![vec![0u32; new_mid.len() + 1]; old_mid.len() + 1];
        for i in (0..old_mid.len()).rev() {
            for j in (0..new_mid.len()).rev() {
                lcs[i][j] = if old_mid[i] == new_mid[j] {
                    lcs[i + 1][j + 1] + 1
                } else {
                    lcs[i + 1][j].max(lcs[i][j + 1])
                };
            }
        }
        let (mut i, mut j) = (0, 0);
        while i < old_mid.len() || j < new_mid.len() {
            if i < old_mid.len() && j < new_mid.len() && old_mid[i] == new_mid[j] {
                ops.push((' ', old_mid[i]));
                i += 1;
                j += 1;
            } else if j < new_mid.len() && (i == old_mid.len() || lcs[i][j + 1] >= lcs[i + 1][j]) {
                ops.push(('+', new_mid[j]));
                j += 1;
            } else {
                ops.push(('-', old_mid[i]));
                i += 1;
            }
        }
    }
    ops.extend(old[old.len() - suffix..].iter().map(|line| (' ', *line)));

    let changed: Vec<usize> = (0..ops.len())
        .filter(|&index| ops[index].0 != ' ')
        .collect();
    let mut out = Vec::new();
    let mut last_shown: Option<usize> = None;
    for (index, (kind, line)) in ops.iter().enumerate() {
        let near = changed
            .iter()
            .any(|&at| index + DIFF_CONTEXT >= at && index <= at + DIFF_CONTEXT);
        if !near {
            continue;
        }
        if last_shown.is_some_and(|last| index > last + 1) {
            out.push("…".to_string());
        }
        out.push(format!("{kind} {line}"));
        last_shown = Some(index);
    }
    out.join("\n")
}

/// 读一份配置；不存在是 `None`。`name` 是错误文案里的产品名。
pub(crate) fn read_file(path: &Path, name: &str) -> Result<Option<Vec<u8>>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(msg!(
                "读取 {name} 配置失败：{error}",
                "Could not read the {name} config: {error}"
            ))
        }
    };
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(msg!(
            "{name} 配置是符号链接或不是普通文件，为安全起见不改动。",
            "The {name} config is a symbolic link or not a regular file. To be safe, it is left alone."
        ));
    }
    if metadata.len() > MAX_CONFIG_BYTES as u64 {
        return Err(msg!(
            "{name} 配置超过 256KB，为安全起见不改动。",
            "The {name} config is larger than 256 KB. To be safe, it is left alone."
        ));
    }
    let bytes = fs::read(path).map_err(|error| {
        msg!(
            "读取 {name} 配置失败：{error}",
            "Could not read the {name} config: {error}"
        )
    })?;
    if bytes.len() > MAX_CONFIG_BYTES {
        return Err(msg!(
            "{name} 配置超过 256KB，为安全起见不改动。",
            "The {name} config is larger than 256 KB. To be safe, it is left alone."
        ));
    }
    Ok(Some(bytes))
}

/// 临时文件名的随机部分。取不到随机数就不写：固定名字会撞上别的写入者或崩溃留下的文件。
fn random_suffix() -> Result<String, String> {
    let mut raw = [0u8; 6];
    getrandom::fill(&mut raw).map_err(|error| {
        msg!(
            "生成临时文件名失败：{error}",
            "Could not create a temporary file name: {error}"
        )
    })?;
    Ok(crate::stable_hash::hex(&raw))
}

pub(super) fn sync_dir(dir: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        fs::File::open(dir)
            .and_then(|handle| handle.sync_all())
            .map_err(|error| {
                msg!(
                    "同步配置目录失败：{error}",
                    "Could not sync the config folder: {error}"
                )
            })?;
    }
    #[cfg(not(unix))]
    let _ = dir;
    Ok(())
}

/// Persist newly created directory entries as well as their contents.
pub(super) fn create_dir_durable(dir: &Path) -> Result<(), String> {
    let mut missing = Vec::new();
    let mut cursor = dir;
    while !cursor.exists() {
        missing.push(cursor.to_path_buf());
        cursor = cursor.parent().ok_or(pick!(
            "配置目录缺少父路径",
            "The config folder has no parent path"
        ))?;
    }
    fs::create_dir_all(dir).map_err(|e| {
        msg!(
            "创建配置目录失败：{e}",
            "Could not create the config folder: {e}"
        )
    })?;
    for created in missing.iter().rev() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(created, fs::Permissions::from_mode(0o700)).map_err(|e| {
                msg!(
                    "保护配置目录失败：{e}",
                    "Could not protect the config folder: {e}"
                )
            })?;
        }
        sync_dir(created)?;
        if let Some(parent) = created.parent() {
            sync_dir(parent)?;
        }
    }
    Ok(())
}

/// Writes through a sibling temp file and renames over the target. `guard`
/// runs right before the rename so callers can detect a concurrent writer.
pub(crate) fn atomic_write(
    path: &Path,
    bytes: &[u8],
    guard: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let dir = path.parent().ok_or_else(|| {
        msg!(
            "配置路径缺少父目录。",
            "The config path has no parent folder."
        )
    })?;
    create_dir_durable(dir)?;
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let tmp = dir.join(format!(".{name}.tokenledger-{}.tmp", random_suffix()?));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let mode = fs::metadata(path)
            .map(|meta| meta.permissions().mode() & 0o777)
            .unwrap_or(0o600);
        options.mode(mode);
    }
    let result = (|| {
        let mut file = options.open(&tmp).map_err(|error| {
            msg!(
                "写入临时文件失败：{error}",
                "Could not write a temporary file: {error}"
            )
        })?;
        file.write_all(bytes)
            .and_then(|_| file.sync_all())
            .map_err(|error| {
                msg!(
                    "写入临时文件失败：{error}",
                    "Could not write a temporary file: {error}"
                )
            })?;
        guard()?;
        fs::rename(&tmp, path).map_err(|error| {
            msg!(
                "替换配置文件失败：{error}",
                "Could not replace the config file: {error}"
            )
        })
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    } else {
        sync_dir(dir)?;
    }
    result
}
