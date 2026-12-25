use super::*;
use serde_json::json;
use std::collections::BTreeSet;

#[test]
fn codex_extra_dirs_are_trimmed_deduplicated_and_capped() {
    let mut entries = vec![
        "  %APPDATA%/Example/codex-home  ".to_string(),
        "%APPDATA%/Example/codex-home".to_string(),
        "".to_string(),
        "x".repeat(CODEX_EXTRA_DIR_MAX_LEN + 1),
    ];
    entries.extend((0..40).map(|index| format!("~/codex-{index}")));
    let settings = AppSettings {
        codex_extra_dirs: entries,
        ..AppSettings::default()
    }
    .sanitized();

    assert_eq!(settings.codex_extra_dirs.len(), CODEX_EXTRA_DIRS_MAX);
    assert_eq!(settings.codex_extra_dirs[0], "%APPDATA%/Example/codex-home");
    assert_eq!(settings.codex_extra_dirs[1], "~/codex-0");
}

#[test]
fn settings_without_codex_extra_dirs_still_load() {
    let mut value = serde_json::to_value(AppSettings::default()).unwrap();
    value.as_object_mut().unwrap().remove("codex_extra_dirs");
    let settings: AppSettings = serde_json::from_value(value).unwrap();
    assert!(settings.codex_extra_dirs.is_empty());
}

#[test]
fn tray_hover_delay_is_clamped_to_a_usable_range() {
    // 手改过的设置文件可能写出任意数字；超过上限就不像"悬停查看"而像没反应。
    let mut settings = AppSettings {
        tray_hover_delay_ms: 99_999,
        ..AppSettings::default()
    };
    settings = settings.sanitized();
    assert_eq!(settings.tray_hover_delay_ms, TRAY_HOVER_DELAY_MAX_MS);
    // 0 是合法值：它表示恢复旧的"立即弹出"。
    let zero = AppSettings {
        tray_hover_delay_ms: 0,
        ..AppSettings::default()
    }
    .sanitized();
    assert_eq!(zero.tray_hover_delay_ms, 0);
    // 默认值与 widget_window 的常量同源，两边不会各写一个数字。
    assert_eq!(
        AppSettings::default().tray_hover_delay_ms,
        DEFAULT_TRAY_HOVER_DELAY_MS
    );
}
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const SETTINGS_LOCK_WORKER_ROOT: &str = "TOKENLEDGER_SETTINGS_LOCK_WORKER_ROOT";
const SETTINGS_LOCK_WORKER_ROLE: &str = "TOKENLEDGER_SETTINGS_LOCK_WORKER_ROLE";

fn test_app_context(label: &str) -> AppContext {
    let directory = std::env::temp_dir().join(format!(
        "tokenledger-settings-{label}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("system clock")
            .as_nanos()
    ));
    AppContext::for_test(directory)
}

fn changes(value: serde_json::Value) -> SettingsChanges {
    value.as_object().expect("changes object").clone()
}

#[test]
fn general_saves_and_dedicated_autostart_updates_keep_each_other() {
    let app = test_app_context("autostart-preservation");
    save_settings_file(&app, &AppSettings::default()).unwrap();
    assert!(
        update_autostart_enabled(&app, true)
            .unwrap()
            .autostart_enabled
    );
    let saved = save_general_settings(&app, changes(json!({ "scan_interval_secs": 420 }))).unwrap();
    assert!(saved.autostart_enabled);
    assert_eq!(saved.scan_interval_secs, 420);
    let disabled = update_autostart_enabled(&app, false).unwrap();
    assert!(!disabled.autostart_enabled);
    assert_eq!(disabled.scan_interval_secs, 420);
    fs::remove_dir_all(app.app_data_dir()).unwrap();
}

/// 能经通用保存修改的字段。新增设置项时在这里或 `DEDICATED_SETTING_KEYS` 里选一处。
const GENERAL_SETTING_KEYS: &[&str] = &[
    "scan_interval_secs",
    "codex_extra_dirs",
    "desktop_interval_secs",
    "lockscreen_interval_secs",
    "wallpaper_desktop_enabled",
    "wallpaper_lockscreen_enabled",
    "wallpaper_consent_version",
    "start_minimized",
    "widget_open_at_startup",
    "tray_text_enabled",
    "tray_text_metric",
    "tray_hover_widget_enabled",
    "tray_hover_delay_ms",
    "desktop_widget_enabled",
    "routing_publish_enabled",
    "usage_dimension_sessions_enabled",
    "usage_dimension_providers_enabled",
    "usage_dimension_context_enabled",
    "widget_popover_layout",
    "widget_popover_theme",
    "widget_popover_range",
    "widget_popover_provider",
    "widget_desktop_layout",
    "widget_desktop_theme",
    "widget_desktop_range",
    "widget_desktop_provider",
    "wallpaper_use_cloud",
    "wallpaper_device_filter",
    "wallpaper_dynamic_bg_enabled",
    "quota_codex_local_enabled",
    "quota_claude_enabled",
    "quota_claude_statusline_enabled",
    "quota_claude_fallback_cli_enabled",
    "quota_antigravity_local_enabled",
    "quota_antigravity_fallback_cli_enabled",
    "tray_click_action",
    "day_rollover_hour",
    "disabled_scan_tools",
    "known_scan_tools",
    "scan_auto_enable_new_agents",
    "gateway_quit_protection",
];

#[test]
fn every_setting_is_either_general_or_dedicated() {
    let defaults = serde_json::to_value(AppSettings::default()).unwrap();
    let fields: BTreeSet<&str> = defaults
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    let classified: Vec<&str> = GENERAL_SETTING_KEYS
        .iter()
        .chain(&DEDICATED_SETTING_KEYS)
        .copied()
        .collect();
    assert_eq!(classified.len(), fields.len(), "每个字段恰好归一类");
    assert_eq!(classified.into_iter().collect::<BTreeSet<_>>(), fields);
}

#[test]
fn general_saves_accept_general_keys_and_reject_everything_else() {
    let app = test_app_context("general-keys");
    let defaults = serde_json::to_value(AppSettings::default()).unwrap();
    save_settings_file(&app, &AppSettings::default()).unwrap();
    let path = app.app_data_dir().join(SETTINGS_FILE);
    for key in GENERAL_SETTING_KEYS {
        save_general_settings(&app, changes(json!({ *key: defaults[*key].clone() }))).unwrap();
    }
    let before = fs::read(&path).unwrap();
    for (key, value) in DEDICATED_SETTING_KEYS
        .iter()
        .map(|key| (*key, defaults[*key].clone()))
        .chain([("unknown_setting", json!(true))])
    {
        let error = save_general_settings(
            &app,
            changes(json!({ "start_minimized": true, key: value })),
        )
        .unwrap_err();
        assert!(error.contains(key), "{error}");
        assert_eq!(fs::read(&path).unwrap(), before, "{key}");
    }
    let invalid = json!({ "start_minimized": true, "scan_interval_secs": "soon" });
    assert!(save_general_settings(&app, changes(invalid)).is_err());
    assert_eq!(fs::read(&path).unwrap(), before);

    let dirs = json!({ "codex_extra_dirs": [" ~/codex ", "~/codex"] });
    let saved = save_general_settings(&app, changes(dirs)).unwrap();
    assert_eq!(saved.codex_extra_dirs, ["~/codex"]);
    assert_eq!(load_settings(&app).codex_extra_dirs, ["~/codex"]);
    fs::remove_dir_all(app.app_data_dir()).unwrap();
}

#[test]
fn slider_saves_keep_a_widget_toggle_written_by_the_tray() {
    let app = test_app_context("slider-after-tray");
    save_settings_file(&app, &AppSettings::default()).unwrap();
    // 运行中的那一份还停在托盘改动之前，也不影响结果。
    let state = Mutex::new(AppSettings::default());
    update_desktop_widget_enabled(&app, true).unwrap();
    let (previous, next) =
        persist_general_settings_change(&app, &state, changes(json!({ "scan_interval_secs": 1 })))
            .unwrap();
    assert_eq!(previous.scan_interval_secs, 900);
    assert_eq!(next.scan_interval_secs, 60);
    assert!(next.desktop_widget_enabled);
    let running = state.lock().unwrap().clone();
    let stored = load_settings(&app);
    for settings in [running, stored] {
        assert!(settings.desktop_widget_enabled);
        assert_eq!(settings.scan_interval_secs, 60);
    }
    fs::remove_dir_all(app.app_data_dir()).unwrap();
}

#[test]
fn unreadable_settings_are_reported_and_never_overwritten() {
    let missing = test_app_context("settings-missing");
    assert_eq!(read_settings(&missing).unwrap().scan_interval_secs, 900);

    let edit = || changes(json!({ "scan_interval_secs": 420 }));
    let corrupt = test_app_context("settings-corrupt");
    fs::create_dir_all(corrupt.app_data_dir()).unwrap();
    let path = corrupt.app_data_dir().join(SETTINGS_FILE);
    fs::write(&path, b"{invalid").unwrap();
    assert!(read_settings(&corrupt).is_err());
    assert_eq!(load_settings(&corrupt).scan_interval_secs, 900);
    let state = Mutex::new(load_settings(&corrupt));
    assert!(persist_general_settings_change(&corrupt, &state, edit()).is_err());
    assert_eq!(state.lock().unwrap().scan_interval_secs, 900);
    assert_eq!(fs::read(&path).unwrap(), b"{invalid");
    fs::remove_dir_all(corrupt.app_data_dir()).unwrap();

    // 路径上是个目录：读取报的是输入输出错误，不是「文件不存在」。
    let blocked = test_app_context("settings-io-error");
    fs::create_dir_all(blocked.app_data_dir().join(SETTINGS_FILE)).unwrap();
    assert!(read_settings(&blocked).is_err());
    assert_eq!(load_settings(&blocked).scan_interval_secs, 900);
    assert!(save_general_settings(&blocked, edit()).is_err());
    fs::remove_dir_all(blocked.app_data_dir()).unwrap();
}

#[test]
fn invalid_settings_are_not_overwritten_by_the_autostart_toggle() {
    let app = test_app_context("autostart-read-failure");
    fs::create_dir_all(app.app_data_dir()).unwrap();
    let path = app.app_data_dir().join(SETTINGS_FILE);
    fs::write(&path, b"{invalid").unwrap();
    assert!(update_autostart_enabled(&app, true).is_err());
    assert_eq!(fs::read(&path).unwrap(), b"{invalid");
    fs::remove_dir_all(app.app_data_dir()).unwrap();
}

#[test]
fn device_filters_follow_the_device_id_once() {
    let app = test_app_context("device-filters");
    fs::create_dir_all(app.app_data_dir()).expect("create app dir");
    let device = "tl-0123456789abcdef";
    let mut seed = serde_json::to_value(AppSettings::default()).expect("default settings");
    seed["wallpaper_device_filter"] = "OLD-PC".into();
    fs::write(app.app_data_dir().join(SETTINGS_FILE), seed.to_string()).expect("seed settings");
    let loaded = load_settings(&app);

    let moved = move_device_filters(&app, loaded, "OLD-PC", device);
    assert_eq!(moved.wallpaper_device_filter, device);
    assert_eq!(load_settings(&app).wallpaper_device_filter, device);

    let again = move_device_filters(&app, moved.clone(), "OLD-PC", device);
    assert_eq!(
        again.wallpaper_device_filter, device,
        "nothing left to move"
    );
    let _ = fs::remove_dir_all(app.app_data_dir());
}

fn wait_for_path(path: &Path, timeout: Duration) {
    let deadline = Instant::now() + timeout;
    while !path.exists() {
        assert!(
            Instant::now() < deadline,
            "timed out waiting for {}",
            path.display()
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn settings_cross_process_lock_worker() {
    let Ok(root) = std::env::var(SETTINGS_LOCK_WORKER_ROOT) else {
        return;
    };
    let role = std::env::var(SETTINGS_LOCK_WORKER_ROLE).expect("worker role");
    let root = PathBuf::from(root);
    fs::create_dir_all(&root).expect("worker root");
    fs::write(root.join(format!("{role}.started")), b"started").expect("worker started");
    let app = AppContext::for_test(root.clone());
    with_settings_cross_process_lock(&app, || {
        fs::write(root.join(format!("{role}.entered")), b"entered")
            .map_err(|error| error.to_string())?;
        if role == "holder" {
            wait_for_path(&root.join("release"), Duration::from_secs(5));
        }
        Ok(())
    })
    .expect("cross-process settings lock");
}

#[test]
fn settings_general_save_worker() {
    let Ok(root) = std::env::var(SETTINGS_LOCK_WORKER_ROOT) else {
        return;
    };
    let role = std::env::var(SETTINGS_LOCK_WORKER_ROLE).expect("worker role");
    let root = PathBuf::from(root);
    let app = AppContext::for_test(root.clone());
    fs::write(root.join(format!("{role}.loaded")), b"loaded").expect("worker loaded");
    wait_for_path(
        &root.join(format!("release-{role}")),
        Duration::from_secs(5),
    );
    let edit = if role == "revoker" {
        json!({
            "quota_codex_local_enabled": false,
            "quota_claude_enabled": false,
            "quota_antigravity_local_enabled": false,
            "quota_antigravity_fallback_cli_enabled": false,
        })
    } else {
        json!({ "desktop_interval_secs": 123 })
    };
    save_general_settings(&app, changes(edit)).expect("worker delta merge");
}

#[test]
fn settings_rmw_lock_serializes_distinct_processes() {
    let app = test_app_context("cross-process-lock");
    fs::create_dir_all(app.app_data_dir()).expect("app data");
    let executable = std::env::current_exe().expect("current test executable");
    let spawn_worker = |role: &str| {
        Command::new(&executable)
            .args([
                "--exact",
                "settings::tests::settings_cross_process_lock_worker",
                "--nocapture",
            ])
            .env(SETTINGS_LOCK_WORKER_ROOT, app.app_data_dir())
            .env(SETTINGS_LOCK_WORKER_ROLE, role)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn settings lock worker")
    };

    let mut holder = spawn_worker("holder");
    wait_for_path(
        &app.app_data_dir().join("holder.entered"),
        Duration::from_secs(5),
    );
    let mut waiter = spawn_worker("waiter");
    wait_for_path(
        &app.app_data_dir().join("waiter.started"),
        Duration::from_secs(5),
    );
    std::thread::sleep(Duration::from_millis(100));
    assert!(!app.app_data_dir().join("waiter.entered").exists());

    fs::write(app.app_data_dir().join("release"), b"release").expect("release holder");
    assert!(holder.wait().expect("holder status").success());
    assert!(waiter.wait().expect("waiter status").success());
    assert!(app.app_data_dir().join("waiter.entered").exists());
    let _ = fs::remove_dir_all(app.app_data_dir());
}

#[test]
fn general_saves_from_two_processes_keep_each_others_changes() {
    let app = test_app_context("cross-process-provider-delta");
    let original = AppSettings {
        quota_codex_local_enabled: true,
        quota_claude_enabled: true,
        quota_claude_statusline_enabled: true,
        quota_claude_fallback_cli_enabled: true,
        quota_antigravity_local_enabled: true,
        quota_antigravity_fallback_cli_enabled: true,
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    };
    save_settings_file(&app, &original).expect("save original settings");
    let executable = std::env::current_exe().expect("current test executable");
    let spawn_worker = |role: &str| {
        Command::new(&executable)
            .args([
                "--exact",
                "settings::tests::settings_general_save_worker",
                "--nocapture",
            ])
            .env(SETTINGS_LOCK_WORKER_ROOT, app.app_data_dir())
            .env(SETTINGS_LOCK_WORKER_ROLE, role)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn settings delta worker")
    };

    let mut revoker = spawn_worker("revoker");
    let mut stale = spawn_worker("stale");
    wait_for_path(
        &app.app_data_dir().join("revoker.loaded"),
        Duration::from_secs(5),
    );
    wait_for_path(
        &app.app_data_dir().join("stale.loaded"),
        Duration::from_secs(5),
    );
    fs::write(app.app_data_dir().join("release-revoker"), b"release").expect("release revoker");
    assert!(revoker.wait().expect("revoker status").success());
    fs::write(app.app_data_dir().join("release-stale"), b"release").expect("release stale worker");
    assert!(stale.wait().expect("stale status").success());

    let merged = load_settings_result(&app).expect("merged settings");
    assert_eq!(merged.desktop_interval_secs, 123);
    assert!(!merged.quota_codex_local_enabled);
    assert!(!merged.quota_claude_statusline_enabled);
    assert!(!merged.quota_claude_fallback_cli_enabled);
    assert!(!merged.quota_antigravity_local_enabled);
    assert!(!merged.quota_antigravity_fallback_cli_enabled);
    assert!(merged.quota_snapshot_sync_enabled);
    let _ = fs::remove_dir_all(app.app_data_dir());
}

#[test]
fn legacy_true_lockscreen_setting_is_disabled_outside_windows() {
    let legacy = AppSettings {
        wallpaper_lockscreen_enabled: true,
        ..Default::default()
    };

    assert_eq!(
        legacy.sanitized().wallpaper_lockscreen_enabled,
        cfg!(target_os = "windows")
    );
}

#[test]
fn clean_install_defaults_never_enable_wallpaper_automation() {
    let settings = AppSettings::default();
    assert_eq!(
        settings.wallpaper_consent_version,
        WALLPAPER_CONSENT_VERSION
    );
    assert!(!settings.wallpaper_desktop_enabled);
    assert!(!settings.wallpaper_lockscreen_enabled);
    assert!(!settings.wallpaper_dynamic_bg_enabled);
    assert!(settings.wallpaper_automation_authorized());
}

#[test]
fn legacy_settings_preserve_choices_but_are_not_authorized() {
    let legacy = serde_json::json!({
        "scan_interval_secs": 900,
        "desktop_interval_secs": 60,
        "lockscreen_interval_secs": 300,
        "wallpaper_desktop_enabled": true,
        "wallpaper_lockscreen_enabled": false,
        "autostart_enabled": false,
        "start_minimized": false,
        "wallpaper_use_cloud": true,
        "wallpaper_dynamic_bg_enabled": true
    });

    let parsed: AppSettings = serde_json::from_value(legacy).expect("parse legacy settings");
    assert_eq!(parsed.wallpaper_consent_version, 0);
    assert!(parsed.wallpaper_desktop_enabled);
    assert!(parsed.wallpaper_dynamic_bg_enabled);
    assert!(!parsed.wallpaper_automation_authorized());
}

#[test]
fn safe_legacy_wallpaper_settings_normalize_without_confirmation() {
    let app = test_app_context("safe-wallpaper-consent-migration");
    fs::create_dir_all(app.app_data_dir()).expect("create settings directory");
    let legacy = serde_json::json!({
        "scan_interval_secs": 900,
        "scan_policy_version": 1,
        "desktop_interval_secs": 60,
        "lockscreen_interval_secs": 300,
        "wallpaper_desktop_enabled": false,
        "wallpaper_lockscreen_enabled": false,
        "autostart_enabled": false,
        "start_minimized": false,
        "wallpaper_use_cloud": false,
        "wallpaper_dynamic_bg_enabled": false
    });
    fs::write(
        app.app_data_dir().join(SETTINGS_FILE),
        serde_json::to_vec_pretty(&legacy).expect("serialize legacy settings"),
    )
    .expect("write legacy settings");

    let migrated = load_settings(&app);
    assert_eq!(
        migrated.wallpaper_consent_version,
        WALLPAPER_CONSENT_VERSION
    );
    assert!(!migrated.wallpaper_desktop_enabled);
    assert!(!migrated.wallpaper_lockscreen_enabled);
    assert!(!migrated.wallpaper_dynamic_bg_enabled);
    assert!(!migrated.wallpaper_use_cloud);
    let persisted: serde_json::Value = serde_json::from_slice(
        &fs::read(app.app_data_dir().join(SETTINGS_FILE))
            .expect("read migrated wallpaper settings"),
    )
    .expect("parse migrated wallpaper settings");
    assert_eq!(
        persisted["wallpaper_consent_version"],
        WALLPAPER_CONSENT_VERSION
    );
    let _ = fs::remove_dir_all(app.app_data_dir());
}

#[test]
fn general_saves_settle_wallpaper_consent_only_when_every_switch_is_off() {
    let app = test_app_context("wallpaper-consent-save");
    let historical = AppSettings {
        wallpaper_consent_version: 0,
        wallpaper_desktop_enabled: true,
        ..AppSettings::default()
    };
    save_settings_file(&app, &historical).unwrap();
    let saved = save_general_settings(&app, changes(json!({ "start_minimized": true }))).unwrap();
    assert!(saved.wallpaper_desktop_enabled && !saved.wallpaper_automation_authorized());
    let off = changes(json!({ "wallpaper_desktop_enabled": false }));
    assert!(save_general_settings(&app, off)
        .unwrap()
        .wallpaper_automation_authorized());
    fs::remove_dir_all(app.app_data_dir()).unwrap();
}

#[test]
fn every_historical_wallpaper_opt_in_still_requires_confirmation() {
    for field in [
        "wallpaper_desktop_enabled",
        "wallpaper_lockscreen_enabled",
        "wallpaper_dynamic_bg_enabled",
        "wallpaper_use_cloud",
    ] {
        let mut legacy = serde_json::json!({
            "scan_interval_secs": 900,
            "desktop_interval_secs": 60,
            "lockscreen_interval_secs": 300,
            "wallpaper_desktop_enabled": false,
            "wallpaper_lockscreen_enabled": false,
            "autostart_enabled": false,
            "start_minimized": false,
            "wallpaper_use_cloud": false,
            "wallpaper_dynamic_bg_enabled": false
        });
        legacy[field] = serde_json::json!(true);

        let parsed: AppSettings =
            serde_json::from_value(legacy).expect("parse historical wallpaper setting");
        assert_eq!(
            parsed.sanitized().wallpaper_consent_version,
            0,
            "{field} must remain pending"
        );
    }
}

#[test]
fn legacy_settings_default_new_quota_opt_ins_to_disabled() {
    let legacy = serde_json::json!({
        "scan_interval_secs": 60,
        "desktop_interval_secs": 60,
        "lockscreen_interval_secs": 300,
        "wallpaper_desktop_enabled": true,
        "wallpaper_lockscreen_enabled": false,
        "autostart_enabled": false,
        "start_minimized": false,
        "wallpaper_use_cloud": false
    });

    let parsed: AppSettings = serde_json::from_value(legacy).expect("parse legacy settings");
    assert!(!parsed.quota_codex_local_enabled);
    assert!(!parsed.quota_claude_statusline_enabled);
    assert!(!parsed.quota_claude_fallback_cli_enabled);
    assert!(!parsed.quota_antigravity_local_enabled);
    assert!(!parsed.quota_antigravity_fallback_cli_enabled);
    assert!(parsed.quota_custom_endpoints.is_empty());
    assert!(!parsed.quota_snapshot_sync_enabled);
}

#[test]
fn old_default_popover_layout_moves_to_the_tray_panel_once() {
    let legacy = |label: &str, layout: &str| {
        let app = test_app_context(label);
        fs::create_dir_all(app.app_data_dir()).expect("create settings directory");
        let value = serde_json::json!({
            "scan_interval_secs": 900,
            "scan_policy_version": 1,
            "desktop_interval_secs": 60,
            "lockscreen_interval_secs": 300,
            "wallpaper_desktop_enabled": false,
            "wallpaper_lockscreen_enabled": false,
            "autostart_enabled": false,
            "start_minimized": false,
            "wallpaper_use_cloud": false,
            "widget_popover_layout": layout,
            "widget_desktop_layout": "usage"
        });
        fs::write(
            app.app_data_dir().join(SETTINGS_FILE),
            serde_json::to_vec_pretty(&value).expect("serialize legacy settings"),
        )
        .expect("write legacy settings");
        app
    };
    let app = legacy("panel-migration-default", "usage");
    let migrated = load_settings(&app);
    assert_eq!(migrated.widget_popover_layout, "panel");
    // 桌面小组件不跟着换；新字段取默认值。
    assert_eq!(migrated.widget_desktop_layout, "usage");
    assert_eq!(migrated.tray_text_metric, "cost");
    assert!(!migrated.background_scan_paused && !migrated.background_sync_paused);
    // 迁移只做一次：之后用户再选回「用量详情」要保留。
    let mut chosen = migrated.clone();
    chosen.widget_popover_layout = "usage".to_string();
    save_settings_file_unlocked(&app, &chosen).expect("save chosen layout");
    assert_eq!(load_settings(&app).widget_popover_layout, "usage");
    let _ = fs::remove_dir_all(app.app_data_dir());

    let app = legacy("panel-migration-custom", "routing");
    assert_eq!(load_settings(&app).widget_popover_layout, "routing");
    let _ = fs::remove_dir_all(app.app_data_dir());
}

#[test]
fn background_pauses_and_tray_metric_only_change_through_their_own_paths() {
    let app = test_app_context("background-pause");
    let saved = update_background_pause(&app, BackgroundPause::Scan, true).expect("pause scan");
    assert!(saved.background_scan_paused && !saved.background_sync_paused);
    let saved = update_background_pause(&app, BackgroundPause::Sync, true).expect("pause sync");
    assert!(saved.background_scan_paused && saved.background_sync_paused);
    assert!(background_sync_paused_now(&app));

    let merged = save_general_settings(&app, changes(json!({ "tray_text_metric": "quota" })))
        .expect("general save");
    assert!(merged.background_scan_paused && merged.background_sync_paused);
    assert_eq!(merged.tray_text_metric, "quota");

    let unknown = AppSettings {
        tray_text_metric: "tokens".to_string(),
        widget_popover_layout: "future".to_string(),
        ..AppSettings::default()
    }
    .sanitized();
    assert_eq!(unknown.tray_text_metric, "cost");
    assert_eq!(unknown.widget_popover_layout, "panel");
    let _ = fs::remove_dir_all(app.app_data_dir());
}

#[test]
fn legacy_sixty_second_default_migrates_once_to_fifteen_minutes() {
    let app = test_app_context("scan-policy-migration");
    fs::create_dir_all(app.app_data_dir()).expect("create settings directory");
    let legacy = serde_json::json!({
        "scan_interval_secs": 60,
        "desktop_interval_secs": 60,
        "lockscreen_interval_secs": 300,
        "wallpaper_desktop_enabled": false,
        "wallpaper_lockscreen_enabled": false,
        "autostart_enabled": false,
        "start_minimized": false,
        "wallpaper_use_cloud": false
    });
    fs::write(
        app.app_data_dir().join(SETTINGS_FILE),
        serde_json::to_vec_pretty(&legacy).expect("serialize legacy settings"),
    )
    .expect("write legacy settings");

    let migrated = load_settings(&app);
    assert_eq!(migrated.scan_interval_secs, 900);
    assert_eq!(migrated.scan_policy_version, 1);
    let persisted: serde_json::Value = serde_json::from_slice(
        &fs::read(app.app_data_dir().join(SETTINGS_FILE)).expect("read migrated settings"),
    )
    .expect("parse migrated settings");
    assert_eq!(persisted["scan_interval_secs"], 900);
    assert_eq!(persisted["scan_policy_version"], 1);

    let _ = fs::remove_dir_all(app.app_data_dir());
}

fn write_legacy_settings(app: &AppContext) {
    fs::create_dir_all(app.app_data_dir()).expect("create settings directory");
    let legacy = serde_json::json!({
        "scan_interval_secs": 900,
        "scan_policy_version": 1,
        "desktop_interval_secs": 60,
        "lockscreen_interval_secs": 300,
        "wallpaper_desktop_enabled": false,
        "wallpaper_lockscreen_enabled": false,
        "autostart_enabled": false,
        "start_minimized": false,
        "wallpaper_use_cloud": false
    });
    fs::write(
        app.app_data_dir().join(SETTINGS_FILE),
        serde_json::to_vec_pretty(&legacy).expect("serialize legacy settings"),
    )
    .expect("write legacy settings");
}

#[test]
fn model_access_migrates_once_from_previous_gateway_use() {
    for in_use in [false, true] {
        let app = test_app_context("model-access-migration");
        write_legacy_settings(&app);
        let loaded = load_settings(&app);
        assert_eq!(loaded.model_access_version, 0);

        let migrated = migrate_model_access_once(&app, loaded, || in_use);
        assert_eq!(migrated.model_access_enabled, in_use);
        assert_eq!(migrated.model_access_version, MODEL_ACCESS_VERSION);
        let persisted = load_settings(&app);
        assert_eq!(persisted.model_access_enabled, in_use);
        assert_eq!(persisted.model_access_version, MODEL_ACCESS_VERSION);

        // 标记写回后不再判断，用户之后的选择不会被升级规则改回去。
        let again = migrate_model_access_once(&app, persisted, || !in_use);
        assert_eq!(again.model_access_enabled, in_use);
        let _ = fs::remove_dir_all(app.app_data_dir());
    }
}

#[test]
fn model_access_defaults_off_for_new_installs_but_not_for_fileless_users() {
    let fresh = test_app_context("model-access-fresh");
    let settings = migrate_model_access_once(&fresh, load_settings(&fresh), || false);
    assert!(!settings.model_access_enabled);
    assert!(fresh.app_data_dir().join(SETTINGS_FILE).exists());
    let _ = fs::remove_dir_all(fresh.app_data_dir());

    // 从没写过设置文件、却已经配过网关的旧安装，升级后保持开启。
    let fileless = test_app_context("model-access-fileless");
    let settings = migrate_model_access_once(&fileless, load_settings(&fileless), || true);
    assert!(settings.model_access_enabled);
    assert!(load_settings(&fileless).model_access_enabled);
    let _ = fs::remove_dir_all(fileless.app_data_dir());
}

#[test]
fn model_access_is_only_written_by_its_dedicated_update() {
    let app = test_app_context("model-access-update");
    save_settings_file(&app, &AppSettings::default()).expect("save defaults");
    let enabled = update_model_access_enabled(&app, true).expect("enable model access");
    assert!(enabled.model_access_enabled);
    let disabled = update_model_access_enabled(&app, false).expect("disable model access");
    assert!(!disabled.model_access_enabled);
    let merged = save_general_settings(&app, changes(json!({ "desktop_interval_secs": 123 })))
        .expect("general save");
    assert_eq!(merged.desktop_interval_secs, 123);
    assert!(!merged.model_access_enabled);
    assert!(!load_settings(&app).model_access_enabled);
    let _ = fs::remove_dir_all(app.app_data_dir());
}

#[test]
fn settings_are_atomically_replaced_as_private_data() {
    let app = test_app_context("atomic-private");
    let settings = AppSettings {
        quota_codex_local_enabled: true,
        quota_claude_enabled: true,
        quota_claude_statusline_enabled: true,
        quota_claude_fallback_cli_enabled: true,
        quota_antigravity_local_enabled: true,
        quota_antigravity_fallback_cli_enabled: true,
        ..Default::default()
    };

    save_settings_file(&app, &settings).expect("save settings");
    let loaded = load_settings(&app);
    assert!(loaded.quota_codex_local_enabled);
    assert!(loaded.quota_claude_statusline_enabled);
    assert!(loaded.quota_claude_fallback_cli_enabled);
    assert!(loaded.quota_antigravity_local_enabled);
    assert!(loaded.quota_antigravity_fallback_cli_enabled);

    #[cfg(unix)]
    let path = app.app_data_dir().join(SETTINGS_FILE);
    let lock_path = app.app_data_dir().join(SETTINGS_LOCK_FILE);
    let lock_metadata = fs::symlink_metadata(&lock_path).expect("settings lock metadata");
    assert!(lock_metadata.is_file());
    assert!(!lock_metadata.file_type().is_symlink());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&path)
                .expect("settings metadata")
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        assert_eq!(lock_metadata.permissions().mode() & 0o777, 0o600);
    }

    let mut entries = fs::read_dir(app.app_data_dir())
        .expect("read app data")
        .map(|entry| entry.expect("directory entry").file_name())
        .collect::<Vec<_>>();
    entries.sort();
    assert_eq!(
        entries,
        vec![
            std::ffi::OsString::from(SETTINGS_FILE),
            std::ffi::OsString::from(SETTINGS_LOCK_FILE)
        ]
    );
    let _ = fs::remove_dir_all(app.app_data_dir());
}

#[test]
fn quota_field_update_preserves_authoritative_unrelated_fields() {
    let app = test_app_context("quota-field-rmw");
    let authoritative = AppSettings {
        scan_interval_secs: 111,
        quota_codex_local_enabled: true,
        quota_snapshot_sync_enabled: true,
        ..Default::default()
    };
    save_settings_file(&app, &authoritative).expect("save authoritative settings");

    let updated =
        update_quota_snapshot_sync_enabled(&app, false).expect("field-level quota update");
    assert_eq!(updated.scan_interval_secs, 111);
    assert!(updated.quota_codex_local_enabled);
    assert!(!updated.quota_snapshot_sync_enabled);
    assert_eq!(load_settings(&app).scan_interval_secs, 111);
    let _ = fs::remove_dir_all(app.app_data_dir());
}

#[test]
fn general_save_keeps_quota_sync_and_custom_endpoints() {
    let app = test_app_context("general-preserves-quota");
    let authoritative = AppSettings {
        quota_snapshot_sync_enabled: false,
        quota_custom_endpoints: vec![CustomQuotaEndpointConfig {
            id: "0123456789abcdef01234567".to_string(),
            display_name: "研发账号额度".to_string(),
            url: "https://gateway.example.com/v1/me/quota".to_string(),
            enabled: true,
            api_key_configured: None,
        }],
        ..Default::default()
    };
    save_settings_file(&app, &authoritative).expect("save fail-closed state");

    let persisted = save_general_settings(&app, changes(json!({ "scan_interval_secs": 123 })))
        .expect("save general settings");
    assert_eq!(persisted.scan_interval_secs, 123);
    assert!(!persisted.quota_snapshot_sync_enabled);
    assert_eq!(persisted.quota_custom_endpoints.len(), 1);
    assert!(!load_settings(&app).quota_snapshot_sync_enabled);
    let _ = fs::remove_dir_all(app.app_data_dir());
}

/// quota_sync 判断「Claude 授权是否被撤销」的同一谓词；迁移前后必须一致，
/// 否则升级会被当成撤权，提升同步授权代次并清掉 LKG。
fn claude_authorized(settings: &AppSettings) -> bool {
    settings.quota_claude_statusline_enabled || settings.quota_claude_fallback_cli_enabled
}

#[test]
fn legacy_claude_toggles_migrate_to_one_equivalent_switch() {
    for (statusline, native) in [(false, false), (true, false), (false, true), (true, true)] {
        let app = test_app_context("claude-toggle-migration");
        fs::create_dir_all(app.app_data_dir()).expect("create settings directory");
        let legacy = serde_json::json!({
            "scan_interval_secs": 900,
            "scan_policy_version": 1,
            "desktop_interval_secs": 60,
            "lockscreen_interval_secs": 300,
            "wallpaper_desktop_enabled": false,
            "wallpaper_lockscreen_enabled": false,
            "autostart_enabled": false,
            "start_minimized": false,
            "wallpaper_use_cloud": false,
            "quota_claude_statusline_enabled": statusline,
            "quota_claude_codexbar_enabled": native
        });
        fs::write(
            app.app_data_dir().join(SETTINGS_FILE),
            serde_json::to_vec_pretty(&legacy).expect("serialize legacy settings"),
        )
        .expect("write legacy settings");

        let migrated = load_settings(&app);
        let label = format!("statusline={statusline} native={native}");
        assert_eq!(
            migrated.quota_claude_enabled,
            statusline || native,
            "{label}"
        );
        // 用户显式开过实验来源才保留，迁移不会替任何人打开它。
        assert_eq!(
            migrated.quota_claude_fallback_cli_enabled, native,
            "{label}"
        );
        assert_eq!(
            claude_authorized(&migrated),
            statusline || native,
            "{label}"
        );

        let persisted: serde_json::Value = serde_json::from_slice(
            &fs::read(app.app_data_dir().join(SETTINGS_FILE)).expect("read migrated settings"),
        )
        .expect("parse migrated settings");
        assert_eq!(
            persisted["quota_claude_enabled"],
            statusline || native,
            "{label}"
        );
        // 写回后再读不会重复迁移，也不会改变结果。
        assert_eq!(
            serde_json::to_value(load_settings(&app)).expect("reload"),
            serde_json::to_value(&migrated).expect("migrated"),
            "{label}"
        );
        let _ = fs::remove_dir_all(app.app_data_dir());
    }
}

#[test]
fn renamed_settings_survive_an_upgrade_and_a_downgrade() {
    let app = test_app_context("renamed-fields");
    let path = app.app_data_dir().join(SETTINGS_FILE);
    let read =
        || -> serde_json::Value { serde_json::from_slice(&fs::read(&path).unwrap()).unwrap() };
    let chosen = AppSettings {
        quota_claude_enabled: true,
        quota_claude_fallback_cli_enabled: true,
        quota_antigravity_fallback_cli_enabled: true,
        ..AppSettings::default()
    };
    save_settings_file(&app, &chosen).unwrap();
    for (current, former) in RENAMED_FIELDS {
        assert_eq!(read()[current], true);
        assert_eq!(read()[former], true, "旧版本仍能读到");
    }

    // 旧版本只认旧名：保存时丢掉现名，用户在那里关掉了一项。
    let mut downgraded = read();
    for (current, _) in RENAMED_FIELDS {
        downgraded.as_object_mut().unwrap().remove(current);
    }
    downgraded[RENAMED_FIELDS[1].1] = json!(false);
    fs::write(&path, downgraded.to_string()).unwrap();
    let upgraded = load_settings(&app);
    assert!(upgraded.quota_claude_fallback_cli_enabled);
    assert!(!upgraded.quota_antigravity_fallback_cli_enabled);

    // 新版本里改动后两个名字同步变，不留下互相矛盾的值。
    save_general_settings(
        &app,
        changes(json!({ "quota_claude_fallback_cli_enabled": false })),
    )
    .unwrap();
    for (current, former) in RENAMED_FIELDS {
        assert_eq!(read()[current], false);
        assert_eq!(read()[former], false);
    }
    let _ = fs::remove_dir_all(app.app_data_dir());
}

#[test]
fn explicit_claude_switch_wins_over_legacy_fields() {
    let (parsed, migrated) = parse_settings_with_migration(
        r#"{"scan_interval_secs":900,"desktop_interval_secs":60,"lockscreen_interval_secs":300,
                "wallpaper_desktop_enabled":false,"wallpaper_lockscreen_enabled":false,
                "autostart_enabled":false,"start_minimized":false,"wallpaper_use_cloud":false,
                "quota_claude_enabled":false,
                "quota_claude_statusline_enabled":true,"quota_claude_fallback_cli_enabled":true}"#,
    )
    .expect("parse settings");
    assert!(!migrated);
    let sanitized = parsed.sanitized();
    assert!(!sanitized.quota_claude_enabled);
    assert!(!sanitized.quota_claude_statusline_enabled);
    assert!(!sanitized.quota_claude_fallback_cli_enabled);
}

#[test]
fn experimental_claude_source_only_participates_under_the_main_switch() {
    let app = test_app_context("claude-toggle-merge");
    let original = AppSettings {
        quota_claude_enabled: true,
        ..AppSettings::default()
    }
    .sanitized();
    save_settings_file(&app, &original).expect("save original settings");
    assert!(original.quota_claude_statusline_enabled);

    let advanced = json!({ "quota_claude_fallback_cli_enabled": true });
    let saved = save_general_settings(&app, changes(advanced.clone())).expect("enable advanced");
    assert!(saved.quota_claude_fallback_cli_enabled);

    let off = changes(json!({ "quota_claude_enabled": false }));
    let saved = save_general_settings(&app, off).expect("disable main switch");
    assert!(!saved.quota_claude_statusline_enabled);
    assert!(!saved.quota_claude_fallback_cli_enabled);

    // 主开关已关时，单独打开实验来源不生效。
    let merged = save_general_settings(&app, changes(advanced)).expect("advanced alone");
    assert!(!merged.quota_claude_enabled);
    assert!(!merged.quota_claude_fallback_cli_enabled);
    let _ = fs::remove_dir_all(app.app_data_dir());
}

#[test]
fn legacy_json_deserializes_with_stage_2b_defaults() {
    let parsed: AppSettings = serde_json::from_str(
        r#"{"scan_interval_secs":900,"desktop_interval_secs":60,"lockscreen_interval_secs":300,
                "wallpaper_desktop_enabled":false,"wallpaper_lockscreen_enabled":false,
                "autostart_enabled":false,"start_minimized":false,"wallpaper_use_cloud":false}"#,
    )
    .expect("parse legacy settings json");
    let sanitized = parsed.sanitized();
    assert_eq!(sanitized.tray_click_action, "panel");
    assert_eq!(sanitized.day_rollover_hour, 0);
    assert!(sanitized.disabled_scan_tools.is_empty());
    assert!(sanitized.known_scan_tools.is_empty());
    assert!(sanitized.scan_auto_enable_new_agents);
    assert_eq!(sanitized.gateway_port, 3462);
    assert_eq!(sanitized.gateway_quit_protection, "ask");
    assert!(!sanitized.gateway_paused);
}

#[test]
fn stage_2b_fields_are_sanitized_to_bounds() {
    let settings = AppSettings {
        tray_click_action: "invalid".to_string(),
        day_rollover_hour: 23,
        disabled_scan_tools: vec![
            "  Claude  ".to_string(),
            "claude".to_string(),
            "".to_string(),
        ],
        known_scan_tools: (0..80).map(|idx| format!(" Tool-{idx} ")).collect(),
        gateway_port: 80,
        gateway_quit_protection: "invalid".to_string(),
        ..AppSettings::default()
    }
    .sanitized();

    assert_eq!(settings.tray_click_action, "panel");
    assert_eq!(settings.day_rollover_hour, 6);
    assert_eq!(settings.disabled_scan_tools, vec!["claude".to_string()]);
    assert_eq!(settings.known_scan_tools.len(), 64);
    assert_eq!(settings.known_scan_tools[0], "tool-0");
    assert_eq!(settings.gateway_port, 3462);
    assert_eq!(settings.gateway_quit_protection, "ask");
}

/// 这十个字段从未生效，已经删除；旧文件里还写着它们，读取时忽略，其余设置一项不丢。
#[test]
fn a_file_with_removed_fields_keeps_every_other_setting() {
    let app = test_app_context("removed-fields");
    let kept = AppSettings {
        scan_interval_secs: 420,
        codex_extra_dirs: vec!["~/work/codex-home".to_string()],
        autostart_enabled: true,
        tray_click_action: "window".to_string(),
        day_rollover_hour: 4,
        disabled_scan_tools: vec!["claude".to_string()],
        scan_auto_enable_new_agents: false,
        gateway_port: 4000,
        gateway_quit_protection: "keep".to_string(),
        quota_claude_enabled: true,
        widget_popover_provider: Some("codex".to_string()),
        ..AppSettings::default()
    }
    .sanitized();
    save_settings_file(&app, &kept).unwrap();
    let path = app.app_data_dir().join(SETTINGS_FILE);
    let current: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let removed = json!({
        "colorblind_palette": true,
        "reduced_motion": "on",
        "preferred_terminal": "kitty",
        "panel_shortcut": "Ctrl+Shift+T",
        "quota_display_mode": "used",
        "quota_refresh_policy": "on_demand",
        "display_currency": "CNY",
        "number_unit_style": "zh",
        "peer_data_dir": "/data/shared",
        "peer_auto_import_enabled": false,
    });
    let mut old = current.clone();
    old.as_object_mut()
        .unwrap()
        .extend(removed.as_object().unwrap().clone());
    fs::write(&path, serde_json::to_vec(&old).unwrap()).unwrap();

    let loaded = read_settings(&app).unwrap();
    assert_eq!(
        serde_json::to_value(&loaded).unwrap(),
        serde_json::to_value(&kept).unwrap()
    );
    // 下一次保存只留下还在用的字段。
    save_general_settings(&app, changes(json!({ "start_minimized": true }))).unwrap();
    let mut expected = current;
    expected["start_minimized"] = json!(true);
    let saved: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(saved, expected);
    fs::remove_dir_all(app.app_data_dir()).unwrap();
}

#[test]
fn defaults_and_accepted_values_match_the_shared_fixture() {
    let golden: serde_json::Value = serde_json::from_str(include_str!(
        "../../fixtures/settings-defaults-v1/defaults.json"
    ))
    .unwrap();
    let backend_only = golden["backendOnly"].as_array().unwrap();
    let mut defaults = serde_json::to_value(AppSettings::default()).unwrap();
    let fields = defaults.as_object_mut().unwrap();
    for key in backend_only {
        assert!(fields.remove(key.as_str().unwrap()).is_some(), "{key}");
    }
    assert_eq!(defaults, golden["defaults"]);

    let sanitized = |key: &str, value: serde_json::Value| {
        let mut settings = serde_json::to_value(AppSettings::default()).unwrap();
        settings[key] = value;
        let settings: AppSettings = serde_json::from_value(settings).unwrap();
        serde_json::to_value(settings.sanitized()).unwrap()[key].clone()
    };
    for (key, choices) in golden["choices"].as_object().unwrap() {
        for choice in choices.as_array().unwrap() {
            assert_eq!(sanitized(key, choice.clone()), *choice, "{key}");
        }
        assert_eq!(
            sanitized(key, "unknown".into()),
            golden["defaults"][key],
            "{key}"
        );
    }
    assert_eq!(
        golden["choices"]["widget_popover_layout"],
        serde_json::json!(WIDGET_LAYOUTS)
    );
    assert_eq!(
        golden["choices"]["widget_popover_theme"],
        serde_json::json!(WIDGET_THEMES)
    );
    assert_eq!(
        golden["choices"]["widget_popover_range"],
        serde_json::json!(WIDGET_RANGES)
    );
    assert_eq!(
        golden["choices"]["tray_text_metric"],
        serde_json::json!(TRAY_TEXT_METRICS)
    );

    for key in ["tray_hover_delay_ms", "day_rollover_hour"] {
        let max = golden["ranges"][key]["max"].as_u64().unwrap();
        assert_eq!(sanitized(key, max.into()), max, "{key}");
        assert_eq!(sanitized(key, (max + 1).into()), max, "{key}");
    }
    let min_port = golden["ranges"]["gateway_port"]["min"].as_u64().unwrap();
    assert_eq!(sanitized("gateway_port", min_port.into()), min_port);
    assert_eq!(
        sanitized("gateway_port", (min_port - 1).into()),
        golden["defaults"]["gateway_port"]
    );
}
