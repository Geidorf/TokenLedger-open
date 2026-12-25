//! 本机来源的顺序、授权、清理与动作映射。

use super::*;

const FILES: [&str; 4] = [
    CODEX_LAST_GOOD_FILE,
    CLAUDE_STATUSLINE_FILE,
    CLAUDE_LAST_GOOD_FILE,
    ANTIGRAVITY_LAST_GOOD_FILE,
];

#[test]
fn clearing_removes_only_the_files_of_revoked_sources() {
    let root = env::temp_dir().join(format!(
        "tokenledger-local-providers-{}-{}",
        std::process::id(),
        ATOMIC_FILE_COUNTER.fetch_add(1, AtomicOrdering::Relaxed)
    ));
    fs::create_dir_all(&root).expect("create app data");
    // 依次是 Codex、Claude status line、Claude 内置读取、Antigravity、Antigravity 兜底。
    for (switches, kept) in [
        ([true, true, true, true, true], [true, true, true, true]),
        ([false, true, true, true, true], [false, true, true, true]),
        ([true, false, true, true, true], [true, false, true, true]),
        ([true, true, false, true, true], [true, true, true, true]),
        ([true, false, false, true, true], [true, false, false, true]),
        ([true, true, true, false, true], [true, true, true, false]),
        ([true, true, true, true, false], [true, true, true, true]),
    ] {
        for file_name in FILES {
            atomic_write_private(&root, file_name, b"{}").expect("write snapshot");
        }
        let [codex, statusline, native, antigravity, fallback] = switches;
        let settings = crate::settings::AppSettings {
            quota_codex_local_enabled: codex,
            quota_claude_statusline_enabled: statusline,
            quota_claude_fallback_cli_enabled: native,
            quota_antigravity_local_enabled: antigravity,
            quota_antigravity_fallback_cli_enabled: fallback,
            ..Default::default()
        };
        clear_disabled_provider_data(&root, &settings);
        assert_eq!(
            FILES.map(|file_name| root.join(file_name).exists()),
            kept,
            "{switches:?}"
        );
    }
    let _ = fs::remove_dir_all(root);
}

#[test]
fn stale_action_follows_the_source_of_the_envelope() {
    for (provider_id, reason_code, expected) in [
        (
            CODEX_PROVIDER_ID,
            "app_server_timeout",
            Some(("quota.action.reviewCodexLocal", "codex-local")),
        ),
        (
            CLAUDE_PROVIDER_ID,
            "claude_native_timeout",
            Some(("quota.action.reviewClaudeNative", "claude-local")),
        ),
        (
            CLAUDE_PROVIDER_ID,
            "claude_statusline_snapshot_missing",
            Some(("quota.action.reviewClaudeStatusline", "claude-statusline")),
        ),
        (
            ANTIGRAVITY_PROVIDER_ID,
            "antigravity_native_timeout",
            Some(("quota.action.reviewAntigravityLocal", "antigravity-local")),
        ),
    ] {
        let provider = local_provider(provider_id).expect("local provider");
        let action = (provider.stale_action)(reason_code);
        assert_eq!(
            action
                .as_ref()
                .map(|action| (action.label_key.as_str(), action.value.as_str())),
            expected,
            "{provider_id} {reason_code}"
        );
        assert!(action.is_none_or(|action| action.kind == QuotaActionKind::OpenSettings));
    }
    let bridge_reason = FallbackCliFailure::Timeout.reason_code();
    assert_eq!(
        (CLAUDE.stale_action)(bridge_reason),
        claude_fallback_cli_error(bridge_reason).action
    );
}

#[test]
fn company_endpoint_falls_back_to_the_codex_settings_action() {
    let action = custom_response::custom_stale_action("rate_limited").expect("settings action");
    assert_eq!(action.label_key, "quota.action.reviewCodexLocal");
    assert_eq!(action.value, "codex-local");
}

#[test]
fn disabled_sources_keep_their_order_and_authorization_reasons() {
    let root = env::temp_dir().join("tokenledger-local-providers-disabled");
    let providers = tauri::async_runtime::block_on(provider_envelopes(
        LocalQuotaSwitches::from_settings(&crate::settings::AppSettings::default()),
        root,
    ));
    assert_eq!(
        providers
            .iter()
            .map(|provider| (
                provider.provider_id.as_str(),
                provider.status,
                provider.reason_code.as_deref()
            ))
            .collect::<Vec<_>>(),
        [
            (
                CODEX_PROVIDER_ID,
                QuotaStatus::AuthRequired,
                Some("local_authorization_required")
            ),
            (
                CLAUDE_PROVIDER_ID,
                QuotaStatus::AuthRequired,
                Some("claude_local_authorization_required")
            ),
            (
                ANTIGRAVITY_PROVIDER_ID,
                QuotaStatus::AuthRequired,
                Some("antigravity_local_authorization_required")
            ),
        ]
    );
}

/// 命令行只读盘：状态栏脚本写得比 last-good 勤，取较新的；关掉 Claude 来源后两份都不读。
#[test]
fn saved_claude_quota_takes_the_newer_of_both_files_and_respects_revocation() {
    let directory = env::temp_dir().join(format!(
        "tokenledger-saved-claude-{}-{}",
        std::process::id(),
        ATOMIC_FILE_COUNTER.fetch_add(1, AtomicOrdering::Relaxed)
    ));
    let app = crate::app_paths::AppContext::for_test(directory.clone());
    let allow = |enabled: bool| {
        let settings = crate::settings::AppSettings {
            quota_claude_enabled: enabled,
            ..Default::default()
        };
        crate::settings::save_settings_file(&app, &settings).unwrap();
    };
    let now = Utc::now();
    let observe = |used: f64, minutes_ago: i64| {
        let at = now - chrono::Duration::minutes(minutes_ago);
        let input = serde_json::json!({ "rate_limits": { "five_hour": {
            "used_percentage": used, "resets_at": (now + chrono::Duration::hours(2)).timestamp(),
        }}});
        process_claude_statusline_input(input.to_string().as_bytes(), &directory, at).unwrap();
        at
    };
    let keep_as_last_good = |at| {
        let envelope = claude_envelope_from_app_data(&directory, at);
        persist_last_good(&directory, CLAUDE_LAST_GOOD_FILE, &envelope, at).unwrap();
    };
    let used = || {
        let providers = get_local_quota_snapshots_only(&app);
        let window = &providers[0].windows[0];
        (window.used.unwrap(), window.status)
    };

    allow(true);
    keep_as_last_good(observe(40.0, 30));
    observe(98.0, 1);
    assert_eq!(used(), (98.0, QuotaWindowStatus::Ok));
    // 两份都过期：last-good 落盘时写的是「正常」，不能因此压过更新的状态栏读数。
    observe(97.0, 20);
    assert_eq!(used(), (97.0, QuotaWindowStatus::Stale));
    // last-good 更新时用 last-good。
    keep_as_last_good(observe(50.0, 2));
    observe(60.0, 10);
    assert_eq!(used(), (50.0, QuotaWindowStatus::Ok));

    // 撤销授权后文件即使还在也不读。
    allow(false);
    assert!(directory.join(CLAUDE_STATUSLINE_FILE).exists());
    assert!(get_local_quota_snapshots_only(&app).is_empty());
    let _ = fs::remove_dir_all(directory);
}
