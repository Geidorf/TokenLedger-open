use std::fs;
use std::path::Path;

use crate::app_paths::AppContext;
use crate::wallpaper_update::WALLPAPER_HISTORY_LIMIT;

pub(super) fn cleanup_old_files(dir: &Path, prefix: &str, keep: usize) -> usize {
    let current_name = format!("{prefix}current.png");
    if let Ok(entries) = fs::read_dir(dir) {
        let mut files = Vec::new();
        for entry in entries.filter_map(Result::ok) {
            let path = entry.path();
            if path.is_file() {
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    if name != current_name && name.starts_with(prefix) && name.ends_with(".png") {
                        if let Ok(metadata) = entry.metadata() {
                            if let Ok(modified) = metadata.modified() {
                                files.push((modified, path));
                            }
                        }
                    }
                }
            }
        }
        files.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
        let mut removed = 0;
        for (_, path) in files.iter().skip(keep) {
            if fs::remove_file(path).is_ok() {
                removed += 1;
            }
        }
        return removed;
    }
    0
}

pub(crate) fn cleanup_history_files_strict(dir: &Path, prefix: &str) -> Result<usize, String> {
    cleanup_history_files_with(dir, prefix, |path| fs::remove_file(path))
}

pub(super) fn cleanup_history_files_with<F>(
    dir: &Path,
    prefix: &str,
    remove_file: F,
) -> Result<usize, String>
where
    F: Fn(&Path) -> std::io::Result<()>,
{
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(error) => {
            return Err(msg!(
                "无法读取历史壁纸目录：{error}",
                "Could not read the folder of old wallpapers: {error}"
            ))
        }
    };
    let current_name = format!("{prefix}current.png");
    let mut removed = 0;
    let mut failed = 0;
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => {
                failed += 1;
                continue;
            }
        };
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if !path.is_file()
            || name == current_name
            || !name.starts_with(prefix)
            || !name.ends_with(".png")
        {
            continue;
        }
        match remove_file(&path) {
            Ok(()) => removed += 1,
            Err(_) => failed += 1,
        }
    }
    if failed > 0 {
        Err(msg!(
            "历史壁纸仅部分清理：已删除 {removed} 个，失败 {failed} 个。",
            "Old wallpapers were only partly removed: {removed} deleted, {failed} failed."
        ))
    } else {
        Ok(removed)
    }
}

pub(crate) fn enforce_wallpaper_retention(app: &AppContext) -> (usize, usize) {
    let app_dir = app.app_data_dir();
    let wallpaper_removed = cleanup_old_files(
        &app_dir.join("wallpapers"),
        "wallpaper_",
        WALLPAPER_HISTORY_LIMIT,
    );
    let lockscreen_removed = cleanup_old_files(
        &app_dir.join("lockscreens"),
        "lockscreen_",
        WALLPAPER_HISTORY_LIMIT,
    );
    (wallpaper_removed, lockscreen_removed)
}
