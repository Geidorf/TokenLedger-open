//! 「某一刻属于哪一天、哪个周期」的唯一定义。
//!
//! 用户可以把每天的起始时刻调到 0–6 点。读账本的 SQL 不自己算日期：窗口边界在这里算好，
//! 由 `append_stats_filters_with_entity` 换成存储时间绑进 `WHERE`。
//!
//! 有意按日历算、不受起始时刻影响的有三处，都从这里取值而不是各自写零点：
//! - 本月、今年从 1 日零点起；自定义区间是用户点选的日历日期；
//! - 热力图与按日趋势的日期键（契约：所选时区的本地日期）；
//! - 行为分析与异常检测的日期、上传云端的按日分片，见各自传入的 [`DayStart::CALENDAR`]。

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime, Timelike};

use crate::app_paths::AppContext;
use crate::usage::{midnight, StatsRange};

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
            StatsRange::Custom { start, .. } => Some(midnight(start)),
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
