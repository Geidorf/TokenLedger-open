//! `commands::quota_setup_command_tests` 的测试。
//!
//! 从 `commands/mod.rs` 的内联模块外迁（ADR-ARCH-050/051：测试占比过半即外迁）。
//! 本文件仍是 `commands` 的子模块，`use super::*` 仍可访问该模块的私有项。

use super::*;

#[test]
fn claude_settings_path_honours_claude_config_dir() {
    let home = PathBuf::from(if cfg!(windows) {
        r"C:\Users\demo"
    } else {
        "/home/demo"
    });
    let custom = if cfg!(windows) {
        r"D:\claude-alt"
    } else {
        "/opt/claude-alt"
    };
    assert_eq!(
        claude_settings_path_from(Some(custom.into()), Some(home.clone())),
        Some(PathBuf::from(custom).join("settings.json"))
    );
    assert_eq!(
        claude_settings_path_from(Some("~/alt".into()), Some(home.clone())),
        Some(home.join("alt").join("settings.json"))
    );
    for ignored in ["", "relative/dir"] {
        assert_eq!(
            claude_settings_path_from(Some(ignored.into()), Some(home.clone())),
            Some(home.join(".claude").join("settings.json"))
        );
    }
    assert_eq!(
        claude_settings_path_from(None, Some(home.clone())),
        Some(home.join(".claude").join("settings.json"))
    );
}

#[test]
fn statusline_command_quotes_the_complete_executable_path() {
    let path = if cfg!(windows) {
        Path::new(r"C:\Program Files\TokenLedger\tokenledger.exe")
    } else {
        Path::new("/Applications/Token Ledger's.app/tokenledger")
    };
    let property = statusline_settings_command(path).expect("encode command property");
    let object: Value =
        serde_json::from_str(&format!("{{{property}}}")).expect("command property is valid JSON");
    let command = object["command"].as_str().expect("string command");
    assert!(command.contains("--claude-statusline"));
    if cfg!(windows) {
        assert!(command.contains("TokenLedger"));
    } else {
        assert!(command.contains("Token Ledger"));
    }
}
