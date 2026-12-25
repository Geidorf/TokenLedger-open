//! 「某一刻属于哪一天、哪个周期」的唯一定义。
//!
//! 用户可以把每天的起始时刻调到 0–6 点。读账本的 SQL 不自己算日期：窗口边界在这里算好，
//! 由 `append_stats_filters_with_entity` 换成存储时间绑进 `WHERE`。
//!
//! 有意按日历算、不受起始时刻影响的有三处，都从这里取值而不是各自写零点：
//! - 本月、今年从 1 日零点起；自定义区间是用户点选的日历日期（从图表或异常点进的单日除外）；
//! - 热力图与按日趋势的日期键（契约：所选时区的本地日期）；
//! - 上传云端的按日分片：服务端按日整体替换，见传入的 [`DayStart::CALENDAR`]。

use chrono::{
    DateTime, Datelike, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Timelike,
};

use crate::app_paths::AppContext;
use crate::usage::MAX_CUSTOM_RANGE_DAYS;

pub(super) fn midnight(date: NaiveDate) -> NaiveDateTime {
    date.and_hms_opt(0, 0, 0).expect("midnight is valid")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StatsRange {
    Today,
    Week,
    Month,
    Year,
    All,
    /// 用户指定的本地日期闭区间（复盘报表，T10.108）；同期对比取紧邻的上一段等长区间。
    /// `by_day_start` 只用于单日：从图表或异常提醒点进某一天时，取的是用户的那一天，不是日历日。
    Custom {
        start: NaiveDate,
        end: NaiveDate,
        by_day_start: bool,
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
                Ok(Self::Custom {
                    start,
                    end,
                    by_day_start: false,
                })
            }
            _ => Err(format!(
                "invalid range '{}'; expected today, week, month, year, all, or custom",
                value
            )),
        }
    }

    /// 单日自定义范围改按用户的一天取；多日范围不变，仍从零点起。
    pub(crate) fn following_day_start(self) -> Self {
        match self {
            Self::Custom { start, end, .. } if start == end => Self::Custom {
                start,
                end,
                by_day_start: true,
            },
            other => other,
        }
    }

    pub(crate) fn follows_day_start(self) -> bool {
        matches!(
            self,
            Self::Custom {
                by_day_start: true,
                ..
            }
        )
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
            Self::Custom { start, end, .. } => Some((start, end)),
            _ => None,
        }
    }

    /// 单日（今日或自定义单日）用小时桶，其余用日桶或月桶。
    pub(crate) fn uses_hour_buckets(self) -> bool {
        match self {
            Self::Today => true,
            Self::Custom { start, end, .. } => start == end,
            _ => false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct DayStart {
    hour: u32,
}

impl DayStart {
    /// 日历日，从零点起。只给「有意不跟随用户设置」的地方用。
    pub(crate) const CALENDAR: Self = Self { hour: 0 };

    /// 设置里的小时在读取时已夹到允许范围；这里再夹一次，旧文件里的坏值不会让统计崩溃。
    pub(crate) fn from_hour(hour: u8) -> Self {
        Self {
            hour: u32::from(hour.min(crate::settings::MAX_DAY_ROLLOVER_HOUR)),
        }
    }

    pub(crate) fn from_settings(app: &AppContext) -> Self {
        Self::from_hour(crate::settings::load_settings(app).day_rollover_hour)
    }

    /// 本机时钟下的今天：哪一天，从哪一刻开始。
    pub(crate) fn today(self, now: DateTime<Local>) -> (NaiveDate, DateTime<Local>) {
        let date = self.day_of(now.naive_local());
        let wall = self.begins(date);
        // 夏令时拨快时起始钟点可能不存在，取拨快之后的第一个整点。
        let began = Local
            .from_local_datetime(&wall)
            .earliest()
            .or_else(|| {
                Local
                    .from_local_datetime(&(wall + Duration::hours(1)))
                    .earliest()
            })
            .unwrap_or(now);
        (date, began)
    }

    /// 起始时刻的钟点，0–6。
    pub(crate) fn hour(self) -> u32 {
        self.hour
    }

    /// 本地钟面时刻属于哪一天：起始时刻之前算前一天。按钟面比较，夏令时换挡不影响归属。
    pub(crate) fn day_of(self, wall: NaiveDateTime) -> NaiveDate {
        if wall.hour() < self.hour {
            wall.date() - Duration::days(1)
        } else {
            wall.date()
        }
    }

    /// 账本时间文本（`YYYY-MM-DD HH:MM:SS`）属于哪一天，写成 `YYYY-MM-DD`。
    pub(crate) fn day_key(self, stored: &str) -> String {
        let calendar = stored.get(..10).unwrap_or_default();
        if self == Self::CALENDAR {
            return calendar.to_string();
        }
        NaiveDateTime::parse_from_str(stored, "%Y-%m-%d %H:%M:%S").map_or_else(
            |_| calendar.to_string(),
            |wall| self.day_of(wall).format("%Y-%m-%d").to_string(),
        )
    }

    /// 这一天开始的钟面时刻。
    pub(crate) fn begins(self, day: NaiveDate) -> NaiveDateTime {
        day.and_time(NaiveTime::from_hms_opt(self.hour, 0, 0).expect("day start hour is valid"))
    }

    /// `now` 所在周期的起点（钟面时刻）；`all` 没有起点。
    pub(crate) fn period_start(
        self,
        range: StatsRange,
        now: NaiveDateTime,
    ) -> Option<NaiveDateTime> {
        let today = self.day_of(now);
        let first_of = |month| {
            midnight(
                NaiveDate::from_ymd_opt(now.year(), month, 1).expect("first of month is valid"),
            )
        };
        match range {
            StatsRange::Today => Some(self.begins(today)),
            StatsRange::Week => {
                let monday = today - Duration::days(today.weekday().num_days_from_monday().into());
                Some(self.begins(monday))
            }
            StatsRange::Month => Some(first_of(now.month())),
            StatsRange::Year => Some(first_of(1)),
            StatsRange::Custom {
                start,
                by_day_start,
                ..
            } => Some(if by_day_start {
                self.begins(start)
            } else {
                midnight(start)
            }),
            StatsRange::All => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wall(value: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(value, "%Y-%m-%d %H:%M:%S").unwrap()
    }

    fn start(hour: u8, range: StatsRange, now: &str) -> String {
        DayStart::from_hour(hour)
            .period_start(range, wall(now))
            .unwrap()
            .to_string()
    }

    #[test]
    fn hours_before_the_day_start_belong_to_the_previous_day() {
        let day = |hour, at| DayStart::from_hour(hour).day_of(wall(at)).to_string();
        assert_eq!(day(4, "2026-10-20 03:59:59"), "2026-10-19");
        assert_eq!(day(4, "2026-10-20 04:00:00"), "2026-10-20");
        assert_eq!(day(0, "2026-10-20 00:00:00"), "2026-10-20");
        assert_eq!(day(4, "2026-01-01 02:00:00"), "2025-12-31");
    }

    #[test]
    fn today_begins_at_the_day_start_hour_of_the_machine() {
        let now = Local
            .from_local_datetime(&wall("2026-06-02 02:00:00"))
            .unwrap();
        let (date, began) = DayStart::from_hour(4).today(now);
        assert_eq!(date.to_string(), "2026-06-01");
        assert_eq!(began.naive_local(), wall("2026-06-01 04:00:00"));
        assert_eq!(DayStart::CALENDAR.today(now).0.to_string(), "2026-06-02");
    }

    #[test]
    fn today_and_week_follow_the_day_start_but_month_and_year_stay_on_the_calendar() {
        // 2026-06-01 是周一，也是月初：凌晨两点仍是上周日，但已经是六月。
        let now = "2026-06-01 02:00:00";
        assert_eq!(start(4, StatsRange::Today, now), "2026-05-31 04:00:00");
        assert_eq!(start(4, StatsRange::Week, now), "2026-05-25 04:00:00");
        assert_eq!(start(4, StatsRange::Month, now), "2026-06-01 00:00:00");
        assert_eq!(start(4, StatsRange::Year, now), "2026-01-01 00:00:00");
        assert_eq!(start(0, StatsRange::Week, now), "2026-06-01 00:00:00");
    }
}
