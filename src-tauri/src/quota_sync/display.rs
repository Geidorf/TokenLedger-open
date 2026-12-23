//! 云端快照与本机读数怎么合成看板上的一份：换算、按时间取新、谁可以覆盖谁。
//!
//! 纯函数，不读设置、不碰磁盘；要不要合并、用谁的缓存由 `quota_sync` 决定。

use chrono::{DateTime, Duration as ChronoDuration, Utc};

use crate::quota::{self, QuotaProviderEnvelope, QuotaStatus, QuotaWindowStatus};
use crate::quota_sync_state::{provider_key, SyncedQuotaProvider};

pub(super) fn synced_provider_into_display(
    provider: &SyncedQuotaProvider,
    now: DateTime<Utc>,
) -> QuotaProviderEnvelope {
    let mut windows = provider
        .windows
        .iter()
        .map(|window| {
            let observed = DateTime::parse_from_rfc3339(&window.observed_at)
                .ok()
                .map(|value| value.with_timezone(&Utc));
            let expired = window.status == QuotaWindowStatus::Ok
                && observed.is_none_or(|value| {
                    value + ChronoDuration::seconds(window.stale_after_seconds as i64) <= now
                });
            quota::QuotaWindowSnapshot {
                provider_id: window.provider_id.clone(),
                window_id: window.window_id.clone(),
                window_label: window.window_label.clone(),
                account_label: None,
                scope: window.scope,
                source: window.source,
                status: if expired {
                    QuotaWindowStatus::Stale
                } else {
                    window.status
                },
                used: window.used,
                limit: window.limit,
                remaining: window.remaining,
                unit: window.unit,
                currency: window.currency.clone(),
                window_minutes: window.window_minutes,
                resets_at: window.resets_at.clone(),
                observed_at: window.observed_at.clone(),
                fetched_at: window.fetched_at.clone(),
                stale_after_seconds: window.stale_after_seconds,
                reason_code: if expired {
                    Some("observation_stale".to_string())
                } else {
                    window.reason_code.clone()
                },
            }
        })
        .collect::<Vec<_>>();
    let has_ok = windows
        .iter()
        .any(|window| window.status == QuotaWindowStatus::Ok);
    let status = if has_ok {
        QuotaStatus::Ok
    } else if windows
        .iter()
        .any(|window| window.status == QuotaWindowStatus::Stale)
    {
        QuotaStatus::Stale
    } else {
        provider.status
    };
    if status == QuotaStatus::Stale {
        for window in &mut windows {
            if window.status == QuotaWindowStatus::Ok {
                window.status = QuotaWindowStatus::Stale;
                window.reason_code = Some("observation_stale".to_string());
            }
        }
    }
    QuotaProviderEnvelope {
        schema_version: provider.schema_version,
        provider_id: provider.provider_id.clone(),
        display_name: provider.display_name.clone(),
        scope: provider.scope,
        mode: provider.mode,
        capability: provider.capability,
        status,
        windows,
        reason_code: if status == QuotaStatus::Stale {
            Some("observation_stale".to_string())
        } else {
            provider.reason_code.clone()
        },
        action: None,
    }
}

fn quota_provider_observed_at(provider: &QuotaProviderEnvelope) -> Option<DateTime<Utc>> {
    provider
        .windows
        .iter()
        .filter_map(|window| DateTime::parse_from_rfc3339(&window.observed_at).ok())
        .map(|value| value.with_timezone(&Utc))
        .max()
}

fn quota_provider_usable(provider: &QuotaProviderEnvelope) -> bool {
    matches!(provider.status, QuotaStatus::Ok | QuotaStatus::Stale) && !provider.windows.is_empty()
}

pub(super) fn merge_provider_sets(
    mut local: Vec<QuotaProviderEnvelope>,
    remote: Vec<QuotaProviderEnvelope>,
) -> Vec<QuotaProviderEnvelope> {
    for remote in remote {
        let key = provider_key(&remote.provider_id, remote.scope);
        match local
            .iter()
            .position(|provider| provider_key(&provider.provider_id, provider.scope) == key)
        {
            Some(index) => {
                if remote.provider_id == quota::CLAUDE_PROVIDER_ID {
                    if let Some(merged) = quota::merge_claude_provider_envelopes(&[
                        local[index].clone(),
                        remote.clone(),
                    ]) {
                        local[index] = merged;
                        continue;
                    }
                }
                let local_observed = quota_provider_observed_at(&local[index]);
                let remote_observed = quota_provider_observed_at(&remote);
                if !quota_provider_usable(&local[index])
                    || (quota_provider_usable(&remote)
                        && remote_observed.is_some()
                        && remote_observed > local_observed)
                {
                    local[index] = remote;
                }
            }
            None => local.push(remote),
        }
    }
    local
}

pub(super) fn retain_publishable_local_providers(
    mut local: Vec<QuotaProviderEnvelope>,
    remote: &[QuotaProviderEnvelope],
) -> Vec<QuotaProviderEnvelope> {
    local.retain(|local_provider| {
        if local_provider.provider_id != quota::CLAUDE_PROVIDER_ID {
            return true;
        }
        remote
            .iter()
            .find(|remote_provider| {
                provider_key(&remote_provider.provider_id, remote_provider.scope)
                    == provider_key(&local_provider.provider_id, local_provider.scope)
            })
            .is_none_or(|remote_provider| {
                quota::claude_local_envelope_may_replace_remote(local_provider, remote_provider)
            })
    });
    local
}
