//! `cloud_session::cloud_config_security_tests` 的测试。

use std::fs;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::cloud_session::account::{
    finish_sign_up_response, get_cloud_config_impl, merge_supabase_sign_out_result,
    persist_cloud_config_change, public_cloud_config_value, save_cloud_config_impl,
    supabase_local_logout_url,
};
use crate::cloud_session::coordinator::{
    fail_closed_cloud_session_after_load_error, AuthChangeClaim, CloudSessionCoordinator,
    CACHED_KEYRING_READ_FAILURE, SESSION_OPERATION_SUPERSEDED, SIGN_OUT_ALREADY_IN_PROGRESS,
};
use crate::cloud_session::gate::{
    cloud_session_gate_now, load_cloud_session_gate, load_cloud_session_gate_state,
    save_cloud_session_gate, save_cloud_session_gate_state, with_cloud_session_gate_lock,
    CloudSessionGateState, CLOUD_SESSION_GATE_LEASE_MILLIS, CLOUD_SESSION_KEYRING_FAILURE_FILE,
};
use crate::cloud_session::http::{
    cloud_http_retry_backoff, CloudSendErrorKind, CLOUD_HTTP_RETRY_BASE_MILLIS,
};
use crate::cloud_session::model::{CloudConfig, CloudSession};
use crate::cloud_session::session_keyring::decode_and_migrate_keyring_session;
use crate::cloud_session::store::{
    default_cloud_config, is_forbidden_supabase_service_role_key,
    load_cloud_config_file_with_forbidden_clear, load_cloud_config_file_with_keyring_ops,
    load_cloud_config_file_with_keyring_ops_at_generation,
    load_cloud_config_file_with_keyring_ops_mode, save_cloud_config_file, CLOUD_CONFIG_FILE,
};
use crate::cloud_stats::cloud_cache_identity;
use crate::settings;

static COUNTER: AtomicUsize = AtomicUsize::new(0);

fn test_app() -> (AppContext, std::path::PathBuf) {
    let root = std::env::temp_dir().join(format!(
        "tokenledger-cloud-key-security-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = fs::remove_dir_all(&root);
    (AppContext::for_test(root.clone()), root)
}

fn keyring_session_fixture() -> CloudSession {
    CloudSession {
        access_token: "fixture-access".to_string(),
        refresh_token: "fixture-refresh".to_string(),
        user_id: "fixture-user".to_string(),
        email: "fixture@example.invalid".to_string(),
        expires_at: 9_999_999_999,
    }
}

#[test]
fn windows_keyring_current_utf16_session_loads_without_rewrite() {
    let expected = keyring_session_fixture();
    let json = serde_json::to_string(&expected).expect("serialize session fixture");
    let secret = json
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect::<Vec<_>>();
    let writes = AtomicUsize::new(0);
    let loaded = decode_and_migrate_keyring_session(&secret, true, &mut |_| {
        writes.fetch_add(1, Ordering::SeqCst);
        Ok(())
    })
    .expect("decode current Windows password encoding");

    assert_eq!(loaded.user_id, expected.user_id);
    assert_eq!(loaded.refresh_token, expected.refresh_token);
    assert_eq!(writes.load(Ordering::SeqCst), 0);
}

#[test]
fn windows_keyring_legacy_utf8_session_is_validated_and_rewritten_once() {
    let expected = keyring_session_fixture();
    let secret = serde_json::to_vec(&expected).expect("serialize legacy session fixture");
    let writes = AtomicUsize::new(0);
    let mut migrated_user = String::new();
    let loaded = decode_and_migrate_keyring_session(&secret, true, &mut |session| {
        writes.fetch_add(1, Ordering::SeqCst);
        migrated_user = session.user_id.clone();
        Ok(())
    })
    .expect("migrate legacy Windows UTF-8 credential");

    assert_eq!(loaded.access_token, expected.access_token);
    assert_eq!(migrated_user, expected.user_id);
    assert_eq!(writes.load(Ordering::SeqCst), 1);
}

#[test]
fn non_windows_utf8_session_remains_native_and_is_not_rewritten() {
    let expected = keyring_session_fixture();
    let secret = serde_json::to_vec(&expected).expect("serialize session fixture");
    let writes = AtomicUsize::new(0);
    let loaded = decode_and_migrate_keyring_session(&secret, false, &mut |_| {
        writes.fetch_add(1, Ordering::SeqCst);
        Ok(())
    })
    .expect("decode non-Windows native credential");

    assert_eq!(loaded.email, expected.email);
    assert_eq!(writes.load(Ordering::SeqCst), 0);
}

#[test]
fn keyring_migration_failure_and_invalid_secrets_fail_closed_without_token_leaks() {
    let expected = keyring_session_fixture();
    let secret = serde_json::to_vec(&expected).expect("serialize legacy session fixture");
    let migration_error = decode_and_migrate_keyring_session(&secret, true, &mut |_| {
        Err("injected keyring migration failure".to_string())
    })
    .expect_err("failed migration must not return the legacy session");
    assert_eq!(migration_error, "injected keyring migration failure");

    let invalid_error = decode_and_migrate_keyring_session(
            br#"{"access_token":"must-not-leak","refresh_token":"","user_id":"u","email":"","expires_at":1}"#,
            true,
            &mut |_| panic!("invalid session must not be rewritten"),
        )
        .expect_err("invalid session fields must fail closed");
    assert_eq!(
        invalid_error,
        "stored Supabase session is invalid: credential encoding or JSON shape is unsupported."
    );
    assert!(!invalid_error.contains("must-not-leak"));
}

fn service_role_jwt() -> &'static str {
    "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature"
}

#[test]
fn detector_rejects_service_role_but_accepts_publishable_and_legacy_anon() {
    assert!(is_forbidden_supabase_service_role_key("sb_secret_example"));
    assert!(is_forbidden_supabase_service_role_key(service_role_jwt()));
    assert!(!is_forbidden_supabase_service_role_key(
        "sb_publishable_example"
    ));
    assert!(!is_forbidden_supabase_service_role_key(
        "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.signature"
    ));
}

#[test]
fn save_rejects_service_role_before_any_file_write() {
    let (app, root) = test_app();
    let error = save_cloud_config_impl(
        &app,
        CloudConfig {
            supabase_url: "https://example.supabase.co".to_string(),
            supabase_key: "sb_secret_never-persist".to_string(),
            session: None,
        },
    )
    .expect_err("service role must fail closed");
    assert!(error.contains("Service-role"));
    assert!(!root.join(CLOUD_CONFIG_FILE).exists());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn loaded_secret_is_scrubbed_on_disk_before_public_ipc_projection() {
    let (app, root) = test_app();
    let secret = service_role_jwt();
    fs::write(
        root.join(CLOUD_CONFIG_FILE),
        serde_json::to_vec(&json!({
            "supabase_url": "https://example.supabase.co",
            "supabase_key": secret,
            "session": {
                "access_token": "access-never-rendered",
                "refresh_token": "refresh-never-rendered",
                "user_id": "user",
                "email": "user@example.invalid",
                "expires_at": 1,
            }
        }))
        .expect("malicious fixture"),
    )
    .expect("write malicious config");
    let mut cleared = false;
    let scrubbed = load_cloud_config_file_with_forbidden_clear(&app, &mut || {
        cleared = true;
        Ok(())
    })
    .expect("forbidden config must be scrubbed");
    assert!(cleared);
    assert!(scrubbed.supabase_key.is_empty());
    assert!(scrubbed.session.is_none());
    let persisted = fs::read_to_string(root.join(CLOUD_CONFIG_FILE)).expect("scrubbed file");
    assert!(!persisted.contains(secret));
    assert!(!persisted.contains("access-never-rendered"));
    let ipc = public_cloud_config_value(&scrubbed);
    let encoded = serde_json::to_string(&ipc).expect("public config");
    assert!(!encoded.contains(secret));
    assert!(!encoded.contains("access-never-rendered"));
    assert!(!encoded.contains("refresh-never-rendered"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn save_propagates_corrupt_existing_config_instead_of_overwriting_it() {
    let (app, root) = test_app();
    fs::write(root.join(CLOUD_CONFIG_FILE), b"{not-json").expect("corrupt config");
    let error = save_cloud_config_impl(
        &app,
        CloudConfig {
            supabase_url: "https://new.supabase.co".to_string(),
            supabase_key: "sb_publishable_new".to_string(),
            session: None,
        },
    )
    .expect_err("corrupt identity must not become default");
    assert!(!error.is_empty());
    assert_eq!(
        fs::read(root.join(CLOUD_CONFIG_FILE)).unwrap(),
        b"{not-json"
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn identity_change_stops_quota_and_propagates_keyring_clear_failure() {
    let (app, root) = test_app();
    let mut settings = settings::load_settings(&app);
    settings.quota_snapshot_sync_enabled = true;
    settings::save_settings_file(&app, &settings).expect("enable fixture sync");
    let error = persist_cloud_config_change(
        &app,
        CloudConfig {
            supabase_url: "https://old.supabase.co".to_string(),
            supabase_key: "sb_publishable_old".to_string(),
            session: None,
        },
        CloudConfig {
            supabase_url: "https://new.supabase.co".to_string(),
            supabase_key: "sb_publishable_new".to_string(),
            session: None,
        },
        &mut || Err("injected keyring clear failure".to_string()),
    )
    .expect_err("identity cleanup failure must propagate");
    assert_eq!(error, "injected keyring clear failure");
    assert!(!settings::load_settings(&app).quota_snapshot_sync_enabled);
    assert!(!root.join(CLOUD_CONFIG_FILE).exists());
    assert!(matches!(
        load_cloud_session_gate_state(&app).expect("failed transition stays durable"),
        CloudSessionGateState::Blocked { .. }
    ));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn keyring_read_failure_is_cached_until_explicit_status_retry() {
    let (app, root) = test_app();
    let coordinator = CloudSessionCoordinator::default();
    let reads = AtomicUsize::new(0);
    let mut load = || {
        let attempt = reads.fetch_add(1, Ordering::SeqCst);
        Err(if attempt == 0 {
            "injected keyring read failure"
        } else {
            "injected explicit retry failure"
        }
        .to_string())
    };
    let error = load_cloud_config_file_with_keyring_ops(
        &app,
        &coordinator,
        &mut load,
        &mut |_| panic!("save must not run"),
        &mut || panic!("clear must not run"),
    )
    .expect_err("secure storage failure must fail closed");
    assert_eq!(error, "injected keyring read failure");
    assert!(!settings::load_settings(&app).quota_snapshot_sync_enabled);

    let repeated = load_cloud_config_file_with_keyring_ops(
        &app,
        &coordinator,
        &mut load,
        &mut |_| panic!("save must not run after cached failure"),
        &mut || panic!("clear must not run after cached failure"),
    )
    .expect_err("same account epoch must reuse the safe failure");
    assert_eq!(repeated, "injected keyring read failure");
    assert_eq!(reads.load(Ordering::SeqCst), 1);

    let retried = load_cloud_config_file_with_keyring_ops_mode(
        &app,
        &coordinator,
        &mut load,
        &mut |_| panic!("save must not run after explicit retry"),
        &mut || panic!("clear must not run after explicit retry"),
        false,
        true,
    )
    .expect_err("explicit status retry should perform one new secure read");
    assert_eq!(retried, "injected explicit retry failure");
    assert_eq!(reads.load(Ordering::SeqCst), 2);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn superseded_config_load_preserves_new_auth_and_quota_state() {
    for config_kind in ["missing", "public", "legacy-session"] {
        let (app, root) = test_app();
        let coordinator = CloudSessionCoordinator::default();
        let public_config = CloudConfig {
            supabase_url: "https://fixture.supabase.co".to_string(),
            supabase_key: "fixture-public-key".to_string(),
            session: None,
        };
        if config_kind == "legacy-session" {
            fs::write(
                root.join(CLOUD_CONFIG_FILE),
                serde_json::to_vec(&json!({
                    "supabase_url": public_config.supabase_url,
                    "supabase_key": public_config.supabase_key,
                    "session": keyring_session_fixture(),
                }))
                .expect("legacy config bytes"),
            )
            .expect("legacy config fixture");
        } else if config_kind == "public" {
            save_cloud_config_file(&app, &public_config).expect("public config fixture");
        }
        settings::update_quota_snapshot_sync_enabled(&app, true).expect("enable sync fixture");
        let settings_before = fs::read(root.join("app_settings.json")).expect("settings bytes");
        let stop_path = root.join("quota_local_stop_v1.json");
        let stop_before = fs::read(&stop_path).ok();
        let config_before = fs::read(root.join(CLOUD_CONFIG_FILE)).ok();

        // Status/config request S captured G but has not acquired commit.
        // Explicit auth B wins that lock and captures G+1 before S resumes.
        let old_generation = coordinator.current();
        let auth = coordinator.begin_auth_change(&app).expect("new auth B");
        let error = load_cloud_config_file_with_keyring_ops_at_generation(
            &app,
            &coordinator,
            &mut || panic!("superseded loader must not read keyring"),
            &mut |_| panic!("superseded loader must not migrate keyring"),
            &mut || panic!("superseded loader must not clear keyring"),
            false,
            false,
            old_generation,
        )
        .expect_err("old loader is superseded");
        assert_eq!(error, SESSION_OPERATION_SUPERSEDED);
        assert_eq!(coordinator.current(), auth.generation);
        assert!(settings::load_settings(&app).quota_snapshot_sync_enabled);
        assert_eq!(
            fs::read(root.join("app_settings.json")).unwrap(),
            settings_before
        );
        assert_eq!(fs::read(&stop_path).ok(), stop_before);
        assert_eq!(fs::read(root.join(CLOUD_CONFIG_FILE)).ok(), config_before);

        let secure_session = Mutex::new(None);
        let session = keyring_session_fixture();
        coordinator
            .commit_new_session_with_keyring_ops(
                &app,
                auth,
                || Ok(()),
                || {
                    *secure_session.lock().expect("fake keyring") = Some(session.clone());
                    Ok(())
                },
            )
            .expect("old loader cannot cancel B keyring commit");
        assert_eq!(
            secure_session
                .lock()
                .expect("fake keyring")
                .as_ref()
                .map(|session| session.user_id.as_str()),
            Some(session.user_id.as_str())
        );
        assert!(settings::load_settings(&app).quota_snapshot_sync_enabled);
        assert_eq!(fs::read(&stop_path).ok(), stop_before);
        let _ = fs::remove_dir_all(root);
    }
}

#[test]
fn current_config_load_secure_storage_failure_still_fails_closed() {
    for config_kind in ["missing", "public", "legacy-session"] {
        let (app, root) = test_app();
        let coordinator = CloudSessionCoordinator::default();
        if config_kind != "missing" {
            fs::write(
                root.join(CLOUD_CONFIG_FILE),
                serde_json::to_vec(&json!({
                    "supabase_url": "https://fixture.supabase.co",
                    "supabase_key": "fixture-public-key",
                    "session": if config_kind == "legacy-session" {
                        serde_json::to_value(keyring_session_fixture()).unwrap()
                    } else {
                        Value::Null
                    },
                }))
                .expect("config bytes"),
            )
            .expect("config fixture");
        }
        settings::update_quota_snapshot_sync_enabled(&app, true).expect("enable sync fixture");
        let generation_before = coordinator.current();
        let error = load_cloud_config_file_with_keyring_ops(
            &app,
            &coordinator,
            &mut || Err("injected current keyring denial".to_string()),
            &mut |_| panic!("failed read must not migrate keyring"),
            &mut || panic!("failed read must not clear keyring"),
        )
        .expect_err("current secure-storage failure");
        assert_eq!(error, "injected current keyring denial");
        assert!(coordinator.current() > generation_before);
        assert!(
            !settings::load_settings_result(&app)
                .expect("persisted settings remain readable after stop")
                .quota_snapshot_sync_enabled
        );
        assert!(!root.join("quota_sync_binding_v2.json").exists());
        assert!(!root.join("quota_remote_cache_v2.json").exists());
        let stopped: Value = serde_json::from_slice(
            &fs::read(root.join("quota_local_stop_v1.json")).expect("durable quota stop"),
        )
        .expect("quota stop bytes");
        // The stop sentinel is cleared only after disabled settings and
        // absence of the binding have been verified durably.
        assert_eq!(stopped["schemaVersion"], 1);
        assert_eq!(stopped["active"], false);
        let _ = fs::remove_dir_all(root);
    }
}

#[test]
fn delayed_real_load_error_cannot_fail_closed_a_new_auth_generation() {
    let (app, root) = test_app();
    let coordinator = CloudSessionCoordinator::default();
    settings::update_quota_snapshot_sync_enabled(&app, true).expect("enable sync fixture");
    let old_generation = coordinator.current();
    let auth = coordinator.begin_auth_change(&app).expect("new auth B");
    fail_closed_cloud_session_after_load_error(
        &app,
        &coordinator,
        old_generation,
        "injected earlier keyring denial",
    );
    assert_eq!(coordinator.current(), auth.generation);
    assert!(settings::load_settings(&app).quota_snapshot_sync_enabled);
    assert!(!root.join("quota_local_stop_v1.json").exists());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn durable_keyring_failure_blocks_a_new_coordinator_until_explicit_retry() {
    let (app, root) = test_app();
    let first_coordinator = CloudSessionCoordinator::default();
    let first_error = load_cloud_config_file_with_keyring_ops(
        &app,
        &first_coordinator,
        &mut || Err("injected first process keyring failure".to_string()),
        &mut |_| panic!("save must not run"),
        &mut || panic!("clear must not run"),
    )
    .expect_err("first keyring read must fail closed");
    assert_eq!(first_error, "injected first process keyring failure");
    assert!(root.join(CLOUD_SESSION_KEYRING_FAILURE_FILE).exists());

    let second_coordinator = CloudSessionCoordinator::default();
    let repeated = load_cloud_config_file_with_keyring_ops(
        &app,
        &second_coordinator,
        &mut || panic!("a new coordinator must honor the durable failure"),
        &mut |_| panic!("save must not run after durable failure"),
        &mut || panic!("clear must not run after durable failure"),
    )
    .expect_err("a new coordinator must not prompt again");
    assert_eq!(repeated, CACHED_KEYRING_READ_FAILURE);

    let recovered = load_cloud_config_file_with_keyring_ops_mode(
        &app,
        &second_coordinator,
        &mut || Ok(None),
        &mut |_| panic!("save must not run during recovery"),
        &mut || panic!("clear must not run during recovery"),
        false,
        true,
    )
    .expect("explicit retry should clear the durable failure");
    assert!(recovered.session.is_none());
    assert!(!root.join(CLOUD_SESSION_KEYRING_FAILURE_FILE).exists());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn ready_epoch_session_cache_avoids_repeated_keyring_reads() {
    let (app, root) = test_app();
    let coordinator = CloudSessionCoordinator::default();
    let reads = AtomicUsize::new(0);
    let expected = CloudSession {
        access_token: "access".to_string(),
        refresh_token: "refresh".to_string(),
        user_id: "user".to_string(),
        email: "user@example.invalid".to_string(),
        expires_at: 9_999_999_999,
    };
    let mut load = || {
        reads.fetch_add(1, Ordering::SeqCst);
        Ok(Some(expected.clone()))
    };
    let mut save = |_: &CloudSession| panic!("cache test must not save keyring");
    let mut clear = || panic!("cache test must not clear keyring");

    let first = load_cloud_config_file_with_keyring_ops(
        &app,
        &coordinator,
        &mut load,
        &mut save,
        &mut clear,
    )
    .expect("first secure load");
    let second = load_cloud_config_file_with_keyring_ops(
        &app,
        &coordinator,
        &mut load,
        &mut save,
        &mut clear,
    )
    .expect("same epoch cache hit");
    assert_eq!(
        first
            .session
            .as_ref()
            .map(|session| session.user_id.as_str()),
        Some(expected.user_id.as_str())
    );
    assert_eq!(
        second
            .session
            .as_ref()
            .map(|session| session.access_token.as_str()),
        Some(expected.access_token.as_str())
    );
    assert_eq!(reads.load(Ordering::SeqCst), 1);

    save_cloud_session_gate_state(&app, CloudSessionGateState::Ready { epoch: 1 })
        .expect("advance durable account epoch");
    let third = load_cloud_config_file_with_keyring_ops(
        &app,
        &coordinator,
        &mut load,
        &mut save,
        &mut clear,
    )
    .expect("new epoch secure reload");
    assert_eq!(
        third
            .session
            .as_ref()
            .map(|session| session.refresh_token.as_str()),
        Some(expected.refresh_token.as_str())
    );
    assert_eq!(reads.load(Ordering::SeqCst), 2);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn blocked_session_gate_hides_keyring_state_from_normal_loads() {
    let (app, root) = test_app();
    save_cloud_session_gate(&app, true).expect("block session gate");
    let coordinator = CloudSessionCoordinator::default();
    let config = load_cloud_config_file_with_keyring_ops(
        &app,
        &coordinator,
        &mut || panic!("blocked normal load must not read keyring"),
        &mut |_| panic!("blocked normal load must not save keyring"),
        &mut || Ok(()),
    )
    .expect("blocked config projection");
    assert!(config.session.is_none());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn explicit_sign_out_clears_keyring_even_when_config_is_corrupt() {
    let (app, root) = test_app();
    fs::write(root.join(CLOUD_CONFIG_FILE), b"{not-json").expect("corrupt config");
    save_cloud_session_gate(&app, true).expect("block session gate");
    let coordinator = CloudSessionCoordinator::default();
    let attempt = coordinator
        .begin_sign_out(&app)
        .expect("claim explicit sign-out");
    let mut cleared = false;
    coordinator
        .complete_sign_out_with_clear(&app, attempt, || {
            cleared = true;
            Ok(())
        })
        .expect("local sign-out cleanup");
    coordinator
        .finish_sign_out_attempt(attempt, true)
        .expect("finish explicit sign-out");
    assert!(cleared);
    assert!(!load_cloud_session_gate(&app).expect("ready gate"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn general_settings_save_preserves_the_locked_quota_sync_value() {
    let (app, root) = test_app();
    let latest = settings::AppSettings {
        quota_snapshot_sync_enabled: true,
        ..Default::default()
    };
    settings::update_quota_snapshot_sync_enabled(&app, true)
        .expect("persist authoritative quota sync fixture");
    let state = Arc::new(Mutex::new(latest));
    let changes = settings::SettingsChanges::from_iter([("start_minimized".into(), true.into())]);
    let (_, saved) = settings::persist_general_settings_change(&app, &state, changes)
        .expect("save general settings");
    assert!(saved.quota_snapshot_sync_enabled);
    assert!(settings::load_settings(&app).quota_snapshot_sync_enabled);
    assert!(
        state
            .lock()
            .expect("settings state")
            .quota_snapshot_sync_enabled
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn cloud_cache_identity_isolated_by_origin_and_user() {
    let first = cloud_cache_identity("https://project.supabase.co", "user-a");
    let second = cloud_cache_identity("https://project.supabase.co", "user-b");
    let third = cloud_cache_identity("https://other.supabase.co", "user-a");
    assert_ne!(first, second);
    assert_ne!(first, third);
    assert!(!first.contains("user-a"));
    assert!(!first.contains("supabase"));
}

#[test]
fn keyring_read_failure_scrubs_a_legacy_plaintext_session_first() {
    let (app, root) = test_app();
    fs::write(
        root.join(CLOUD_CONFIG_FILE),
        serde_json::to_vec(&json!({
            "supabase_url": "https://example.supabase.co",
            "supabase_key": "sb_publishable_example",
            "session": {
                "access_token": "legacy-access",
                "refresh_token": "legacy-refresh",
                "user_id": "legacy-user",
                "email": "legacy@example.invalid",
                "expires_at": 42,
            }
        }))
        .expect("legacy fixture"),
    )
    .expect("write legacy fixture");
    let coordinator = CloudSessionCoordinator::default();
    let error = load_cloud_config_file_with_keyring_ops(
        &app,
        &coordinator,
        &mut || Err("injected keyring read failure".to_string()),
        &mut |_| panic!("save must not run"),
        &mut || Ok(()),
    )
    .expect_err("secure storage failure must fail closed");
    assert_eq!(error, "injected keyring read failure");
    let persisted: Value =
        serde_json::from_slice(&fs::read(root.join(CLOUD_CONFIG_FILE)).expect("scrubbed config"))
            .expect("valid scrubbed config");
    assert!(persisted.get("session").is_none());
    assert!(!persisted.to_string().contains("legacy-access"));
    assert!(!persisted.to_string().contains("legacy-refresh"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn legacy_plaintext_session_is_not_returned_when_keyring_migration_fails() {
    let (app, root) = test_app();
    fs::write(
        root.join(CLOUD_CONFIG_FILE),
        serde_json::to_vec(&json!({
            "supabase_url": "https://example.supabase.co",
            "supabase_key": "sb_publishable_example",
            "session": {
                "access_token": "legacy-access",
                "refresh_token": "legacy-refresh",
                "user_id": "legacy-user",
                "email": "legacy@example.invalid",
                "expires_at": 42,
            }
        }))
        .expect("legacy fixture"),
    )
    .expect("write legacy fixture");
    let coordinator = CloudSessionCoordinator::default();
    let mut save_attempted = false;
    let error = load_cloud_config_file_with_keyring_ops(
        &app,
        &coordinator,
        &mut || Ok(None),
        &mut |_| {
            save_attempted = true;
            Err("injected keyring write failure".to_string())
        },
        &mut || Ok(()),
    )
    .expect_err("plaintext session must never be used as fallback auth");
    assert!(save_attempted);
    assert_eq!(error, "injected keyring write failure");
    let persisted: Value =
        serde_json::from_slice(&fs::read(root.join(CLOUD_CONFIG_FILE)).expect("scrubbed config"))
            .expect("valid scrubbed config");
    assert!(persisted.get("session").is_none());
    assert!(!persisted.to_string().contains("legacy-access"));
    assert!(!persisted.to_string().contains("legacy-refresh"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn public_cloud_config_projection_ignores_legacy_session_without_keyring_access() {
    let (app, root) = test_app();
    fs::write(
        root.join(CLOUD_CONFIG_FILE),
        serde_json::to_vec(&json!({
            "supabase_url": "https://example.supabase.co/",
            "supabase_key": "sb_publishable_fixture",
            "session": {
                "access_token": "legacy-access-never-read",
                "refresh_token": "legacy-refresh-never-read",
                "user_id": "fixture-user",
                "email": "fixture@example.invalid",
                "expires_at": 42,
            }
        }))
        .expect("public config fixture"),
    )
    .expect("write public config fixture");

    let public = get_cloud_config_impl(&app).expect("public config must not need keyring");
    assert_eq!(public["supabase_url"], "https://example.supabase.co");
    assert_eq!(public["supabase_key"], "sb_publishable_fixture");
    assert!(!public.to_string().contains("legacy-access-never-read"));
    assert!(!public.to_string().contains("fixture@example.invalid"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn public_cloud_config_projection_fail_closes_service_role_key_without_keyring_access() {
    let (app, root) = test_app();
    fs::write(
        root.join(CLOUD_CONFIG_FILE),
        serde_json::to_vec(&json!({
            "supabase_url": "https://example.supabase.co",
            "supabase_key": service_role_jwt()
        }))
        .expect("service-role public config fixture"),
    )
    .expect("write service-role public config fixture");

    let public = get_cloud_config_impl(&app).expect("service-role projection must fail closed");
    assert_eq!(public["supabase_url"], "https://example.supabase.co");
    assert_eq!(public["supabase_key"], "");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn retired_project_migration_propagates_cleanup_failure_and_stops_quota() {
    let (app, root) = test_app();
    fs::write(
        root.join(CLOUD_CONFIG_FILE),
        serde_json::to_vec(&json!({
            "supabase_url": "https://legacyretiredprojectref.supabase.co",
            "supabase_key": "sb_publishable_legacy"
        }))
        .expect("retired project fixture"),
    )
    .expect("write retired project fixture");
    let mut settings = settings::load_settings(&app);
    settings.quota_snapshot_sync_enabled = true;
    settings::save_settings_file(&app, &settings).expect("enable fixture sync");
    let coordinator = CloudSessionCoordinator::default();
    let error = load_cloud_config_file_with_keyring_ops(
        &app,
        &coordinator,
        &mut || Ok(None),
        &mut |_| Ok(()),
        &mut || Err("injected retired-project clear failure".to_string()),
    )
    .expect_err("retired project cleanup must not report success");
    assert_eq!(error, "injected retired-project clear failure");
    assert!(!settings::load_settings(&app).quota_snapshot_sync_enabled);
    let persisted = fs::read_to_string(root.join(CLOUD_CONFIG_FILE)).expect("old config");
    assert!(persisted.contains("legacyretiredprojectref"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn invalidation_prevents_a_late_refresh_commit() {
    let coordinator = CloudSessionCoordinator::default();
    let refresh_generation = coordinator.current();
    coordinator
        .invalidate(|| Ok(()))
        .expect("sign-out invalidation");
    let mut committed = false;
    let error = coordinator
        .replace_if_current(refresh_generation, || {
            committed = true;
            Ok(())
        })
        .expect_err("late refresh must be superseded");
    assert_eq!(error, SESSION_OPERATION_SUPERSEDED);
    assert!(!committed);
}

#[test]
fn sign_out_entry_invalidation_prevents_a_late_refresh_commit() {
    let coordinator = CloudSessionCoordinator::default();
    let refresh_generation = coordinator.current();
    coordinator.invalidate_claims();
    let mut committed = false;
    let error = coordinator
        .replace_if_current(refresh_generation, || {
            committed = true;
            Ok(())
        })
        .expect_err("sign-out entry must supersede a late refresh");
    assert_eq!(error, SESSION_OPERATION_SUPERSEDED);
    assert!(!committed);
}

#[test]
fn remote_logout_finishes_before_the_cross_process_gate_reopens() {
    let source = include_str!("../../account_sign_out.rs");
    let orchestration = source
        .split_once("prepare_for_sign_out_with_config(")
        .expect("sign-out quota cleanup call")
        .1;
    let remote_logout = orchestration
        .find("best_effort_remote_logout(captured_config.as_ref()).await")
        .expect("bounded remote logout call");
    let ready_transition = orchestration
        .find("session_coordinator.complete_sign_out(app, sign_out_attempt)")
        .expect("local clear and ready transition");
    assert!(
        remote_logout < ready_transition,
        "the captured-session logout must finish while the durable gate is still blocked"
    );
}

#[test]
fn remote_logout_is_scoped_to_the_captured_session() {
    let url =
        supabase_local_logout_url("https://example.supabase.co/").expect("valid local logout URL");
    assert_eq!(url.path(), "/auth/v1/logout");
    assert_eq!(url.query(), Some("scope=local"));
}

#[test]
fn sign_out_gate_failure_propagates_without_starting_cleanup() {
    let coordinator = CloudSessionCoordinator::default();
    let cleanup_calls = AtomicUsize::new(0);
    let error = coordinator
        .begin_sign_out_with_gate(|_| Err("injected durable gate failure".to_string()))
        .expect_err("missing crash tombstone must reject sign-out entry");
    assert_eq!(error, "injected durable gate failure");
    assert!(!coordinator.sign_out_in_progress.load(Ordering::SeqCst));
    assert_eq!(coordinator.sign_out_attempt.load(Ordering::SeqCst), 0);
    assert!(coordinator.session_blocked.load(Ordering::SeqCst));
    assert_eq!(cleanup_calls.load(Ordering::SeqCst), 0);

    let retry = coordinator
        .begin_sign_out_with_gate(|_| {
            cleanup_calls.fetch_add(1, Ordering::SeqCst);
            Ok(())
        })
        .expect("a deliberate retry can claim the released flight");
    assert_eq!(cleanup_calls.load(Ordering::SeqCst), 1);
    coordinator
        .finish_sign_out_attempt(retry, false)
        .expect("finish retry fixture");
}

#[test]
fn concurrent_sign_out_entries_are_process_single_flight() {
    let coordinator = CloudSessionCoordinator::default();
    let start = std::sync::Barrier::new(2);
    let gate_writes = AtomicUsize::new(0);
    let attempts = Mutex::new(Vec::new());
    let failures = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..2 {
            scope.spawn(|| {
                start.wait();
                match coordinator.begin_sign_out_with_gate(|_| {
                    gate_writes.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                }) {
                    Ok(attempt) => attempts.lock().expect("attempts").push(attempt),
                    Err(error) => {
                        assert_eq!(error, SIGN_OUT_ALREADY_IN_PROGRESS);
                        failures.fetch_add(1, Ordering::SeqCst);
                    }
                }
            });
        }
    });
    let attempts = attempts.into_inner().expect("attempts");
    assert_eq!(attempts.len(), 1);
    assert_eq!(failures.load(Ordering::SeqCst), 1);
    assert_eq!(gate_writes.load(Ordering::SeqCst), 1);
    coordinator
        .finish_sign_out_attempt(attempts[0], false)
        .expect("finish winning flight");
}

#[test]
fn stale_sign_out_attempt_cannot_clear_a_new_session_commit() {
    let (app, root) = test_app();
    let coordinator = CloudSessionCoordinator::default();
    let attempt = coordinator.begin_sign_out(&app).expect("begin sign-out");
    coordinator
        .complete_sign_out_with_clear(&app, attempt, || Ok(()))
        .expect("clear old session");
    coordinator
        .finish_sign_out_attempt(attempt, true)
        .expect("finish old sign-out");

    let auth_claim = coordinator.begin_auth_change(&app).expect("new auth claim");
    let mut new_session_present = false;
    coordinator
        .replace_if_current(auth_claim.generation, || {
            new_session_present = true;
            Ok(())
        })
        .expect("commit new session fixture");

    let mut stale_clear_called = false;
    let error = coordinator
        .complete_sign_out_with_clear(&app, attempt, || {
            stale_clear_called = true;
            Ok(())
        })
        .expect_err("old attempt must not clear a newer session");
    assert_eq!(error, SESSION_OPERATION_SUPERSEDED);
    assert!(new_session_present);
    assert!(!stale_clear_called);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn new_auth_attempt_fences_older_keyring_commits_with_or_without_same_config_save() {
    for save_same_config in [false, true] {
        for older_returns_first in [false, true] {
            let (app, root) = test_app();
            let coordinator = CloudSessionCoordinator::default();
            let config = CloudConfig {
                supabase_url: "https://fixture.supabase.co".to_string(),
                supabase_key: "fixture-public-key".to_string(),
                session: None,
            };
            save_cloud_config_file(&app, &config).expect("public config fixture");
            let secure_session = Mutex::new(None::<CloudSession>);
            let reads = AtomicUsize::new(0);
            let mut load_secure = || {
                reads.fetch_add(1, Ordering::SeqCst);
                Ok(secure_session.lock().expect("secure session").clone())
            };
            coordinator
                .load_session_for_ready_epoch(&app, &mut load_secure, false)
                .expect("initial cached empty session");
            let old = coordinator.begin_auth_change(&app).expect("auth A");
            if save_same_config {
                persist_cloud_config_change(&app, config.clone(), config, &mut || {
                    panic!("same config must not clear secure storage")
                })
                .expect("save unchanged config during auth A");
            }
            let current = coordinator.begin_auth_change(&app).expect("auth B");
            assert!(current.generation > old.generation);
            assert_eq!(current.gate_epoch, old.gate_epoch);
            coordinator
                .load_session_for_ready_epoch(&app, &mut load_secure, false)
                .expect("auth entry retains cached session");
            assert_eq!(reads.load(Ordering::SeqCst), 1);

            let stale_mutations = AtomicUsize::new(0);
            let reject_old = || {
                assert_eq!(
                    coordinator
                        .commit_new_session_with_keyring_ops(
                            &app,
                            old,
                            || {
                                stale_mutations.fetch_add(1, Ordering::SeqCst);
                                Ok(())
                            },
                            || {
                                stale_mutations.fetch_add(1, Ordering::SeqCst);
                                Ok(())
                            },
                        )
                        .expect_err("auth A cannot mutate keyring after auth B starts"),
                    SESSION_OPERATION_SUPERSEDED
                );
            };
            if older_returns_first {
                reject_old();
            }
            let expected = keyring_session_fixture();
            coordinator
                .commit_new_session_with_keyring_ops(
                    &app,
                    current,
                    || {
                        *secure_session.lock().expect("secure session") = None;
                        Ok(())
                    },
                    || {
                        *secure_session.lock().expect("secure session") = Some(expected.clone());
                        Ok(())
                    },
                )
                .expect("auth B commits its session");
            if !older_returns_first {
                reject_old();
            }
            assert_eq!(stale_mutations.load(Ordering::SeqCst), 0);
            let loaded = coordinator
                .load_session_for_ready_epoch(&app, &mut load_secure, false)
                .expect("read committed B instead of cached empty session")
                .expect("B session");
            assert_eq!(loaded.user_id, expected.user_id);
            assert_eq!(reads.load(Ordering::SeqCst), 2);
            let _ = fs::remove_dir_all(root);
        }
    }
}

#[test]
fn concurrent_auth_entries_have_one_current_generation() {
    let (app, root) = test_app();
    let coordinator = CloudSessionCoordinator::default();
    let start = std::sync::Barrier::new(2);
    let claims = Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for _ in 0..2 {
            scope.spawn(|| {
                start.wait();
                let claim = coordinator.begin_auth_change(&app).expect("auth entry");
                claims.lock().expect("claims").push(claim);
            });
        }
    });
    let claims = claims.into_inner().expect("claims");
    assert_ne!(claims[0].generation, claims[1].generation);
    assert_eq!(
        claims
            .iter()
            .filter(|claim| coordinator.ensure_auth_claim_current(&app, **claim).is_ok())
            .count(),
        1
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn same_config_save_preserves_inflight_auth_and_cached_session() {
    let (app, root) = test_app();
    let coordinator = CloudSessionCoordinator::default();
    let session = keyring_session_fixture();
    let config = CloudConfig {
        supabase_url: "https://fixture.supabase.co".to_string(),
        supabase_key: "fixture-public-key".to_string(),
        session: Some(session.clone()),
    };
    save_cloud_config_file(&app, &config).expect("public config fixture");
    let reads = AtomicUsize::new(0);
    let mut load_secure = || {
        reads.fetch_add(1, Ordering::SeqCst);
        Ok(Some(session.clone()))
    };
    coordinator
        .load_session_for_ready_epoch(&app, &mut load_secure, false)
        .expect("cache existing session");
    let auth = coordinator.begin_auth_change(&app).expect("auth entry");
    persist_cloud_config_change(&app, config.clone(), config, &mut || {
        panic!("same config must not clear secure storage")
    })
    .expect("save unchanged config");
    coordinator
        .ensure_auth_claim_current(&app, auth)
        .expect("same config does not cancel auth");
    let loaded = coordinator
        .load_session_for_ready_epoch(&app, &mut load_secure, false)
        .expect("cached session migrates to auth generation")
        .expect("existing session retained");
    assert_eq!(loaded.access_token, session.access_token);
    assert_eq!(reads.load(Ordering::SeqCst), 1);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn new_auth_attempt_preserves_keyring_failure_suppression_and_fences_signup_confirmation() {
    let (app, root) = test_app();
    let coordinator = CloudSessionCoordinator::default();
    let reads = AtomicUsize::new(0);
    let mut load_secure = || {
        reads.fetch_add(1, Ordering::SeqCst);
        Err("injected keyring denial".to_string())
    };
    assert!(coordinator
        .load_session_for_ready_epoch(&app, &mut load_secure, false)
        .is_err());
    let old = coordinator.begin_auth_change(&app).expect("auth A");
    let current = coordinator.begin_auth_change(&app).expect("auth B");
    assert_eq!(current.gate_epoch, old.gate_epoch);
    assert!(coordinator
        .load_session_for_ready_epoch(&app, &mut load_secure, false)
        .is_err());
    assert_eq!(reads.load(Ordering::SeqCst), 1);
    assert_eq!(
        finish_sign_up_response(
            &app,
            &coordinator,
            old,
            &json!({ "user": { "id": "fixture-user" } }),
            |_| panic!("obsolete confirmation must not persist a session"),
        )
        .expect_err("auth B also supersedes auth A email confirmation"),
        SESSION_OPERATION_SUPERSEDED
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn another_process_durable_gate_supersedes_an_old_session_lease() {
    let (app_a, root) = test_app();
    let app_b = AppContext::for_test(root.clone());
    save_cloud_session_gate(&app_a, false).expect("ready shared gate");
    let process_a = Box::leak(Box::new(CloudSessionCoordinator::default()));
    let lease = process_a
        .begin_session_use(&app_a)
        .expect("old process lease");
    let process_b = CloudSessionCoordinator::default();
    let attempt = process_b
        .begin_sign_out(&app_b)
        .expect("other process sign-out");

    // Process A's atomics and generation are unchanged; only the shared
    // durable tombstone can invalidate this old request.
    assert!(process_a.ensure_current(lease.generation).is_ok());
    assert_eq!(
        lease
            .ensure_current(&app_a)
            .expect_err("durable gate must win"),
        SESSION_OPERATION_SUPERSEDED
    );
    process_b
        .finish_sign_out_attempt(attempt, false)
        .expect("finish other-process fixture");
    drop(lease);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn cross_process_sign_out_blocks_auth_entry_and_late_auth_commit() {
    let (app_a, root) = test_app();
    let app_b = AppContext::for_test(root.clone());
    save_cloud_session_gate(&app_a, false).expect("ready shared gate");
    let process_a = CloudSessionCoordinator::default();
    let process_b = CloudSessionCoordinator::default();

    // Simulate an auth request that started while the gate was ready. Its
    // network request is deliberately outside the cross-process lock.
    let old_auth_claim = process_b
        .begin_auth_change(&app_b)
        .expect("auth starts before sign-out");
    let sign_out = process_a
        .begin_sign_out(&app_a)
        .expect("process A owns sign-out");
    assert_eq!(
        process_b
            .begin_auth_change(&app_b)
            .expect_err("active sign-out blocks new auth"),
        SESSION_OPERATION_SUPERSEDED
    );

    let keyring_mutations = AtomicUsize::new(0);
    assert_eq!(
        process_b
            .commit_new_session_with_keyring_ops(
                &app_b,
                old_auth_claim,
                || {
                    keyring_mutations.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
                || {
                    keyring_mutations.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
            )
            .expect_err("late auth commit cannot reopen an active sign-out"),
        SESSION_OPERATION_SUPERSEDED
    );
    assert_eq!(keyring_mutations.load(Ordering::SeqCst), 0);

    process_a
        .complete_sign_out_with_clear(&app_a, sign_out, || Ok(()))
        .expect("owner completes sign-out");
    process_a
        .finish_sign_out_attempt(sign_out, true)
        .expect("finish sign-out fixture");
    assert!(!load_cloud_session_gate(&app_a).expect("ready gate"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn project_identity_change_fences_an_older_cross_process_auth_claim() {
    let (app_a, root) = test_app();
    let app_b = AppContext::for_test(root.clone());
    save_cloud_session_gate(&app_a, false).expect("ready shared gate");
    let old_config = CloudConfig {
        supabase_url: "https://old.supabase.co".to_string(),
        supabase_key: "sb_publishable_old".to_string(),
        session: None,
    };
    let new_config = CloudConfig {
        supabase_url: "https://new.supabase.co".to_string(),
        supabase_key: "sb_publishable_new".to_string(),
        session: None,
    };
    save_cloud_config_file(&app_a, &old_config).expect("persist old identity");
    let process_a = CloudSessionCoordinator::default();
    let process_b = CloudSessionCoordinator::default();
    let old_auth_claim = process_a
        .begin_auth_change(&app_a)
        .expect("process A auth starts on old project");
    let secure_session = Arc::new(Mutex::new(Some("old")));
    let for_clear = secure_session.clone();

    process_b
        .commit_cloud_identity_change_with_ops(
            &app_b,
            move || {
                *for_clear.lock().expect("secure session") = None;
                Ok(())
            },
            || save_cloud_config_file(&app_b, &new_config),
        )
        .expect("process B changes project identity");

    let ready = load_cloud_session_gate_state(&app_a).expect("ready changed identity");
    assert!(matches!(ready, CloudSessionGateState::Ready { .. }));
    assert!(ready.epoch() > old_auth_claim.gate_epoch);
    let persisted: CloudConfig =
        serde_json::from_slice(&fs::read(root.join(CLOUD_CONFIG_FILE)).expect("new identity file"))
            .expect("valid new identity");
    assert_eq!(persisted.supabase_url, new_config.supabase_url);
    assert_eq!(persisted.supabase_key, new_config.supabase_key);
    assert_eq!(*secure_session.lock().expect("secure session"), None);

    let stale_mutations = AtomicUsize::new(0);
    assert_eq!(
        process_a
            .commit_new_session_with_keyring_ops(
                &app_a,
                old_auth_claim,
                || {
                    stale_mutations.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
                || {
                    stale_mutations.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
            )
            .expect_err("old-project auth cannot overwrite the new identity"),
        SESSION_OPERATION_SUPERSEDED
    );
    assert_eq!(stale_mutations.load(Ordering::SeqCst), 0);
    assert_eq!(*secure_session.lock().expect("secure session"), None);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn signup_confirmation_response_is_fenced_after_sign_out_or_config_change() {
    for change_config in [false, true] {
        let (app, root) = test_app();
        let coordinator = CloudSessionCoordinator::default();
        let claim = coordinator.begin_auth_change(&app).expect("signup claim");
        let confirmation = json!({ "user": { "id": "fixture-user" } });
        let current = finish_sign_up_response(&app, &coordinator, claim, &confirmation, |_| {
            panic!("confirmation must not persist a session")
        })
        .expect("current email confirmation");
        assert_eq!(current["success"], true);
        if change_config {
            // Another process changes the durable epoch without changing
            // the first process's atomic generation.
            let other_process = CloudSessionCoordinator::default();
            other_process
                .commit_cloud_identity_change_with_ops(&app, || Ok(()), || Ok(()))
                .expect("new project identity");
        } else {
            let attempt = coordinator.begin_sign_out(&app).expect("start sign-out");
            coordinator
                .complete_sign_out_with_clear(&app, attempt, || Ok(()))
                .expect("finish local sign-out");
            coordinator
                .finish_sign_out_attempt(attempt, true)
                .expect("release sign-out");
        }
        let error = finish_sign_up_response(&app, &coordinator, claim, &confirmation, |_| {
            panic!("obsolete response must not persist a session")
        })
        .expect_err("late confirmation is obsolete");
        assert_eq!(error, SESSION_OPERATION_SUPERSEDED);
        let _ = fs::remove_dir_all(root);
    }
}

#[test]
fn failed_project_identity_persist_keeps_gate_blocked_and_old_config_intact() {
    let (app_a, root) = test_app();
    let app_b = AppContext::for_test(root.clone());
    save_cloud_session_gate(&app_a, false).expect("ready shared gate");
    let old_config = CloudConfig {
        supabase_url: "https://old.supabase.co".to_string(),
        supabase_key: "sb_publishable_old".to_string(),
        session: None,
    };
    save_cloud_config_file(&app_a, &old_config).expect("persist old identity");
    let old_bytes = fs::read(root.join(CLOUD_CONFIG_FILE)).expect("old identity bytes");
    let process_b = CloudSessionCoordinator::default();
    let secure_session = Arc::new(Mutex::new(Some("old")));
    let for_clear = secure_session.clone();
    let persist_calls = AtomicUsize::new(0);

    let error = process_b
        .commit_cloud_identity_change_with_ops(
            &app_b,
            move || {
                *for_clear.lock().expect("secure session") = None;
                Ok(())
            },
            || {
                persist_calls.fetch_add(1, Ordering::SeqCst);
                Err::<(), _>("injected config persist failure".to_string())
            },
        )
        .expect_err("identity persist failure must propagate");

    assert_eq!(error, "injected config persist failure");
    assert_eq!(persist_calls.load(Ordering::SeqCst), 1);
    assert_eq!(*secure_session.lock().expect("secure session"), None);
    assert_eq!(
        fs::read(root.join(CLOUD_CONFIG_FILE)).expect("old identity retained"),
        old_bytes
    );
    let gate = load_cloud_session_gate_state(&app_a).expect("durable failure gate");
    assert!(matches!(
        gate,
        CloudSessionGateState::Blocked {
            owner_nonce: Some(_),
            ..
        }
    ));
    assert!(gate.has_active_lease(cloud_session_gate_now()));
    assert!(process_b.session_blocked.load(Ordering::SeqCst));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn completed_cross_process_sign_out_fences_old_auth_refresh_and_cloud_commits() {
    let (app_a, root) = test_app();
    let app_b = AppContext::for_test(root.clone());
    save_cloud_session_gate(&app_a, false).expect("ready shared gate");

    let auth_process = Box::leak(Box::new(CloudSessionCoordinator::default()));
    let refresh_process = Box::leak(Box::new(CloudSessionCoordinator::default()));
    let cloud_process = Box::leak(Box::new(CloudSessionCoordinator::default()));
    let sign_out_process = CloudSessionCoordinator::default();
    let old_auth_claim = auth_process
        .begin_auth_change(&app_a)
        .expect("old auth starts at ready epoch");
    let old_refresh_lease = refresh_process
        .begin_session_use(&app_a)
        .expect("old refresh lease");
    let old_cloud_lease = cloud_process
        .begin_session_use(&app_a)
        .expect("old cloud lease");
    let old_epoch = old_cloud_lease.gate_epoch;
    let secure_session = Arc::new(Mutex::new(Some("old")));

    let sign_out = sign_out_process
        .begin_sign_out(&app_b)
        .expect("process B begins sign-out");
    let for_sign_out = secure_session.clone();
    sign_out_process
        .complete_sign_out_with_clear(&app_b, sign_out, move || {
            *for_sign_out.lock().expect("secure session") = None;
            Ok(())
        })
        .expect("process B clears old session");
    sign_out_process
        .finish_sign_out_attempt(sign_out, true)
        .expect("process B finishes sign-out");
    let ready_epoch = load_cloud_session_gate_state(&app_b)
        .expect("ready gate after sign-out")
        .epoch();
    assert!(ready_epoch > old_epoch);
    assert_eq!(*secure_session.lock().expect("secure session"), None);

    let auth_mutations = AtomicUsize::new(0);
    assert_eq!(
        auth_process
            .commit_new_session_with_keyring_ops(
                &app_a,
                old_auth_claim,
                || {
                    auth_mutations.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
                || {
                    auth_mutations.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
            )
            .expect_err("old auth cannot commit after completed sign-out"),
        SESSION_OPERATION_SUPERSEDED
    );
    assert_eq!(auth_mutations.load(Ordering::SeqCst), 0);

    let refresh_mutations = AtomicUsize::new(0);
    assert_eq!(
        refresh_process
            .commit_new_session_with_keyring_ops(
                &app_a,
                AuthChangeClaim {
                    generation: old_refresh_lease.generation,
                    gate_epoch: old_refresh_lease.gate_epoch,
                },
                || {
                    refresh_mutations.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
                || {
                    refresh_mutations.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
            )
            .expect_err("old refresh cannot resurrect the cleared session"),
        SESSION_OPERATION_SUPERSEDED
    );
    assert_eq!(refresh_mutations.load(Ordering::SeqCst), 0);

    let cloud_committed = AtomicBool::new(false);
    assert_eq!(
        old_cloud_lease
            .commit_if_current(&app_a, || {
                cloud_committed.store(true, Ordering::SeqCst);
                Ok(())
            })
            .expect_err("old cloud lease cannot commit after gate returns ready"),
        SESSION_OPERATION_SUPERSEDED
    );
    assert!(!cloud_committed.load(Ordering::SeqCst));
    assert_eq!(*secure_session.lock().expect("secure session"), None);

    let recovery_claim = auth_process
        .begin_auth_change(&app_a)
        .expect("new explicit auth captures the new ready epoch");
    let for_recovery_clear = secure_session.clone();
    let for_recovery_save = secure_session.clone();
    auth_process
        .commit_new_session_with_keyring_ops(
            &app_a,
            recovery_claim,
            move || {
                *for_recovery_clear.lock().expect("secure session") = None;
                Ok(())
            },
            move || {
                *for_recovery_save.lock().expect("secure session") = Some("new");
                Ok(())
            },
        )
        .expect("new explicit auth may recover after sign-out");
    assert_eq!(*secure_session.lock().expect("secure session"), Some("new"));

    drop(old_refresh_lease);
    drop(old_cloud_lease);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn legacy_blocked_gate_allows_only_explicit_epoch_advancing_recovery() {
    let (app, root) = test_app();
    save_cloud_session_gate(&app, true).expect("legacy blocked marker");
    let coordinator: &'static CloudSessionCoordinator =
        Box::leak(Box::new(CloudSessionCoordinator::default()));
    assert!(coordinator.begin_session_use(&app).is_err());

    let claim = coordinator
        .begin_auth_change(&app)
        .expect("explicit auth may take over ownerless legacy marker");
    assert_eq!(claim.gate_epoch, 0);
    coordinator
        .commit_new_session_with_keyring_ops(&app, claim, || Ok(()), || Ok(()))
        .expect("legacy recovery commit");
    assert!(matches!(
        load_cloud_session_gate_state(&app).expect("recovered ready gate"),
        CloudSessionGateState::Ready { epoch } if epoch >= 2
    ));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn cross_process_double_sign_out_has_one_unexpired_owner() {
    let (app_a, root) = test_app();
    let app_b = AppContext::for_test(root.clone());
    save_cloud_session_gate(&app_a, false).expect("ready shared gate");
    let process_a = CloudSessionCoordinator::default();
    let process_b = CloudSessionCoordinator::default();

    let start = std::sync::Barrier::new(2);
    let winners = Mutex::new(Vec::new());
    let failures = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for (index, coordinator, app) in [(0, &process_a, &app_a), (1, &process_b, &app_b)] {
            let start = &start;
            let winners = &winners;
            let failures = &failures;
            scope.spawn(move || {
                start.wait();
                match coordinator.begin_sign_out(app) {
                    Ok(attempt) => winners
                        .lock()
                        .expect("cross-process winners")
                        .push((index, attempt)),
                    Err(error) => {
                        assert_eq!(error, SIGN_OUT_ALREADY_IN_PROGRESS);
                        failures.fetch_add(1, Ordering::SeqCst);
                    }
                }
            });
        }
    });
    let winners = winners.into_inner().expect("cross-process winners");
    assert_eq!(winners.len(), 1);
    assert_eq!(failures.load(Ordering::SeqCst), 1);
    let (winner_index, winner) = winners[0];
    let (winning_process, winning_app) = if winner_index == 0 {
        (&process_a, &app_a)
    } else {
        (&process_b, &app_b)
    };
    let clears = AtomicUsize::new(0);
    winning_process
        .complete_sign_out_with_clear(winning_app, winner, || {
            clears.fetch_add(1, Ordering::SeqCst);
            Ok(())
        })
        .expect("winning owner clears keyring");
    winning_process
        .finish_sign_out_attempt(winner, true)
        .expect("finish winning sign-out");
    assert_eq!(clears.load(Ordering::SeqCst), 1);
    assert!(!load_cloud_session_gate(&app_b).expect("ready gate"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn expired_sign_out_allows_auth_takeover_and_old_owner_cannot_clear_new_session() {
    let (app_a, root) = test_app();
    let app_b = AppContext::for_test(root.clone());
    save_cloud_session_gate(&app_a, false).expect("ready shared gate");
    let process_a = CloudSessionCoordinator::default();
    let process_b = CloudSessionCoordinator::default();
    let old_attempt = process_a
        .begin_sign_out(&app_a)
        .expect("old process begins sign-out");

    with_cloud_session_gate_lock(&app_b, || {
        let gate = load_cloud_session_gate_state(&app_b)?;
        assert!(gate.is_owned_by(old_attempt.owner_nonce));
        let now = cloud_session_gate_now();
        save_cloud_session_gate_state(
            &app_b,
            CloudSessionGateState::Blocked {
                epoch: gate.epoch(),
                owner_nonce: Some(old_attempt.owner_nonce),
                blocked_at: Some(now - CLOUD_SESSION_GATE_LEASE_MILLIS),
                lease_expires_at: Some(now - 1),
            },
        )
    })
    .expect("expire abandoned owner lease");

    let auth_claim = process_b
        .begin_auth_change(&app_b)
        .expect("expired owner permits explicit auth recovery");
    let secure_session = Arc::new(Mutex::new(Some("old")));
    let for_clear = secure_session.clone();
    let for_save = secure_session.clone();
    process_b
        .commit_new_session_with_keyring_ops(
            &app_b,
            auth_claim,
            move || {
                *for_clear.lock().expect("secure session") = None;
                Ok(())
            },
            move || {
                *for_save.lock().expect("secure session") = Some("new");
                Ok(())
            },
        )
        .expect("explicit auth takes over expired gate");

    let stale_clear_called = AtomicBool::new(false);
    assert_eq!(
        process_a
            .complete_sign_out_with_clear(&app_a, old_attempt, || {
                stale_clear_called.store(true, Ordering::SeqCst);
                *secure_session.lock().expect("secure session") = None;
                Ok(())
            })
            .expect_err("old owner cannot clear the new auth session"),
        SESSION_OPERATION_SUPERSEDED
    );
    assert!(!stale_clear_called.load(Ordering::SeqCst));
    assert_eq!(*secure_session.lock().expect("secure session"), Some("new"));
    process_a
        .finish_sign_out_attempt(old_attempt, false)
        .expect("retire superseded local attempt");
    assert!(!load_cloud_session_gate(&app_a).expect("auth takeover opens gate"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn expired_blocked_gate_self_heals_to_ready_without_explicit_auth() {
    let (app, root) = test_app();
    let now = cloud_session_gate_now();
    // A crash/interrupted sign-out two minutes ago left a durable Blocked
    // record whose lease has since expired (lease window stays within the
    // 60s validator bound).
    save_cloud_session_gate_state(
        &app,
        CloudSessionGateState::Blocked {
            epoch: 5,
            owner_nonce: Some(1),
            blocked_at: Some(now - 120_000),
            lease_expires_at: Some(now - 60_000),
        },
    )
    .expect("persist expired blocked gate");

    let coordinator = CloudSessionCoordinator::default();
    assert!(
        !coordinator.is_session_blocked(&app),
        "expired blocked lease must self-heal instead of forcing re-login"
    );
    match load_cloud_session_gate_state(&app).expect("healed gate persists") {
        CloudSessionGateState::Ready { epoch } => {
            assert_eq!(epoch, 5, "self-heal must not advance the epoch")
        }
        other => panic!("expected Ready gate after self-heal, got {other:?}"),
    }
    let _ = fs::remove_dir_all(root);
}

#[test]
fn expired_blocked_gate_restores_default_config_and_keyring_session() {
    let (app, root) = test_app();
    let now = cloud_session_gate_now();
    save_cloud_session_gate_state(
        &app,
        CloudSessionGateState::Blocked {
            epoch: 9,
            owner_nonce: Some(7),
            blocked_at: Some(now - 120_000),
            lease_expires_at: Some(now - 60_000),
        },
    )
    .expect("persist expired blocked gate");

    let expected_config = default_cloud_config();
    let expected_session = CloudSession {
        access_token: "access".to_string(),
        refresh_token: "refresh".to_string(),
        user_id: "user".to_string(),
        email: "user@example.invalid".to_string(),
        expires_at: 9_999_999_999,
    };
    let reads = AtomicUsize::new(0);
    let coordinator = CloudSessionCoordinator::default();
    let config = load_cloud_config_file_with_keyring_ops(
        &app,
        &coordinator,
        &mut || {
            reads.fetch_add(1, Ordering::SeqCst);
            Ok(Some(expected_session.clone()))
        },
        &mut |_| panic!("restoring an existing session must not rewrite keyring"),
        &mut || panic!("restoring an existing session must not clear keyring"),
    )
    .expect("expired gate restores the configured session");

    assert_eq!(config.supabase_url, expected_config.supabase_url);
    assert_eq!(config.supabase_key, expected_config.supabase_key);
    // 开源发行版不内置任何默认云端项目：默认配置为空，用户须显式配置自己的
    // Supabase 项目。若发行方需要自带默认值，改 cloud.defaults.json 即可。
    assert!(
        config.supabase_url.is_empty() && config.supabase_key.is_empty(),
        "the shipped defaults must not point at any cloud project"
    );
    assert!(!is_forbidden_supabase_service_role_key(
        &config.supabase_key
    ));
    assert_eq!(
        config
            .session
            .as_ref()
            .map(|session| (session.user_id.as_str(), session.email.as_str())),
        Some((
            expected_session.user_id.as_str(),
            expected_session.email.as_str()
        ))
    );
    assert_eq!(reads.load(Ordering::SeqCst), 1);
    assert_eq!(
        load_cloud_session_gate_state(&app).expect("healed gate persists"),
        CloudSessionGateState::Ready { epoch: 9 }
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn active_blocked_gate_stays_blocked_and_is_not_rewritten() {
    let (app, root) = test_app();
    let now = cloud_session_gate_now();
    save_cloud_session_gate_state(
        &app,
        CloudSessionGateState::Blocked {
            epoch: 7,
            owner_nonce: Some(1),
            blocked_at: Some(now),
            lease_expires_at: Some(now + CLOUD_SESSION_GATE_LEASE_MILLIS),
        },
    )
    .expect("persist actively leased blocked gate");

    let coordinator = CloudSessionCoordinator::default();
    assert!(
        coordinator.is_session_blocked(&app),
        "an in-progress sign-out lease must still fail closed"
    );
    assert!(
        load_cloud_session_gate_state(&app)
            .expect("gate unchanged")
            .is_blocked(),
        "an active lease must not be overwritten by the check"
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn legacy_ownerless_blocked_marker_stays_fail_closed() {
    let (app, root) = test_app();
    save_cloud_session_gate(&app, true).expect("legacy blocked marker");
    let coordinator = CloudSessionCoordinator::default();
    assert!(
        coordinator.is_session_blocked(&app),
        "ownerless legacy marker must keep normal loads blocked"
    );
    assert!(
        load_cloud_session_gate(&app).expect("marker unchanged"),
        "legacy marker must not be rewritten by the check"
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn cloud_send_error_kind_retryability_matches_classification_policy() {
    assert!(CloudSendErrorKind::Connect.is_retryable());
    assert!(CloudSendErrorKind::Timeout.is_retryable());
    assert!(CloudSendErrorKind::Network.is_retryable());
    assert!(!CloudSendErrorKind::Other.is_retryable());
}

#[test]
fn cloud_http_retry_backoff_grows_bounded_and_never_overflows() {
    assert_eq!(
        cloud_http_retry_backoff(0),
        std::time::Duration::from_millis(CLOUD_HTTP_RETRY_BASE_MILLIS),
        "first retry waits exactly the base delay"
    );
    let mut previous = cloud_http_retry_backoff(0);
    for attempt in 1..=8 {
        let next = cloud_http_retry_backoff(attempt);
        assert!(
            next > previous,
            "backoff must grow monotonically (attempt {attempt})"
        );
        previous = next;
    }
    let huge = cloud_http_retry_backoff(usize::MAX);
    assert!(
        huge.as_millis() > 0,
        "saturating arithmetic must keep extreme attempts usable"
    );
}

#[test]
fn refresh_rotation_is_single_flight_and_followers_share_success() {
    let coordinator = CloudSessionCoordinator::default();
    let generation = coordinator.current();
    let participants = 8;
    let claimed = std::sync::Barrier::new(participants);
    let leaders = AtomicUsize::new(0);
    let observations = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..participants {
            scope.spawn(|| {
                let mut claim = coordinator
                    .claim_refresh(generation)
                    .expect("shared refresh claim");
                claimed.wait();
                if claim.is_leader() {
                    leaders.fetch_add(1, Ordering::SeqCst);
                    claim
                        .publish(Ok(CloudConfig {
                            supabase_url: "https://example.supabase.co".to_string(),
                            supabase_key: "sb_publishable_example".to_string(),
                            session: Some(CloudSession {
                                access_token: "rotated-access".to_string(),
                                refresh_token: "rotated-refresh".to_string(),
                                user_id: "user-a".to_string(),
                                email: "a@example.invalid".to_string(),
                                expires_at: 9_999_999_999,
                            }),
                        }))
                        .expect("publish shared rotation");
                }
                loop {
                    if let Some(result) = coordinator
                        .refresh_result(generation, claim.flight_id)
                        .expect("flight remains while participants hold claims")
                    {
                        let config = result.expect("shared refresh success");
                        assert_eq!(
                            config.session.expect("rotated session").access_token,
                            "rotated-access"
                        );
                        observations.fetch_add(1, Ordering::SeqCst);
                        break;
                    }
                    std::thread::yield_now();
                }
            });
        }
    });
    assert_eq!(leaders.load(Ordering::SeqCst), 1);
    assert_eq!(observations.load(Ordering::SeqCst), participants);
    assert!(coordinator
        .refresh_state
        .lock()
        .expect("refresh state")
        .flights
        .is_empty());
}

#[test]
fn sign_out_reports_only_local_cleanup_failure_without_cloud_deletion_claims() {
    let response = merge_supabase_sign_out_result(
        Some("remote warning".to_string()),
        true,
        Err("injected local cleanup failure".to_string()),
    );
    assert_eq!(response["signedOut"], false);
    assert_eq!(response["localSignOutError"], true);
    assert_eq!(response["quotaCleanupPending"], true);
    assert!(response["message"]
        .as_str()
        .expect("safe message")
        .contains("额度同步停止状态未能安全保存"));
    assert!(!response["message"]
        .as_str()
        .expect("safe message")
        .contains("远端"));
    assert!(!response
        .to_string()
        .contains("injected local cleanup failure"));
}
