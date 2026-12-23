//! 统计查询的范围与时间模型：`StatsRange` / `StatsScope`、规范化后的查询、时间窗边界与
//! 「存储时间是本地钟面时间」这条历史约定的解析。
//!
//! **统计口径的权威定义从这里开始**：
//!
//! - 有效 Token = 输入 + 输出；缓存读写单列，不再并入（README 与 Rust scanner 同一口径）；
//! - 范围边界按**查询时区**的本地零点算，日切小时（`day_rollover_hour`）只影响「今天」的起点；
//! - 库里存的是**不带偏移的本地钟面时间**（`timestamp text`），解析时按 `Local` 时区还原；
//!   夏令时的重复小时取较早的那个，落空的小时按分钟向前找——宁可确定地选一个，
//!   也不要让同一行在不同机器上算出不同的日期。

use chrono::{
    DateTime, Datelike, Duration, Local, LocalResult, NaiveDate, NaiveDateTime, NaiveTime,
    TimeZone, Timelike, Utc,
};
use chrono_tz::Tz;
use serde_json::{json, Map, Value};

use crate::stats_query::{fingerprint_json, normalize_filters, NormalizedEntitySelector};
use crate::usage::{LocalStatsQuery, StatRow, MAX_CUSTOM_RANGE_DAYS};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StatsRange {
    Today,
    Week,
    Month,
    Year,
    All,
    /// 用户指定的本地日期闭区间（复盘报表，T10.108）；同期对比取紧邻的上一段等长区间。
    Custom {
        start: NaiveDate,
        end: NaiveDate,
    },
}

impl StatsRange {
    pub(crate) fn parse_with_bounds(
        value: &str,
        start: Option<&str>,
        end: Option<&str>,
    ) -> Result<Self, String> {
        match value.trim().to_ascii_lowercase().as_str() {
            "today" => Ok(Self::Today),
            "week" => Ok(Self::Week),
            "month" => Ok(Self::Month),
            "year" => Ok(Self::Year),
            "all" => Ok(Self::All),
            "custom" => {
                let parse_date = |label: &str, raw: Option<&str>| -> Result<NaiveDate, String> {
                    let raw = raw
                        .map(str::trim)
                        .filter(|value| !value.is_empty())
                        .ok_or_else(|| format!("custom range requires {label} as YYYY-MM-DD"))?;
                    NaiveDate::parse_from_str(raw, "%Y-%m-%d").map_err(|_| {
                        format!("invalid custom range {label} '{raw}'; expected YYYY-MM-DD")
                    })
                };
                let start = parse_date("start", start)?;
                let end = parse_date("end", end)?;
                if end < start {
                    return Err(format!("custom range end {end} is before start {start}"));
                }
                let span_days = (end - start).num_days() + 1;
                if span_days > MAX_CUSTOM_RANGE_DAYS {
                    return Err(format!(
                        "custom range spans {span_days} days; the maximum is {MAX_CUSTOM_RANGE_DAYS}"
                    ));
                }
                Ok(Self::Custom { start, end })
            }
            _ => Err(format!(
                "invalid range '{}'; expected today, week, month, year, all, or custom",
                value
            )),
        }
    }

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Today => "today",
            Self::Week => "week",
            Self::Month => "month",
            Self::Year => "year",
            Self::All => "all",
            Self::Custom { .. } => "custom",
        }
    }

    /// 自定义范围的本地日期闭区间；预设范围返回 None。
    pub(crate) fn custom_bounds(self) -> Option<(NaiveDate, NaiveDate)> {
        match self {
            Self::Custom { start, end } => Some((start, end)),
            _ => None,
        }
    }

    /// 单日（今日或自定义单日）用小时桶，其余用日桶或月桶。
    pub(crate) fn uses_hour_buckets(self) -> bool {
        match self {
            Self::Today => true,
            Self::Custom { start, end } => start == end,
            _ => false,
        }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct NormalizedStatsQuery {
    pub(crate) range: StatsRange,
    pub(crate) timezone: String,
    pub(crate) tz: Tz,
    pub(crate) machines: Vec<String>,
    pub(crate) tools: Vec<String>,
    pub(crate) models: Vec<String>,
    pub(crate) search: Option<String>,
    pub(crate) token_mode: String,
    /// 只有本机明细会设置；空表示不按账号筛选。
    pub(crate) providers: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StatsScope {
    Local,
    Cloud,
}

impl StatsScope {
    pub(crate) fn parse(value: Option<&str>) -> Result<Self, String> {
        match value
            .unwrap_or("local")
            .trim()
            .to_ascii_lowercase()
            .as_str()
        {
            "" | "local" => Ok(Self::Local),
            "cloud" => Ok(Self::Cloud),
            value => Err(format!(
                "invalid stats scope '{value}'; expected local or cloud"
            )),
        }
    }

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Local => "local",
            Self::Cloud => "cloud",
        }
    }
}

impl NormalizedStatsQuery {
    pub(crate) fn from_query(query: LocalStatsQuery) -> Result<Self, String> {
        let filters = normalize_filters(
            query.machines,
            query.machine,
            query.tools,
            query.tool,
            query.models,
            query.model,
            query.search,
        )?;
        let token_mode = query
            .token_mode
            .unwrap_or_else(|| "effective".to_string())
            .trim()
            .to_ascii_lowercase();
        if token_mode != "effective" {
            if token_mode == "total" {
                return Err(
                    "tokenMode 'total' is not supported by local Stats v2; use 'effective'"
                        .to_string(),
                );
            }
            return Err(format!(
                "invalid tokenMode '{}'; expected effective",
                token_mode
            ));
        }

        let requested_timezone = query.timezone.trim();
        let timezone =
            if requested_timezone.is_empty() || requested_timezone.eq_ignore_ascii_case("local") {
                iana_time_zone::get_timezone()
                    .map_err(|error| format!("cannot detect the local IANA timezone: {error}"))?
            } else {
                requested_timezone.to_string()
            };
        let tz = timezone
            .parse::<Tz>()
            .map_err(|_| format!("invalid IANA timezone '{timezone}'"))?;
        let timezone = tz.name().to_string();

        let range = StatsRange::parse_with_bounds(
            &query.range,
            query.start.as_deref(),
            query.end.as_deref(),
        )?;
        // T10.185 review P3-1: a custom range starting after "today" in the
        // request's own time zone can never be satisfied — not locally, and
        // not by any cloud server, migrated or not. Checked here (rather than
        // inside the timezone-naive `parse_with_bounds`) because `tz` is only
        // known once the timezone has already been resolved above. Caught
        // before any cloud RPC is attempted, so the message is always this
        // clear one, never a network-classified "云端版本不兼容".
        if let Some((start, _end)) = range.custom_bounds() {
            let today_in_tz = Utc::now().with_timezone(&tz).date_naive();
            if start > today_in_tz {
                return Err(format!(
                    "custom range start {start} is after today ({today_in_tz}) in time zone {timezone}"
                ));
            }
        }

        Ok(Self {
            range,
            timezone,
            tz,
            machines: filters.machines,
            tools: filters.tools,
            models: filters.models,
            search: filters.search,
            token_mode,
            providers: Vec::new(),
        })
    }

    pub(crate) fn request_json(&self) -> Value {
        let mut request = json!({
            "range": self.range.as_str(),
            "timezone": self.timezone,
            "machines": self.machines,
            "tools": self.tools,
            "models": self.models,
            "search": self.search,
            "tokenMode": self.token_mode
        });
        // 自定义范围的日期是查询身份的一部分：进缓存指纹，也原样回显给客户端比对。
        if let Some((start, end)) = self.range.custom_bounds() {
            request["start"] = json!(start.format("%Y-%m-%d").to_string());
            request["end"] = json!(end.format("%Y-%m-%d").to_string());
        }
        // 只在按账号筛选时出现，不按账号的回显与指纹保持原样。
        if !self.providers.is_empty() {
            request["providers"] = json!(self.providers);
        }
        request
    }

    pub(crate) fn echo_json(&self) -> Value {
        let mut echo = self
            .request_json()
            .as_object()
            .cloned()
            .expect("canonical query is an object");
        insert_singular_echo(&mut echo, "machine", &self.machines);
        insert_singular_echo(&mut echo, "tool", &self.tools);
        insert_singular_echo(&mut echo, "model", &self.models);
        Value::Object(echo)
    }

    pub(crate) fn fingerprint(&self, entity: Option<&NormalizedEntitySelector>) -> String {
        let mut identity = Map::new();
        identity.insert("query".to_string(), self.request_json());
        if let Some(entity) = entity {
            identity.insert("entity".to_string(), entity_json(entity));
        }
        fingerprint_json(&Value::Object(identity))
    }

    pub(crate) fn single_machine(&self) -> Option<&str> {
        match self.machines.as_slice() {
            [value] => Some(value),
            _ => None,
        }
    }

    pub(crate) fn single_tool(&self) -> Option<&str> {
        match self.tools.as_slice() {
            [value] => Some(value),
            _ => None,
        }
    }

    pub(crate) fn single_model(&self) -> Option<&str> {
        match self.models.as_slice() {
            [value] => Some(value),
            _ => None,
        }
    }

    /// T10.185: a legacy (`_v1`/timezone) RPC signature has no `start`/`end`
    /// parameters at all, so it structurally cannot represent a custom range —
    /// excluded here regardless of filter cardinality, never just downgraded.
    pub(crate) fn legacy_dashboard_representable(&self) -> bool {
        self.range.custom_bounds().is_none()
            && self.machines.len() <= 1
            && self.tools.is_empty()
            && self.models.is_empty()
            && self.search.is_none()
    }

    pub(crate) fn legacy_filter_representable(&self) -> bool {
        self.range.custom_bounds().is_none()
            && self.machines.len() <= 1
            && self.tools.len() <= 1
            && self.models.len() <= 1
            && self.search.is_none()
    }
}

fn insert_singular_echo(target: &mut Map<String, Value>, key: &str, values: &[String]) {
    match values {
        [] => {
            target.insert(key.to_string(), Value::Null);
        }
        [value] => {
            target.insert(key.to_string(), json!(value));
        }
        _ => {}
    }
}

pub(crate) fn singular_compat_value(values: &[String]) -> Option<Value> {
    match values {
        [] => Some(Value::Null),
        [value] => Some(json!(value)),
        _ => None,
    }
}

pub(crate) fn entity_json(entity: &NormalizedEntitySelector) -> Value {
    json!({ "kind": entity.kind.as_str(), "id": entity.id })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ComparisonBucket {
    Hour,
    Day,
}

impl ComparisonBucket {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Hour => "hour",
            Self::Day => "day",
        }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct ComparisonWindow {
    pub(crate) kind: &'static str,
    pub(crate) bucket: ComparisonBucket,
    pub(crate) aligned_time: NaiveTime,
    pub(crate) current_start: DateTime<Tz>,
    pub(crate) current_end: DateTime<Tz>,
    pub(crate) previous_start: DateTime<Tz>,
    pub(crate) previous_end: DateTime<Tz>,
}

#[derive(Debug, Clone)]
pub(crate) struct QueryBounds {
    pub(crate) current_start: Option<DateTime<Tz>>,
    pub(crate) current_end: DateTime<Tz>,
    pub(crate) comparison: Option<ComparisonWindow>,
}

#[derive(Debug, Clone, Copy)]
pub(super) enum BoundarySide {
    Start,
    End,
}

pub(super) fn midnight(date: NaiveDate) -> NaiveDateTime {
    date.and_hms_opt(0, 0, 0).expect("midnight is valid")
}

fn previous_month(year: i32, month: u32) -> (i32, u32) {
    if month == 1 {
        (year - 1, 12)
    } else {
        (year, month - 1)
    }
}

fn next_month(year: i32, month: u32) -> (i32, u32) {
    if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    }
}

pub(super) fn days_in_month(year: i32, month: u32) -> u32 {
    let (next_year, next_month) = next_month(year, month);
    NaiveDate::from_ymd_opt(next_year, next_month, 1)
        .and_then(|date| date.pred_opt())
        .expect("calendar month has a final day")
        .day()
}

pub(super) fn resolve_wall_time(
    timezone: Tz,
    value: NaiveDateTime,
    side: BoundarySide,
) -> Result<DateTime<Tz>, String> {
    let choose = |result| match result {
        LocalResult::Single(value) => Some(value),
        LocalResult::Ambiguous(first, second) => Some(match side {
            BoundarySide::Start => first,
            BoundarySide::End => second,
        }),
        LocalResult::None => None,
    };

    if let Some(value) = choose(timezone.from_local_datetime(&value)) {
        return Ok(value);
    }

    // A wall-clock time inside a spring-forward gap has no corresponding
    // instant. Calendar windows advance to the first valid minute, and the
    // adjusted instant is used consistently for SQL and response metadata.
    (1..=180)
        .find_map(|minutes| {
            let candidate = value + Duration::minutes(minutes);
            choose(timezone.from_local_datetime(&candidate))
        })
        .ok_or_else(|| {
            format!(
                "cannot resolve wall-clock boundary {value} in timezone {}",
                timezone.name()
            )
        })
}

pub(crate) fn query_bounds(range: StatsRange, now: DateTime<Tz>) -> Result<QueryBounds, String> {
    query_bounds_with_rollover(range, now, 0)
}

pub(super) fn query_bounds_with_rollover(
    range: StatsRange,
    now: DateTime<Tz>,
    rollover_hour: u8,
) -> Result<QueryBounds, String> {
    let timezone = now.timezone();
    let rollover = rollover_hour.min(6);
    let (logical_today, day_start_time) = if rollover == 0 {
        (now.date_naive(), NaiveTime::MIN)
    } else {
        let day_start =
            NaiveTime::from_hms_opt(u32::from(rollover), 0, 0).expect("valid rollover hour");
        let date = if now.time().hour() < u32::from(rollover) {
            now.date_naive() - Duration::days(1)
        } else {
            now.date_naive()
        };
        (date, day_start)
    };
    let today_start = resolve_wall_time(
        timezone,
        logical_today.and_time(day_start_time),
        BoundarySide::Start,
    )?;
    let bounds = match range {
        StatsRange::Today => {
            let previous_logical_date = logical_today - Duration::days(1);
            QueryBounds {
                current_start: Some(today_start),
                current_end: now,
                comparison: Some(ComparisonWindow {
                    kind: "dayOverDay",
                    bucket: ComparisonBucket::Hour,
                    aligned_time: now.time(),
                    current_start: today_start,
                    current_end: now,
                    previous_start: resolve_wall_time(
                        timezone,
                        previous_logical_date.and_time(day_start_time),
                        BoundarySide::Start,
                    )?,
                    // Calendar-wall-clock alignment deliberately avoids
                    // subtracting a fixed 24 hours across DST changes.
                    previous_end: resolve_wall_time(
                        timezone,
                        (now.date_naive() - Duration::days(1)).and_time(now.time()),
                        BoundarySide::End,
                    )?,
                }),
            }
        }
        StatsRange::Week => {
            let days_since_monday = logical_today.weekday().num_days_from_monday() as i64;
            let current_start = resolve_wall_time(
                timezone,
                (logical_today - Duration::days(days_since_monday)).and_time(day_start_time),
                BoundarySide::Start,
            )?;
            let previous_start = resolve_wall_time(
                timezone,
                (logical_today - Duration::days(days_since_monday + 7)).and_time(day_start_time),
                BoundarySide::Start,
            )?;
            QueryBounds {
                current_start: Some(current_start),
                current_end: now,
                comparison: Some(ComparisonWindow {
                    kind: "weekOverWeek",
                    bucket: ComparisonBucket::Day,
                    aligned_time: now.time(),
                    current_start,
                    current_end: now,
                    previous_start,
                    previous_end: resolve_wall_time(
                        timezone,
                        (now.date_naive() - Duration::days(7)).and_time(now.time()),
                        BoundarySide::End,
                    )?,
                }),
            }
        }
        StatsRange::Month => {
            let current_start = resolve_wall_time(
                timezone,
                midnight(
                    NaiveDate::from_ymd_opt(now.year(), now.month(), 1)
                        .expect("current month start is valid"),
                ),
                BoundarySide::Start,
            )?;
            let (previous_year, previous_month) = previous_month(now.year(), now.month());
            let previous_start = resolve_wall_time(
                timezone,
                midnight(
                    NaiveDate::from_ymd_opt(previous_year, previous_month, 1)
                        .expect("previous month start is valid"),
                ),
                BoundarySide::Start,
            )?;
            let aligned_day = now.day().min(days_in_month(previous_year, previous_month));
            let aligned_current_end = resolve_wall_time(
                timezone,
                NaiveDate::from_ymd_opt(now.year(), now.month(), aligned_day)
                    .expect("aligned current date is valid")
                    .and_time(now.time()),
                BoundarySide::End,
            )?;
            let aligned_previous_end = resolve_wall_time(
                timezone,
                NaiveDate::from_ymd_opt(previous_year, previous_month, aligned_day)
                    .expect("aligned previous date is valid")
                    .and_time(now.time()),
                BoundarySide::End,
            )?;
            QueryBounds {
                current_start: Some(current_start),
                current_end: now,
                comparison: Some(ComparisonWindow {
                    kind: "monthOverMonth",
                    bucket: ComparisonBucket::Day,
                    aligned_time: now.time(),
                    current_start,
                    current_end: aligned_current_end,
                    previous_start,
                    previous_end: aligned_previous_end,
                }),
            }
        }
        StatsRange::Custom { start, end } => {
            let current_start = resolve_wall_time(timezone, midnight(start), BoundarySide::Start)?;
            // 闭区间取结束日的最后一秒；跨越“现在”的区间截到现在，沿用预设范围的
            // 进行中语义，上一区间按同一进度对齐。
            let end_of_range = resolve_wall_time(
                timezone,
                end.and_hms_opt(23, 59, 59).expect("end of day is valid"),
                BoundarySide::End,
            )?;
            let current_end = if end_of_range < now {
                end_of_range
            } else {
                now
            };
            let span_days = (end - start).num_days() + 1;
            let previous_start = resolve_wall_time(
                timezone,
                midnight(start - Duration::days(span_days)),
                BoundarySide::Start,
            )?;
            let aligned_time = current_end.time();
            let previous_end = resolve_wall_time(
                timezone,
                (current_end.date_naive() - Duration::days(span_days)).and_time(aligned_time),
                BoundarySide::End,
            )?;
            QueryBounds {
                current_start: Some(current_start),
                current_end,
                comparison: Some(ComparisonWindow {
                    kind: "periodOverPeriod",
                    bucket: if span_days == 1 {
                        ComparisonBucket::Hour
                    } else {
                        ComparisonBucket::Day
                    },
                    aligned_time,
                    current_start,
                    current_end,
                    previous_start,
                    previous_end,
                }),
            }
        }
        StatsRange::Year => QueryBounds {
            current_start: Some(resolve_wall_time(
                timezone,
                midnight(NaiveDate::from_ymd_opt(now.year(), 1, 1).expect("year start is valid")),
                BoundarySide::Start,
            )?),
            current_end: now,
            comparison: None,
        },
        StatsRange::All => QueryBounds {
            current_start: None,
            current_end: now,
            comparison: None,
        },
    };
    Ok(bounds)
}

pub(super) fn storage_timestamp(value: NaiveDateTime) -> String {
    value.format("%Y-%m-%d %H:%M:%S").to_string()
}

pub(super) fn storage_boundary(value: &DateTime<Tz>) -> NaiveDateTime {
    value.with_timezone(&Local).naive_local()
}

/// UTC 时刻写成**落盘用的本地墙上时钟**（`storage_boundary` + `storage_timestamp` 的组合）。
///
/// 网关叠加层、本机导入、共享的天三处此前各写一份逐字相同的 `local_storage_time`。它们产出的
/// 字符串会进**去重键与 SQL 参数**：格式漂开时不会编译报错，只会让同一通调用在三条路径上
/// 匹配不上——而这正是叠加层要解决的问题。
pub(super) fn local_storage_time(ts: DateTime<Utc>) -> String {
    storage_timestamp(ts.with_timezone(&Local).naive_local())
}

/// 「把 UTC 时刻写成存储时间字符串」的能力：权威实现是上面的 [local_storage_time]。
///
/// 三个把对端记录映射成看板行的函数（`gateway_overlay::map_record` /
/// `peer_shared::call_to_row` / 本机导入模块的 `call_to_row`）都接这个参数，
/// 而三处调用点传的都是同一个 `local_storage_time`。签名此前在三处各手写一遍
/// `&dyn Fn(DateTime<Utc>) -> String`——参数是 `dyn Fn` 而不是函数指针，是为了让
/// 测试能传一个带状态的闭包；带 `'a` 的别名与手写签名行为一致（`dyn` 默认 `'static`
/// 会让借用闭包编译不过）。
pub(super) type StorageTime<'a> = dyn Fn(DateTime<Utc>) -> String + 'a;

fn resolve_storage_timestamp(value: NaiveDateTime) -> Result<DateTime<Local>, String> {
    let choose = |result| match result {
        LocalResult::Single(value) => Some(value),
        // Legacy storage has no offset and cannot distinguish the repeated
        // hour. Choose the earlier instant deterministically.
        LocalResult::Ambiguous(first, _) => Some(first),
        LocalResult::None => None,
    };
    if let Some(value) = choose(Local.from_local_datetime(&value)) {
        return Ok(value);
    }
    (1..=180)
        .find_map(|minutes| {
            choose(Local.from_local_datetime(&(value + Duration::minutes(minutes))))
        })
        .ok_or_else(|| format!("cannot resolve stored local timestamp {value}"))
}

pub(super) fn timestamp_in_timezone(value: &str, timezone: Tz) -> Result<DateTime<Tz>, String> {
    let naive = NaiveDateTime::parse_from_str(value, "%Y-%m-%d %H:%M:%S")
        .map_err(|_| format!("invalid stored timestamp '{value}'"))?;
    Ok(resolve_storage_timestamp(naive)?.with_timezone(&timezone))
}

pub(crate) fn rows_in_timezone(rows: &[StatRow], timezone: Tz) -> Result<Vec<StatRow>, String> {
    rows.iter()
        .map(|row| {
            let mut row = row.clone();
            let shifted =
                storage_timestamp(timestamp_in_timezone(&row.timestamp, timezone)?.naive_local());
            if row.pricing_timestamp.is_none() {
                row.pricing_timestamp = Some(std::mem::replace(&mut row.timestamp, shifted));
            } else {
                row.timestamp = shifted;
            }
            Ok(row)
        })
        .collect()
}
