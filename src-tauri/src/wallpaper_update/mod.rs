//! 壁纸更新：取数、渲染、设置桌面与锁屏、清理旧图。画面本身在 `wallpaper`。

use std::sync::{Mutex, OnceLock};

mod cloud_board;
mod local_board;
mod lockscreen;
pub mod preview;
mod render;
mod retention;

use cloud_board::*;
use local_board::*;
pub(crate) use lockscreen::*;
pub(crate) use render::*;
pub(crate) use retention::*;

const WALLPAPER_HISTORY_LIMIT: usize = 5;
static WALLPAPER_UPDATE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

#[cfg(test)]
#[path = "tests/wallpaper_retention_tests.rs"]
mod wallpaper_retention_tests;
