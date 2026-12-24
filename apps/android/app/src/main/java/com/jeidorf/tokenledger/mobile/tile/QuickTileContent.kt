package com.jeidorf.tokenledger.mobile.tile

import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
import com.jeidorf.tokenledger.mobile.quotaAvailableAccessibilityLabel
import com.jeidorf.tokenledger.mobile.widget.WidgetQuotaBarRow
import com.jeidorf.tokenledger.mobile.widget.WidgetState
import com.jeidorf.tokenledger.mobile.widget.WidgetUsage
import com.jeidorf.tokenledger.mobile.widget.formatWidgetWindowLabel
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.TextLookup
import com.jeidorf.tokenledger.mobile.widget.formatWidgetCostOrNull
import com.jeidorf.tokenledger.mobile.widget.formatQuotaBarReset

/**
 * 快捷设置磁贴（[LedgerQuickTileService]）显示什么。纯逻辑，便于 JVM 单测。
 *
 * 口径与额度条小组件相同（REQ-WIDGET-02）：写「可用 N%」，N = 100 − round(已用)；挑「最紧」的那个
 * 窗口 = 当前可用百分比最小的正常窗口，平手按额度条的截断优先级（主窗口在前）。没有正常窗口时退到
 * 历史窗口并写「历史」，再没有就写今日预估费用；都没有就如实写「暂无数据」，不补 0。
 * 有额度时副行只写来源，今日费用留在读屏描述里，不挤进那一行。
 * 数据只读应用与后台刷新写下的本地缓存（来自云端），磁贴自己不联网、不碰任何密钥。
 */
internal data class QuickTileContent(
    /** 磁贴主行。 */
    val label: String,
    /** 磁贴副行（Android 10 起才显示）；不支持副行时主行已经把来源带上。 */
    val subtitle: String?,
    /** 有一个能说清的数时点亮，否则显示为未激活。 */
    val active: Boolean,
    /** 读屏的状态描述（Android 11 起）。 */
    val stateDescription: String
)

internal fun quickTileContent(
    state: WidgetState,
    costMasked: Boolean,
    supportsSubtitle: Boolean = true,
    /** 本地今天零点；给出时，零点前写入缓存的「今日」费用不再当作今天的数（跨天后手机离线或令牌过期）。 */
    todayStartEpochMs: Long? = null,
    look: TextLookup
): QuickTileContent {
    val ready = when (state) {
        WidgetState.NeedLogin -> return QuickTileContent(
            label = "TokenLedger",
            subtitle = look.text(R.string.tile_signed_out),
            active = false,
            stateDescription = look.text(R.string.tile_signed_out_a11y)
        )
        WidgetState.NoData -> return noData(look)
        is WidgetState.Ready -> state
    }
    val usage = ready.usage?.takeIf {
        it.range == com.jeidorf.tokenledger.mobile.widget.WidgetRange.Today && isCurrentDay(it, todayStartEpochMs)
    }
    val cost = usage?.let {
        look.text(R.string.tile_today_cost, formatWidgetCostOrNull(it.cost, it.currency, costMasked) ?: look.text(R.string.common_unavailable))
    }
    val tightest = tightestQuotaRow(ready.quota?.rows.orEmpty())
    if (tightest != null) {
        val percent = tightest.availablePercent ?: return noData(look)
        val stale = tightest.status == QuotaProviderStatus.Stale
        val value = if (stale) {
            look.text(R.string.tile_stale_percent, percent)
        } else {
            look.text(R.string.tile_available_percent, percent)
        }
        val source = quickTileSourceName(tightest, look)
        // 副行只写来源：磁贴由系统画、只有一行、宽度各家不同，再接上今日费用会被省略号吃掉金额
        //（「今日 ≈$…」比不写更糟）。有额度时费用只进读屏；没有额度时费用自己占主行。
        val sub = listOfNotNull(source, if (stale) look.text(R.string.tile_pending_refresh) else null)
            .joinToString(" · ")
        val spoken = buildList {
            add(source)
            add(
                if (stale) {
                    look.text(R.string.tile_stale_a11y, percent)
                } else {
                    quotaAvailableAccessibilityLabel(percent, look)
                }
            )
            tightest.resetAtMillis
                ?.let { add(formatQuotaBarReset(it - System.currentTimeMillis(), look)) }
            usage?.let { add(costSpoken(it, costMasked, look)) }
        }.joinToString(look.text(R.string.tile_clause_separator))
        return if (supportsSubtitle) {
            QuickTileContent(value, sub, active = !stale, stateDescription = spoken)
        } else {
            QuickTileContent("$source $value", null, active = !stale, stateDescription = spoken)
        }
    }
    if (usage != null && cost != null) {
        return QuickTileContent(
            label = cost,
            subtitle = if (supportsSubtitle) look.text(R.string.tile_quota_unsynced) else null,
            active = true,
            stateDescription = look.text(
                R.string.tile_quota_unsynced_a11y,
                costSpoken(usage, costMasked, look)
            )
        )
    }
    return noData(look)
}

/**
 * 交给系统的 `contentDescription`。Android 11 起完整的读屏文字走 `stateDescription`，这里只给
 * 看得见的两行，免得念两遍；更早的系统没有 `stateDescription`，就把完整的那段（含今日费用，
 * 已按「隐藏费用」处理）放在这里，否则副行不再带的费用在这些系统上就读不到了。
 */
internal fun quickTileContentDescription(content: QuickTileContent, sdkInt: Int): String =
    if (sdkInt >= 30) listOfNotNull(content.label, content.subtitle).joinToString("，") else content.stateDescription

/** 最紧的窗口：先正常窗口里可用最少的，没有再看历史窗口；平手按额度条的截断优先级。 */
internal fun tightestQuotaRow(rows: List<WidgetQuotaBarRow>): WidgetQuotaBarRow? {
    val order = compareBy<WidgetQuotaBarRow>({ it.availablePercent }, { it.rank })
    return rows.filter { it.status == QuotaProviderStatus.Ok && it.availablePercent != null }.minWithOrNull(order)
        ?: rows.filter { it.status == QuotaProviderStatus.Stale && it.availablePercent != null }.minWithOrNull(order)
}

/** 「Claude 5 小时」「Codex 替代·每周」。 */
internal fun quickTileSourceName(row: WidgetQuotaBarRow, look: TextLookup): String = listOfNotNull(
    row.compactProviderName,
    row.windowLabel?.let { formatWidgetWindowLabel(it, row.roleSubstitute, look) }
).joinToString(" ")

private fun isCurrentDay(usage: WidgetUsage, todayStartEpochMs: Long?): Boolean {
    if (todayStartEpochMs == null) return true
    val savedAt = usage.savedAtEpochMillis ?: return false
    return savedAt >= todayStartEpochMs
}

private fun costSpoken(usage: WidgetUsage, costMasked: Boolean, look: TextLookup): String =
    if (costMasked) {
        look.text(R.string.tile_cost_hidden_a11y)
    } else {
        look.text(
            R.string.tile_cost_a11y,
            formatWidgetCostOrNull(usage.cost, usage.currency) ?: look.text(R.string.common_unavailable)
        )
    }

private fun noData(look: TextLookup) = QuickTileContent(
    label = "TokenLedger",
    subtitle = look.text(R.string.tile_no_data),
    active = false,
    stateDescription = look.text(R.string.tile_no_data_a11y)
)
