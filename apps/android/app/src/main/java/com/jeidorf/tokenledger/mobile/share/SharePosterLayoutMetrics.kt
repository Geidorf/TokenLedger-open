package com.jeidorf.tokenledger.mobile.share

import kotlin.math.floor

// 海报的版面编排几何：极简信号光带下段的直立字排位、数据海报趋势点的取点与横坐标、
// 连续成就日条卡的居中排布。纯几何、不碰 Paint，因此可以脱离 SharePosterRenderer
// 的共享画布状态独立成文件，并直接由 JVM 单测验证。

/** 极简信号光带下段两段直立字的排位：两段首字的顶边、逐字步长与字号（设计坐标）。 */
internal data class SignalLowerRibbonLayout(
    val outputTop: Float,
    val cacheTop: Float,
    val advance: Float,
    val size: Float
)

/**
 * 极简信号光带下段「输出」「缓存」两段直立字怎么排（T10.207）。
 *
 * 两段都放得进原槽位（输出首字顶边 1116、缓存 1302，步长 28、字号 26）时照旧不动。Token 按桌面规则
 * 写成 K 一位小数以后，常见的「输出360.0K」「缓存248.4K」各有 8 个字，照原槽位画会两段相叠、缓存段
 * 越过光带末端压到事实行的分隔线上。放不下时两段同比收紧：输出仍从 1116 起，隔一个空格位再接缓存；
 * 步长取让最后一字底边不越过 1490（事实行分隔线上沿 1495 之上）的最大整数，最多 28，字号 = 步长 − 2。
 * 两段永不相叠，也不越出光带。纯几何、不碰 Paint，放在顶层便于 JVM 单测（理由同 [formatNetSavedCny]）。
 */
internal fun signalLowerRibbonLayout(outputGlyphs: Int, cacheGlyphs: Int): SignalLowerRibbonLayout {
    val top = 1116f
    val slotCacheTop = 1302f
    val bottomLimit = 1490f
    val slotAdvance = 28f
    val slotSize = 26f
    val spacing = slotAdvance - slotSize
    val output = outputGlyphs.coerceAtLeast(1)
    val cache = cacheGlyphs.coerceAtLeast(1)
    val outputBottom = top + (output - 1) * slotAdvance + slotSize
    val cacheBottom = slotCacheTop + (cache - 1) * slotAdvance + slotSize
    if (outputBottom + 20f <= slotCacheTop && cacheBottom <= bottomLimit) {
        return SignalLowerRibbonLayout(top, slotCacheTop, slotAdvance, slotSize)
    }
    // 输出 n1 格 + 空 1 格 + 缓存 n2 格：最后一字底边 = top + (n1 + n2 + 1) × 步长 − spacing。
    val advance = minOf(slotAdvance, floor((bottomLimit - top + spacing) / (output + cache + 1)))
    return SignalLowerRibbonLayout(top, top + (output + 1) * advance, advance, advance - spacing)
}

/** 直立竖排实际画出的字数：与 `uprightVerticalText` 一样跳过空白。 */
internal fun uprightGlyphCount(value: String): Int = value.count { !it.isWhitespace() }

/** 数据海报只展示最近七个桶；曲线、日期和星期必须使用同一组桶。 */
internal fun scorecardTrendPoints(points: List<SharePoint>): List<SharePoint> = points.takeLast(7)

/** 数据海报趋势点和标签共用的横坐标，留出首尾居中标签的安全边距。 */
internal fun scorecardTrendXPositions(
    count: Int,
    left: Float = 84f,
    right: Float = 996f
): List<Float> {
    if (count <= 0) return emptyList()
    if (count == 1) return listOf((left + right) / 2f)
    return List(count) { index -> left + (right - left) * index / (count - 1f) }
}
