package com.jeidorf.tokenledger.mobile.share

import com.jeidorf.tokenledger.mobile.CurrencyUnit
import com.jeidorf.tokenledger.mobile.VALUE_UNAVAILABLE
import com.jeidorf.tokenledger.mobile.formatCurrencyAmountOrNull

// 海报的文案与数值格式化：缓存净节省金额、小时桶/按天桶的点位标签取舍。
// 全部是纯函数，放在顶层（不是 SharePosterRenderer 的成员）是为了让离线 JVM 单测
// 不触碰该 object 的 Paint 初始化，理由见下方 formatNetSaved 的 KDoc。

/**
 * 缓存净节省的金额写法（root R-36 P3-2，方案 §3.1；T10.154 A21）：走应用共用的金额格式
 * [formatCurrencyAmount]——`≈`、千分位、两位小数；0 < v < ¥0.01 写「<¥0.01」（不会四舍五入成
 * 自相矛盾的「¥0.00」）。呈现门槛已确保这里的净值恒为正。此前这里是不带千分位的 `¥%.2f`。
 * [value] 已换算成 [currency]（`ShareSummary.currency`，跟应用里选的显示币种一致）。
 *
 * 顶层函数，不是 `SharePosterRenderer` 的成员：Kotlin `object` 的所有非 `lazy` 属性会在对象
 * 第一次被访问时一起初始化，而 `SharePosterRenderer.paint` 在那一刻会真的构造一个
 * `android.graphics.Paint`；离线 JVM 单测用的桩 `android.jar` 没有对应的原生实现，哪怕只是
 * 调用这个和 Paint 无关的纯格式化函数，只要它是该 object 的成员，就会连带触发 `paint` 的
 * 初始化并抛 `UnsatisfiedLinkError`（已实测复现）。放在顶层可以绕开这个初始化，让 JVM 单测
 * 直接验证格式规则。
 */
internal fun formatNetSavedOrNull(value: Double, currency: CurrencyUnit): String? =
    formatCurrencyAmountOrNull(value, currency)

/** 同上，但就地渲染「不可得」；海报侧优先用 `...OrNull` 走资源（ADR-ARCH-321）。 */
internal fun formatNetSaved(value: Double, currency: CurrencyUnit): String =
    formatNetSavedOrNull(value, currency) ?: VALUE_UNAVAILABLE

/** 小时桶只保留一次时间标签，避免把 `11:00` 同时画进卡片的两个文字轨道。 */
internal fun isPosterHourPoint(point: SharePoint): Boolean =
    point.weekdayLabel == null && point.dateLabel.contains(':')

/** 回执卡在小时桶中不重复日期标签；按天桶仍保留星期与日期两层信息。 */
internal fun receiptPointLabels(point: SharePoint): Pair<String, String?> =
    if (isPosterHourPoint(point)) point.dateLabel to null else (point.weekdayLabel ?: point.dateLabel) to point.dateLabel
