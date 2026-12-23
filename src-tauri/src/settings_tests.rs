use super::*;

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

#[test]
fn dedicated_autostart_setting_survives_stale_general_settings_saves() {
    let app = test_app_context("autostart-preservation");
    let original = AppSettings::default();
    save_settings_file(&app, &original).unwrap();
    let enabled = update_autostart_enabled(&app, true).unwrap();
    assert!(enabled.autostart_enabled);
    let mut stale = original.clone();
    stale.scan_interval_secs = 420;
    let saved = save_general_settings_preserving_quota_sync(&app, &original, stale).unwrap();
    assert!(saved.autostart_enabled);
    assert_eq!(saved.scan_interval_secs, 420);
    let disabled = update_autostart_enabled(&app, false).unwrap();
    assert!(!disabled.autostart_enabled);
    assert_eq!(disabled.scan_interval_secs, 420);
    let mut stale_enabled = enabled.clone();
    stale_enabled.start_minimized = true;
    let saved = save_general_settings_preserving_quota_sync(&app, &enabled, stale_enabled).unwrap();
    assert!(!saved.autostart_enabled);
    assert!(saved.start_minimized);
    assert_eq!(saved.scan_interval_secs, 420);
    fs::remove_dir_all(app.app_data_dir()).unwrap();
}

#[test]
fn general_settings_cannot_enable_autostart_from_an_old_client() {
    let app = test_app_context("autostart-explicit-only");
    let original = AppSettings::default();
    save_settings_file(&app, &original).unwrap();
    let mut incoming = original.clone();
    incoming.autostart_enabled = true;
    incoming.start_minimized = true;
    let saved = save_general_settings_preserving_quota_sync(&app, &original, incoming).unwrap();
    assert!(!saved.autostart_enabled);
    assert!(saved.start_minimized);
    assert!(!load_settings_result(&app).unwrap().autostart_enabled);
    fs::remove_dir_all(app.app_data_dir()).unwrap();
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
fn settings_stale_provider_delta_worker() {
    let Ok(root) = std::env::var(SETTINGS_LOCK_WORKER_ROOT) else {
        return;
    };
    let role = std::env::var(SETTINGS_LOCK_WORKER_ROLE).expect("worker role");
    let root = PathBuf::from(root);
    let app = AppContext::for_test(root.clone());
    let previous = load_settings_result(&app).expect("worker previous settings");
    fs::write(root.join(format!("{role}.loaded")), b"loaded").expect("worker loaded");
    wait_for_path(
        &root.join(format!("release-{role}")),
        Duration::from_secs(5),
    );
    let mut incoming = previous.clone();
    if role == "revoker" {
        incoming.quota_codex_local_enabled = false;
        incoming.quota_claude_enabled = false;
        incoming.quota_claude_statusline_enabled = false;
        incoming.quota_claude_codexbar_enabled = false;
        incoming.quota_antigravity_local_enabled = false;
        incoming.quota_antigravity_codexbar_enabled = false;
    } else {
        incoming.desktop_interval_secs = 123;
    }
    save_general_settings_preserving_quota_sync(&app, &previous, incoming)
        .expect("worker delta merge");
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
fn stale_second_process_cannot_restore_revoked_providers() {
    let app = test_app_context("cross-process-provider-delta");
    let original = AppSettings {
        quota_codex_local_enabled: true,
        quota_claude_enabled: true,
        quota_claude_statusline_enabled: true,
        quota_claude_codexbar_enabled: true,
        quota_antigravity_local_enabled: true,
        quota_antigravity_codexbar_enabled: true,
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    };
    save_settings_file(&app, &original).expect("save original settings");
    let executable = std::env::current_exe().expect("current test executable");
    let spawn_worker = |role: &str| {
        Command::new(&executable)
            .args([
                "--exact",
                "settings::tests::settings_stale_provider_delta_worker",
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
    assert!(!merged.quota_claude_codexbar_enabled);
    assert!(!merged.quota_antigravity_local_enabled);
    assert!(!merged.quota_antigravity_codexbar_enabled);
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
    assert!(!parsed.quota_claude_codexbar_enabled);
    assert!(!parsed.quota_antigravity_local_enabled);
    assert!(!parsed.quota_antigravity_codexbar_enabled);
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

    // 通用保存带着陈旧的「未暂停」也不能把暂停改回去；托盘数字的取值则照常合并。
    let previous = AppSettings::default();
    let mut incoming = previous.clone();
    incoming.tray_text_metric = "quota".to_string();
    let merged = save_general_settings_preserving_quota_sync(&app, &previous, incoming)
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
    let previous = load_settings(&app);
    let enabled = update_model_access_enabled(&app, true).expect("enable model access");
    assert!(enabled.model_access_enabled);

    // 通用保存既不能打开它，也不能把已打开的开关改回去。
    let flipped = AppSettings {
        desktop_interval_secs: 123,
        model_access_enabled: true,
        ..previous.clone()
    };
    let disabled = update_model_access_enabled(&app, false).expect("disable model access");
    assert!(!disabled.model_access_enabled);
    let merged = save_general_settings_preserving_quota_sync(&app, &previous, flipped)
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
        quota_claude_codexbar_enabled: true,
        quota_antigravity_local_enabled: true,
        quota_antigravity_codexbar_enabled: true,
        ..Default::default()
    };

    save_settings_file(&app, &settings).expect("save settings");
    let loaded = load_settings(&app);
    assert!(loaded.quota_codex_local_enabled);
    assert!(loaded.quota_claude_statusline_enabled);
    assert!(loaded.quota_claude_codexbar_enabled);
    assert!(loaded.quota_antigravity_local_enabled);
    assert!(loaded.quota_antigravity_codexbar_enabled);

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
fn general_save_cannot_restore_stale_quota_sync_true() {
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

    let mut stale_incoming = authoritative.clone();
    stale_incoming.scan_interval_secs = 123;
    stale_incoming.quota_snapshot_sync_enabled = true;
    stale_incoming.quota_custom_endpoints.clear();
    let persisted =
        save_general_settings_preserving_quota_sync(&app, &authoritative, stale_incoming)
            .expect("save general settings");
    assert_eq!(persisted.scan_interval_secs, 123);
    assert!(!persisted.quota_snapshot_sync_enabled);
    assert_eq!(persisted.quota_custom_endpoints.len(), 1);
    assert!(!load_settings(&app).quota_snapshot_sync_enabled);
    let _ = fs::remove_dir_all(app.app_data_dir());
}

#[test]
fn stale_general_save_cannot_restore_revoked_provider_authorization() {
    let app = test_app_context("provider-delta-merge");
    let original = AppSettings {
        quota_codex_local_enabled: true,
        quota_claude_enabled: true,
        quota_claude_statusline_enabled: true,
        quota_claude_codexbar_enabled: true,
        quota_antigravity_local_enabled: true,
        quota_antigravity_codexbar_enabled: true,
        quota_snapshot_sync_enabled: true,
        ..AppSettings::default()
    };
    save_settings_file(&app, &original).expect("save original settings");

    let revoked = AppSettings {
        quota_codex_local_enabled: false,
        quota_claude_enabled: false,
        quota_claude_statusline_enabled: false,
        quota_claude_codexbar_enabled: false,
        quota_antigravity_local_enabled: false,
        quota_antigravity_codexbar_enabled: false,
        ..original.clone()
    };
    let revoked = save_general_settings_preserving_quota_sync(&app, &original, revoked)
        .expect("revoke providers");
    assert!(!revoked.quota_codex_local_enabled);
    assert!(!revoked.quota_claude_statusline_enabled);
    assert!(!revoked.quota_claude_codexbar_enabled);
    assert!(!revoked.quota_antigravity_local_enabled);
    assert!(!revoked.quota_antigravity_codexbar_enabled);

    let stale_wallpaper_edit = AppSettings {
        desktop_interval_secs: 123,
        ..original.clone()
    };
    let merged = save_general_settings_preserving_quota_sync(&app, &original, stale_wallpaper_edit)
        .expect("merge stale unrelated edit");
    assert_eq!(merged.desktop_interval_secs, 123);
    assert!(!merged.quota_codex_local_enabled);
    assert!(!merged.quota_claude_statusline_enabled);
    assert!(!merged.quota_claude_codexbar_enabled);
    assert!(!merged.quota_antigravity_local_enabled);
    assert!(!merged.quota_antigravity_codexbar_enabled);
    assert!(merged.quota_snapshot_sync_enabled);
    let _ = fs::remove_dir_all(app.app_data_dir());
}

/// quota_sync 判断「Claude 授权是否被撤销」的同一谓词；迁移前后必须一致，
/// 否则升级会被当成撤权，提升同步授权代次并清掉 LKG。
fn claude_authorized(settings: &AppSettings) -> bool {
    settings.quota_claude_statusline_enabled || settings.quota_claude_codexbar_enabled
}

#[test]
fn legacy_claude_toggles_migrate_to_one_equivalent_switch() {
    for (statusline, codexbar) in [(false, false), (true, false), (false, true), (true, true)] {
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
            "quota_claude_codexbar_enabled": codexbar
        });
        let legacy_settings: AppSettings =
            serde_json::from_value(legacy.clone()).expect("parse legacy settings");
        fs::write(
            app.app_data_dir().join(SETTINGS_FILE),
            serde_json::to_vec_pretty(&legacy).expect("serialize legacy settings"),
        )
        .expect("write legacy settings");

        let migrated = load_settings(&app);
        let label = format!("statusline={statusline} codexbar={codexbar}");
        assert_eq!(
            migrated.quota_claude_enabled,
            statusline || codexbar,
            "{label}"
        );
        // 用户显式开过实验来源才保留，迁移不会替任何人打开它。
        assert_eq!(migrated.quota_claude_codexbar_enabled, codexbar, "{label}");
        assert_eq!(
            claude_authorized(&migrated),
            claude_authorized(&legacy_settings),
            "{label}"
        );

        let persisted: serde_json::Value = serde_json::from_slice(
            &fs::read(app.app_data_dir().join(SETTINGS_FILE)).expect("read migrated settings"),
        )
        .expect("parse migrated settings");
        assert_eq!(
            persisted["quota_claude_enabled"],
            statusline || codexbar,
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
fn explicit_claude_switch_wins_over_legacy_fields() {
    let (parsed, migrated) = parse_settings_with_migration(
        r#"{"scan_interval_secs":900,"desktop_interval_secs":60,"lockscreen_interval_secs":300,
                "wallpaper_desktop_enabled":false,"wallpaper_lockscreen_enabled":false,
                "autostart_enabled":false,"start_minimized":false,"wallpaper_use_cloud":false,
                "quota_claude_enabled":false,
                "quota_claude_statusline_enabled":true,"quota_claude_codexbar_enabled":true}"#,
    )
    .expect("parse settings");
    assert!(!migrated);
    let sanitized = parsed.sanitized();
    assert!(!sanitized.quota_claude_enabled);
    assert!(!sanitized.quota_claude_statusline_enabled);
    assert!(!sanitized.quota_claude_codexbar_enabled);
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

    let advanced = AppSettings {
        quota_claude_codexbar_enabled: true,
        ..original.clone()
    };
    let saved = save_general_settings_preserving_quota_sync(&app, &original, advanced)
        .expect("enable advanced source");
    assert!(saved.quota_claude_codexbar_enabled);

    let off = AppSettings {
        quota_claude_enabled: false,
        ..saved.clone()
    };
    let saved = save_general_settings_preserving_quota_sync(&app, &saved, off)
        .expect("disable main switch");
    assert!(!saved.quota_claude_statusline_enabled);
    assert!(!saved.quota_claude_codexbar_enabled);

    // 主开关已关时，单独打开实验来源不生效。
    let stale = AppSettings {
        quota_claude_codexbar_enabled: true,
        ..original.clone()
    };
    let merged = save_general_settings_preserving_quota_sync(&app, &original, stale)
        .expect("stale advanced edit");
    assert!(!merged.quota_claude_enabled);
    assert!(!merged.quota_claude_codexbar_enabled);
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
    assert!(!sanitized.colorblind_palette);
    assert_eq!(sanitized.reduced_motion, "system");
    assert_eq!(sanitized.tray_click_action, "panel");
    assert_eq!(sanitized.preferred_terminal, "auto");
    assert_eq!(sanitized.panel_shortcut, "");
    assert_eq!(sanitized.quota_display_mode, "remaining");
    assert_eq!(sanitized.quota_refresh_policy, "auto");
    assert_eq!(sanitized.display_currency, "USD");
    assert_eq!(sanitized.number_unit_style, "en");
    assert_eq!(sanitized.day_rollover_hour, 0);
    assert!(sanitized.disabled_scan_tools.is_empty());
    assert!(sanitized.known_scan_tools.is_empty());
    assert!(sanitized.scan_auto_enable_new_agents);
    assert_eq!(sanitized.peer_data_dir, None);
    assert!(sanitized.peer_auto_import_enabled);
    assert_eq!(sanitized.gateway_port, 3462);
    assert_eq!(sanitized.gateway_quit_protection, "ask");
    assert!(!sanitized.gateway_paused);
}

#[test]
fn stage_2b_fields_are_sanitized_to_bounds() {
    let settings = AppSettings {
        reduced_motion: "unknown".to_string(),
        tray_click_action: "invalid".to_string(),
        preferred_terminal: "unknown-term".to_string(),
        panel_shortcut: "  Ctrl+Shift+T\n ".to_string(),
        quota_display_mode: "bogus".to_string(),
        quota_refresh_policy: "bogus".to_string(),
        display_currency: "EUR".to_string(),
        number_unit_style: "jp".to_string(),
        day_rollover_hour: 23,
        disabled_scan_tools: vec![
            "  Claude  ".to_string(),
            "claude".to_string(),
            "".to_string(),
        ],
        known_scan_tools: (0..80).map(|idx| format!(" Tool-{idx} ")).collect(),
        peer_data_dir: Some("   ".to_string()),
        gateway_port: 80,
        gateway_quit_protection: "invalid".to_string(),
        ..AppSettings::default()
    }
    .sanitized();

    assert_eq!(settings.reduced_motion, "system");
    assert_eq!(settings.tray_click_action, "panel");
    assert_eq!(settings.preferred_terminal, "auto");
    // 首尾空白与换行由 trim 去掉；只有**内嵌**控制字符才算非法（见下一条用例）。
    assert_eq!(settings.panel_shortcut, "Ctrl+Shift+T");
    assert_eq!(settings.quota_display_mode, "remaining");
    assert_eq!(settings.quota_refresh_policy, "auto");
    assert_eq!(settings.display_currency, "USD");
    assert_eq!(settings.number_unit_style, "en");
    assert_eq!(settings.day_rollover_hour, 6);
    assert_eq!(settings.disabled_scan_tools, vec!["claude".to_string()]);
    assert_eq!(settings.known_scan_tools.len(), 64);
    assert_eq!(settings.known_scan_tools[0], "tool-0");
    assert_eq!(settings.peer_data_dir, None);
    assert_eq!(settings.gateway_port, 3462);
    assert_eq!(settings.gateway_quit_protection, "ask");
}

#[test]
fn panel_shortcut_rejects_embedded_control_characters_and_overlong_values() {
    let with_control = AppSettings {
        panel_shortcut: "Ctrl+\u{7}Shift+T".to_string(),
        ..AppSettings::default()
    }
    .sanitized();
    assert_eq!(with_control.panel_shortcut, "");

    let too_long = AppSettings {
        panel_shortcut: "Ctrl+".to_string() + &"A".repeat(PANEL_SHORTCUT_MAX_BYTES),
        ..AppSettings::default()
    }
    .sanitized();
    assert_eq!(too_long.panel_shortcut, "");

    let non_ascii = AppSettings {
        panel_shortcut: "Ctrl+全角".to_string(),
        ..AppSettings::default()
    }
    .sanitized();
    assert_eq!(non_ascii.panel_shortcut, "");
}

#[test]
fn defaults_and_accepted_values_match_the_shared_fixture() {
    let golden: serde_json::Value = serde_json::from_str(include_str!(
        "../../fixtures/settings-defaults-v1/defaults.json"
    ))
    .unwrap();
    let backend_only = golden["backendOnly"].as_array().unwrap();
    let mut defaults = serde_json::to_value(AppSettings::default()).unwrap();
    // 旧桥接程序的名字只取自已落盘的字段名，不在测试里再写一遍。
    let bridge = defaults
        .as_object()
        .unwrap()
        .keys()
        .filter(|key| *key != "quota_antigravity_local_enabled")
        .find_map(|key| {
            key.strip_prefix("quota_antigravity_")?
                .strip_suffix("_enabled")
                .map(str::to_string)
        })
        .unwrap();
    let fields = defaults.as_object_mut().unwrap();
    for key in backend_only {
        assert!(fields.remove(key.as_str().unwrap()).is_some(), "{key}");
    }
    let expected: serde_json::Map<String, serde_json::Value> = golden["defaults"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(key, value)| (key.replace("{bridge}", &bridge), value.clone()))
        .collect();
    assert_eq!(defaults, serde_json::Value::Object(expected));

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
