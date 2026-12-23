package com.jeidorf.tokenledger.mobile

import androidx.annotation.StringRes

/** Lifecycle-owned authentication state. Auth expiry is intentionally distinct from a network error. */
sealed interface DashboardSessionState {
    data object Restoring : DashboardSessionState

    data object SignedOut : DashboardSessionState

    data class Authenticated(val session: MobileSession) : DashboardSessionState

    data class Expired(
        val message: String = "会话已过期，请重新登录"
    ) : DashboardSessionState
}

enum class DashboardLoadingMode {
    RestoringSession,
    SigningIn,
    InitialLoad,
    Refreshing,
    Idle
}

/**
 * 开启一次新的看板加载时 `loadingMode` 该取什么：有可见数据就是刷新，没有就是首屏加载。
 *
 * 这段判断此前在 `DashboardViewModel`（6 处）与 `DashboardStatsCoordinator`（1 处）各写一遍。
 * 它决定用户看到的是骨架屏还是「旧数据 + 刷新指示」——判错不会报错，
 * 只会让已有数据被骨架屏顶掉（或反过来，该转圈时一片空白）。
 *
 * 放在枚举旁而不是某个状态类里：两个状态类（[DashboardUiState] 与协调器的
 * `StatsSubState`）各有一份自己的字段，但这个判断本身与字段归属无关。
 */
internal fun loadingModeForNewRequest(hasVisibleData: Boolean): DashboardLoadingMode =
    if (hasVisibleData) DashboardLoadingMode.Refreshing else DashboardLoadingMode.InitialLoad

enum class DashboardSection {
    Overview,
    Trends,
    Details,
    Contributions,
    Settings,
    Entity
}

enum class ContributionMode { Tools, Models }

data class DashboardNavigationSnapshot(
    val query: DashboardQuery,
    val entity: DashboardEntity? = null,
    val section: DashboardSection,
    val contributionMode: ContributionMode
)

data class DashboardQuery(
    val range: RangeKey = RangeKey.Today,
    val start: String? = null,
    val end: String? = null,
    val machines: List<String> = emptyList(),
    val tools: List<String> = emptyList(),
    val models: List<String> = emptyList(),
    val search: String? = null,
    val tokenMode: String = EFFECTIVE_TOKEN_MODE,
    internal val compatibilityToolSelector: String? = null,
    internal val compatibilityModelSelector: String? = null
) {
    /** Compatibility constructor for old Kotlin callers; new producers use plural fields only. */
    constructor(
        range: RangeKey = RangeKey.Today,
        machine: String,
        tool: String? = null,
        model: String? = null
    ) : this(
        range = range,
        machines = DashboardQueryContract.legacyMachineValues(machine),
        tools = DashboardQueryContract.legacyOptionalValues("tools", tool),
        models = DashboardQueryContract.legacyOptionalValues("models", model)
    )

    val machine: String
        get() = machines.singleOrNull() ?: ALL_MACHINES

    val tool: String?
        get() = compatibilityToolSelector ?: tools.singleOrNull()

    val model: String?
        get() = compatibilityModelSelector ?: models.singleOrNull()

    val hasFilters: Boolean
        get() = machines.isNotEmpty() || tools.isNotEmpty() || models.isNotEmpty() || search != null

    companion object {
        const val ALL_MACHINES = "all_cloud"
    }
}

/** 错误的呈现档位：网络类与服务端异常在 UI 上语气不同。 */
enum class DashboardErrorKind { Network, Unexpected }

sealed interface DashboardUiError {
    val kind: DashboardErrorKind

    /** 本地原因：文案在渲染侧取（ADR-ARCH-385）。 */
    data class Local(
        override val kind: DashboardErrorKind,
        @param:StringRes val messageRes: Int,
        val args: List<Any> = emptyList(),
        @param:StringRes val suffixRes: Int? = null,
        val suffixArgs: List<Any> = emptyList()
    ) : DashboardUiError

    /** 异常或服务端的原话，原样展示、不翻译。 */
    data class Remote(
        override val kind: DashboardErrorKind,
        val message: String
    ) : DashboardUiError
}

/** 预料外的失败：有原话就用原话，没有就用 [fallbackRes]。 */
internal fun Throwable.toUnexpectedUiError(@StringRes fallbackRes: Int): DashboardUiError =
    message?.takeIf(String::isNotBlank)
        ?.let { DashboardUiError.Remote(DashboardErrorKind.Unexpected, it) }
        ?: DashboardUiError.Local(DashboardErrorKind.Unexpected, fallbackRes)

/** 错误 → 用户可见的一句。`Remote` 原样返回。 */
fun dashboardErrorText(error: DashboardUiError, res: android.content.res.Resources): String = when (error) {
    is DashboardUiError.Local -> buildString {
        append(res.getString(error.messageRes, *error.args.toTypedArray()))
        error.suffixRes?.let { append(res.getString(it, *error.suffixArgs.toTypedArray())) }
    }
    is DashboardUiError.Remote -> error.message
}

/** 额度同步的用户可见提示。**存枚举、不存句子**：文案由渲染侧从资源取（ADR-ARCH-349）。 */
enum class QuotaNotice(@param:StringRes val messageRes: Int) {
    /** 正在显示本机保存的历史快照。 */
    CachedSnapshot(R.string.quota_notice_cached_snapshot),

    /** 云端返回更旧的修订，保留较新的本机快照。 */
    StaleRevisionKept(R.string.quota_notice_stale_revision),

    /** 响应无法安全读取（契约不符或超长）。 */
    UnreadableResponse(R.string.quota_notice_unreadable),

    /** 云端还没部署额度同步。 */
    NotDeployed(R.string.quota_notice_not_deployed),

    /** 网络不可用。 */
    NetworkDown(R.string.quota_notice_network),

    /** 鉴权暂不可用。 */
    AuthUnavailable(R.string.quota_notice_auth),

    /** 服务暂时不可用（408/429/5xx）。 */
    ServiceDegraded(R.string.quota_notice_service),

    /** 其余同步失败。 */
    SyncFailed(R.string.quota_notice_failed),

    /** 还没同步过。 */
    NeverSynced(R.string.quota_notice_never_synced)
}

sealed interface QuotaUiState {
    data object Loading : QuotaUiState

    data class Unsynced(
        val notice: QuotaNotice = QuotaNotice.NeverSynced
    ) : QuotaUiState

    data class Available(
        val snapshot: QuotaTransportSnapshot,
        val showingCachedData: Boolean,
        val savedAtEpochMillis: Long,
        val evaluatedAtEpochMillis: Long,
        val refreshing: Boolean = false,
        val warning: QuotaNotice? = null
    ) : QuotaUiState

    data class Unavailable(
        val notice: QuotaNotice = QuotaNotice.SyncFailed
    ) : QuotaUiState
}

/** 热力日历读不出来的原因。**存原因、不存句子**：文案在渲染侧取（ADR-ARCH-378）。 */
sealed interface CalendarNotice {
    /** 服务端给的说明，原样展示。 */
    data class Remote(val message: String) : CalendarNotice
    /** 登录态刚变过，需要重试。 */
    data object SessionChanged : CalendarNotice
    /** 响应与请求范围不一致。 */
    data object RangeMismatch : CalendarNotice
    /** 网络/服务暂时不可用。 */
    data object DataUnavailable : CalendarNotice
    /** 其余失败。 */
    data object LoadFailed : CalendarNotice

    /** 我们自己的判断（云端能力不足）：文案取资源，不在协调器里拼（ADR-ARCH-391）。 */
    data class Local(
        @param:StringRes val messageRes: Int,
        val args: List<Any> = emptyList()
    ) : CalendarNotice
}

sealed interface CalendarHeatmapUiState {
    data object Idle : CalendarHeatmapUiState

    data class Loading(
        val query: DashboardQuery,
        val selectionQuery: DashboardQuery
    ) : CalendarHeatmapUiState

    data class Available(
        val heatmap: Map<String, Long>,
        val query: DashboardQuery,
        val selectionQuery: DashboardQuery,
        val timezone: String,
        val generatedAt: String?,
        val coverageStart: String,
        val coverageEnd: String,
        val showingCachedData: Boolean,
        val warning: CalendarNotice? = null,
        /** §2.6 逐日记录数与费用，各自可缺；缺了日历只能按有效 Token 着色。 */
        val heatmapRequests: Map<String, Long>? = null,
        val heatmapCost: Map<String, Double>? = null
    ) : CalendarHeatmapUiState

    data class Unavailable(
        val query: DashboardQuery,
        val notice: CalendarNotice
    ) : CalendarHeatmapUiState
}

/** 分页失败的原因。**存原因、不存句子**：详情文案由渲染侧取（ADR-ARCH-374）。 */
sealed interface PaginationFailure {
    /** 服务端自己给的说明，直接展示。 */
    data class Remote(val message: String) : PaginationFailure

    /** 我们自己的判断（例如云端能力不足）：文案取资源，不在协调器里拼（ADR-ARCH-391）。 */
    data class Local(
        @param:StringRes val messageRes: Int,
        val args: List<Any> = emptyList()
    ) : PaginationFailure
    /** 会话身份变了，要求重新登录。 */
    data object SessionChanged : PaginationFailure
    /** 兜底：这一页没加载出来。 */
    data object LoadMoreFailed : PaginationFailure
}

data class DashboardUiState(
    val configured: Boolean,
    val sessionState: DashboardSessionState = DashboardSessionState.Restoring,
    val query: DashboardQuery = DashboardQuery(),
    val data: StatsData? = null,
    val cachedData: StatsData? = null,
    val loadingMode: DashboardLoadingMode = DashboardLoadingMode.RestoringSession,
    val error: DashboardUiError? = null,
    val lastUpdatedEpochMillis: Long? = null,
    val showingCachedData: Boolean = false,
    val section: DashboardSection = DashboardSection.Overview,
    val contributionMode: ContributionMode = ContributionMode.Tools,
    val entity: DashboardEntity? = null,
    val navigationStack: List<DashboardNavigationSnapshot> = emptyList(),
    val dayReviewReturn: DashboardNavigationSnapshot? = null,
    val loadingMore: Boolean = false,
    val paginationError: PaginationFailure? = null,
    val calendarHeatmap: CalendarHeatmapUiState = CalendarHeatmapUiState.Idle,
    val quota: QuotaUiState = QuotaUiState.Unsynced(),
    val lowPowerDisplayVisible: Boolean = false,
    val dailyQuote: DailyQuoteSnapshot? = null
) {
    val session: MobileSession?
        get() = (sessionState as? DashboardSessionState.Authenticated)?.session

    val visibleData: StatsData?
        get() = data ?: cachedData

    val dashboardLoading: Boolean
        get() = loadingMode == DashboardLoadingMode.InitialLoad ||
            loadingMode == DashboardLoadingMode.Refreshing

    val loginLoading: Boolean
        get() = loadingMode == DashboardLoadingMode.SigningIn

    fun userVisibleError(res: android.content.res.Resources): String? = when (val currentSession = sessionState) {
        is DashboardSessionState.Expired -> error?.let { dashboardErrorText(it, res) } ?: currentSession.message
        else -> error?.let { dashboardErrorText(it, res) }
    }

    val hasActiveFilters: Boolean
        get() = query.hasFilters

    val quotaSnapshot: QuotaTransportSnapshot?
        get() = (quota as? QuotaUiState.Available)?.snapshot
}

class DashboardAuthExpiredException(cause: Throwable? = null) :
    IllegalStateException("Session expired", cause) {
    internal var revokeIfCurrent: (() -> Boolean)? = null
}

/** `CalendarNotice` → 资源 id；`Remote` 走服务端原话，没有资源 id。 */
fun calendarNoticeRes(notice: CalendarNotice): Int? = when (notice) {
    is CalendarNotice.Remote -> null
    is CalendarNotice.Local -> notice.messageRes
    CalendarNotice.SessionChanged -> R.string.calendar_notice_session_changed
    CalendarNotice.RangeMismatch -> R.string.calendar_notice_range_mismatch
    CalendarNotice.DataUnavailable -> R.string.calendar_notice_unavailable
    CalendarNotice.LoadFailed -> R.string.calendar_notice_failed
}
