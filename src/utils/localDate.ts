// 主机本地日历日的键，以及按用户设的起始时刻算的「今天」。
//
// 这里的「本地」是**运行主机**的时区，不是设置里选的统计时区：时间段的东西按主机日历切，
// 选定时区的日期另由 `selectedZoneDay(timeZone, now)` 计算（行为分析用）。两者不能混用。
//
// 这个 `YYYY-MM-DD` 拼接此前散落在 9 个文件里（日期选择器、年热力图、行为分析预设、
// 异常分桶、开发 mock 等）。拼错任何一处都会让日桶错位一天，而错位只在跨时区或月末
// 才暴露，因此收成唯一实现。

/** `2026-10-24`：主机本地日历日的键。 */
export function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** 用户的「今天」：起始时刻（`day_rollover_hour`）之前仍算前一天。返回那一天正午，规则同后端 `DayStart`。 */
export function userDay(now: Date, dayStartHour: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getHours() < dayStartHour ? 1 : 0), 12);
}
