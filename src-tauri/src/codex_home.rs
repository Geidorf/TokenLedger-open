//! Codex 主目录在哪：额度、网关接管与会话扫描共用这一处判断。

use std::path::PathBuf;

/// 用户用 `CODEX_HOME` 指定的目录；没设或为空时是 `None`，与 Codex 自己的规则相同。
pub(crate) fn configured_codex_home() -> Option<PathBuf> {
    std::env::var_os("CODEX_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

/// Codex 正在用的主目录：`CODEX_HOME`，缺省 `~/.codex`。找不到用户目录时为 `None`。
pub(crate) fn codex_home() -> Option<PathBuf> {
    configured_codex_home().or_else(|| dirs::home_dir().map(|home| home.join(".codex")))
}
