package com.jeidorf.tokenledger.mobile

import java.math.BigDecimal
import java.util.Locale
import org.json.JSONObject
import com.jeidorf.tokenledger.mobile.R
import androidx.annotation.StringRes
import com.jeidorf.tokenledger.mobile.formatCostForDisplayOrNull
import com.jeidorf.tokenledger.mobile.TextLookup

/**
 * 日历热力图的着色指标（契约 dashboard-stats-v2 §2.6）。有效 Token 一定有；记录数与费用
 * 是两个各自独立的可选字段，缺失就是不可得，不按 0 补，也不从别的字段推算。
 */
internal enum class HeatmapMetric(@StringRes val labelRes: Int, @StringRes val emptyLabelRes: Int) {
    Tokens(R.string.heatmap_metric_tokens, R.string.heatmap_empty_tokens),
    Requests(R.string.hero_metric_records, R.string.heatmap_empty_requests),
    Cost(R.string.ambient_metric_cost, R.string.heatmap_empty_cost)
}

/** 费用按微美元存进日历格的 Long，好与 Token、记录数共用同一套分位色阶。 */
internal const val HEATMAP_COST_MICROS_PER_USD = 1_000_000.0

/** 日历格数值的文字；数据类而不是函数，axis 仍能按值比较。 */
internal data class HeatmapValueFormat(
    val metric: HeatmapMetric = HeatmapMetric.Tokens,
    val currency: CurrencyUnit = CurrencyUnit.DEFAULT
) {
    fun format(value: Long, look: TextLookup): String = when (metric) {
        HeatmapMetric.Tokens -> v2FormatTokens(value)
        HeatmapMetric.Requests -> look.text(R.string.heatmap_requests_value, formatInteger(value))
        HeatmapMetric.Cost -> formatCostForDisplayOrNull(value / HEATMAP_COST_MICROS_PER_USD, currency = currency)
            ?: look.text(R.string.common_unavailable)
    }
}

/** 指标不可得时日历卡上的说明。 */
internal fun heatmapMetricUnavailableReason(metric: HeatmapMetric): Int = when (metric) {
    HeatmapMetric.Tokens -> R.string.insight_calendar_untrusted_coverage
    HeatmapMetric.Requests -> R.string.insight_calendar_requests_unavailable
    HeatmapMetric.Cost -> R.string.insight_calendar_cost_unavailable
}

/** 选中指标的逐日数值；该指标不可得时返回 null。 */
internal fun heatmapMetricValues(
    metric: HeatmapMetric,
    tokens: Map<String, Long>,
    requests: Map<String, Long>?,
    cost: Map<String, Double>?
): Map<String, Long>? = when (metric) {
    HeatmapMetric.Tokens -> tokens
    HeatmapMetric.Requests -> requests
    HeatmapMetric.Cost -> cost?.mapValues { (_, usd) -> Math.round(usd * HEATMAP_COST_MICROS_PER_USD) }
}

/**
 * 严格读 `heatmapRequests`：日期键必须与同一对象的 `heatmap` 完全一致，值是正整数。
 * 任何一处不合规就整项丢弃，不拿部分天当完整结果。
 */
internal fun parseHeatmapRequests(raw: JSONObject?, heatmap: Map<String, Long>): Map<String, Long>? {
    if (raw == null || !raw.hasSameKeys(heatmap)) return null
    return raw.keys().asSequence().associateWith { key ->
        val number = raw.opt(key) as? Number ?: return null
        val exact = runCatching { BigDecimal(number.toString()).longValueExact() }.getOrNull() ?: return null
        if (exact <= 0L) return null
        exact
    }
}

/** 严格读 `heatmapCost`（美元）：键与 `heatmap` 一致，值为非负有限数；否则整项丢弃。 */
internal fun parseHeatmapCost(raw: JSONObject?, heatmap: Map<String, Long>): Map<String, Double>? {
    if (raw == null || !raw.hasSameKeys(heatmap)) return null
    return raw.keys().asSequence().associateWith { key ->
        val value = (raw.opt(key) as? Number)?.toDouble() ?: return null
        if (!value.isFinite() || value < 0.0 || value * HEATMAP_COST_MICROS_PER_USD >= Long.MAX_VALUE) return null
        value
    }
}

private fun JSONObject.hasSameKeys(heatmap: Map<String, Long>): Boolean =
    length() == heatmap.size && keys().asSequence().all(heatmap::containsKey)
