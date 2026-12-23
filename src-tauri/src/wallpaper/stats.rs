//! 壁纸要画的数字与文案。取数在 `wallpaper_update`（本机与云端都读看板同一份统计）。
//!
//! 从 `wallpaper/mod.rs` 切出的第三块。这里回答两件事：
//!
//! 1. **读到什么**：`WallStats` 是壁纸唯一的输入结构；读失败用哨兵值
//!    （`STAT_UNKNOWN` / `STAT_BASELINE_MISSING`）表达，绝不退化成 0——把「读不到」画成
//!    「今天用了 0」是本项目修过的最贵的显示错误之一。
//! 2. **怎么写**：`ChangeBadge` 把今日与昨日同期的差值变成「↑ 12%」这类中性胶囊文案。
//!
//! 与绘制无关，也不认识像素——所以它不该和画布原语住在一起。

use chrono::{DateTime, Local, Timelike};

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
/// `wallpaper_update::cloud_day_over_day_previous_scalars`; the local reader
/// (`wallpaper_update::local_board`) turns it back into a real 0.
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
    /// Effective tokens per hour of the day, counted from `day_start_hour`.
    pub hourly_trend: Vec<i64>,
    /// The whole previous day on the same axis (a backdrop, not the pill's baseline).
    pub yesterday_hourly_trend: Vec<i64>,
    pub tool_distribution: Vec<(String, i64)>,
    pub model_ranking: Vec<(String, i64)>,
    pub heatmap: Vec<(String, i64)>,
    /// Clock hour the day starts at (the user's setting; 0 for cloud data).
    pub day_start_hour: usize,
    /// The wall-clock instant these stats were generated at (T10.195 review
    /// P3-2): every `draw_*` function that needs "now" (the trend panel's
    /// clock/date/current-time marker, the heatmap's "today" cell, the
    /// lock-screen rhythm chart's current-hour cutoff) reads this field
    /// instead of calling `Local::now()` independently. Before this fix a
    /// wallpaper refresh that crossed midnight between the query
    /// and the drawing pass could show a number computed for one day
    /// next to a clock/heatmap-highlight for the next.
    pub generated_at: DateTime<Local>,
}

impl WallStats {
    /// Every reading failed. The curves stay at zero only as placeholders:
    /// the panels check `today_total` and draw "不可得" instead of them.
    pub fn unavailable(generated_at: DateTime<Local>) -> Self {
        Self {
            today_total: STAT_UNKNOWN,
            yesterday_total: STAT_UNKNOWN,
            today_requests: STAT_UNKNOWN,
            yesterday_requests: STAT_UNKNOWN,
            hourly_trend: vec![0; 24],
            yesterday_hourly_trend: vec![0; 24],
            tool_distribution: Vec::new(),
            model_ranking: Vec::new(),
            heatmap: Vec::new(),
            day_start_hour: 0,
            generated_at,
        }
    }

    /// Whole hours since the day began: the index of the hourly bucket "now"
    /// falls in. That bucket is a real, partial reading; the next one is a
    /// structural zero.
    pub(super) fn elapsed_hours(&self) -> usize {
        (self.generated_at.hour() as usize + 24 - self.day_start_hour) % 24
    }

    /// Clock hour at `offset` (0..=24) hours into the day, for axis labels.
    /// Stays 24 at the end of a day that starts at midnight.
    pub(super) fn axis_clock_hour(&self, offset: usize) -> usize {
        let hour = self.day_start_hour + offset;
        if hour > 24 {
            hour - 24
        } else {
            hour
        }
    }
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
