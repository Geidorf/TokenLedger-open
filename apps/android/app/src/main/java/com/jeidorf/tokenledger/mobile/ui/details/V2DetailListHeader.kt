package com.jeidorf.tokenledger.mobile.ui.details

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.TokenDisplayMode
import com.jeidorf.tokenledger.mobile.UsageDetailsPage
import com.jeidorf.tokenledger.mobile.displayedTokenCount
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.v2CacheHit
import com.jeidorf.tokenledger.mobile.v2FormatNumber
import com.jeidorf.tokenledger.mobile.v2FormatTokens
import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.renderLabel

/**
 * 合计行只带**数据**（ADR-ARCH-247）：记录数、Token 数、口径与缓存复用率。
 *
 * 以前它直接带三句渲染好的中文，于是 `detailListSummary` 这个纯函数把界面语言钉死在自己身上，
 * 而它的 JVM 测试也只能断言中文。现在文本由 `V2DetailListHeader` 用资源渲染。
 */
internal data class DetailListSummary(
    val recordCount: String,
    val tokenCount: String,
    val tokenMode: TokenDisplayMode,
    val cacheReuseRate: String?
)

/**
 * 请求列表上方的一行合计（重构 R2，对齐参考设计）：左边「N 条记录 · X 有效 Token」，右边缓存复用率。
 * 数字取自明细接口按当前筛选与搜索回传的 `filteredSummary`，和下面列出的行是同一口径；
 * 没有明细页（旧端只回 history）时不显示，避免拿全局汇总冒充筛选后的合计。
 */
internal fun detailListSummary(page: UsageDetailsPage?, mode: TokenDisplayMode): DetailListSummary? {
    page ?: return null
    val summary = page.filteredSummary
    val tokens = displayedTokenCount(mode, summary.effectiveTokens, summary.cachedTokens)
    // 不可证明时 `v2CacheHit` 返回 null（ADR-ARCH-255），不再靠比对占位符。
    val rate = v2CacheHit(summary)
    return DetailListSummary(
        recordCount = v2FormatNumber(summary.totalRequests),
        tokenCount = v2FormatTokens(tokens),
        tokenMode = mode,
        cacheReuseRate = rate
    )
}

@Composable
internal fun V2DetailListHeader(palette: MobileV2Palette, summary: DetailListSummary) {
    val res = LocalContext.current.resources
    val totals = res.getString(
        R.string.detail_list_totals,
        summary.recordCount,
        summary.tokenCount,
        summary.tokenMode.renderLabel(res)
    )
    val cacheReuse = summary.cacheReuseRate?.let { res.getString(R.string.detail_list_cache_reuse, it) }
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = LedgerSpace.xs)
            .semantics(mergeDescendants = true) { },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(LedgerSpace.sm)
    ) {
        Text(
            totals,
            color = palette.muted,
            style = LedgerType.meta,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f)
        )
        cacheReuse?.let {
            Text(it, color = palette.faint, style = LedgerType.meta, maxLines = 1)
        }
    }
}
