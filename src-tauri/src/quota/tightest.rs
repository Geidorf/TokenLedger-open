//! 托盘与挂件用的「最紧额度」：每次本机额度读完记一份，读取时按当前时间重新挑，
//! 过期或已过重置时间的窗口不算（与额度提醒同一套读数）。

use std::sync::{Mutex, OnceLock};

use chrono::{DateTime, Utc};

use super::alerts::{fresh_percent_reading, percent_reading, source_name, window_name};
use super::{QuotaProviderEnvelope, QuotaStatus, QuotaWindowSnapshot, QuotaWindowStatus};
use crate::poisoned_lock;

/// 公司额度来源只看「今日」「本月」两条，与看板和挂件同一组（Key 日额度不在桌面展示）。
const COMPANY_PROVIDER_PREFIX: &str = "company-openapi-";

const COMPANY_WINDOWS: [&str; 2] = ["user-daily", "user-monthly"];

fn quota_cache() -> &'static Mutex<Vec<QuotaProviderEnvelope>> {
    static CACHE: OnceLock<Mutex<Vec<QuotaProviderEnvelope>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(Vec::new()))
}

/// 最紧额度变化时要做的事。由应用装配层登记一次（刷新托盘）；命令行与测试不登记，只缓存。
static ON_CHANGE: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

/// 应用启动时登记一次：之后任何一处读完额度（主窗口、挂件、后台），最紧额度一变就立即通知。
pub(crate) fn on_tightest_change(listener: impl Fn() + Send + Sync + 'static) {
    let _ = ON_CHANGE.set(Box::new(listener));
}

/// 记下最近一次本机额度读取的结果（整份替换：被关掉的来源随之消失）。
pub(super) fn record_local_quota(providers: &[QuotaProviderEnvelope]) {
    let now = Utc::now();
    let changed = {
        let mut guard = poisoned_lock::lock(quota_cache());
        let before = tightest_quota(&guard, now);
        *guard = providers.to_vec();
        before != tightest_quota(&guard, now)
    };
    if !changed {
        return;
    }
    if let Some(listener) = ON_CHANGE.get() {
        listener();
    }
}

/// 最紧的一条额度窗口：可用百分比、来源名与窗口名。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TightestQuota {
    pub(crate) remaining: u8,
    pub(crate) source: String,
    pub(crate) window: String,
}

/// 参与挑选的窗口：公司来源只看固定两条，其余全看。
fn offered_windows(provider: &QuotaProviderEnvelope) -> impl Iterator<Item = &QuotaWindowSnapshot> {
    let company = provider.provider_id.starts_with(COMPANY_PROVIDER_PREFIX);
    provider
        .windows
        .iter()
        .filter(move |window| !company || COMPANY_WINDOWS.contains(&window.window_id.as_str()))
}

/// 已经过期的额度读数：现在还剩多少未知，只能说最后一次看到什么。
pub(crate) struct ExpiredReading<'a> {
    pub(crate) provider: &'a QuotaProviderEnvelope,
    pub(crate) window: &'a QuotaWindowSnapshot,
    pub(crate) remaining: u8,
    pub(crate) observed_at: DateTime<Utc>,
    /// 给人看的名字，与提醒、托盘相同。
    pub(crate) label: String,
}

/// 读到过、但现在一条新鲜百分比窗口都没有的来源，每个来源一条：先取还没到重置时间的，
/// 再取最近读到的，同一次读数里取剩余最少的。
pub(crate) fn expired_readings(
    providers: &[QuotaProviderEnvelope],
    now: DateTime<Utc>,
) -> Vec<ExpiredReading<'_>> {
    providers
        .iter()
        .filter(|provider| matches!(provider.status, QuotaStatus::Ok | QuotaStatus::Stale))
        .filter(|provider| {
            offered_windows(provider).all(|window| fresh_percent_reading(window, now).is_none())
        })
        .filter_map(|provider| {
            offered_windows(provider)
                .filter(|window| {
                    matches!(
                        window.status,
                        QuotaWindowStatus::Ok | QuotaWindowStatus::Stale
                    )
                })
                .filter_map(|window| {
                    let remaining = percent_reading(window)?;
                    let time = |value: &str| {
                        DateTime::parse_from_rfc3339(value)
                            .ok()
                            .map(|time| time.with_timezone(&Utc))
                    };
                    let observed_at = time(&window.observed_at)?;
                    let was_reset = window
                        .resets_at
                        .as_deref()
                        .and_then(time)
                        .is_some_and(|at| at <= now);
                    let order = (was_reset, std::cmp::Reverse(observed_at), remaining);
                    Some((order, window, remaining, observed_at))
                })
                .min_by_key(|(order, ..)| *order)
                .map(|(_, window, remaining, observed_at)| ExpiredReading {
                    provider,
                    window,
                    remaining,
                    observed_at,
                    label: format!(
                        "{} {}",
                        source_name(provider, providers),
                        window_name(window)
                    ),
                })
        })
        .collect()
}

/// 按「可用比例升序、同比例重置更早者优先」挑第一条，与 `collectQuotaHighlights` 同一排序。
/// 托盘、命令行与 MCP 都从这里挑，所以说的总是同一条窗口。
pub(crate) fn tightest_window(
    providers: &[QuotaProviderEnvelope],
    now: DateTime<Utc>,
) -> Option<(&QuotaProviderEnvelope, &QuotaWindowSnapshot, u8)> {
    providers
        .iter()
        // 与 `collectQuotaHighlights` 一致：部分窗口过期时整条来源标 Stale，但新鲜窗口仍要算，逐窗口交给 fresh_percent_reading 过滤。
        .filter(|provider| matches!(provider.status, QuotaStatus::Ok | QuotaStatus::Stale))
        .flat_map(|provider| offered_windows(provider).map(move |window| (provider, window)))
        .filter_map(|(provider, window)| {
            let (remaining, resets_at) = fresh_percent_reading(window, now)?;
            let resets_at = resets_at.unwrap_or(DateTime::<Utc>::MAX_UTC);
            Some((provider, window, remaining, resets_at))
        })
        .min_by_key(|(provider, window, remaining, resets_at)| {
            let key = format!("{}:{}", provider.provider_id, window.window_id);
            (*remaining, *resets_at, key)
        })
        .map(|(provider, window, remaining, _)| (provider, window, remaining))
}

fn tightest_quota(
    providers: &[QuotaProviderEnvelope],
    now: DateTime<Utc>,
) -> Option<TightestQuota> {
    tightest_window(providers, now).map(|(provider, window, remaining)| TightestQuota {
        remaining,
        source: source_name(provider, providers),
        window: window_name(window),
    })
}

pub(crate) fn current_tightest_quota() -> Option<TightestQuota> {
    let guard = poisoned_lock::lock(quota_cache());
    tightest_quota(&guard, Utc::now())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::quota::local_providers::account_suffix;
    use crate::quota::{QuotaCapability, QuotaMode, QuotaScope, QuotaSource, QuotaUnit};

    fn now() -> DateTime<Utc> {
        DateTime::parse_from_rfc3339("2026-10-24T03:00:00Z")
            .unwrap()
            .with_timezone(&Utc)
    }

    fn window(
        provider_id: &str,
        window_id: &str,
        used: f64,
        resets_in_minutes: i64,
    ) -> QuotaWindowSnapshot {
        let observed = (now() - chrono::Duration::minutes(1)).to_rfc3339();
        QuotaWindowSnapshot {
            provider_id: provider_id.to_string(),
            window_id: window_id.to_string(),
            window_label: window_id.to_string(),
            account_label: None,
            scope: QuotaScope::ConsumerSubscription,
            source: QuotaSource::LocalAuthorized,
            status: QuotaWindowStatus::Ok,
            used: Some(used),
            limit: Some(100.0),
            remaining: Some(100.0 - used),
            unit: QuotaUnit::Percent,
            currency: None,
            window_minutes: Some(300),
            resets_at: Some((now() + chrono::Duration::minutes(resets_in_minutes)).to_rfc3339()),
            observed_at: observed.clone(),
            fetched_at: observed,
            stale_after_seconds: 900,
            reason_code: None,
        }
    }

    fn provider(provider_id: &str, windows: Vec<QuotaWindowSnapshot>) -> QuotaProviderEnvelope {
        QuotaProviderEnvelope {
            schema_version: 1,
            provider_id: provider_id.to_string(),
            display_name: provider_id.to_string(),
            scope: QuotaScope::ConsumerSubscription,
            mode: QuotaMode::Automatic,
            capability: QuotaCapability::Stable,
            status: QuotaStatus::Ok,
            windows,
            reason_code: None,
            action: None,
        }
    }

    #[test]
    fn tightest_quota_picks_the_lowest_remaining_then_the_earliest_reset() {
        let providers = vec![
            provider(
                "openai-codex-local",
                vec![window("openai-codex-local", "primary", 40.0, 90)],
            ),
            provider(
                "anthropic-claude-consumer",
                vec![
                    window("anthropic-claude-consumer", "five-hour", 63.0, 120),
                    window("anthropic-claude-consumer", "weekly", 63.0, 30),
                ],
            ),
        ];
        let tightest = tightest_quota(&providers, now()).expect("readable windows");
        assert_eq!(tightest.remaining, 37);
        assert_eq!(tightest.source, "Claude");
    }

    #[test]
    fn stale_or_passed_windows_do_not_count() {
        let mut stale = window("openai-codex-local", "primary", 90.0, 60);
        stale.observed_at = (now() - chrono::Duration::hours(2)).to_rfc3339();
        let passed = window("anthropic-claude-consumer", "five-hour", 95.0, -5);
        let providers = vec![
            provider("openai-codex-local", vec![stale]),
            provider("anthropic-claude-consumer", vec![passed]),
        ];
        assert_eq!(tightest_quota(&providers, now()), None);
    }

    #[test]
    fn fresh_windows_in_a_partly_stale_provider_still_count() {
        let mut passed = window("openai-codex-local", "primary", 10.0, -5);
        passed.status = QuotaWindowStatus::Stale;
        let weekly = window("openai-codex-local", "secondary", 97.0, 600);
        let mut codex = provider("openai-codex-local", vec![passed, weekly]);
        codex.status = QuotaStatus::Stale;
        let providers = vec![
            codex,
            provider(
                "anthropic-claude-consumer",
                vec![window("anthropic-claude-consumer", "five-hour", 40.0, 60)],
            ),
        ];
        assert_eq!(
            tightest_quota(&providers, now()).map(|item| item.remaining),
            Some(3)
        );
    }

    #[test]
    fn company_sources_only_offer_the_daily_and_monthly_windows() {
        let id = "company-openapi-abcdefgh12";
        let providers = vec![provider(
            id,
            vec![
                window(id, "key-daily", 99.0, 60),
                window(id, "user-monthly", 30.0, 600),
            ],
        )];
        assert_eq!(
            tightest_quota(&providers, now()).map(|item| item.remaining),
            Some(70)
        );
    }

    #[test]
    fn tray_and_machine_report_name_the_same_window() {
        let company = "company-openapi-abcdefgh12";
        let mut failed = provider("failed", vec![window("failed", "error-3", 97.0, 60)]);
        failed.status = QuotaStatus::Error;
        let mut providers = vec![
            provider("a", vec![window("a", "passed-1", 99.0, -5)]),
            provider(
                company,
                vec![
                    window(company, "key-daily", 98.0, 60),
                    window(company, "user-daily", 60.0, 60),
                ],
            ),
            failed,
            provider(
                "b",
                vec![
                    window("b", "later-37", 63.0, 120),
                    window("b", "sooner-37", 63.0, 30),
                ],
            ),
        ];
        for item in &mut providers {
            for window in &mut item.windows {
                window.window_minutes = None;
            }
        }
        let tray = tightest_quota(&providers, now()).unwrap();
        let report = crate::machine_report::tightest_quota_window(&providers, now()).unwrap();
        assert_eq!(tray.window, "sooner-37");
        assert_eq!(report["window"], tray.window);
        assert_eq!(report["provider"], tray.source);
        assert_eq!(report["remainingPercent"], f64::from(tray.remaining));

        providers.truncate(1);
        assert_eq!(tightest_quota(&providers, now()), None);
        assert_eq!(
            crate::machine_report::tightest_quota_window(&providers, now()),
            None
        );
    }

    #[test]
    fn readings_tones_and_names_match_the_shared_fixture() {
        use crate::tray_badge::{quota_badge, BadgeTone};
        let golden: serde_json::Value = serde_json::from_str(include_str!(
            "../../../fixtures/quota-display-v1/cases.json"
        ))
        .unwrap();
        for case in golden["cases"].as_array().unwrap() {
            let used = case["used"].as_f64().unwrap();
            let providers = vec![provider("p", vec![window("p", "w", used, 60)])];
            let remaining = tightest_quota(&providers, now()).map(|item| item.remaining);
            assert_eq!(
                remaining.map(u64::from),
                case["available"].as_u64(),
                "used {used}"
            );
            let tone = match case["level"].as_str().unwrap() {
                "critical" => BadgeTone::Critical,
                "warn" => BadgeTone::Warn,
                "ok" => BadgeTone::Accent,
                other => panic!("unknown level {other}"),
            };
            assert_eq!(quota_badge(remaining).tone, tone, "used {used}");
        }
        for case in golden["accountSuffixes"].as_array().unwrap() {
            let mut item = provider(case["providerId"].as_str().unwrap(), Vec::new());
            item.display_name = case["displayName"].as_str().unwrap().to_string();
            assert_eq!(account_suffix(&item), case["suffix"].as_str(), "{case}");
        }
        for (id, name) in golden["providerNames"].as_object().unwrap() {
            assert_eq!(
                source_name(&provider(id, Vec::new()), &[]),
                name.as_str().unwrap()
            );
        }
    }
}
