//! 壁纸更新：取数、渲染、设置桌面与锁屏、清理旧图。画面本身在 `wallpaper`。

use std::sync::{Mutex, OnceLock};

mod cloud_board;
mod local_board;
mod lockscreen;
pub mod preview;
mod render;
mod retention;

use cloud_board::{board_from_dashboard, fetch_cloud_yesterday, wallstats_from_dashboard_json};
use local_board::local_wallpaper_stats;
use lockscreen::apply_lockscreen_setter;
pub(crate) use lockscreen::lockscreen_wallpaper_supported;
#[cfg(test)]
use lockscreen::restore_lockscreen_after_failed_attempt;
pub(crate) use render::perform_wallpaper_update;
#[cfg(test)]
use render::{canonical_wallpaper_timezone, local_wallpaper_timezone};
use render::{get_screen_size, render_desktop_wallpaper, resolve_wallpaper_stats};
#[cfg(test)]
use retention::cleanup_history_files_with;
use retention::cleanup_old_files;
pub(crate) use retention::{cleanup_history_files_strict, enforce_wallpaper_retention};

const WALLPAPER_HISTORY_LIMIT: usize = 5;
static WALLPAPER_UPDATE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

#[cfg(test)]
#[path = "tests/wallpaper_retention_tests.rs"]
mod wallpaper_retention_tests;
