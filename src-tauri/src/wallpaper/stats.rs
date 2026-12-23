//! 壁纸取数与展示文案：从账本读出当天/昨日同期/趋势，再换算成界面上要画的文字。
//!
//! 从 `wallpaper/mod.rs` 切出的第三块。这里回答两件事：
//!
//! 1. **读到什么**：`WallStats` 是壁纸唯一的输入结构；读失败用哨兵值
//!    （`STAT_UNKNOWN` / `STAT_BASELINE_MISSING`）表达，绝不退化成 0——把「读不到」画成
//!    「今天用了 0」是本项目修过的最贵的显示错误之一。
//! 2. **怎么读**：`yesterday_same_time_window` 让比较基准是**昨日同一时刻**而不是昨日全天
//!    （GLB-01：比较必须同口径）；`ChangeBadge` 把差值变成「↑ 12%」这类中性胶囊文案。
//!
//! 与绘制无关，也不认识像素——所以它不该和画布原语住在一起。

use chrono::{DateTime, Duration, Local, NaiveDateTime};
use std::path::Path;

use super::UNKNOWN_TEXT;

/// Sentinel for "this scalar failed to read" on `WallStats`'s `i64` fields
/// (T10.190 plan §4 P9: the previous `unwrap_or(0)` on this path silently
/// drew a failed read as a real zero). Not a value either field can hold
/// honestly: both are sums/counts over non-negative columns, so they are
/// always `>= 0`. `i64::MIN` also makes any accidental *unguarded* arithmetic
/// on it overflow-panic immediately in a debug build instead of quietly
/// producing a small, wrong-looking number.
///
/// `Option<i64>` would be the more idiomatic shape for "may have failed to
/// read", but these fields must stay plain `i64`:
/// `wallpaper_update::wallstats_from_dashboard_json` builds a `WallStats`
/// struct literal with concrete `i64` values for the cloud-wallpaper path
/// (narrow claim extension, T10.195 review P1-1 fix round), and changing
/// these fields' types would ripple well beyond that path. Read these fields
/// through `format_known_tokens` / `format_known_count` / `ChangeBadge`
/// rather than comparing to `STAT_UNKNOWN` ad hoc at each call site.
/// `pub(crate)` (not private) since P1-1 needs it from `wallpaper_update` to
/// mark the cloud "yesterday" scalars unknown when the merged dashboard
/// JSON's `comparison` is missing or has the wrong `window.kind` — the read
/// itself did not produce a usable answer. A cloud-side 0/0 "unprovable
/// baseline" is a *different* state: see `STAT_BASELINE_MISSING` (T10.210).
pub(crate) const STAT_UNKNOWN: i64 = i64::MIN;

/// The cloud comparison RPC answered, `window.kind` was the expected
/// `dayOverDay`, but `previous.summary` read back as exactly 0 tokens AND 0
/// requests — REQUIREMENTS REQ-COMP-01 treats that as "cannot prove a
/// baseline exists" (a real, successfully-read local previous-day 0 is a
/// valid baseline and never produces this), distinct from `STAT_UNKNOWN`
/// (the read itself failed or was malformed). The change pill renders this as
/// "基线缺失" — not `UNKNOWN_TEXT` ("不可得"), which the dashboard already
/// keeps separate; the wallpaper conflated the two before T10.210 (T10.195
/// review P3-8 / root R-58, R-65). Only ever produced by
/// `wallpaper_update::cloud_day_over_day_previous_scalars`; the local SQL path
/// (`fetch_stats_at` below) never returns it.
pub(crate) const STAT_BASELINE_MISSING: i64 = i64::MIN + 1;

pub struct WallStats {
    /// `input_tokens + output_tokens` summed over today so far (T10.190 plan
    /// §2.4: effective-token accounting is correct here). `STAT_UNKNOWN` means
    /// the read failed; render with `format_known_tokens`, never as a bare 0.
    pub today_total: i64,
    /// Same sum, but for yesterday, cut at the same local time of day as "now"
    /// (GLB-01 same-bucket rule). A real `0` is valid here — it means "no
    /// matching records in that window", i.e. no baseline for the change pill
    /// — and is different from `STAT_UNKNOWN` (the read itself failed) and
    /// from `STAT_BASELINE_MISSING` (the cloud RPC answered but could not
    /// prove a previous-period baseline exists; local reads never produce it).
    pub yesterday_total: i64,
    pub today_requests: i64,
    pub yesterday_requests: i64,
    pub hourly_trend: Vec<i64>,
    pub yesterday_hourly_trend: Vec<i64>,
    pub tool_distribution: Vec<(String, i64)>,
    pub model_ranking: Vec<(String, i64)>,
    pub heatmap: Vec<(String, i64)>,
    /// The wall-clock instant these stats were generated at (T10.195 review
    /// P3-2): every `draw_*` function that needs "now" (the trend panel's
    /// clock/date/current-time marker, the heatmap's "today" cell, the
    /// lock-screen rhythm chart's current-hour cutoff) reads this field
    /// instead of calling `Local::now()` independently. Before this fix a
    /// wallpaper refresh that crossed midnight between `fetch_stats_at`'s
    /// query and the drawing pass could show a number computed for one day
    /// next to a clock/heatmap-highlight for the next.
    pub generated_at: DateTime<Local>,
}

/// The half-open `[yesterday 00:00:00, yesterday <cutoff>)` window for the
/// change pill's "yesterday" side, where `<cutoff>` is `now`'s own
/// hour:minute:second (GLB-01: comparisons must use the same bucket
/// definition, so "today so far" is compared against "yesterday, up to the
/// same time of day" rather than the whole of yesterday — T10.190 plan §4
/// P9).
///
/// Pure function of `now`'s already-local wall-clock date/time fields: no UTC
/// round-trip, so a DST gap/overlap in the host's timezone cannot shift
/// either bound (a gap simply means no row can carry the skipped wall-clock
/// timestamps; an overlap means two instants share one wall-clock string,
/// same as every other timestamp comparison already in this file).
/// `token_logs.timestamp` is itself stored as this kind of naive local
/// string, with no UTC offset, so this matches what is actually on disk.
pub(super) fn yesterday_same_time_window(now: NaiveDateTime) -> (String, String) {
    let yesterday_date = (now.date() - Duration::days(1)).format("%Y-%m-%d");
    let cutoff_time = now.format("%H:%M:%S");
    (
        format!("{yesterday_date} 00:00:00"),
        format!("{yesterday_date} {cutoff_time}"),
    )
}

pub fn fetch_stats(db_path: &Path) -> WallStats {
    fetch_stats_at(db_path, Local::now())
}

/// `now`-parameterised core of `fetch_stats`, so tests can pin the clock
/// instead of depending on the wall clock: the yesterday-vs-today change pill
/// must compare the same time-of-day bucket (GLB-01), and exercising the
/// cutoff, midnight and no-baseline edge cases needs deterministic control
/// over "now".
// Generic over the timezone (T10.195 review P3-6): every use of `now` below
// this point goes through `.naive_local()` (plain wall-clock fields, already
// timezone-erased) or, for `generated_at`, `.with_timezone(&Local)` — so a
// caller can drive the SQL window/boundary math end-to-end with a real
// `chrono_tz` instant (see the spring-forward/fall-back test), not just with
// a hand-built `NaiveDateTime` fed straight to `yesterday_same_time_window`.
// `fetch_stats`, the public entry point, still always passes `Local::now()`;
// `generated_at` (what every `draw_*` function reads as "now" for rendering,
// P3-2) stays `DateTime<Local>` either way, since those functions are not
// themselves generic and do not need to be — only the query boundaries did.
pub(super) fn fetch_stats_at<Tz: chrono::TimeZone>(db_path: &Path, now: DateTime<Tz>) -> WallStats {
    let mut stats = WallStats {
        today_total: STAT_UNKNOWN,
        yesterday_total: STAT_UNKNOWN,
        today_requests: STAT_UNKNOWN,
        yesterday_requests: STAT_UNKNOWN,
        hourly_trend: vec![0; 24],
        yesterday_hourly_trend: vec![0; 24],
        tool_distribution: Vec::new(),
        model_ranking: Vec::new(),
        heatmap: Vec::new(),
        generated_at: now.with_timezone(&Local),
    };

    // 本模块还会被 examples/render_wallpaper.rs 以 #[path] 独立编译，
    // 不能引用 crate::db；这里内联与 db::get_connection 相同的连接参数。
    let conn = match rusqlite::Connection::open(db_path) {
        Ok(c) => c,
        Err(_) => return stats,
    };
    if conn
        .busy_timeout(std::time::Duration::from_secs(5))
        .is_err()
    {
        return stats;
    }
    let _ = conn.pragma_update(None, "synchronous", "NORMAL");

    // Naive (offset-free) local wall-clock fields only, derived once from the
    // injected `now` — every query below binds against these, never against
    // a fresh call to the wall clock.
    let now_naive = now.naive_local();
    let today = now_naive.format("%Y-%m-%d").to_string();
    // Full wall-clock string for `now`, used as the inclusive upper bound on
    // every "today" query below (T10.195 review P2-3): without it, "today"
    // ran open-ended and could pick up a row timestamped later than `now`
    // (e.g. a clock skew, or a test/fixture row seeded in the future),
    // showing a bigger number than the dashboard's own `query_bounds`
    // (`current_end = now` for `StatsRange::Today`, usage/stats_model.rs) would.
    let now_full = now_naive.format("%Y-%m-%d %H:%M:%S").to_string();
    let yesterday_date = (now_naive.date() - Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();
    let (yesterday_from, yesterday_to) = yesterday_same_time_window(now_naive);
    let token_total_expr = "input_tokens + output_tokens";

    // 1. Today summary. Fields are left at STAT_UNKNOWN (never a fake 0)
    // unless a row is actually read back (T10.190 plan §4 P9).
    let today_query = format!(
        "SELECT COALESCE(SUM({}), 0), COUNT(*) FROM token_logs WHERE timestamp >= ? || ' 00:00:00' AND timestamp <= ?",
        token_total_expr
    );
    if let Ok(mut stmt) = conn.prepare(&today_query) {
        if let Ok(mut rows) = stmt.query([&today, &now_full]) {
            if let Ok(Some(row)) = rows.next() {
                if let Ok(v) = row.get::<_, i64>(0) {
                    stats.today_total = v;
                }
                if let Ok(v) = row.get::<_, i64>(1) {
                    stats.today_requests = v;
                }
            }
        }
    }

    // 2. Yesterday summary, cut at the same local time of day as `now`
    // (GLB-01 same-bucket comparison; T10.190 plan §4 P9 — the old query ran
    // all the way to yesterday's midnight, comparing "today so far" against
    // the whole of yesterday). A genuine `0` here — no matching rows in the
    // window — is a real reading, not a failure; it means the change pill has
    // no baseline (handled by `ChangeBadge::classify`). The upper bound is
    // inclusive (T10.195 review P2-3): the dashboard's own `comparison_period`
    // (usage/stats.rs) only skips a row when its timestamp is strictly
    // outside `[window_start, window_end]`, so a row landing exactly on the
    // cutoff instant counts on both sides of the same-time-of-day comparison.
    let yesterday_query = format!(
        "SELECT COALESCE(SUM({}), 0), COUNT(*) FROM token_logs WHERE timestamp >= ? AND timestamp <= ?",
        token_total_expr
    );
    if let Ok(mut stmt) = conn.prepare(&yesterday_query) {
        if let Ok(mut rows) = stmt.query([&yesterday_from, &yesterday_to]) {
            if let Ok(Some(row)) = rows.next() {
                if let Ok(v) = row.get::<_, i64>(0) {
                    stats.yesterday_total = v;
                }
                if let Ok(v) = row.get::<_, i64>(1) {
                    stats.yesterday_requests = v;
                }
            }
        }
    }

    // 3. Hourly trend (Today) — bound at `now` like the summary above
    // (T10.195 review P2-3); future hours still read 0 because there are no
    // rows yet, truncated for display at the current hour by the
    // trend-drawing code, not here.
    let hourly_query = format!("SELECT CAST(strftime('%H', timestamp) AS INTEGER), SUM({}) FROM token_logs WHERE timestamp >= ? || ' 00:00:00' AND timestamp <= ? GROUP BY 1", token_total_expr);
    if let Ok(mut stmt) = conn.prepare(&hourly_query) {
        if let Ok(rows) = stmt.query_map([&today, &now_full], |r| {
            let hour: usize = r.get(0)?;
            let total: i64 = r.get(1)?;
            Ok((hour, total))
        }) {
            for item in rows.flatten() {
                if item.0 < 24 {
                    stats.hourly_trend[item.0] = item.1;
                }
            }
        }
    }

    // 3b. Hourly trend (Yesterday) — unchanged: deliberately the WHOLE of
    // yesterday (0..24), not cut at the cutoff time. This is the trend
    // panel's backdrop reference curve, a different comparison from the
    // change pill's same-time-of-day scalar above (see
    // docs/design/windows-lockscreen-rhythm-v1.md §2.1/§2.5).
    let yesterday_hourly_query = format!("SELECT CAST(strftime('%H', timestamp) AS INTEGER), SUM({}) FROM token_logs WHERE timestamp >= ? || ' 00:00:00' AND timestamp < ? || ' 00:00:00' GROUP BY 1", token_total_expr);
    if let Ok(mut stmt) = conn.prepare(&yesterday_hourly_query) {
        if let Ok(rows) = stmt.query_map([&yesterday_date, &today], |r| {
            let hour: usize = r.get(0)?;
            let total: i64 = r.get(1)?;
            Ok((hour, total))
        }) {
            for item in rows.flatten() {
                if item.0 < 24 {
                    stats.yesterday_hourly_trend[item.0] = item.1;
                }
            }
        }
    }

    // 4. Tool distribution — bound at `now` (T10.195 review P2-3).
    let tool_query = format!("SELECT tool, SUM({}) as total FROM token_logs WHERE timestamp >= ? || ' 00:00:00' AND timestamp <= ? GROUP BY tool ORDER BY total DESC", token_total_expr);
    if let Ok(mut stmt) = conn.prepare(&tool_query) {
        if let Ok(rows) = stmt.query_map([&today, &now_full], |r| {
            let tool: String = r.get(0)?;
            let total: i64 = r.get(1)?;
            Ok((tool, total))
        }) {
            stats.tool_distribution = rows.flatten().collect();
        }
    }

    // 4b. Model ranking — bound at `now` (T10.195 review P2-3).
    let model_query = format!("SELECT model, SUM({}) as total FROM token_logs WHERE timestamp >= ? || ' 00:00:00' AND timestamp <= ? GROUP BY model ORDER BY total DESC LIMIT 5", token_total_expr);
    if let Ok(mut stmt) = conn.prepare(&model_query) {
        if let Ok(rows) = stmt.query_map([&today, &now_full], |r| {
            let model: String = r.get(0)?;
            let total: i64 = r.get(1)?;
            Ok((model, total))
        }) {
            stats.model_ranking = rows.flatten().collect();
        }
    }

    // 5. Heatmap (last 52 weeks = 364 days)
    let heatmap_start = (now_naive.date() - Duration::weeks(52))
        .format("%Y-%m-%d")
        .to_string();
    let heatmap_query = format!("SELECT substr(timestamp, 1, 10) as l_date, SUM({}) FROM token_logs WHERE timestamp >= ? GROUP BY 1", token_total_expr);
    if let Ok(mut stmt) = conn.prepare(&heatmap_query) {
        if let Ok(rows) = stmt.query_map([&heatmap_start], |r| {
            let date: String = r.get(0)?;
            let total: i64 = r.get(1)?;
            Ok((date, total))
        }) {
            stats.heatmap = rows.flatten().collect();
        }
    }

    stats
}

pub(super) fn format_tokens(val: i64) -> String {
    if val >= 1_000_000 {
        format!("{:.2}M", val as f32 / 1_000_000.0)
    } else if val >= 1_000 {
        format!("{:.1}K", val as f32 / 1000.0)
    } else {
        val.to_string()
    }
}

/// `format_tokens`, but renders `STAT_UNKNOWN` as `UNKNOWN_TEXT` instead of a
/// fake `0` (T10.190 plan §4 P9). Use this instead of `format_tokens` for any
/// `WallStats` scalar that can fail to read.
pub(super) fn format_known_tokens(val: i64) -> String {
    if val == STAT_UNKNOWN {
        UNKNOWN_TEXT.to_string()
    } else {
        format_tokens(val)
    }
}

/// A bare count (记录数) that renders `STAT_UNKNOWN` as `UNKNOWN_TEXT` instead
/// of a fake `0`, mirroring `format_known_tokens`.
pub(super) fn format_known_count(val: i64) -> String {
    if val == STAT_UNKNOWN {
        UNKNOWN_TEXT.to_string()
    } else {
        val.to_string()
    }
}

/// The change pill's state for "today vs yesterday, same time of day"
/// (GLB-01), shared by the desktop metric card and the lock-screen badge
/// (T10.195 review P2-1). Matches the dashboard's own rule
/// (`describeMetricChange`/`describeDelta` in
/// src/components/MetricsGrid.tsx / WidgetView.tsx; REQUIREMENTS
/// REQ-COMP-01 "基期为 0 时显示"新增"或"持平"……任何情况下都不显示 0% 或
/// ∞") instead of the previous ad hoc "yesterday <= 0 means no baseline"
/// check, which showed `UNKNOWN_TEXT` for a real, successfully-read
/// zero-baseline day and never distinguished "flat" from a tiny non-zero
/// change. No variant ever selects a colour — the badge is always
/// `ACCENT_NEUTRAL`; direction is conveyed only by the wording/arrow.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum ChangeBadge {
    /// Either side failed to read.
    Unknown,
    /// The cloud comparison RPC answered but could not prove a previous-period
    /// baseline exists (`STAT_BASELINE_MISSING`, a 0/0 `previous.summary`) —
    /// distinct from `Unknown`: the read succeeded, there is simply nothing
    /// to compare against (T10.210).
    BaselineMissing,
    /// Yesterday is a real, successfully-read 0 and today is > 0: a 0
    /// baseline cannot honestly produce a percentage (REQ-COMP-01).
    New,
    /// Both sides are equal, or within 0.05% of each other.
    Flat,
    /// Today is meaningfully above yesterday; carries the (always > 0)
    /// signed percentage for `format_change_magnitude`.
    Up(f64),
    /// Today is meaningfully below yesterday; carries the (always < 0)
    /// signed percentage for `format_change_magnitude`.
    Down(f64),
}

impl ChangeBadge {
    pub(super) fn classify(today: i64, yesterday: i64) -> Self {
        if today == STAT_UNKNOWN || yesterday == STAT_UNKNOWN {
            return Self::Unknown;
        }
        // Checked after the STAT_UNKNOWN guard, and only against `yesterday`:
        // `STAT_BASELINE_MISSING` never reaches `today` (only ever produced
        // for the previous period) and a coincidental match on `today`'s real
        // token count is a value far outside any real token total anyway.
        if yesterday == STAT_BASELINE_MISSING {
            return Self::BaselineMissing;
        }
        if yesterday == 0 {
            return if today > 0 { Self::New } else { Self::Flat };
        }
        let pct = (today - yesterday) as f64 / yesterday as f64 * 100.0;
        if pct.abs() < 0.05 {
            return Self::Flat;
        }
        if pct > 0.0 {
            Self::Up(pct)
        } else {
            Self::Down(pct)
        }
    }

    /// The pill's full display text (T10.195 review P2-1's table; also
    /// covers P3-7 item 2). `Up`/`Down` follow the dashboard's own
    /// `formatChangePercent` exactly: U+2212 MINUS SIGN (never an ASCII
    /// hyphen), an integer once the magnitude reaches 10%, one decimal below
    /// that, and the arrow AFTER the number (the lock-screen badge used to
    /// put the arrow first and keep the ASCII sign, e.g. "↓-3.0%" against the
    /// desktop's "-3.0% ↓" — both now render identically). `BaselineMissing`
    /// draws no arrow or percentage, matching the dashboard's own "基线缺失"
    /// wording (T10.210).
    pub(super) fn text(self) -> String {
        match self {
            Self::Unknown => UNKNOWN_TEXT.to_string(),
            Self::BaselineMissing => "基线缺失".to_string(),
            Self::New => "新增".to_string(),
            Self::Flat => "持平".to_string(),
            Self::Up(pct) => format!("+{}% ↑", format_change_magnitude(pct)),
            Self::Down(pct) => format!("−{}% ↓", format_change_magnitude(pct)),
        }
    }
}

/// `formatChangePercent`'s digit text (src/components/MetricsGrid.tsx),
/// ported verbatim: `Math.round` once the magnitude reaches 10 percent (JS
/// rounds non-negative halves toward positive infinity, the same as Rust's
/// `f64::round` since `magnitude` is never negative here), one decimal place
/// below that threshold. The caller supplies the sign and the percent
/// sign/arrow.
pub(super) fn format_change_magnitude(pct: f64) -> String {
    let magnitude = pct.abs();
    if magnitude >= 10.0 {
        format!("{}", magnitude.round() as i64)
    } else {
        format!("{magnitude:.1}")
    }
}

/// The card text for one `WallStats` snapshot: the two metric values and
/// their change badges, computed once and shared by the desktop KPI row and
/// the lock-screen summary card (T10.195 review P3-1). Pulling this out of
/// each `draw_*` function's own inline `format_known_*`/`ChangeBadge::classify`
/// calls means a regression that renders a failed read as a plain 0 (the
/// reviewer's FI-4) breaks a direct, sub-millisecond data test on this
/// function instead of being catchable only by a pixel-level render
/// comparison.
pub(super) struct MetricTexts {
    pub(super) token_value: String,
    pub(super) token_badge: String,
    pub(super) record_value: String,
    pub(super) record_badge: String,
}

pub(super) fn metric_texts(stats: &WallStats) -> MetricTexts {
    MetricTexts {
        token_value: format_known_tokens(stats.today_total),
        token_badge: ChangeBadge::classify(stats.today_total, stats.yesterday_total).text(),
        record_value: format_known_count(stats.today_requests),
        record_badge: ChangeBadge::classify(stats.today_requests, stats.yesterday_requests).text(),
    }
}
