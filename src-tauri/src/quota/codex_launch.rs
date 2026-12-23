//! Codex 可执行文件的发现与启动计划。
//!
//! 从 `quota/mod.rs` 搬出来的自成一族逻辑：给定 `TOKENLEDGER_CODEX_BIN`、`PATH`、npm 前缀、
//! 打包布局与若干平台约定，算出「用哪个可执行文件、带哪些前缀参数、子进程 PATH 是什么」。
//!
//! 它没有任何 I/O 副作用（只做路径探测与 metadata 判断），也不认识额度语义——这正是它
//! 该独立成模块的理由：额度模块此前 7500 行里混着三百多行「怎么找到 codex」。

use std::env;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use super::codex_common::contains_bytes;

pub(super) fn configured_codex_home() -> Option<PathBuf> {
    env::var_os("CODEX_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|home| home.join(".codex")))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct CodexLaunchPlan {
    pub(super) program: PathBuf,
    pub(super) prefix_args: Vec<OsString>,
    pub(super) child_path: OsString,
}

pub(super) fn resolve_codex_launch_plans() -> Vec<CodexLaunchPlan> {
    let explicit = env::var_os("TOKENLEDGER_CODEX_BIN");
    let search_path = env::var_os("PATH");
    let fallbacks = codex_executable_fallbacks();
    resolve_codex_launch_plans_from(explicit.as_deref(), search_path.as_deref(), &fallbacks)
}

// Only `#[cfg(unix)]` tests call this (Unix shell-script fake executables);
// on other test platforms it has no caller at all, which `--all-targets`
// reports as dead code (T10.203). Scoping the cfg to match its real callers
// removes the false positive without touching product code or the lint.
#[cfg(all(test, unix))]
pub(super) fn resolve_codex_launch_plan_from(
    explicit: Option<&OsStr>,
    search_path: Option<&OsStr>,
    fallbacks: &[PathBuf],
) -> Option<CodexLaunchPlan> {
    resolve_codex_launch_plans_from(explicit, search_path, fallbacks)
        .into_iter()
        .next()
}

pub(super) fn resolve_codex_launch_plans_from(
    explicit: Option<&OsStr>,
    search_path: Option<&OsStr>,
    fallbacks: &[PathBuf],
) -> Vec<CodexLaunchPlan> {
    if let Some(explicit) = explicit {
        let candidate = Path::new(explicit);
        if candidate.is_absolute() {
            if let Some(plan) = codex_launch_plan_for_candidate(candidate, search_path) {
                // An explicit executable is an authorization boundary, not a
                // hint. Never launch a different local installation when it
                // resolves successfully but fails at runtime.
                return vec![plan];
            }
        }
    }

    let mut plans = Vec::new();
    if let Some(search_path) = search_path {
        for directory in env::split_paths(search_path).filter(|directory| directory.is_absolute()) {
            for name in codex_executable_names() {
                if let Some(plan) =
                    codex_launch_plan_for_candidate(&directory.join(name), Some(search_path))
                {
                    push_unique_codex_launch_plan(&mut plans, plan);
                }
            }
            #[cfg(windows)]
            if let Some(plan) = codex_launch_plan_from_npm_prefix(&directory, Some(search_path)) {
                push_unique_codex_launch_plan(&mut plans, plan);
            }
        }
    }

    for candidate in fallbacks {
        if let Some(plan) = codex_launch_plan_for_candidate(candidate, search_path) {
            push_unique_codex_launch_plan(&mut plans, plan);
        }
    }
    plans
}

pub(super) fn push_unique_codex_launch_plan(
    plans: &mut Vec<CodexLaunchPlan>,
    plan: CodexLaunchPlan,
) {
    if !plans.iter().any(|known| known == &plan) {
        plans.push(plan);
    }
}

pub(super) fn codex_launch_plan_for_candidate(
    candidate: &Path,
    search_path: Option<&OsStr>,
) -> Option<CodexLaunchPlan> {
    #[cfg(windows)]
    if candidate
        .extension()
        .and_then(OsStr::to_str)
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("cmd") || extension.eq_ignore_ascii_case("bat")
        })
    {
        return codex_launch_plan_from_npm_prefix(candidate.parent()?, search_path);
    }
    let program = canonical_executable(candidate)?;
    if looks_like_node_script(&program) {
        if let Some(native) = resolve_packaged_codex_native(&program) {
            return direct_codex_launch_plan(native, candidate);
        }
        let node = resolve_absolute_node(candidate, search_path)?;
        return Some(CodexLaunchPlan {
            child_path: trusted_child_path(&node, candidate)?,
            program: node,
            prefix_args: vec![program.into_os_string()],
        });
    }
    direct_codex_launch_plan(program, candidate)
}

#[cfg(windows)]
pub(super) fn codex_launch_plan_from_npm_prefix(
    prefix: &Path,
    search_path: Option<&OsStr>,
) -> Option<CodexLaunchPlan> {
    let script = prefix
        .join("node_modules")
        .join("@openai")
        .join("codex")
        .join("bin")
        .join("codex.js");
    codex_launch_plan_for_candidate(&script, search_path)
}

pub(super) fn direct_codex_launch_plan(program: PathBuf, origin: &Path) -> Option<CodexLaunchPlan> {
    Some(CodexLaunchPlan {
        child_path: trusted_child_path(&program, origin)?,
        program,
        prefix_args: Vec::new(),
    })
}

pub(super) fn looks_like_node_script(path: &Path) -> bool {
    if path
        .extension()
        .and_then(OsStr::to_str)
        .is_some_and(|extension| matches!(extension, "js" | "mjs" | "cjs"))
    {
        return true;
    }
    let Ok(file) = File::open(path) else {
        return false;
    };
    let mut prefix = Vec::new();
    if file.take(512).read_to_end(&mut prefix).is_err() {
        return false;
    }
    prefix.starts_with(b"#!")
        && (contains_bytes(&prefix, b"/env node") || contains_bytes(&prefix, b"/node"))
}

pub(super) fn resolve_packaged_codex_native(script: &Path) -> Option<PathBuf> {
    let (package, triple) = codex_native_package_layout()?;
    let package_root = script.parent()?.parent()?;
    let executable_name = if cfg!(windows) { "codex.exe" } else { "codex" };
    let package_relative = Path::new("vendor")
        .join(triple)
        .join("bin")
        .join(executable_name);
    let mut candidates = vec![
        package_root
            .join("node_modules")
            .join("@openai")
            .join(package)
            .join(&package_relative),
        package_root.join(&package_relative),
    ];
    if let Some(scope_root) = package_root.parent() {
        candidates.push(scope_root.join(package).join(&package_relative));
    }
    candidates
        .iter()
        .find_map(|candidate| canonical_executable(candidate))
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub(super) fn codex_native_package_layout() -> Option<(&'static str, &'static str)> {
    Some(("codex-darwin-arm64", "aarch64-apple-darwin"))
}

#[cfg(all(target_os = "macos", target_arch = "x86_64"))]
pub(super) fn codex_native_package_layout() -> Option<(&'static str, &'static str)> {
    Some(("codex-darwin-x64", "x86_64-apple-darwin"))
}

#[cfg(all(target_os = "linux", target_arch = "aarch64"))]
pub(super) fn codex_native_package_layout() -> Option<(&'static str, &'static str)> {
    Some(("codex-linux-arm64", "aarch64-unknown-linux-musl"))
}

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
pub(super) fn codex_native_package_layout() -> Option<(&'static str, &'static str)> {
    Some(("codex-linux-x64", "x86_64-unknown-linux-musl"))
}

#[cfg(all(target_os = "windows", target_arch = "aarch64"))]
pub(super) fn codex_native_package_layout() -> Option<(&'static str, &'static str)> {
    Some(("codex-win32-arm64", "aarch64-pc-windows-msvc"))
}

#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
pub(super) fn codex_native_package_layout() -> Option<(&'static str, &'static str)> {
    Some(("codex-win32-x64", "x86_64-pc-windows-msvc"))
}

#[cfg(not(any(
    all(
        target_os = "macos",
        any(target_arch = "aarch64", target_arch = "x86_64")
    ),
    all(
        target_os = "linux",
        any(target_arch = "aarch64", target_arch = "x86_64")
    ),
    all(
        target_os = "windows",
        any(target_arch = "aarch64", target_arch = "x86_64")
    )
)))]
pub(super) fn codex_native_package_layout() -> Option<(&'static str, &'static str)> {
    None
}

pub(super) fn resolve_absolute_node(origin: &Path, search_path: Option<&OsStr>) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(parent) = origin.parent() {
        candidates.push(parent.join(if cfg!(windows) { "node.exe" } else { "node" }));
    }
    if let Some(search_path) = search_path {
        candidates.extend(
            env::split_paths(search_path)
                .filter(|directory| directory.is_absolute())
                .map(|directory| directory.join(if cfg!(windows) { "node.exe" } else { "node" })),
        );
    }
    #[cfg(not(windows))]
    candidates.extend([
        PathBuf::from("/opt/homebrew/bin/node"),
        PathBuf::from("/usr/local/bin/node"),
        PathBuf::from("/usr/bin/node"),
    ]);
    candidates
        .iter()
        .find_map(|candidate| canonical_executable(candidate))
}

pub(super) fn trusted_child_path(program: &Path, origin: &Path) -> Option<OsString> {
    let mut directories = Vec::new();
    for directory in [program.parent(), origin.parent()].into_iter().flatten() {
        if directory.is_absolute() && !directories.iter().any(|known| known == directory) {
            directories.push(directory.to_path_buf());
        }
    }
    #[cfg(unix)]
    for directory in ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
        let directory = PathBuf::from(directory);
        if !directories.contains(&directory) {
            directories.push(directory);
        }
    }
    #[cfg(windows)]
    if let Some(system_root) = env::var_os("SystemRoot").map(PathBuf::from) {
        if system_root.is_absolute() {
            directories.push(system_root.join("System32"));
        }
    }
    env::join_paths(directories).ok()
}

pub(super) fn canonical_executable(candidate: &Path) -> Option<PathBuf> {
    let canonical = fs::canonicalize(candidate).ok()?;
    let metadata = fs::metadata(&canonical).ok()?;
    if !metadata.is_file() {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 == 0 {
            return None;
        }
    }
    Some(canonical)
}

#[cfg(windows)]
pub(super) fn codex_executable_names() -> &'static [&'static str] {
    // Batch launchers require cmd.exe quoting and do not provide a reliable
    // process-tree root. Prefer a real executable or resolve the npm package's
    // bundled native binary from its installation prefix.
    &["codex.exe"]
}

#[cfg(not(windows))]
pub(super) fn codex_executable_names() -> &'static [&'static str] {
    &["codex"]
}

pub(super) fn codex_executable_fallbacks() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    #[cfg(not(windows))]
    {
        candidates.extend([
            PathBuf::from("/usr/local/bin/codex"),
            PathBuf::from("/opt/homebrew/bin/codex"),
            PathBuf::from("/usr/bin/codex"),
            PathBuf::from("/opt/local/bin/codex"),
        ]);
        if let Some(home) = dirs::home_dir() {
            candidates.push(home.join(".local/bin/codex"));
            candidates.push(home.join(".npm-global/bin/codex"));
        }
    }
    #[cfg(windows)]
    if let Some(app_data) = env::var_os("APPDATA").map(PathBuf::from) {
        if app_data.is_absolute() {
            let npm_prefix = app_data.join("npm");
            candidates.push(npm_prefix.join("codex.exe"));
            candidates.push(npm_prefix.join("codex.cmd"));
            candidates.push(
                npm_prefix
                    .join("node_modules")
                    .join("@openai")
                    .join("codex")
                    .join("bin")
                    .join("codex.js"),
            );
        }
    }
    candidates
}
