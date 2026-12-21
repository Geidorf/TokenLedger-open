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

/** 读取可选数值字段：缺失、null 或非法值返回 null，区别于 optLong/optDouble 的 0 默认值。 */
private fun JSONObject.optLongOrNull(name: String): Long? {
    if (!has(name) || isNull(name)) return null
    val decimal = when (val value = opt(name)) {
        is Byte, is Short, is Int, is Long -> BigDecimal.valueOf((value as Number).toLong())
        is Number -> value.toString().toBigDecimalOrNull()
        is String -> value.trim().takeIf(String::isNotEmpty)?.toBigDecimalOrNull()
        else -> null
    } ?: return null
    return runCatching { decimal.longValueExact() }.getOrNull()
}

private fun JSONObject.optFiniteNonNegativeDoubleOrNull(name: String): Double? {
    if (!has(name) || isNull(name)) return null
    val value = when (val raw = opt(name)) {
        is Number -> raw.toDouble()
        is String -> raw.toDoubleOrNull()
        else -> null
    }
    return value?.takeIf { it.isFinite() && it >= 0.0 }
}

/**
 * 严格数值读取：只接受 JSON number（拒绝字符串等其他类型），缺失/null/非有限值一律返回 null。
 * 用于 cacheSavings 的三个金额字段——契约要求「金额必须是有限的 JSON number，字符串不接受」。
 */
private fun JSONObject.strictFiniteDoubleOrNull(name: String): Double? {
    if (!has(name) || isNull(name)) return null
    val value = opt(name) as? Number ?: return null
    return value.toDouble().takeIf(Double::isFinite)
}

/** JS `Number.isSafeInteger` 的安全整数上界：2^53 − 1。 */
private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991L

/**
 * 严格安全整数读取：只接受 JSON number 类型、值为整数、且落在 [0, 2^53−1]（与 TS
 * `tokenCount`/`Number.isSafeInteger` 对齐）。字符串（即便数值上合法）、小数、负数、
 * 超出安全整数范围的值、缺失、null 一律返回 null。用于 cacheSavings 的两个兜底计数与
 * 对象内部重新核验的拆分三元组（root R-36 P2-1）——既有的 optLongOrNull/longValue
 * 对字符串和小数更宽松，是为兼容旧端的拆分字段本身保留的，不在这里复用。
 */
private fun JSONObject.strictSafeIntegerOrNull(name: String): Long? {
    if (!has(name) || isNull(name)) return null
    val raw = opt(name) as? Number ?: return null
    val decimal = when (raw) {
        is Byte, is Short, is Int, is Long -> BigDecimal.valueOf(raw.toLong())
        else -> raw.toString().toBigDecimalOrNull() ?: return null
    }
    val exact = runCatching { decimal.longValueExact() }.getOrNull() ?: return null
    return exact.takeIf { it in 0L..MAX_SAFE_INTEGER }
}

internal fun provenCacheSplit(cached: Long, read: Long?, write: Long?): Pair<Long, Long>? {
    if (read == null || write == null || cached < 0L || read < 0L || write < 0L) return null
    return if (runCatching { Math.addExact(read, write) }.getOrNull() == cached) read to write else null
}

object StatsJson {
    fun parse(raw: String): StatsData {
        val root = JSONObject(raw)
        val summary = parseSummary(requireCoreSummary(root.optJSONObject("summary")))
        val tools = parseTools(requireObject(root, "tools"))
        val models = parseModels(requireObject(root, "models"))
        val trends = parseTrends(requireArray(root, "trends"))
        val heatmap = parseLongMap(requireObject(root, "heatmap"))
        val history = parseHistory(requireArray(root, "history"), strict = true)
        val machines = parseStringList(root.optJSONArray("machines"))
        val metaObject = root.optJSONObject("meta")
        val meta = metaObject?.let(::parseMeta)
        val comparison = root.optJSONObject("comparison")?.let(::parseComparison)
        return StatsData(
            summary = summary,
            tools = tools,
            models = models,
            trends = trends,
            heatmap = heatmap,
            history = history,
            machines = machines,
            meta = meta,
            machineDistribution = if (
                root.has("machineDistribution") && !root.isNull("machineDistribution")
            ) {
                parseComposition(root.optJSONArray("machineDistribution"))
            } else {
                null
            },
            legacyRpc = root.optBoolean("legacyRpc", false),
            comparison = comparison,
            // `historyPage` is the shared StatsData v2 contract name. Keep the
            // Android cache's older `detailsPage` alias readable during rollout.
            detailsPage = (root.optJSONObject("detailsPage")
                ?: root.optJSONObject("historyPage"))?.let(::parseDetailsPage),
            entityDashboard = root.optJSONObject("entityDashboard")?.let(::parseEntityDashboard),
            // Android caches historically stored capabilities at the root. New
            // network responses use the canonical `meta.capabilities` envelope.
            capabilities = (root.optJSONObject("capabilities")
                ?: metaObject?.optJSONObject("capabilities"))?.let(::parseCapabilities)
                ?: DashboardCapabilities(),
            dailyCosts = if (root.has("dailyCosts") && !root.isNull("dailyCosts")) {
                root.optJSONObject("dailyCosts")?.let {
                    parseDailyCosts(it, meta, root.optJSONObject("comparison")?.optJSONObject("window"))
                }
            } else {
                null
            },
            heatmapRequests = parseHeatmapRequests(root.optJSONObject("heatmapRequests"), heatmap),
            heatmapCost = parseHeatmapCost(root.optJSONObject("heatmapCost"), heatmap)
        )
    }

    internal fun dailyCostsToJson(dailyCosts: DailyCosts): JSONObject = JSONObject()
        .put("coverage", JSONObject()
            .put("start", dailyCosts.coverage.start ?: JSONObject.NULL)
            .put("end", dailyCosts.coverage.end)
            .put("timezone", dailyCosts.coverage.timezone)
            .put("state", dailyCosts.coverage.state.wireValue))
        .put("days", JSONArray().apply {
            dailyCosts.days.forEach { day ->
                put(JSONObject()
                    .put("date", day.date)
                    .put("amountUsd", day.amountUsd ?: JSONObject.NULL)
                    .put("status", day.status.wireValue)
                    .apply { day.reason?.let { put("reason", it.wireValue) } })
            }
        })

    fun parseComparison(raw: String): UsageComparison? =
        raw.takeIf(String::isNotBlank)?.let { parseComparison(JSONObject(it)) }

    fun parseDetailsPage(raw: String): UsageDetailsPage = parseDetailsPage(JSONObject(raw))

    fun parseEntityDashboard(raw: String): EntityDashboard = parseEntityDashboard(JSONObject(raw))

    internal fun parseMeta(raw: String): StatsMeta? = JSONObject(raw)
        .optJSONObject("meta")
        ?.let(::parseMeta)

    internal fun comparisonToJson(comparison: UsageComparison): JSONObject = JSONObject()
        .put("window", JSONObject()
            .put("kind", comparison.window.kind)
            .put("timezone", comparison.window.timezone)
            .put("bucket", comparison.window.bucket)
            .putNullable("currentStart", comparison.window.currentStart)
            .putNullable("currentEnd", comparison.window.currentEnd)
            .putNullable("previousStart", comparison.window.previousStart)
            .putNullable("previousEnd", comparison.window.previousEnd)
            .putNullable("alignedThrough", comparison.window.alignedThrough))
        .put("current", periodToJson(comparison.current))
        .put("previous", periodToJson(comparison.previous))
        .put("delta", JSONObject()
            .put("tokens", deltaToJson(comparison.delta.tokens))
            .put("requests", deltaToJson(comparison.delta.requests))
            .put("cost", deltaToJson(comparison.delta.cost)))

    internal fun detailsPageToJson(page: UsageDetailsPage): JSONObject = JSONObject()
        .put("items", JSONArray().apply { page.items.forEach { put(historyToJson(it)) } })
        .putNullable("nextCursor", page.nextCursor)
        .put("hasMore", page.hasMore)
        .put("totalCount", page.totalCount)
        .put("filteredSummary", summaryToJson(page.filteredSummary))
        .put("availableFilters", JSONObject()
            .put("tools", filtersToJson(page.availableFilters.tools))
            .put("models", filtersToJson(page.availableFilters.models))
            .put("machines", filtersToJson(page.availableFilters.machines)))
        .put("granularity", page.granularity)

    internal fun entityDashboardToJson(dashboard: EntityDashboard): JSONObject = JSONObject()
        .put("entity", JSONObject()
            .put("kind", dashboard.entity.kind)
            .put("id", dashboard.entity.id)
            .putNullable("tool", dashboard.entity.tool)
            .putNullable("model", dashboard.entity.model))
        .put("summary", summaryToJson(dashboard.summary))
        .put("comparison", dashboard.comparison?.let(::comparisonToJson) ?: JSONObject.NULL)
        .put("composition", JSONObject()
            .put("tools", compositionToJson(dashboard.composition.tools))
            .put("models", compositionToJson(dashboard.composition.models))
            .put("machines", compositionToJson(dashboard.composition.machines)))
        .put("heatmap", JSONObject().apply {
            dashboard.heatmap.forEach { (key, value) -> put(key, value) }
        })
        .put("peak", JSONObject()
            .putNullable("bucket", dashboard.peak.bucket)
            .put("tokens", dashboard.peak.tokens)
            .put("requests", dashboard.peak.requests)
            .put("cost", dashboard.peak.cost))
        .put("activity", JSONObject()
            .put("activeDays", dashboard.activity.activeDays)
            .putNullable("firstSeenAt", dashboard.activity.firstSeenAt)
            .putNullable("lastSeenAt", dashboard.activity.lastSeenAt))
        .put("historyPage", detailsPageToJson(dashboard.historyPage))
        .put("granularity", dashboard.granularity)

    internal fun capabilitiesToJson(capabilities: DashboardCapabilities): JSONObject = JSONObject()
        .put("comparison", capabilities.comparison)
        .put("details", capabilities.details)
        .put("entityDashboard", capabilities.entityDashboard)
        .put("multiFilterSearch", capabilities.multiFilterSearch)
        .put("cacheSavings", capabilities.cacheSavings)

    internal fun parseSummary(obj: JSONObject?): Summary {
        if (obj == null) return Summary()
        val cachedTokens = obj.longValue("cachedTokens")
        val cacheReadTokens = obj.optLongOrNull("cacheReadTokens")
        val cacheWriteTokens = obj.optLongOrNull("cacheWriteTokens")
        val cacheSplitKnown = cacheReadTokens != null && cacheWriteTokens != null &&
            cachedTokens >= 0L && cacheReadTokens >= 0L && cacheWriteTokens >= 0L &&
            runCatching { Math.addExact(cacheReadTokens, cacheWriteTokens) }.getOrNull() == cachedTokens
        // 毛值（读取节省）：缺失、null 或非法一律不可得，不得回退到 0（GLB-01，方案 A1/D2）。
        val cacheSavedUsd = obj.optFiniteNonNegativeDoubleOrNull("cacheSavedUsd")
        // cacheSavings 的出现条件与 cacheReadTokens/cacheWriteTokens 完全相同（契约 §2.4）。
        val cacheSavings = if (cacheReadTokens != null && cacheWriteTokens != null && cacheSplitKnown) {
            parseCacheSavings(obj)
        } else {
            null
        }
        return Summary(
            totalTokens = obj.longValue("totalTokens"),
            inputTokens = obj.longValue("inputTokens"),
            outputTokens = obj.longValue("outputTokens"),
            cachedTokens = cachedTokens,
            cacheReadTokens = cacheReadTokens ?: 0L,
            cacheWriteTokens = cacheWriteTokens ?: 0L,
            cacheSavedUsd = cacheSavedUsd,
            totalCost = obj.doubleValue("totalCost"),
            totalRequests = obj.longValue("totalRequests"),
            avgTokensPerReq = obj.longValue("avgTokensPerReq"),
            cacheSplitKnown = cacheSplitKnown,
            cacheSavings = cacheSavings
        )
    }

    private const val CACHE_SAVINGS_TOLERANCE = 1e-6

    /**
     * 解析 summary.cacheSavings（契约 §2.4）：任一校验不满足就整体丢弃，保留旧核心字段
     * （含 cacheSavedUsd）；未知附加键忽略。调用方只在 cacheSplitKnown 为真时调用，但
     * 那是给既有拆分字段用的宽松判定（兼容字符串/小数），这里对 cacheSavings 依赖的
     * 拆分三元组重新做严格安全整数校验（root R-36 P2-1），只让新对象更严，不改
     * Summary.cacheReadTokens/cacheWriteTokens/cacheSplitKnown 本身的既有语义。
     */
    private fun parseCacheSavings(summary: JSONObject): CacheSavings? {
        val raw = summary.optJSONObject("cacheSavings") ?: return null
        val cachedTokens = summary.strictSafeIntegerOrNull("cachedTokens") ?: return null
        val cacheReadTokens = summary.strictSafeIntegerOrNull("cacheReadTokens") ?: return null
        val cacheWriteTokens = summary.strictSafeIntegerOrNull("cacheWriteTokens") ?: return null
        if (runCatching { Math.addExact(cacheReadTokens, cacheWriteTokens) }.getOrNull() != cachedTokens) return null
        val readSaved = raw.strictFiniteDoubleOrNull("readSavedUsd")?.takeIf { it >= 0.0 } ?: return null
        val writePremium = raw.strictFiniteDoubleOrNull("writePremiumUsd")?.takeIf { it >= 0.0 } ?: return null
        val netSaved = raw.strictFiniteDoubleOrNull("netSavedUsd") ?: return null
        val tolerance = CACHE_SAVINGS_TOLERANCE * maxOf(1.0, readSaved + writePremium)
        if (kotlin.math.abs(netSaved - (readSaved - writePremium)) > tolerance) return null
        val fallbackRead = raw.strictSafeIntegerOrNull("fallbackPricedReadTokens")
            ?.takeIf { it in 0L..cacheReadTokens } ?: return null
        val fallbackWrite = raw.strictSafeIntegerOrNull("fallbackPricedWriteTokens")
            ?.takeIf { it in 0L..cacheWriteTokens } ?: return null
        val priceBasis = CacheSavingsPriceBasis.entries.firstOrNull {
            it.wireValue == raw.optString("priceBasis", "")
        } ?: return null
        // cacheSavedUsd 键存在且非 JSON null 时必须有限、且与 readSavedUsd 在同一容差内一致，
        // 否则整个 cacheSavings 扩展作废；键缺失或显式 null 不影响 cacheSavings 是否可信——
        // 必须直接读原始 JSON 键（而不是外层已经过 optFiniteNonNegativeDoubleOrNull 折叠过的
        // 值），否则「缺失」与「存在但是字符串/NaN/负数等垃圾值」会被误判成同一种情况
        // （root R-26；对齐 codex/T10.183-cache-net-local 的
        // src/utils/contracts/statsQuery.ts::parseCacheSavings）。
        if (summary.has("cacheSavedUsd") && !summary.isNull("cacheSavedUsd")) {
            val cacheSavedUsd = summary.strictFiniteDoubleOrNull("cacheSavedUsd")
            if (cacheSavedUsd == null || kotlin.math.abs(cacheSavedUsd - readSaved) > tolerance) return null
        }
        return CacheSavings(
            readSavedUsd = readSaved,
            writePremiumUsd = writePremium,
            netSavedUsd = netSaved,
            fallbackPricedReadTokens = fallbackRead,
            fallbackPricedWriteTokens = fallbackWrite,
            priceBasis = priceBasis
        )
    }

    private fun requireObject(parent: JSONObject, key: String): JSONObject =
        requireNotNull(parent.optJSONObject(key)) { "StatsData is missing required object $key" }

    private fun requireArray(parent: JSONObject, key: String): JSONArray =
        requireNotNull(parent.optJSONArray(key)) { "StatsData is missing required array $key" }

    private fun requireNumber(obj: JSONObject, key: String): Long {
        val value = obj.strictSafeIntegerOrNull(key)
        require(value != null) { "StatsData $key is invalid" }
        return value
    }

    private fun requireCoreSummary(obj: JSONObject?): JSONObject {
        requireNotNull(obj) { "StatsData is missing required summary" }
        listOf(
            "totalTokens",
            "inputTokens",
            "outputTokens",
            "cachedTokens",
            "totalCost",
            "totalRequests",
            "avgTokensPerReq"
        ).forEach { key ->
            val value = obj.opt(key)
            require(value is Number && value.toDouble().isFinite() && value.toDouble() >= 0.0) {
                "StatsData summary.$key is invalid"
            }
        }
        return obj
    }

    private fun parseTools(obj: JSONObject): Map<String, ToolStat> {
        val result = linkedMapOf<String, ToolStat>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            val item = requireObject(obj, key)
            listOf("input", "output", "cached", "total", "requests").forEach { requireNumber(item, it) }
            val split = provenCacheSplit(
                item.longValue("cached"),
                item.optLongOrNull("cacheRead"),
                item.optLongOrNull("cacheWrite")
            )
            result[key] = ToolStat(
                name = item.optString("name", key),
                input = item.longValue("input"),
                output = item.longValue("output"),
                cached = item.longValue("cached"),
                total = item.longValue("total"),
                cost = item.optFiniteNonNegativeDoubleOrNull("cost"),
                requests = item.longValue("requests"),
                cacheRead = split?.first,
                cacheWrite = split?.second,
                models = parseLongMap(item.optJSONObject("models")),
                heatmap = parseLongMap(item.optJSONObject("heatmap"))
            )
        }
        return result
    }

    private fun parseModels(obj: JSONObject): Map<String, ModelStat> {
        val result = linkedMapOf<String, ModelStat>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            val item = requireObject(obj, key)
            listOf("total", "requests").forEach { requireNumber(item, it) }
            // 旧云端模型项可只带 total/requests；显式提供的拆分数值仍须有效。
            listOf("input", "output", "cached").filter(item::has).forEach { requireNumber(item, it) }
            val split = provenCacheSplit(
                item.longValue("cached"),
                item.optLongOrNull("cacheRead"),
                item.optLongOrNull("cacheWrite")
            )
            result[key] = ModelStat(
                name = item.optString("name", key),
                total = item.longValue("total"),
                requests = item.longValue("requests"),
                input = item.longValue("input"),
                output = item.longValue("output"),
                cached = item.longValue("cached"),
                cost = item.optFiniteNonNegativeDoubleOrNull("cost"),
                heatmap = parseLongMap(item.optJSONObject("heatmap")),
                cacheRead = split?.first,
                cacheWrite = split?.second
            )
        }
        return result
    }

    private fun parseTrends(array: JSONArray): List<TrendPoint> {
        return buildList {
            for (i in 0 until array.length()) {
                val item = requireNotNull(array.optJSONObject(i)) { "StatsData item $i must be object" }
                val date = item.optString("date")
                val values = linkedMapOf<String, Long>()
                val keys = item.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    // "date" 与 "__" 前缀是保留键（如 __requests），不属于工具序列。
                    if (key != "date" && !key.startsWith("__")) values[key] = requireNumber(item, key)
                }
                val requests = if (item.has("__requests")) requireNumber(item, "__requests") else 0L
                add(TrendPoint(date, values, requests = requests))
            }
        }
    }

    private fun parseHistory(array: JSONArray?, strict: Boolean): List<LogHistoryItem> {
        if (array == null) return emptyList()
        return buildList {
            for (i in 0 until array.length()) {
                val item = if (strict) {
                    requireNotNull(array.optJSONObject(i)) { "StatsData item $i must be object" }
                } else {
                    array.optJSONObject(i) ?: continue
                }
                if (strict) {
                    listOf("inputTokens", "outputTokens", "cachedTokens").forEach { requireNumber(item, it) }
                    requireNumber(item, "id")
                    listOf("cacheWriteTokens", "requests").filter(item::has).forEach { requireNumber(item, it) }
                    if (item.has("cost") && !item.isNull("cost")) {
                        val cost = item.optFiniteNonNegativeDoubleOrNull("cost")
                        require(cost != null) { "StatsData history.cost is invalid" }
                    }
                }
                add(
                    LogHistoryItem(
                        id = item.longValue("id"),
                        tool = item.optString("tool"),
                        model = item.optString("model"),
                        inputTokens = item.longValue("inputTokens"),
                        outputTokens = item.longValue("outputTokens"),
                        cachedTokens = item.longValue("cachedTokens"),
                        cacheWriteTokens = item.longValue("cacheWriteTokens"),
                        cost = item.optFiniteNonNegativeDoubleOrNull("cost"),
                        timestamp = item.optString("timestamp"),
                        sessionId = item.optString("sessionId"),
                        machineId = item.optString("machineId"),
                        requests = item.longValue("requests")
                    )
                )
            }
        }
    }

    private fun parseComparison(obj: JSONObject): UsageComparison? {
        val window = obj.optJSONObject("window") ?: return null
        val current = obj.optJSONObject("current") ?: return null
        val previous = obj.optJSONObject("previous") ?: return null
        val delta = obj.optJSONObject("delta") ?: return null
        return UsageComparison(
            window = ComparisonWindow(
                kind = window.optString("kind"),
                timezone = window.optString("timezone"),
                bucket = window.optString("bucket"),
                currentStart = window.optNullableString("currentStart"),
                currentEnd = window.optNullableString("currentEnd"),
                previousStart = window.optNullableString("previousStart"),
                previousEnd = window.optNullableString("previousEnd"),
                alignedThrough = window.optNullableString("alignedThrough")
            ),
            current = parsePeriod(current),
            previous = parsePeriod(previous),
            delta = ComparisonDelta(
                tokens = parseDelta(delta.optJSONObject("tokens")),
                requests = parseDelta(delta.optJSONObject("requests")),
                cost = parseDelta(delta.optJSONObject("cost"))
            )
        )
    }

    private fun parseDailyCosts(
        obj: JSONObject,
        meta: StatsMeta?,
        comparisonWindow: JSONObject?
    ): DailyCosts? = runCatching {
        val coverageObject = obj.optJSONObject("coverage") ?: error("dailyCosts.coverage missing")
        val daysArray = obj.optJSONArray("days") ?: error("dailyCosts.days missing")
        val timezone = coverageObject.requiredString("timezone")
        val zone = ZoneId.of(timezone)
        val query = meta?.query ?: error("dailyCosts requires meta.query")
        require(meta.timezone == timezone && query.timezone == timezone)
        // Window metadata remains authoritative even when comparison periods are absent.
        require(comparisonWindow == null || !comparisonWindow.has("timezone") || comparisonWindow.opt("timezone") == timezone)
        val range = RangeKey.entries.firstOrNull { it.rpcValue == query.range }
            ?: error("dailyCosts query range invalid")

        val cutoffRaw = (comparisonWindow?.opt("currentEnd")?.takeUnless { it == JSONObject.NULL }
            ?: meta.generatedAt) as? String ?: error("dailyCosts cutoff missing or invalid")
        val cutoff = parseDailyCostsCutoff(cutoffRaw, zone)
            ?: error("dailyCosts cutoff invalid")
        val queryStart = query.start?.let(::parseDailyCostsDate)
        val queryEnd = query.end?.let(::parseDailyCostsDate)
        val expectedStart = when (range) {
            RangeKey.Today -> cutoff
            RangeKey.Week -> cutoff.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
            RangeKey.Month -> cutoff.withDayOfMonth(1)
            RangeKey.Year -> cutoff.withDayOfYear(1)
            RangeKey.All -> null
            RangeKey.Custom -> {
                require(queryStart != null && queryEnd != null && queryStart <= queryEnd)
                queryStart
            }
        }
        val expectedEnd = if (range == RangeKey.Custom) minOf(queryEnd!!, cutoff) else cutoff
        require(expectedStart == null || expectedStart <= expectedEnd)
        val coverageStartRaw = coverageObject.strictNullableString("start")
        val coverageEndRaw = coverageObject.requiredString("end")
        val coverageStart = coverageStartRaw?.let(::parseDailyCostsDate)
        val coverageEnd = parseDailyCostsDate(coverageEndRaw)
            ?: error("dailyCosts coverage end invalid")
        require(coverageStart == expectedStart && coverageEnd == expectedEnd)
        require((range == RangeKey.All) == (coverageStartRaw == null))

        val coverageState = DailyCostsCoverageState.entries.firstOrNull {
            it.wireValue == coverageObject.requiredString("state")
        } ?: error("dailyCosts coverage state invalid")
        var previousDate: LocalDate? = null
        val days = buildList {
            for (index in 0 until daysArray.length()) {
                val dayObject = daysArray.opt(index) as? JSONObject
                    ?: error("dailyCosts day must be object")
                val dateRaw = dayObject.requiredString("date")
                val date = parseDailyCostsDate(dateRaw) ?: error("dailyCosts day date invalid")
                val priorDate = previousDate
                require(priorDate == null || date > priorDate)
                require(date <= coverageEnd && (coverageStart == null || date >= coverageStart))
                previousDate = date

                val status = DailyCostStatus.entries.firstOrNull {
                    it.wireValue == dayObject.requiredString("status")
                } ?: error("dailyCosts day status invalid")
                val day = when (status) {
                    DailyCostStatus.RecordedEstimate -> {
                        val rawAmount = dayObject.opt("amountUsd")
                        require(rawAmount is Number)
                        val amount = rawAmount.toDouble()
                        require(amount.isFinite() && amount > 0.0)
                        require(!dayObject.has("reason"))
                        DailyCostDay(dateRaw, amount, status)
                    }
                    DailyCostStatus.Unavailable -> {
                        require(dayObject.has("amountUsd") && dayObject.isNull("amountUsd"))
                        val reason = DailyCostUnavailableReason.entries.firstOrNull {
                            it.wireValue == dayObject.requiredString("reason")
                        } ?: error("dailyCosts unavailable reason invalid")
                        DailyCostDay(dateRaw, null, status, reason)
                    }
                }
                if (coverageState == DailyCostsCoverageState.Partial) {
                    require(
                        day.status == DailyCostStatus.Unavailable &&
                            day.reason == DailyCostUnavailableReason.IncompleteCoverage
                    )
                }
                add(day)
            }
        }
        DailyCosts(
            coverage = DailyCostsCoverage(
                start = coverageStartRaw,
                end = coverageEndRaw,
                timezone = timezone,
                state = coverageState
            ),
            days = days
        )
    }.getOrNull()

    private fun parsePeriod(obj: JSONObject): ComparisonPeriod = ComparisonPeriod(
        summary = parseSummary(obj.optJSONObject("summary")),
        series = obj.optJSONArray("series").objects().map { point ->
            ComparisonSeriesPoint(
                bucket = point.optString("bucket"),
                tokens = point.longValue("tokens"),
                requests = point.longValue("requests"),
                cost = point.doubleValue("cost")
            )
        }
    )

    private fun parseDelta(obj: JSONObject?): MetricDelta = MetricDelta(
        absolute = obj?.doubleValue("absolute") ?: 0.0,
        percent = obj?.nullableDouble("percent"),
        direction = obj?.optString("direction", "flat") ?: "flat"
    )

    private fun parseDetailsPage(obj: JSONObject): UsageDetailsPage = UsageDetailsPage(
        items = parseHistory(obj.optJSONArray("items"), strict = false),
        nextCursor = obj.optNullableString("nextCursor"),
        hasMore = obj.optBoolean("hasMore", false),
        totalCount = obj.longValue("totalCount"),
        filteredSummary = parseSummary(obj.optJSONObject("filteredSummary")),
        availableFilters = obj.optJSONObject("availableFilters")?.let { filters ->
            AvailableFilters(
                tools = parseFilters(filters.optJSONArray("tools")),
                models = parseFilters(filters.optJSONArray("models")),
                machines = parseFilters(filters.optJSONArray("machines"))
            )
        } ?: AvailableFilters(),
        granularity = obj.optString("granularity", "hour")
    )

    private fun parseFilters(array: JSONArray?): List<FilterOption> = array.objects().map {
        FilterOption(value = it.optString("value"), count = it.longValue("count"))
    }.filter { it.value.isNotBlank() }

    private fun parseEntityDashboard(obj: JSONObject): EntityDashboard {
        val entity = obj.optJSONObject("entity") ?: JSONObject()
        val composition = obj.optJSONObject("composition") ?: JSONObject()
        val peak = obj.optJSONObject("peak") ?: JSONObject()
        val activity = obj.optJSONObject("activity") ?: JSONObject()
        return EntityDashboard(
            entity = EntityDescriptor(
                kind = entity.optString("kind"),
                tool = entity.optNullableString("tool"),
                model = entity.optNullableString("model"),
                id = entity.optNullableString("id")
                    ?: entity.optNullableString("model")
                    ?: entity.optNullableString("tool")
                    ?: ""
            ),
            summary = parseSummary(obj.optJSONObject("summary")),
            comparison = obj.optJSONObject("comparison")?.let(::parseComparison),
            composition = EntityComposition(
                tools = parseComposition(composition.optJSONArray("tools")),
                models = parseComposition(composition.optJSONArray("models")),
                machines = parseComposition(composition.optJSONArray("machines"))
            ),
            heatmap = parseLongMap(obj.optJSONObject("heatmap")),
            peak = EntityPeak(
                bucket = peak.optNullableString("bucket"),
                tokens = peak.longValue("tokens"),
                requests = peak.longValue("requests"),
                cost = peak.doubleValue("cost")
            ),
            activity = EntityActivity(
                activeDays = activity.longValue("activeDays"),
                firstSeenAt = activity.optNullableString("firstSeenAt"),
                lastSeenAt = activity.optNullableString("lastSeenAt")
            ),
            historyPage = obj.optJSONObject("historyPage")?.let(::parseDetailsPage)
                ?: UsageDetailsPage(emptyList(), null, false, 0, Summary(), AvailableFilters()),
            granularity = obj.optString("granularity", "hour")
        )
    }

    private fun parseComposition(array: JSONArray?): List<CompositionEntry> = array.objects().map {
        val inputTokens = it.optLongOrNull("inputTokens")?.takeIf { value -> value >= 0L }
        val outputTokens = it.optLongOrNull("outputTokens")?.takeIf { value -> value >= 0L }
        CompositionEntry(
            value = it.optString("value"),
            tokens = it.longValue("tokens"),
            inputTokens = inputTokens ?: 0L,
            outputTokens = outputTokens ?: 0L,
            cachedTokens = it.longValue("cachedTokens"),
            cacheWriteTokens = it.optLongOrNull("cacheWriteTokens"),
            requests = it.longValue("requests"),
            cost = it.optFiniteNonNegativeDoubleOrNull("cost"),
            cacheReadTokens = it.optLongOrNull("cacheReadTokens"),
            effectiveTokensAvailable = inputTokens != null && outputTokens != null
        )
    }.filter { it.value.isNotBlank() }

    private fun parseCapabilities(obj: JSONObject): DashboardCapabilities = DashboardCapabilities(
        comparison = obj.optBoolean("comparison", false),
        details = obj.optBoolean(
            "detailPagination",
            obj.optBoolean("details", false)
        ),
        entityDashboard = obj.optBoolean("entityDashboard", false),
        multiFilterSearch = obj.optBoolean("multiFilterSearch", false),
        cacheSavings = obj.optBoolean("cacheSavings", false)
    )

    private fun parseQuery(obj: JSONObject): StatsQueryEcho = DashboardQueryContract.readEcho(obj)

    private fun parseMeta(obj: JSONObject): StatsMeta = StatsMeta(
        generatedAt = obj.optNullableString("generatedAt"),
        lastRefreshedAt = obj.optNullableString("lastRefreshedAt"),
        timezone = obj.optNullableString("timezone"),
        range = obj.optNullableString("range"),
        machine = obj.optNullableString("machine"),
        stale = obj.optBoolean("stale", false),
        contractVersion = obj.optInt("contractVersion", 1),
        query = obj.optJSONObject("query")?.let(::parseQuery),
        entity = obj.optJSONObject("entity")?.let { entity ->
            DashboardQueryContract.normalizeEntity(
                DashboardEntity(
                    kind = entity.optString("kind"),
                    id = entity.optString("id")
                )
            )
        }
    )

    private fun periodToJson(period: ComparisonPeriod): JSONObject = JSONObject()
        .put("summary", summaryToJson(period.summary))
        .put("series", JSONArray().apply {
            period.series.forEach { point ->
                put(JSONObject()
                    .put("bucket", point.bucket)
                    .put("tokens", point.tokens)
                    .put("requests", point.requests)
                    .put("cost", point.cost))
            }
        })

    private fun deltaToJson(delta: MetricDelta): JSONObject = JSONObject()
        .put("absolute", delta.absolute)
        .put("percent", delta.percent ?: JSONObject.NULL)
        .put("direction", delta.direction)

    private fun filtersToJson(filters: List<FilterOption>): JSONArray = JSONArray().apply {
        filters.forEach { put(JSONObject().put("value", it.value).put("count", it.count)) }
    }

    internal fun compositionToJson(entries: List<CompositionEntry>): JSONArray = JSONArray().apply {
        entries.forEach { entry ->
            put(JSONObject()
                .put("value", entry.value)
                .put("tokens", entry.tokens)
                .put("cachedTokens", entry.cachedTokens)
                .put("requests", entry.requests)
                .apply {
                    if (entry.effectiveTokensAvailable) {
                        put("inputTokens", entry.inputTokens)
                        put("outputTokens", entry.outputTokens)
                    }
                    entry.cacheReadTokens?.let { put("cacheReadTokens", it) }
                    entry.cacheWriteTokens?.let { put("cacheWriteTokens", it) }
                    entry.cost?.let { put("cost", it) }
                })
        }
    }

    internal fun summaryToJson(summary: Summary): JSONObject = JSONObject()
        .put("totalTokens", summary.totalTokens)
        .put("inputTokens", summary.inputTokens)
        .put("outputTokens", summary.outputTokens)
        .put("cachedTokens", summary.cachedTokens)
        .put("totalCost", summary.totalCost)
        .put("totalRequests", summary.totalRequests)
        .put("avgTokensPerReq", summary.avgTokensPerReq)
        .apply {
            // 未知一律不写键，而不是写 JSON null 或 0（修 D2：GLB-01 不可得不得存成 0）。
            summary.cacheSavedUsd?.let { put("cacheSavedUsd", it) }
            if (summary.cacheSplitKnown) {
                put("cacheReadTokens", summary.cacheReadTokens)
                put("cacheWriteTokens", summary.cacheWriteTokens)
                // 与解析侧对称：只有拆分成立时才可能写出 cacheSavings，避免序列化出
                // 「对象存在但拆分未证明」这种解析侧一定会丢弃的形状。
                summary.cacheSavings?.let { put("cacheSavings", cacheSavingsToJson(it)) }
            }
        }

    internal fun cacheSavingsToJson(cacheSavings: CacheSavings): JSONObject = JSONObject()
        .put("readSavedUsd", cacheSavings.readSavedUsd)
        .put("writePremiumUsd", cacheSavings.writePremiumUsd)
        .put("netSavedUsd", cacheSavings.netSavedUsd)
        .put("fallbackPricedReadTokens", cacheSavings.fallbackPricedReadTokens)
        .put("fallbackPricedWriteTokens", cacheSavings.fallbackPricedWriteTokens)
        .put("priceBasis", cacheSavings.priceBasis.wireValue)

    internal fun historyToJson(item: LogHistoryItem): JSONObject = JSONObject()
        .put("id", item.id)
        .put("tool", item.tool)
        .put("model", item.model)
        .put("inputTokens", item.inputTokens)
        .put("outputTokens", item.outputTokens)
        .put("cachedTokens", item.cachedTokens)
        .put("cacheWriteTokens", item.cacheWriteTokens)
        .apply { item.cost?.takeIf { it.isFinite() && it >= 0.0 }?.let { put("cost", it) } }
        .put("timestamp", item.timestamp)
        .put("sessionId", item.sessionId)
        .put("machineId", item.machineId)
        .put("requests", item.requests)

    private fun parseStringList(array: JSONArray?): List<String> {
        if (array == null) return emptyList()
        return buildList {
            for (i in 0 until array.length()) {
                val value = array.optString(i, "")
                if (value.isNotBlank()) add(value)
            }
        }
    }

    private fun parseLongMap(obj: JSONObject?): Map<String, Long> {
        if (obj == null) return emptyMap()
        val result = linkedMapOf<String, Long>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            result[key] = requireNumber(obj, key)
        }
        return result
    }
}

private fun JSONArray?.objects(): List<JSONObject> {
    if (this == null) return emptyList()
    return buildList {
        for (index in 0 until length()) optJSONObject(index)?.let(::add)
    }
}

private fun JSONObject.nullableDouble(key: String): Double? =
    if (!has(key) || isNull(key)) null else doubleValue(key)

fun JSONObject.optNullableString(key: String): String? =
    if (!has(key) || isNull(key)) null else optString(key)

fun JSONObject.longValue(key: String): Long {
    val value = opt(key) ?: return 0
    return when (value) {
        is Number -> value.toLong()
        is String -> value.toDoubleOrNull()?.toLong() ?: 0
        else -> 0
    }
}

fun JSONObject.doubleValue(key: String): Double {
    val value = opt(key) ?: return 0.0
    return when (value) {
        is Number -> value.toDouble()
        is String -> value.toDoubleOrNull() ?: 0.0
        else -> 0.0
    }
}

private fun JSONObject.requiredString(key: String): String {
    require(has(key) && !isNull(key))
    return (opt(key) as? String) ?: error("$key must be string")
}

private fun JSONObject.strictNullableString(key: String): String? {
    require(has(key))
    if (isNull(key)) return null
    return (opt(key) as? String) ?: error("$key must be string or null")
}

private val DAILY_COST_DATE_PATTERN = Regex("^\\d{4}-\\d{2}-\\d{2}$")
private val DAILY_COST_LOCAL_TIMESTAMP_PATTERN = Regex(
    "^(\\d{4}-\\d{2}-\\d{2})[T ]\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?$"
)
private val DAILY_COST_OFFSET_TIMESTAMP_PATTERN = Regex(
    "^(\\d{4}-\\d{2}-\\d{2})[T ]\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$"
)

private fun parseDailyCostsDate(raw: String): LocalDate? {
    if (!DAILY_COST_DATE_PATTERN.matches(raw)) return null
    return runCatching { LocalDate.parse(raw, DateTimeFormatter.ISO_LOCAL_DATE) }.getOrNull()
}

private fun parseDailyCostsCutoff(raw: String, zone: ZoneId): LocalDate? {
    val value = raw
    val normalized = value.replace(' ', 'T')
    if (DAILY_COST_LOCAL_TIMESTAMP_PATTERN.matches(value)) {
        return runCatching {
            LocalDateTime.parse(normalized, DateTimeFormatter.ISO_LOCAL_DATE_TIME).toLocalDate()
        }.getOrNull()
    }
    if (!DAILY_COST_OFFSET_TIMESTAMP_PATTERN.matches(value)) return null
    return runCatching {
        OffsetDateTime.parse(normalized, DateTimeFormatter.ISO_OFFSET_DATE_TIME)
            .atZoneSameInstant(zone)
            .toLocalDate()
    }.getOrNull()
}

/**
 * 遍历对象里的每个键值对，值不是 JSON 对象时跳过。
 *
 * `parseTools` 与 `parseModels` 此前各写一遍 `val keys = obj.keys()` +
 * `while (keys.hasNext()) { ... obj.optJSONObject(key) ?: continue }`。
 * 跳过非对象项这一步容易漏——漏了就等于把 `null` 当对象解析，
 * 而 `optJSONObject` 返回 null 时后续取值会静默变成 0，
 * 表现为「某个工具的 token 突然全是 0」，不会有任何测试红。
 */
private fun JSONObject?.objectEntries(): List<Pair<String, JSONObject>> {
    if (this == null) return emptyList()
    val result = ArrayList<Pair<String, JSONObject>>()
    val keys = keys()
    while (keys.hasNext()) {
        val key = keys.next()
        val item = optJSONObject(key) ?: continue
        result.add(key to item)
    }
    return result
}
