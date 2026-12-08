package com.jeidorf.tokenledger.mobile

import java.time.Instant
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import org.json.JSONArray
import org.json.JSONObject

// 额度契约类型：七个 wire 枚举、三个快照数据类、传输快照与解析异常。
//
// 从 `QuotaSnapshots.kt` 拆出。字段名与取值对应 `docs/contracts/quota-provider-v1.md`；
// 解析与校验（字段白名单、窗口值域）仍在 `QuotaSnapshots.kt` 的 `QuotaSnapshotJson` 里——
// 那里是契约的防线，不参与本次切分。
//
// 注意：`QuotaTransportSnapshot` 的默认值回调 `QuotaSnapshotJson.parseTimestamp`，因此这些
// 类型与解析器**必须同包**（同包不产生循环依赖）。
enum class QuotaScope(val wireValue: String) {
    ConsumerSubscription("consumer-subscription"),
    ApiOrganization("api-organization"),
    ManualBudget("manual-budget");

    companion object {
        fun parse(value: String): QuotaScope = entries.firstOrNull { it.wireValue == value }
            ?: throw QuotaContractException("quota_scope_invalid")
    }
}


enum class QuotaSource(val wireValue: String) {
    OfficialApi("official-api"),
    LocalAuthorized("local-authorized"),
    Manual("manual");

    companion object {
        fun parse(value: String): QuotaSource = entries.firstOrNull { it.wireValue == value }
            ?: throw QuotaContractException("quota_source_invalid")
    }
}


enum class QuotaMode(val wireValue: String) {
    Automatic("automatic"),
    Manual("manual"),
    Unsupported("unsupported");

    companion object {
        fun parse(value: String): QuotaMode = entries.firstOrNull { it.wireValue == value }
            ?: throw QuotaContractException("quota_mode_invalid")
    }
}


enum class QuotaCapability(val wireValue: String) {
    Stable("stable"),
    PlanDependent("plan-dependent"),
    Experimental("experimental"),
    Manual("manual"),
    Unsupported("unsupported");

    companion object {
        fun parse(value: String): QuotaCapability = entries.firstOrNull { it.wireValue == value }
            ?: throw QuotaContractException("quota_capability_invalid")
    }
}


enum class QuotaProviderStatus(val wireValue: String) {
    Ok("ok"),
    Stale("stale"),
    Unsupported("unsupported"),
    AuthRequired("auth-required"),
    Error("error");

    companion object {
        fun parse(value: String): QuotaProviderStatus = entries.firstOrNull {
            it.wireValue == value
        } ?: throw QuotaContractException("quota_provider_status_invalid")
    }
}


enum class QuotaWindowStatus(val wireValue: String) {
    Ok("ok"),
    Stale("stale"),
    AuthRequired("auth-required"),
    Error("error");

    companion object {
        fun parse(value: String): QuotaWindowStatus = entries.firstOrNull {
            it.wireValue == value
        } ?: throw QuotaContractException("quota_window_status_invalid")
    }
}


enum class QuotaUnit(val wireValue: String) {
    Percent("percent"),
    Requests("requests"),
    Tokens("tokens"),
    Usd("usd"),
    Credits("credits"),
    Currency("currency");

    companion object {
        fun parse(value: String): QuotaUnit = entries.firstOrNull { it.wireValue == value }
            ?: throw QuotaContractException("quota_unit_invalid")

        fun isKnown(value: String): Boolean = entries.any { it.wireValue == value }
    }
}


data class QuotaWindowSnapshot(
    val providerId: String,
    val windowId: String,
    val windowLabel: String,
    val scope: QuotaScope,
    val source: QuotaSource,
    val status: QuotaWindowStatus,
    val used: Double?,
    val limit: Double?,
    val remaining: Double?,
    val unit: QuotaUnit,
    val windowMinutes: Int?,
    val resetsAt: String?,
    val observedAt: String,
    val fetchedAt: String,
    val staleAfterSeconds: Int,
    val reasonCode: String?,
    /** ISO 4217 alphabetic code; present exactly when [unit] is [QuotaUnit.Currency]. */
    val currency: String? = null
) {
    val stableKey: String
        get() = "${providerId}:${scope.wireValue}:$windowId"

    val observedInstant: Instant
        get() = QuotaSnapshotJson.parseTimestamp(observedAt)

    val resetInstant: Instant?
        get() = resetsAt?.let(QuotaSnapshotJson::parseTimestamp)
}


data class QuotaProviderEnvelope(
    val schemaVersion: Int,
    val providerId: String,
    val displayName: String,
    val scope: QuotaScope,
    val mode: QuotaMode,
    val capability: QuotaCapability,
    val status: QuotaProviderStatus,
    val windows: List<QuotaWindowSnapshot>,
    val reasonCode: String?
) {
    val stableKey: String
        get() = "${providerId}:${scope.wireValue}"
}


data class QuotaProviderState(
    val providerId: String,
    val scope: QuotaScope,
    val generation: Long,
    val deleted: Boolean,
    val sourceObservedAt: String?,
    val receivedAt: String
) {
    val stableKey: String
        get() = "${providerId}:${scope.wireValue}"
}


data class QuotaTransportSnapshot(
    val transportVersion: Int,
    val epoch: Long,
    val revision: Long,
    val generatedAt: String,
    val providers: List<QuotaProviderEnvelope>,
    val providerStates: List<QuotaProviderState> = providers.map { provider ->
        QuotaProviderState(
            providerId = provider.providerId,
            scope = provider.scope,
            generation = 0L,
            deleted = false,
            sourceObservedAt = provider.windows
                .maxOfOrNull { QuotaSnapshotJson.parseTimestamp(it.observedAt) }
                ?.toString(),
            receivedAt = generatedAt
        )
    }
) {
    val generatedInstant: Instant
        get() = QuotaSnapshotJson.parseTimestamp(generatedAt)
}


internal enum class QuotaParseMode {
    OrdinaryReader,
    SyncedTransport
}


internal class QuotaContractException(
    val reasonCode: String,
    cause: Throwable? = null
) : IllegalArgumentException("Invalid quota snapshot: $reasonCode", cause)

