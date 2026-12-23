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
            quota_claude_codexbar_enabled: native,
            quota_antigravity_local_enabled: antigravity,
            quota_antigravity_codexbar_enabled: fallback,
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
        ("balance-deepseek", "rate_limited", None),
        // 公司端点没有自己的动作，沿用 Codex 的「检查设置」。
        (
            "company-openapi-demo",
            "rate_limited",
            Some(("quota.action.reviewCodexLocal", "codex-local")),
        ),
    ] {
        let mut last_good = codex_error("source_not_found");
        last_good.provider_id = provider_id.to_string();
        let action = stale_from_last_good(&last_good, reason_code, Utc::now()).action;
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
    let mut last_good = codex_error("source_not_found");
    last_good.provider_id = CLAUDE_PROVIDER_ID.to_string();
    assert_eq!(
        stale_from_last_good(&last_good, bridge_reason, Utc::now()).action,
        claude_fallback_cli_error(bridge_reason).action
    );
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
