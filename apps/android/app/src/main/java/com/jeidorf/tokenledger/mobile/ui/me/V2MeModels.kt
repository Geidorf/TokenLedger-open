package com.jeidorf.tokenledger.mobile.ui.me

import com.jeidorf.tokenledger.mobile.DashboardSessionState
import com.jeidorf.tokenledger.mobile.DashboardUiState
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import com.jeidorf.tokenledger.mobile.DashboardUiError

// 「我的」页的展示模型（ADR-ARCH-251）。
//
// 这一层只回答「是哪一种状态、带哪些数据」，**不返回任何界面文案**：措辞在 `values/` + `values-en/`，
// 由 `V2MeSection` 渲染。以前它们直接返回中文，于是 JVM 测试只能断言句子，切语言也切不动。

/** 「我的」一级页里的页面：根列表，以及从「待机屏 / 墨水屏」进入的摆件预览子页。 */
internal enum class V2MePage { Root, Standby }

internal enum class V2MeAccountKind { SignedIn, Expired, Restoring, SignedOut }

/** 账号卡要显示的内容。名字取邮箱 @ 前一段，头像取它的第一个字。 */
internal data class V2MeAccount(
    val kind: V2MeAccountKind,
    val emailName: String?,
    val initial: String,
    /** `SignedIn` 时云端报告的设备数；决定副标题说「已登录」还是「已登录 · N 台设备」。 */
    val machineCount: Int,
    /** `Expired` 时后端给的原文，原样显示，不翻译。 */
    val detail: String?,
    val signedIn: Boolean
)

internal fun v2MeAccount(state: DashboardUiState): V2MeAccount {
    val machineCount = state.visibleData?.machines?.size ?: 0
    return when (val session = state.sessionState) {
        is DashboardSessionState.Authenticated -> {
            val email = session.session.email.trim()
            val name = email.substringBefore('@').ifBlank { email }
            V2MeAccount(
                kind = V2MeAccountKind.SignedIn,
                emailName = name.ifBlank { null },
                initial = (name.firstOrNull() ?: '?').uppercase(),
                machineCount = machineCount,
                detail = null,
                signedIn = true
            )
        }
        is DashboardSessionState.Expired -> V2MeAccount(
            kind = V2MeAccountKind.Expired,
            emailName = null,
            initial = "!",
            machineCount = 0,
            detail = session.message,
            signedIn = false
        )
        DashboardSessionState.Restoring -> V2MeAccount(
            V2MeAccountKind.Restoring, null, "…", 0, null, signedIn = false
        )
        DashboardSessionState.SignedOut -> V2MeAccount(
            V2MeAccountKind.SignedOut, null, "?", 0, null, signedIn = false
        )
    }
}

/** 同步行的状态色：正常、离线快照、没有数据。只用来挑圆点颜色，文字自己说清。 */
internal enum class V2MeSyncTone { Ok, Stale, Missing }

/** 「多久以前」的三种说法 + 落到日期时间。渲染见 `V2MeAgo.render`。 */
internal sealed interface V2MeAgo {
    data object JustNow : V2MeAgo
    data class Minutes(val minutes: Long) : V2MeAgo
    data class Hours(val hours: Long) : V2MeAgo
    data class At(val text: String) : V2MeAgo
}

internal sealed interface V2MeSyncState {
    data object Loading : V2MeSyncState
    data class Failed(val error: com.jeidorf.tokenledger.mobile.DashboardUiError) : V2MeSyncState
    data object NoData : V2MeSyncState
    data class Offline(val ago: V2MeAgo?) : V2MeSyncState
    data object Connected : V2MeSyncState
    data class Synced(val ago: V2MeAgo) : V2MeSyncState
}

internal data class V2MeSync(val state: V2MeSyncState, val tone: V2MeSyncTone)

/**
 * 云端同步行的副文字。手机只读云端，「同步」说的是最后一次从云端拿到数据是什么时候，
 * 不替顶栏改口：离线时照实说在看哪一刻的快照。
 */
internal fun v2MeSync(state: DashboardUiState, now: Instant, zone: ZoneId = ZoneId.systemDefault()): V2MeSync {
    val updated = state.lastUpdatedEpochMillis?.let(Instant::ofEpochMilli)
    val error = state.error
    return when {
        state.visibleData == null && state.dashboardLoading ->
            V2MeSync(V2MeSyncState.Loading, V2MeSyncTone.Missing)
        // 没有缓存可显示的失败（离线、服务端出错）要照实说，不能说成桌面端还没同步。
        state.visibleData == null && error != null ->
            V2MeSync(V2MeSyncState.Failed(error), V2MeSyncTone.Stale)
        state.visibleData == null -> V2MeSync(V2MeSyncState.NoData, V2MeSyncTone.Missing)
        state.showingCachedData || state.error != null ->
            V2MeSync(V2MeSyncState.Offline(updated?.let { v2MeAgo(it, now, zone) }), V2MeSyncTone.Stale)
        updated == null -> V2MeSync(V2MeSyncState.Connected, V2MeSyncTone.Ok)
        else -> V2MeSync(V2MeSyncState.Synced(v2MeAgo(updated, now, zone)), V2MeSyncTone.Ok)
    }
}

/** 「刚刚 / N 分钟前 / N 小时前」，超过一天给日期时间（日期本身是数据，不翻译）。 */
internal fun v2MeAgo(at: Instant, now: Instant, zone: ZoneId = ZoneId.systemDefault()): V2MeAgo {
    val seconds = now.epochSecond - at.epochSecond
    return when {
        seconds < 60 -> V2MeAgo.JustNow
        seconds < 3600 -> V2MeAgo.Minutes(seconds / 60)
        seconds < 86_400 -> V2MeAgo.Hours(seconds / 3600)
        else -> V2MeAgo.At(DateTimeFormatter.ofPattern("M-d HH:mm").withZone(zone).format(at))
    }
}

/** 锁屏动态壁纸入口的三种情况：本 App 还没带壁纸服务、带了但没在用、正在用。 */
internal enum class V2MeWallpaperState { Unavailable, Available, Active }

/** 小组件行右侧：放了几个就写几个，没放就提示去添加。 */
internal sealed interface V2MeWidgetValue {
    data class Placed(val count: Int) : V2MeWidgetValue
    data object Add : V2MeWidgetValue
}

internal fun v2MeWidgetValue(placed: Int): V2MeWidgetValue =
    if (placed > 0) V2MeWidgetValue.Placed(placed) else V2MeWidgetValue.Add
