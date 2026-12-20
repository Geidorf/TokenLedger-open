//! 告警限流窗口：三套告警（预算、用量异常、额度）共用的「一小时窗口」口径。
//!
//! 三套告警各自维护一份 `sent` 时间戳列表做全局限流、一份 `fired` 记录避免重复提醒。
//! 它们此前各写一份 `const GLOBAL_WINDOW_SECONDS: i64 = 60 * 60;` 与两行 `retain`：
//!
//! ```ignore
//! state.sent.retain(|sent| (0..GLOBAL_WINDOW_SECONDS).contains(&(now - *sent).num_seconds()));
//! state.fired.retain(|entry| now - entry.fired_at < Duration::days(FIRED_RETENTION_DAYS));
//! ```
//!
//! 每小时的条数上限与 `fired` 保留期是**各告警有意不同**的策略（4 / 3 / 4 条；40 / 8 / 不限天），
//! 所以它们留在各自模块里；但「窗口是一小时」这个口径只有一个答案，不该有三份。
//! 三份拷贝真正的风险是：有人在一处把窗口调成 2 小时，用户就会收到两套不一致的提醒节奏，
//! 而三份代码都不会报错。

use chrono::{DateTime, Duration, Utc};

/// 全局限流窗口：一小时内最多发出 `GLOBAL_LIMIT` 条同类告警。
pub(crate) const ALERT_WINDOW_SECONDS: i64 = 60 * 60;

/// 去掉滑出窗口的发送时间戳。
pub(crate) fn retain_sent_in_window(sent: &mut Vec<DateTime<Utc>>, now: DateTime<Utc>) {
    sent.retain(|sent_at| (0..ALERT_WINDOW_SECONDS).contains(&(now - *sent_at).num_seconds()));
}

/// 一轮评估开头的两件事：清掉滑出窗口的记录，然后看通知开关。
///
/// 预算与用量异常的 `plan_alerts` 此前各写一遍这三步（两次 `retain` + `if !notify`）。
/// 清理必须**先于**开关判断：否则用户关掉通知期间 `fired` 会一直涨，
/// 重新打开时被旧记录挡住，该提醒的反而不再提醒——这个顺序写反不会报错，
/// 只在「关一段时间再打开」时表现异常。
///
/// 返回 `false` 表示通知已关，调用方应当直接返回空计划。
///
/// `retention_days` 由调用方给：预算 40 天、用量异常 8 天，是各自有意的差异。
/// 额度提醒不在此列——它的开关叫 `enabled` 而非 `notify`，清理走自己的 `prune`，语义不同。
pub(crate) fn prepare_round<T>(
    state: &mut crate::alert_state::AlertState<T, DateTime<Utc>>,
    fired_at: impl Fn(&T) -> DateTime<Utc>,
    now: DateTime<Utc>,
    retention_days: i64,
    notify: bool,
) -> bool {
    retain_sent_in_window(&mut state.sent, now);
    retain_recent_fired(&mut state.fired, fired_at, now, retention_days);
    notify
}
/// 去掉超过保留期的 `fired` 条目。保留期按告警类型不同，由调用方给出。
pub(crate) fn retain_recent_fired<T>(
    fired: &mut Vec<T>,
    fired_at: impl Fn(&T) -> DateTime<Utc>,
    now: DateTime<Utc>,
    retention_days: i64,
) {
    fired.retain(|entry| now - fired_at(entry) < Duration::days(retention_days));
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn at(seconds: i64) -> DateTime<Utc> {
        Utc.timestamp_opt(seconds, 0).single().expect("timestamp")
    }

    #[test]
    fn sent_entries_older_than_the_window_are_dropped() {
        let now = at(10_000);
        let mut sent = vec![
            now - Duration::seconds(ALERT_WINDOW_SECONDS - 1),
            now - Duration::seconds(ALERT_WINDOW_SECONDS),
            now,
        ];
        retain_sent_in_window(&mut sent, now);
        // 窗口是左闭右开：差 3599 秒仍在，差整 3600 秒即出局。
        assert_eq!(
            sent,
            vec![now - Duration::seconds(ALERT_WINDOW_SECONDS - 1), now]
        );
    }

    #[test]
    fn sent_entries_in_the_future_are_dropped_too() {
        // 系统时钟回拨后，状态文件里可能留下「未来」的时间戳；
        // 它们若被保留会永久占满限流额度，所以窗口是 (0..3600) 而不是「大于多少」。
        let now = at(10_000);
        let mut sent = vec![now + Duration::seconds(5), now];
        retain_sent_in_window(&mut sent, now);
        assert_eq!(sent, vec![now]);
    }

    #[test]
    fn fired_entries_expire_after_the_given_retention() {
        let now = at(10_000);
        let mut fired = vec![
            (1, now - Duration::days(9)),
            (2, now - Duration::days(8)),
            (3, now - Duration::days(1)),
        ];
        retain_recent_fired(&mut fired, |entry| entry.1, now, 8);
        assert_eq!(
            fired.iter().map(|entry| entry.0).collect::<Vec<_>>(),
            vec![3]
        );
    }
}
