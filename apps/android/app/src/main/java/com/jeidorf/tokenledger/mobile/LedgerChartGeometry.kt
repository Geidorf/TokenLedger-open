package com.jeidorf.tokenledger.mobile

// 图表交互几何：热力格命中、tooltip 贴边、桶切分。
//
// 从 `LedgerUiLogic.kt` 拆出。全是纯几何计算（坐标 ↔ 数据索引），与文案无关，
// 因此可以脱离 Compose 直接测。

internal fun filterModelsForTool(
    allModels: List<ModelStat>,
    visibleModelsFallback: List<ModelStat>,
    selectedTool: ToolStat?
): List<ModelStat> {
    if (selectedTool != null) {
        val toolModelNames = selectedTool.models.keys
        return allModels.filter { it.name in toolModelNames }
    }
    return visibleModelsFallback
}

internal fun trendSeriesBuckets(
    comparison: UsageComparison?,
    fallback: List<TrendPoint>
): List<String> {
    if (comparison != null && comparison.current.series.isNotEmpty()) {
        return comparison.current.series.map { it.bucket }
    }
    return fallback.map { it.date }
}

internal fun shouldAnchorTooltipToRight(touchX: Float, chartWidth: Float): Boolean {
    return touchX < chartWidth * 0.5f
}

internal fun heatmapCellAtPosition(
    x: Float,
    y: Float,
    widthPx: Float,
    heightPx: Float,
    columns: Int,
    rows: Int = 7,
    gapPx: Float = 2f
): Pair<Int, Int>? {
    if (columns <= 0 || rows <= 0 || widthPx <= 0f || heightPx <= 0f) return null
    if (x < 0f || y < 0f || x >= widthPx || y >= heightPx) return null
    val cellWidth = ((widthPx - gapPx * (columns - 1)) / columns).coerceAtLeast(1f)
    val cellHeight = ((heightPx - gapPx * (rows - 1)) / rows).coerceAtLeast(1f)
    val col = (x / (cellWidth + gapPx)).toInt()
    val row = (y / (cellHeight + gapPx)).toInt()
    return if (col in 0 until columns && row in 0 until rows) col to row else null
}

internal fun isLandscapeOrCompactHeight(screenHeightDp: Int): Boolean = screenHeightDp < 500
