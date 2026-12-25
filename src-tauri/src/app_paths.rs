use std::fs;
use std::path::{Path, PathBuf};

const APP_ID: &str = "com.jeidorf.tokenledger";

#[derive(Debug, Clone)]
pub struct AppContext {
    app_data_dir: PathBuf,
}

impl AppContext {
    pub fn new() -> Self {
        let context = Self::for_query();
        let _ = fs::create_dir_all(context.app_data_dir());
        context
    }

    pub(crate) fn for_query() -> Self {
        Self {
            app_data_dir: resolve_app_data_dir(),
        }
    }

    pub fn app_data_dir(&self) -> &Path {
        &self.app_data_dir
    }

    /// 本机账本文件；数据目录还没有时先建出来。
    pub(crate) fn db_path(&self) -> PathBuf {
        let _ = fs::create_dir_all(&self.app_data_dir);
        self.existing_db_path()
    }

    /// 同上，但不建目录（只读查询用）。
    pub(crate) fn existing_db_path(&self) -> PathBuf {
        self.app_data_dir.join("tokenboard.db")
    }

    /// 导出文件放哪里，按先后尝试：系统「下载」、主目录下的 Downloads、应用数据目录。
    /// 测试只写自己的临时数据目录。
    pub(crate) fn export_dirs(&self) -> Vec<PathBuf> {
        let downloads = if cfg!(test) {
            None
        } else {
            dirs::download_dir().or_else(|| dirs::home_dir().map(|home| home.join("Downloads")))
        };
        downloads
            .filter(|dir| dir.is_dir())
            .into_iter()
            .chain([self.app_data_dir.clone()])
            .collect()
    }

    #[cfg(test)]
    pub(crate) fn for_test(app_data_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&app_data_dir);
        Self { app_data_dir }
    }
}

impl Default for AppContext {
    fn default() -> Self {
        Self::new()
    }
}

pub(crate) fn resolve_app_data_dir() -> PathBuf {
    if let Some(path) = std::env::var_os("TOKENLEDGER_APPDATA") {
        return PathBuf::from(path);
    }

    #[cfg(target_os = "windows")]
    {
        if let Some(path) = std::env::var_os("APPDATA") {
            return PathBuf::from(path).join(APP_ID);
        }
        dirs::data_dir()
            .unwrap_or_else(|| std::env::current_dir().unwrap_or_default())
            .join(APP_ID)
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join(APP_ID);
        }
        dirs::data_dir()
            .unwrap_or_else(|| std::env::current_dir().unwrap_or_default())
            .join(APP_ID)
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        dirs::data_dir()
            .unwrap_or_else(|| std::env::current_dir().unwrap_or_default())
            .join(APP_ID)
    }
}
