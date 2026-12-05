//! 导入类数据的本机存储布局。
//!
//! "本机导入"（magpie_import）与"对端共享用量"（peer_shared）都把文件放在应用数据目录下的
//! "imports/" 里，各有一份数据文件与一份元数据文件。四个函数此前在两个文件里逐字相同：
//! store_dir / store_path / meta_path 三对路径拼接，以及 write_atomic 的原子写。
//!
//! 路径拼接错一处（少一层目录、文件名写错）会让导入静默写到别处，
//! 而读的那一侧读不到——表现为"导入成功但列表里没有"，不报错。

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

const STORE_DIR: &str = "imports";

/// 应用数据目录下的导入目录。
pub(super) fn store_dir(db_path: &Path) -> PathBuf {
    db_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(STORE_DIR)
}

/// 导入目录里的一个文件。
pub(super) fn store_file(db_path: &Path, name: &str) -> PathBuf {
    store_dir(db_path).join(name)
}

/// 原子写：先写临时文件再改名，避免半截文件被当成完整数据读走。
///
/// "label" 只出现在错误文案里（"导入文件" / "共享用量"），各调用方保持自己的说法。
pub(super) fn write_atomic(path: &Path, body: &[u8], label: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("创建导入目录失败：{error}"))?;
    }
    let tmp = path.with_extension("tmp");
    let mut file = fs::File::create(&tmp).map_err(|error| format!("写入{label}失败：{error}"))?;
    file.write_all(body)
        .and_then(|_| file.sync_all())
        .map_err(|error| format!("写入{label}失败：{error}"))?;
    drop(file);
    fs::rename(&tmp, path).map_err(|error| format!("写入{label}失败：{error}"))
}
