package com.jeidorf.tokenledger.mobile.ui.split

import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.isKnownCost
import androidx.annotation.PluralsRes
import androidx.annotation.StringRes
import com.jeidorf.tokenledger.mobile.R

/** 用量拆分的维度，与桌面「用量拆分」同名同序。 */
internal enum class SplitDimension(@param:StringRes val labelRes: Int, @param:PluralsRes val countRes: Int) {
    Agent(R.string.split_dimension_agent, R.plurals.count_agents),
    Model(R.string.split_dimension_model, R.plurals.count_models),
    Device(R.string.split_dimension_device, R.plurals.count_devices),
    Account(R.string.split_dimension_account, R.plurals.count_accounts)
}

/** 拆分指标：Token 跟随概览的 Token 口径，记录数是账本行数，费用是预估。 */
internal enum class SplitMetric(@param:StringRes val labelRes: Int) {
    Tokens(R.string.split_metric_tokens),
    Requests(R.string.hero_metric_records),
    Cost(R.string.ambient_metric_cost)
}

/** 一行拆分结果；[tokens] 为 null 表示数据源没给出完整的输入与输出，不按 0 显示。 */
internal data class SplitRow(
    val name: String,
    val tokens: Long?,
    val requests: Long,
    val cost: Double?
) {
    fun value(metric: SplitMetric): Double? = when (metric) {
        SplitMetric.Tokens -> tokens?.toDouble()
        SplitMetric.Requests -> requests.toDouble()
        SplitMetric.Cost -> cost?.takeIf(::isKnownCost)
    }
}

internal sealed interface SplitResult {
    /**
     * [rows] 已按所选指标降序排好；取不到值的行排在最后。[total] 是同一响应汇总里的合计
     * （占比的分母），汇总本身不可得时为 null，此时合计与占比都写不可得，不拿已知行之和充数。
     */
    data class Available(
        val rows: List<SplitRow>,
        val total: Double?,
        val unknownCount: Int
    ) : SplitResult

    data class Unavailable(@param:StringRes val reasonRes: Int) : SplitResult
}

/** 四种「拆不出来」的原因。**存资源 id、不存句子**：文案由渲染侧取（ADR-ARCH-363）。 */
internal val SPLIT_ACCOUNT_UNAVAILABLE = R.string.split_unavailable_account
internal val SPLIT_DEVICE_MISSING = R.string.split_unavailable_device_missing
internal val SPLIT_DEVICE_FILTERED = R.string.split_unavailable_device_filtered
internal val SPLIT_DEVICE_SINGLE = R.string.split_unavailable_device_single

/**
 * 把一份云端统计按 [dimension] 拆开。Agent 与模型来自 `tools` / `models`，设备来自
 * `machineDistribution`；账号（网关供应商）云端没有，如实返回不可用，不从其他字段推断。
 */
internal fun splitUsage(
    stats: StatsData,
    dimension: SplitDimension,
    metric: SplitMetric,
    tokenMode: TokenDisplayMode,
    machineFiltered: Boolean
): SplitResult {
    val rows = when (dimension) {
        SplitDimension.Agent -> stats.tools.values.map {
            SplitRow(it.name, displayedTokenCount(tokenMode, it.effectiveTokens, it.cached), it.requests, it.cost)
        }
        SplitDimension.Model -> stats.models.values.map {
            SplitRow(it.name, displayedTokenCount(tokenMode, it.effectiveTokens, it.cached), it.requests, it.cost)
        }
        SplitDimension.Device -> {
            if (machineFiltered) return SplitResult.Unavailable(SPLIT_DEVICE_FILTERED)
            val machines = stats.machineDistribution ?: return SplitResult.Unavailable(SPLIT_DEVICE_MISSING)
            if (machines.size == 1) return SplitResult.Unavailable(SPLIT_DEVICE_SINGLE)
            machines.map { entry ->
                SplitRow(
                    entry.value,
                    entry.effectiveTokens?.let { displayedTokenCount(tokenMode, it, entry.cachedTokens) },
                    entry.requests,
                    entry.cost
                )
            }
        }
        SplitDimension.Account -> return SplitResult.Unavailable(SPLIT_ACCOUNT_UNAVAILABLE)
    }
    val sorted = rows.sortedWith(
        compareByDescending<SplitRow> { it.value(metric) ?: Double.NEGATIVE_INFINITY }.thenBy { it.name }
    )
    val summary = stats.summary
    val total = when (metric) {
        SplitMetric.Tokens -> displayedTokenCount(tokenMode, summary.effectiveTokens, summary.cachedTokens).toDouble()
        SplitMetric.Requests -> summary.totalRequests.toDouble()
        SplitMetric.Cost -> summary.totalCost.takeIf(::isKnownCost)
    }
    return SplitResult.Available(sorted, total, sorted.count { it.value(metric) == null })
}

/** 占比文案用的百分数（0–100）；合计为 0、不可得或行值取不到时为 null。 */
internal fun SplitResult.Available.sharePercent(row: SplitRow, metric: SplitMetric): Double? {
    val value = row.value(metric) ?: return null
    val denominator = total ?: return null
    return if (denominator > 0.0) value / denominator * 100.0 else null
}
