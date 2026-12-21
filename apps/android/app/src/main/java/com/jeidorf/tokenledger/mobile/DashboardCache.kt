package com.jeidorf.tokenledger.mobile

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

/**
 * 由「谁 + 查什么 + 哪个时区 + 哪个实体」四元组构造缓存键。
 *
 * `CalendarHeatmapRequestKey.cacheKey()` 与 `DashboardRequestKey.cacheKey()` 此前各写一份
 * 逐字相同的五参数调用。两个请求键是不同的类型（前者多一个 `sourceQuery`），
 * 但「缓存键由这四个字段决定」是同一件事——缓存键一旦漂开，
 * 同一个响应会被当成两份（或读不到），而读不到只会表现为「偶发重新加载」。
 */
internal fun dashboardCacheKeyOf(
    userId: String,
    query: DashboardQuery,
    timezoneId: String,
    entity: DashboardEntity?
): DashboardCacheKey = DashboardCacheKey.from(
    userId = userId,
    query = query,
    timezoneId = timezoneId,
    entity = entity
)

internal data class DashboardCacheKey(
    val userId: String,
    val range: RangeKey,
    val machine: String,
    val timezoneId: String,
    val start: String? = null,
    val end: String? = null,
    val tool: String? = null,
    val model: String? = null,
    val machines: List<String> = DashboardQueryContract.legacyMachineValues(machine),
    val tools: List<String> = DashboardQueryContract.legacyOptionalValues("tools", tool),
    val models: List<String> = DashboardQueryContract.legacyOptionalValues("models", model),
    val search: String? = null,
    val tokenMode: String = EFFECTIVE_TOKEN_MODE,
    val entity: DashboardEntity? = null
) {
    fun canonicalValue(): String {
        val normalizedQuery = DashboardQueryContract.normalize(
            DashboardQuery(
                range = range,
                start = start,
                end = end,
                machines = machines,
                tools = tools,
                models = models,
                search = search,
                tokenMode = tokenMode
            )
        )
        val normalizedEntity = entity?.let(DashboardQueryContract::normalizeEntity)
        DashboardQueryContract.canonical(normalizedQuery, timezoneId, normalizedEntity)
        return buildList {
            add(CACHE_SCHEMA_VERSION.toString())
            add(userId)
            add(range.rpcValue)
            add(normalizedQuery.start.orEmpty())
            add(normalizedQuery.end.orEmpty())
            add(timezoneId.ifBlank { "UTC" })
            add(normalizedQuery.tokenMode)
            add(normalizedQuery.search.orEmpty())
            add(normalizedQuery.machines.size.toString())
            addAll(normalizedQuery.machines)
            add(normalizedQuery.tools.size.toString())
            addAll(normalizedQuery.tools)
            add(normalizedQuery.models.size.toString())
            addAll(normalizedQuery.models)
            add(normalizedEntity?.kind.orEmpty())
            add(normalizedEntity?.id.orEmpty())
        }.joinToString("|") { value -> "${value.length}:$value" }
    }

    companion object {
        fun from(
            userId: String,
            query: DashboardQuery,
            timezoneId: String,
            entity: DashboardEntity?
        ): DashboardCacheKey {
            val normalized = DashboardQueryContract.normalize(query)
            val normalizedEntity = entity?.let(DashboardQueryContract::normalizeEntity)
            DashboardQueryContract.canonical(normalized, timezoneId, normalizedEntity)
            return DashboardCacheKey(
                userId = userId,
                range = normalized.range,
                start = normalized.start,
                end = normalized.end,
                machine = normalized.machine,
                timezoneId = timezoneId,
                tool = normalized.tool,
                model = normalized.model,
                machines = normalized.machines,
                tools = normalized.tools,
                models = normalized.models,
                search = normalized.search,
                tokenMode = normalized.tokenMode,
                entity = normalizedEntity
            )
        }
    }
}

internal data class DashboardCachedSnapshot(
    val stats: StatsData,
    val savedAtEpochMillis: Long
)

internal data class DashboardCacheWriteMetadata(
    val writerId: String,
    val requestId: Long
)

internal fun shouldCommitCacheWrite(
    existing: DashboardCacheWriteMetadata?,
    incoming: DashboardCacheWriteMetadata
): Boolean = existing == null ||
    existing.writerId != incoming.writerId ||
    incoming.requestId > existing.requestId

internal interface DashboardSnapshotStore {
    suspend fun load(key: DashboardCacheKey): DashboardCachedSnapshot?

    suspend fun save(
        key: DashboardCacheKey,
        snapshot: DashboardCachedSnapshot,
        requestId: Long
    )

    suspend fun clearUser(userId: String)
}

/**
 * Encrypted last-known-good dashboard storage.
 *
 * Query identifiers are SHA-256 hashed before they become preference keys, and each payload is
 * protected with an Android Keystore AES-GCM key plus the hashed key as associated data. This
 * keeps user IDs, machine names, usage history, and cost data out of plaintext preferences.
 */
internal class DashboardCache internal constructor(
    private val prefs: SharedPreferences,
    private val testCipher: QuotaCacheCipher? = null
) : DashboardSnapshotStore {
    constructor(context: Context) : this(
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    )
    // Every foreground/widget instance operates on the same preferences in this process.
    private val operationMutex get() = OPERATION_MUTEX

    override suspend fun load(key: DashboardCacheKey): DashboardCachedSnapshot? =
        withContext(Dispatchers.IO) {
            operationMutex.withLock {
                val preferenceKey = preferenceKey(key)
                val encrypted = prefs.getString(preferenceKey, null) ?: return@withLock null
                val snapshot = runCatching {
                    DashboardSnapshotJson.decode(decrypt(preferenceKey, encrypted), key)
                }.getOrNull()
                if (snapshot == null) {
                    prefs.edit().remove(preferenceKey).commit()
                }
                snapshot
            }
        }

    override suspend fun save(
        key: DashboardCacheKey,
        snapshot: DashboardCachedSnapshot,
        requestId: Long
    ) = saveForSession(key, snapshot, requestId, null)

    internal suspend fun saveForSession(
        key: DashboardCacheKey,
        snapshot: DashboardCachedSnapshot,
        requestId: Long,
        sessionGuard: SessionWriteGuard?
    ) {
        require(requestId > 0L) { "Dashboard cache requestId must be positive" }
        withContext(Dispatchers.IO) {
            operationMutex.withLock {
                val preferenceKey = preferenceKey(key)
                val incomingMetadata = DashboardCacheWriteMetadata(
                    writerId = DashboardRequestIdentity.writerId,
                    requestId = requestId
                )
                val existingMetadata = prefs.getString(preferenceKey, null)?.let { encrypted ->
                    runCatching {
                        DashboardSnapshotJson.writeMetadata(decrypt(preferenceKey, encrypted))
                    }.getOrNull()
                }
                if (!shouldCommitCacheWrite(existingMetadata, incomingMetadata)) {
                    return@withLock
                }
                val plaintext = DashboardSnapshotJson.encode(key, snapshot, incomingMetadata)
                val encrypted = encrypt(preferenceKey, plaintext)
                val commit = {
                    check(prefs.edit().putString(preferenceKey, encrypted).commit()) {
                        "用量缓存未可靠落盘"
                    }
                    pruneOldEntries()
                }
                if (sessionGuard == null) commit() else sessionGuard.commit(commit)
            }
        }
    }

    override suspend fun clearUser(userId: String) {
        withContext(Dispatchers.IO) {
            operationMutex.withLock {
                val editor = prefs.edit()
                prefs.all.forEach { (preferenceKey, value) ->
                    if (!preferenceKey.startsWith(ENTRY_PREFIX) || value !is String) return@forEach
                    val cachedUserId = runCatching {
                        DashboardSnapshotJson.userId(decrypt(preferenceKey, value))
                    }.getOrNull()
                    if (cachedUserId == null || cachedUserId == userId) {
                        editor.remove(preferenceKey)
                    }
                }
                editor.commit()
            }
        }
    }

    private fun preferenceKey(key: DashboardCacheKey): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(key.canonicalValue().toByteArray(Charsets.UTF_8))
            .joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }
        return ENTRY_PREFIX + digest
    }

    private fun encrypt(preferenceKey: String, plaintext: String): String =
        testCipher?.encrypt(preferenceKey, plaintext) ?: envelope.encrypt(preferenceKey, plaintext)

    private fun decrypt(preferenceKey: String, encrypted: String): String =
        testCipher?.decrypt(preferenceKey, encrypted) ?: envelope.decrypt(preferenceKey, encrypted)

    private fun pruneOldEntries() {
        val entries = prefs.all.mapNotNull { (preferenceKey, value) ->
            if (!preferenceKey.startsWith(ENTRY_PREFIX) || value !is String) return@mapNotNull null
            val savedAt = runCatching {
                DashboardSnapshotJson.savedAt(decrypt(preferenceKey, value))
            }.getOrNull()
            preferenceKey to savedAt
        }
        if (entries.size <= MAX_ENTRIES) return

        val editor = prefs.edit()
        entries.sortedBy { it.second ?: Long.MIN_VALUE }
            .take(entries.size - MAX_ENTRIES)
            .forEach { (preferenceKey, _) -> editor.remove(preferenceKey) }
        editor.commit()
    }

    private val envelope = AesGcmPreferenceCipher(KEY_ALIAS, "dashboard cache")

    private companion object {
        const val PREFS_NAME = "tokenledger_dashboard_cache"
        const val ENTRY_PREFIX = "snapshot_"
        const val MAX_ENTRIES = 24
        const val KEY_ALIAS = "tokenledger_dashboard_cache_key"
        val OPERATION_MUTEX = Mutex()
    }
}

internal object DashboardSnapshotJson {
    fun encode(
        key: DashboardCacheKey,
        snapshot: DashboardCachedSnapshot,
        writeMetadata: DashboardCacheWriteMetadata
    ): String = JSONObject()
        .put("schemaVersion", CACHE_SCHEMA_VERSION)
        .put("writerId", writeMetadata.writerId)
        .put("requestId", writeMetadata.requestId)
        .put("userId", key.userId)
        .put("range", key.range.rpcValue)
        .putNullable("start", key.start)
        .putNullable("end", key.end)
        .put("machine", key.machine)
        .put("timezoneId", key.timezoneId)
        .putNullable("tool", key.tool)
        .putNullable("model", key.model)
        .put("machines", JSONArray(key.machines))
        .put("tools", JSONArray(key.tools))
        .put("models", JSONArray(key.models))
        .putNullable("search", key.search)
        .put("tokenMode", key.tokenMode)
        .put("entity", key.entity?.toJson() ?: JSONObject.NULL)
        .put("savedAtEpochMillis", snapshot.savedAtEpochMillis)
        .put("stats", statsToJson(snapshot.stats))
        .toString()

    /**
     * 唯一允许读取的旧 schema：
     * - 3：T10.184 之前写入，cacheSavedUsd 全部是已知 0（见 CACHE_SCHEMA_VERSION 的注释）。
     * - 4：工具费用与明细费用仍是非空 Double，缺失会被写成 0.0。
     * 比这更旧的 schema 仍然整体拒收（原 v2→v3 先例）。
     */
    private const val LEGACY_CACHE_SCHEMA_VERSION_UNKNOWN_GROSS = 3
    private const val LEGACY_CACHE_SCHEMA_VERSION_COLLAPSED_COST = 4

    fun decode(raw: String, expectedKey: DashboardCacheKey): DashboardCachedSnapshot? {
        val root = JSONObject(raw)
        val schemaVersion = root.optInt("schemaVersion")
        if (schemaVersion != CACHE_SCHEMA_VERSION &&
            schemaVersion != LEGACY_CACHE_SCHEMA_VERSION_UNKNOWN_GROSS &&
            schemaVersion != LEGACY_CACHE_SCHEMA_VERSION_COLLAPSED_COST
        ) {
            return null
        }
        if (root.optString("userId") != expectedKey.userId) return null
        if (root.optString("range") != expectedKey.range.rpcValue) return null
        if (root.optNullableString("start") != expectedKey.start) return null
        if (root.optNullableString("end") != expectedKey.end) return null
        if (root.optString("machine") != expectedKey.machine) return null
        if (root.optString("timezoneId") != expectedKey.timezoneId) return null
        // tool/model are legacy single-value echoes. Canonical identity is carried by the plural
        // query dimensions plus entity below; compatibility selectors must not split one cache key.
        if (root.stringArray("machines") != expectedKey.machines) return null
        if (root.stringArray("tools") != expectedKey.tools) return null
        if (root.stringArray("models") != expectedKey.models) return null
        if (root.optNullableString("search") != expectedKey.search) return null
        if (root.optString("tokenMode") != expectedKey.tokenMode) return null
        val storedEntity = if (!root.has("entity") || root.isNull("entity")) {
            null
        } else {
            val entityObject = root.optJSONObject("entity") ?: return null
            runCatching {
                DashboardQueryContract.normalizeEntity(
                    DashboardEntity(
                        kind = entityObject.optString("kind"),
                        id = entityObject.optString("id")
                    )
                )
            }.getOrNull() ?: return null
        }
        if (storedEntity != expectedKey.entity) return null
        val savedAt = root.longValue("savedAtEpochMillis")
        if (savedAt <= 0) return null
        val statsJson = root.optJSONObject("stats") ?: return null
        var stats = StatsJson.parse(statsJson.toString()).copy(
            legacyRpc = statsJson.optBoolean("legacyRpc", false)
        )
        if (schemaVersion == LEGACY_CACHE_SCHEMA_VERSION_UNKNOWN_GROSS) {
            stats = stats.withUnknownLegacyGrossCacheSavings()
        }
        if (schemaVersion == LEGACY_CACHE_SCHEMA_VERSION_UNKNOWN_GROSS ||
            schemaVersion == LEGACY_CACHE_SCHEMA_VERSION_COLLAPSED_COST
        ) {
            stats = stats.withUnknownLegacyCollapsedCosts()
        }
        return DashboardCachedSnapshot(stats = stats, savedAtEpochMillis = savedAt)
    }

    /**
     * schema 3 缓存的 cacheSavedUsd 一律强制视为不可得（root R-36 P3-1）：把每个
     * summary 位置的毛值清空，其余字段原样保留；cacheSavings 对象在 schema 3 里
     * 从未出现过，不受影响。
     */
    private fun StatsData.withUnknownLegacyGrossCacheSavings(): StatsData {
        fun Summary.unknownGross(): Summary = if (cacheSavedUsd == null) this else copy(cacheSavedUsd = null)
        fun UsageComparison.unknownGross(): UsageComparison = copy(
            current = current.copy(summary = current.summary.unknownGross()),
            previous = previous.copy(summary = previous.summary.unknownGross())
        )
        fun UsageDetailsPage.unknownGross(): UsageDetailsPage = copy(filteredSummary = filteredSummary.unknownGross())
        fun EntityDashboard.unknownGross(): EntityDashboard = copy(
            summary = summary.unknownGross(),
            comparison = comparison?.unknownGross(),
            historyPage = historyPage.unknownGross()
        )
        return copy(
            summary = summary.unknownGross(),
            comparison = comparison?.unknownGross(),
            detailsPage = detailsPage?.unknownGross(),
            entityDashboard = entityDashboard?.unknownGross()
        )
    }

    /**
     * schema 3/4 的工具费用和明细费用由非空 Double 写入：缺失即 0.0，无法区分真实 0。
     * 读出时把这些位置的 0.0 视为不可得；模型费用当时已经按缺失省略键，真实 0 保留。
     */
    private fun StatsData.withUnknownLegacyCollapsedCosts(): StatsData {
        fun Double?.unknownIfZero(): Double? = if (this == 0.0) null else this
        fun LogHistoryItem.unknownCost(): LogHistoryItem = copy(cost = cost.unknownIfZero())
        fun UsageDetailsPage.unknownCost(): UsageDetailsPage = copy(items = items.map { it.unknownCost() })
        return copy(
            tools = tools.mapValues { (_, tool) -> tool.copy(cost = tool.cost.unknownIfZero()) },
            history = history.map { it.unknownCost() },
            detailsPage = detailsPage?.unknownCost(),
            entityDashboard = entityDashboard?.copy(
                historyPage = entityDashboard.historyPage.unknownCost()
            )
        )
    }

    fun userId(raw: String): String? = JSONObject(raw)
        .optString("userId")
        .takeIf(String::isNotBlank)

    fun savedAt(raw: String): Long? = JSONObject(raw)
        .longValue("savedAtEpochMillis")
        .takeIf { it > 0 }

    fun writeMetadata(raw: String): DashboardCacheWriteMetadata? {
        val root = JSONObject(raw)
        val writerId = root.optString("writerId").takeIf(String::isNotBlank) ?: return null
        val requestId = root.longValue("requestId").takeIf { it > 0 } ?: return null
        return DashboardCacheWriteMetadata(writerId = writerId, requestId = requestId)
    }

    private fun statsToJson(stats: StatsData): JSONObject = JSONObject()
        .put("summary", StatsJson.summaryToJson(stats.summary))
        .put("tools", JSONObject().apply {
            stats.tools.forEach { (key, value) -> put(key, toolToJson(value)) }
        })
        .put("models", JSONObject().apply {
            stats.models.forEach { (key, value) -> put(key, modelToJson(value)) }
        })
        .put("trends", JSONArray().apply {
            stats.trends.forEach { point -> put(trendToJson(point)) }
        })
        .put("heatmap", longMapToJson(stats.heatmap))
        .put("history", JSONArray().apply {
            stats.history.forEach { item -> put(StatsJson.historyToJson(item)) }
        })
        .put("machines", JSONArray().apply {
            stats.machines.forEach { machine -> put(machine) }
        })
        .put(
            "machineDistribution",
            stats.machineDistribution?.let(StatsJson::compositionToJson) ?: JSONObject.NULL
        )
        .put("dailyCosts", stats.dailyCosts?.let(StatsJson::dailyCostsToJson) ?: JSONObject.NULL)
        .apply {
            stats.heatmapRequests?.let { put("heatmapRequests", longMapToJson(it)) }
            stats.heatmapCost?.let { costs -> put("heatmapCost", JSONObject().apply { costs.forEach { (key, value) -> put(key, value) } }) }
        }
        .put("meta", stats.meta?.let(::metaToJson) ?: JSONObject.NULL)
        .put("legacyRpc", stats.legacyRpc)
        .put("comparison", stats.comparison?.let(StatsJson::comparisonToJson) ?: JSONObject.NULL)
        .put("detailsPage", stats.detailsPage?.let(StatsJson::detailsPageToJson) ?: JSONObject.NULL)
        .put(
            "entityDashboard",
            stats.entityDashboard?.let(StatsJson::entityDashboardToJson) ?: JSONObject.NULL
        )
        .put("capabilities", StatsJson.capabilitiesToJson(stats.capabilities))

    private fun toolToJson(tool: ToolStat): JSONObject = JSONObject()
        .put("name", tool.name)
        .put("input", tool.input)
        .put("output", tool.output)
        .put("cached", tool.cached)
        .put("total", tool.total)
        .apply { tool.cost?.let { put("cost", it) } }
        .put("requests", tool.requests)
        .put("models", longMapToJson(tool.models))
        .put("heatmap", longMapToJson(tool.heatmap))
        .apply {
            tool.cacheRead?.let { put("cacheRead", it) }
            tool.cacheWrite?.let { put("cacheWrite", it) }
        }

    private fun modelToJson(model: ModelStat): JSONObject = JSONObject()
        .put("name", model.name)
        .put("total", model.total)
        .put("requests", model.requests)
        .put("input", model.input)
        .put("output", model.output)
        .put("cached", model.cached)
        .put("heatmap", longMapToJson(model.heatmap))
        .apply {
            model.cost?.let { put("cost", it) }
            model.cacheRead?.let { put("cacheRead", it) }
            model.cacheWrite?.let { put("cacheWrite", it) }
        }

    private fun trendToJson(point: TrendPoint): JSONObject = JSONObject()
        .put("date", point.date)
        .apply {
            point.values.forEach { (key, value) -> put(key, value) }
            put("__requests", point.requests)
        }

    private fun metaToJson(meta: StatsMeta): JSONObject = JSONObject()
        .putNullable("generatedAt", meta.generatedAt)
        .putNullable("lastRefreshedAt", meta.lastRefreshedAt)
        .putNullable("timezone", meta.timezone)
        .putNullable("range", meta.range)
        .putNullable("machine", meta.machine)
        .put("stale", meta.stale)
        .put("contractVersion", meta.contractVersion)
        .put("query", meta.query?.let { query ->
            JSONObject()
                .putNullable("range", query.range)
                .putNullable("timezone", query.timezone)
                .put("machines", JSONArray(query.machines))
                .put("tools", JSONArray(query.tools))
                .put("models", JSONArray(query.models))
                .putNullable("search", query.search)
                .putNullable("tokenMode", query.tokenMode)
                .putNullable("start", query.start)
                .putNullable("end", query.end)
                .putCompatibilityEcho("machine", query.machines)
                .putCompatibilityEcho("tool", query.tools)
                .putCompatibilityEcho("model", query.models)
        } ?: JSONObject.NULL)
        .put("entity", meta.entity?.toJson() ?: JSONObject.NULL)

    private fun longMapToJson(values: Map<String, Long>): JSONObject = JSONObject().apply {
        values.forEach { (key, value) -> put(key, value) }
    }

    private fun JSONObject.putCompatibilityEcho(
        key: String,
        values: List<String>
    ): JSONObject = apply {
        if (values.size <= 1) putNullable(key, values.singleOrNull())
    }
}

private fun JSONObject.stringArray(key: String): List<String>? {
    val array = optJSONArray(key) ?: return null
    return buildList {
        for (index in 0 until array.length()) {
            val value = array.opt(index)
            if (value !is String) return null
            add(value)
        }
    }
}

/**
 * schema 5：工具费用与明细费用改为可空，未知费用不再写成 0.0。
 * schema 4（root R-36 P3-1）已经不再把毛值不可得存成 0.0，但工具费用和明细费用
 * 仍由非空 Double 写出，缺失会落成 0.0。schema 3（T10.184 之前写入）里的
 * cacheSavedUsd 全部是旧 doubleValue 留下的已知 0。schema 3/4 仍然可读、不失效，
 * 只是 DashboardSnapshotJson.decode 读出时把无法区分的 0.0 强制视为不可得。
 */
internal const val CACHE_SCHEMA_VERSION = 5
