package com.jeidorf.tokenledger.mobile

import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters
import androidx.annotation.StringRes

// 看板统计的数据契约：`StatsData` 及其全部子结构与 wire 枚举。
//
// 从 `Models.kt` 拆出。字段名与取值对应 `docs/contracts/dashboard-stats-v2.md`；有效 Token
// 的派生（`effectiveTokens`）与饱和加法 `safeTokenAdd` 跟契约放在一起，因为「怎么算有效 Token」
// 是契约的一部分（输入 + 输出，缓存读写单列）。
//
// 注意：**字段顺序与默认值不能改**——有 6 处按位置构造这些数据类（预览、截图测试、解析器），
// 重排会让它们静默错位。
/** Token 派生加法遇到异常大值时饱和，避免 Long 回绕成负数并被静默丢弃。 */
internal fun safeTokenAdd(left: Long, right: Long): Long = when {
    left < 0L || right < 0L -> 0L
    else -> runCatching { Math.addExact(left, right) }.getOrElse { Long.MAX_VALUE }
}


/** 时间范围的叫法在资源里（ADR-ARCH-303）；本枚举保持无 Compose / 无 Resources 依赖。 */
enum class RangeKey(val rpcValue: String, @StringRes val labelRes: Int) {
    Today("today", R.string.range_today),
    Week("week", R.string.range_week),
    Month("month", R.string.range_month),
    Year("year", R.string.range_year),
    All("all", R.string.range_all),
    Custom("custom", R.string.range_custom)
}


data class Summary(
    val totalTokens: Long = 0,
    val inputTokens: Long = 0,
    val outputTokens: Long = 0,
    val cachedTokens: Long = 0,
    /** 缓存读/写数值保留旧端兼容；是否显式存在必须看 cacheSplitKnown。 */
    val cacheReadTokens: Long = 0,
    val cacheWriteTokens: Long = 0,
    /** 缓存读取节省（毛值，等于 cacheSavings?.readSavedUsd）。缺失/null/非法一律为 null，不得回退到 0（GLB-01）。 */
    val cacheSavedUsd: Double? = null,
    val totalCost: Double = 0.0,
    val totalRequests: Long = 0,
    val avgTokensPerReq: Long = 0,
    val cacheSplitKnown: Boolean = cacheReadTokens != 0L || cacheWriteTokens != 0L,
    /**
     * 缓存净节省明细（契约 §2.4，T10.162）。出现条件与 cacheReadTokens/cacheWriteTokens 完全相同：
     * 缺失即不可得，绝不补 0。追加在末尾以兼容既有 Kotlin 位置参数调用。
     */
    val cacheSavings: CacheSavings? = null
) {
    /**
     * 有效 Token（输入+输出），在客户端计算，因此即使云端仍是旧口径
     * （totalTokens 含缓存），主面板数字也一致正确。
     */
    val effectiveTokens: Long get() = safeTokenAdd(inputTokens, outputTokens)
}


/** 缓存净节省的价格来源：本机当前价格表，或云端按上传设备当时价格表冻结（B 期）。 */
enum class CacheSavingsPriceBasis(val wireValue: String) {
    LocalPrices("local-prices"),
    UploadedPrices("uploaded-prices")
}


/**
 * 缓存净节省明细（契约 `dashboard-stats-v2.md` §2.4，方案 `cache-savings-net-v1.md` §3.1/§4.1）。
 * `netSavedUsd` 可为负（写入溢价高于读取节省）；两个 fallback 字段是单价来自兜底而非价格表列价的
 * Token 数（非负整数，各自不超过同一 summary 的 cacheReadTokens/cacheWriteTokens）。
 */
data class CacheSavings(
    val readSavedUsd: Double,
    val writePremiumUsd: Double,
    val netSavedUsd: Double,
    val fallbackPricedReadTokens: Long,
    val fallbackPricedWriteTokens: Long,
    val priceBasis: CacheSavingsPriceBasis
)


data class ToolStat(
    val name: String,
    val input: Long,
    val output: Long,
    val cached: Long,
    val total: Long,
    /** 缺失表示费用不可得；真实 0 必须保留为 0.0。 */
    val cost: Double? = null,
    val requests: Long,
    /** 缺失表示来源无法证明；真实 0 必须保留为 0。 */
    val cacheRead: Long? = null,
    val cacheWrite: Long? = null,
    val models: Map<String, Long> = emptyMap(),
    val heatmap: Map<String, Long> = emptyMap()
) {
    /** 有效 Token（输入+输出），客户端计算，口径与桌面端一致。 */
    val effectiveTokens: Long get() = safeTokenAdd(input, output)
}

/** Token 为估算值（字符数推算）的工具，UI 以 ≈ 标注以示区分。 */
val ESTIMATED_TOOLS: Set<String> = setOf("antigravity", "trae")


data class ModelStat(
    val name: String,
    val total: Long,
    val requests: Long,
    val input: Long = 0,
    val output: Long = 0,
    val cached: Long = 0,
    /** 缺失表示费用不可得；真实 0 必须保留为 0.0。 */
    val cost: Double? = null,
    val heatmap: Map<String, Long> = emptyMap(),
    /** 缓存读/写拆分；来源未返回时为 null（缺失≠0，不得把合计伪装成命中缓存）。 */
    val cacheRead: Long? = null,
    val cacheWrite: Long? = null
) {
    /** 有效 Token（输入+输出），客户端计算，口径与桌面端一致；输入输出为 0 时不回退到 total。 */
    val effectiveTokens: Long get() = safeTokenAdd(input, output)
}


data class TrendPoint(
    val date: String,
    val values: Map<String, Long>,
    /** 该时间桶的请求数，来自新版 RPC 的保留键 __requests；旧版 RPC 没有该键时为 0。 */
    val requests: Long = 0
)


data class LogHistoryItem(
    val id: Long,
    val tool: String,
    val model: String,
    val inputTokens: Long,
    val outputTokens: Long,
    val cachedTokens: Long,
    val cacheWriteTokens: Long = 0,
    /** 旧明细可能没有费用；不可得和确实为 0 的记录不能合并。 */
    val cost: Double?,
    val timestamp: String,
    val sessionId: String,
    val machineId: String,
    /** 云端详情页是小时聚合行；旧主 RPC 未返回时为 0。 */
    val requests: Long = 0
) {
    /** 有效 Token（输入+输出），客户端计算。 */
    val effectiveTokens: Long get() = safeTokenAdd(inputTokens, outputTokens)
}


/** v2 RPC capability is recorded per response; unavailable never means an empty metric. */
data class DashboardCapabilities(
    val comparison: Boolean = false,
    val details: Boolean = false,
    val entityDashboard: Boolean = false,
    val multiFilterSearch: Boolean = false,
    /** true 才表示生产者按 Stats v2 §2.4 生成了可信的缓存净节省对象。 */
    val cacheSavings: Boolean = false
)


data class StatsQueryEcho(
    val range: String? = null,
    val timezone: String? = null,
    val machine: String? = null,
    val tool: String? = null,
    val model: String? = null,
    val tokenMode: String? = null,
    val machines: List<String> = DashboardQueryContract.legacyMachineValues(machine),
    val tools: List<String> = DashboardQueryContract.legacyOptionalValues("tools", tool),
    val models: List<String> = DashboardQueryContract.legacyOptionalValues("models", model),
    val search: String? = null,
    val start: String? = null,
    val end: String? = null
)


data class ComparisonWindow(
    val kind: String,
    val timezone: String,
    val bucket: String,
    val currentStart: String?,
    val currentEnd: String?,
    val previousStart: String?,
    val previousEnd: String?,
    val alignedThrough: String?
)


data class ComparisonSeriesPoint(
    val bucket: String,
    val tokens: Long,
    val requests: Long,
    val cost: Double
)


data class ComparisonPeriod(
    val summary: Summary,
    val series: List<ComparisonSeriesPoint>
)


data class MetricDelta(
    val absolute: Double,
    val percent: Double?,
    val direction: String
)


data class ComparisonDelta(
    val tokens: MetricDelta,
    val requests: MetricDelta,
    val cost: MetricDelta
)


data class UsageComparison(
    val window: ComparisonWindow,
    val current: ComparisonPeriod,
    val previous: ComparisonPeriod,
    val delta: ComparisonDelta
)


data class FilterOption(val value: String, val count: Long)


data class AvailableFilters(
    val tools: List<FilterOption> = emptyList(),
    val models: List<FilterOption> = emptyList(),
    val machines: List<FilterOption> = emptyList()
)


data class UsageDetailsPage(
    val items: List<LogHistoryItem>,
    val nextCursor: String?,
    val hasMore: Boolean,
    val totalCount: Long,
    val filteredSummary: Summary,
    val availableFilters: AvailableFilters,
    val granularity: String = "hour"
) {
    fun append(next: UsageDetailsPage): UsageDetailsPage {
        val merged = (items + next.items).distinctBy { "${it.timestamp}|${it.id}" }
        return copy(
            items = merged,
            nextCursor = next.nextCursor,
            hasMore = next.hasMore,
            totalCount = next.totalCount,
            filteredSummary = next.filteredSummary,
            availableFilters = next.availableFilters,
            granularity = next.granularity
        )
    }
}


data class EntityDescriptor(
    val kind: String,
    val tool: String?,
    val model: String?,
    val id: String = model ?: tool ?: ""
) {
    val label: String get() = id.ifBlank { model ?: tool ?: "未知来源" }
}


data class CompositionEntry(
    val value: String,
    val tokens: Long,
    val inputTokens: Long = 0,
    val outputTokens: Long = 0,
    val cachedTokens: Long = 0,
    val cacheWriteTokens: Long? = null,
    val requests: Long = 0,
    /** 缺失表示费用不可得；真实 0 必须保留为 0.0。 */
    val cost: Double? = null,
    /** 追加在末尾以兼容既有 Kotlin 位置参数调用。 */
    val cacheReadTokens: Long? = null,
    /** 只有输入、输出字段均由数据源显式提供且有效时，才可展示有效 Token。 */
    val effectiveTokensAvailable: Boolean = true
) {
    /**
     * 有效 Token 严格等于输入+输出。null 表示数据源未提供完整拆分；不得回退到 tokens。
     * 显式提供的 0+0 由 effectiveTokensAvailable 保留为真实 0。
     */
    val effectiveTokens: Long?
        get() = if (effectiveTokensAvailable) safeTokenAdd(inputTokens, outputTokens) else null
}


data class EntityComposition(
    val tools: List<CompositionEntry> = emptyList(),
    val models: List<CompositionEntry> = emptyList(),
    val machines: List<CompositionEntry> = emptyList()
)


data class EntityPeak(
    val bucket: String?,
    val tokens: Long,
    val requests: Long,
    val cost: Double
)


data class EntityActivity(
    val activeDays: Long,
    val firstSeenAt: String?,
    val lastSeenAt: String?
)


data class EntityDashboard(
    val entity: EntityDescriptor,
    val summary: Summary,
    val comparison: UsageComparison?,
    val composition: EntityComposition,
    val heatmap: Map<String, Long>,
    val peak: EntityPeak,
    val activity: EntityActivity,
    val historyPage: UsageDetailsPage,
    val granularity: String = "hour"
)


data class StatsMeta(
    val generatedAt: String?,
    val lastRefreshedAt: String?,
    val timezone: String?,
    val range: String?,
    val machine: String?,
    val stale: Boolean,
    val contractVersion: Int = 1,
    val query: StatsQueryEcho? = null,
    val entity: DashboardEntity? = null
)


enum class DailyCostsCoverageState(val wireValue: String) {
    Complete("complete"),
    Partial("partial")
}


enum class DailyCostStatus(val wireValue: String) {
    RecordedEstimate("recorded-estimate"),
    Unavailable("unavailable")
}


enum class DailyCostUnavailableReason(val wireValue: String) {
    IncompleteCoverage("incomplete-coverage"),
    MissingCost("missing-cost"),
    InvalidCost("invalid-cost"),
    LegacyZero("legacy-zero")
}


data class DailyCostsCoverage(
    val start: String?,
    val end: String,
    val timezone: String,
    val state: DailyCostsCoverageState
)


data class DailyCostDay(
    val date: String,
    val amountUsd: Double?,
    val status: DailyCostStatus,
    val reason: DailyCostUnavailableReason? = null
)


data class DailyCosts(
    val coverage: DailyCostsCoverage,
    val days: List<DailyCostDay>
)


data class StatsData(
    val summary: Summary,
    val tools: Map<String, ToolStat>,
    val models: Map<String, ModelStat>,
    val trends: List<TrendPoint>,
    val heatmap: Map<String, Long>,
    val history: List<LogHistoryItem>,
    val machines: List<String>,
    val meta: StatsMeta?,
    /** true 表示本次数据来自旧版 3 参 RPC 回退（无时区参数，日界按 UTC 解析）。 */
    val legacyRpc: Boolean = false,
    val comparison: UsageComparison? = null,
    val detailsPage: UsageDetailsPage? = null,
    val entityDashboard: EntityDashboard? = null,
    val capabilities: DashboardCapabilities = DashboardCapabilities(),
    /** null 表示云端尚未支持 T6.3；空列表表示支持但当前查询没有设备数据。 */
    val machineDistribution: List<CompositionEntry>? = null,
    /** null 表示旧响应、缺字段或整个可选扩展未通过严格契约校验。 */
    val dailyCosts: DailyCosts? = null,
    /** §2.6 逐日记录数；null 表示响应没带或未通过校验（与 [heatmapCost] 各自独立）。 */
    val heatmapRequests: Map<String, Long>? = null,
    /** §2.6 逐日费用（美元）；null 表示响应没带、有一天不可信或未通过校验。 */
    val heatmapCost: Map<String, Double>? = null
)


data class MobileSession(
    val accessToken: String,
    val refreshToken: String,
    val userId: String,
    val email: String,
    val expiresAtEpochSeconds: Long
)

