//! Log locations of the Cindy desktop app.
//!
//! Cindy runs its agents with app-private homes under Electron's `userData`
//! directory, so their logs never reach `~/.codex` or `~/.pi`:
//!
//! - Codex: `<userData>/codex-home` (the default `CODEX_HOME`) and one home per
//!   signed-in account at `<userData>/codex-accounts/<owner>/<provider>`.
//! - Pi: `<userData>/pi-agent-home/sessions`.
//!
//! `userData` is `<appData>/<name>`, where `appData` is `%APPDATA%` on
//! Windows, `~/Library/Application Support` on macOS and `$XDG_CONFIG_HOME`
//! (or `~/.config`) on Linux. The name depends on the release channel. Claude
//! Code sessions use the default `~/.claude` and need nothing extra here.
//!
//! Cindy copies rollouts it imports from another Codex home, so the same
//! thread can exist in several places. The Codex scan indexes rollouts by
//! thread id and the Pi scan keys records by entry id, so copies are counted
//! once.

use std::fs;
use std::path::{Path, PathBuf};

/// `userData` directory names: the CN build, the global build and the name
/// used before the rename.
const CINDY_USER_DATA_DIR_NAMES: &[&str] = &["Cindy", "CindyGlobal", "xdt-maker"];
const CINDY_CODEX_ACCOUNTS_DIR: &str = "codex-accounts";

/// `appData` 目录里由**给定 home** 推导出来的那一份（不读环境变量）。
fn app_data_dir_from_home(home: &Path) -> PathBuf {
    if cfg!(target_os = "windows") {
        home.join("AppData").join("Roaming")
    } else if cfg!(target_os = "macos") {
        home.join("Library").join("Application Support")
    } else {
        home.join(".config")
    }
}

/// 本机环境变量额外指定的 `appData` 目录。
///
/// 它们**刻意不**在按 home 推导的函数里读取：那些函数接受一个 home 参数，就应当只反映
/// 那个 home。隐藏读取 `%APPDATA%` 会让「扫描 fixture home」的测试顺带扫到开发机上真实
/// 安装的 Cindy——本机跑着 Cindy 时扫描量巨大，批次直接被判为不完整，测试因此红，
/// 而 CI 的 Linux 上没有这个变量所以一直是绿的。生产入口显式把这份目录传进去。
pub(crate) fn cindy_env_app_data_dirs() -> Vec<PathBuf> {
    let env_dir = |name: &str| {
        std::env::var_os(name)
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
    };
    let mut dirs = Vec::new();
    if cfg!(target_os = "windows") {
        dirs.extend(env_dir("APPDATA"));
    } else if cfg!(target_os = "macos") {
        // macOS 的 appData 只由 home 决定。
    } else {
        dirs.extend(env_dir("XDG_CONFIG_HOME"));
    }
    dirs
}

/// Candidate Cindy `userData` directories for one home plus the caller's extra
/// `appData` directories. Missing ones are skipped by the scans, so this does no I/O.
pub(crate) fn cindy_user_data_dirs(home: &Path, extra_app_data_dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut app_data_dirs = vec![app_data_dir_from_home(home)];
    app_data_dirs.extend(extra_app_data_dirs.iter().cloned());
    app_data_dirs.sort();
    app_data_dirs.dedup();
    app_data_dirs
        .into_iter()
        .flat_map(|app_data| {
            CINDY_USER_DATA_DIR_NAMES
                .iter()
                .map(move |name| app_data.join(name))
        })
        .collect()
}

fn child_dirs(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut dirs = entries
        .filter_map(|entry| entry.ok())
        .filter(|entry| {
            entry
                .file_type()
                .is_ok_and(|kind| kind.is_dir() && !kind.is_symlink())
        })
        .map(|entry| entry.path())
        .collect::<Vec<_>>();
    dirs.sort();
    dirs
}

/// Codex session roots of every Cindy install under `home`.
pub(crate) fn cindy_codex_roots(home: &Path, extra_app_data_dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for user_data in cindy_user_data_dirs(home, extra_app_data_dirs) {
        roots.extend(super::codex::codex_home_session_roots(
            &user_data.join("codex-home"),
        ));
        for owner in child_dirs(&user_data.join(CINDY_CODEX_ACCOUNTS_DIR)) {
            for account_home in child_dirs(&owner) {
                roots.extend(super::codex::codex_home_session_roots(&account_home));
            }
        }
    }
    roots
}

/// Pi session roots of every Cindy install under `home`.
pub(crate) fn cindy_pi_roots(home: &Path, extra_app_data_dirs: &[PathBuf]) -> Vec<PathBuf> {
    cindy_user_data_dirs(home, extra_app_data_dirs)
        .into_iter()
        .map(|user_data| user_data.join("pi-agent-home").join("sessions"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_release_channel_and_agent_root_is_offered() {
        let home = std::env::temp_dir().join("tokenledger_cindy_paths_fixture");
        let dirs = cindy_user_data_dirs(&home, &[])
            .into_iter()
            .filter(|dir| dir.starts_with(&home))
            .collect::<Vec<_>>();
        for name in CINDY_USER_DATA_DIR_NAMES {
            assert!(
                dirs.iter()
                    .any(|dir| dir.starts_with(&home) && dir.ends_with(name)),
                "{name} must be derived from the home directory: {dirs:?}"
            );
        }
        let pi_roots = cindy_pi_roots(&home, &[])
            .into_iter()
            .filter(|root| root.starts_with(&home))
            .collect::<Vec<_>>();
        assert!(pi_roots
            .iter()
            .any(|root| root.ends_with(Path::new("Cindy/pi-agent-home/sessions"))));
        // Account homes are only listed when they exist.
        assert!(cindy_codex_roots(&home, &[])
            .into_iter()
            .filter(|root| root.starts_with(&home))
            .all(|root| !root.to_string_lossy().contains(CINDY_CODEX_ACCOUNTS_DIR)));
    }

    /// 按 home 推导的函数不得读取本机环境变量。
    ///
    /// 真实事故：`app_data_dirs_for_home` 内部读 `%APPDATA%`，于是「扫描 fixture home」的
    /// Codex 测试会连开发机上真实安装的 Cindy 一起扫。开发机开着 Cindy 时数据量大到批次被
    /// 判为不完整，测试在 Windows 上必红、在 Linux CI 上一直绿（CI 没有这个变量）。
    #[test]
    fn roots_derived_from_a_home_never_escape_it() {
        let home = std::env::temp_dir().join("tokenledger_cindy_hermetic_fixture");
        let mut roots = cindy_codex_roots(&home, &[]);
        roots.extend(cindy_pi_roots(&home, &[]));
        let outside: Vec<&PathBuf> = roots
            .iter()
            .filter(|root| !root.starts_with(&home))
            .collect();
        assert!(
            outside.is_empty(),
            "a home-scoped derivation must not consult the host environment: {outside:?}"
        );
    }

    /// 环境目录只在调用方显式传入时出现。
    #[test]
    fn extra_app_data_dirs_are_used_only_when_passed_in() {
        let home = std::env::temp_dir().join("tokenledger_cindy_env_fixture");
        let extra = std::env::temp_dir().join("tokenledger_cindy_extra_appdata");
        let roots = cindy_user_data_dirs(&home, std::slice::from_ref(&extra));
        assert!(roots.iter().any(|dir| dir.starts_with(&extra)));
        assert!(roots.iter().any(|dir| dir.starts_with(&home)));
        assert!(cindy_user_data_dirs(&home, &[])
            .iter()
            .all(|dir| dir.starts_with(&home)));
    }
}
