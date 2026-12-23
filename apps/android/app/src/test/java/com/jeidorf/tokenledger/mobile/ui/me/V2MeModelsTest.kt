package com.jeidorf.tokenledger.mobile.ui.me

import com.jeidorf.tokenledger.mobile.DashboardSessionState
import com.jeidorf.tokenledger.mobile.DashboardUiError
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.MobileSession
import java.time.Instant
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import com.jeidorf.tokenledger.mobile.DashboardErrorKind
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ui.onboarding.V2WallpaperState

class V2MeModelsTest {
    private val now = Instant.parse("2026-09-07T04:00:00Z")
    private val signedIn = DashboardUiState(
        configured = true,
        sessionState = DashboardSessionState.Authenticated(
            MobileSession("a", "r", "u", "jamie.doe@example.com", Long.MAX_VALUE)
        )
    )

    @Test
    fun accountUsesEmailLocalPartAndItsInitial() {
        val account = v2MeAccount(signedIn)
        // ADR-ARCH-251：模型层只给数据与状态，句子由 `V2MeLabels` 用资源渲染。
        assertEquals(V2MeAccountKind.SignedIn, account.kind)
        assertEquals("jamie.doe", account.emailName)
        assertEquals("J", account.initial)
        assertEquals(0, account.machineCount)
        assertTrue(account.signedIn)
    }

    @Test
    fun signedOutAndExpiredAccountsSayWhatIsWrong() {
        assertEquals(
            V2MeAccountKind.SignedOut,
            v2MeAccount(signedIn.copy(sessionState = DashboardSessionState.SignedOut)).kind
        )
        val expired = v2MeAccount(signedIn.copy(sessionState = DashboardSessionState.Expired()))
        assertEquals(V2MeAccountKind.Expired, expired.kind)
        // 过期原因来自后端：模型原样带着它，渲染层不翻译外部原文。
        assertEquals("会话已过期，请重新登录", expired.detail)
        assertFalse(expired.signedIn)
    }

    @Test
    fun syncWithoutDataIsMissingNotOk() {
        assertEquals(V2MeSyncTone.Missing, v2MeSync(signedIn, now).tone)
        assertEquals(V2MeSyncState.NoData, v2MeSync(signedIn, now).state)
    }

    @Test
    fun failedFirstSyncSaysWhyInsteadOfNoData() {
        val failed = signedIn.copy(error = DashboardUiError.Local(DashboardErrorKind.Network, R.string.dashboard_error_network))
        assertEquals(
            V2MeSync(
                V2MeSyncState.Failed(
                    DashboardUiError.Local(DashboardErrorKind.Network, R.string.dashboard_error_network)
                ),
                V2MeSyncTone.Stale
            ),
            v2MeSync(failed, now)
        )
    }

    @Test
    fun agoBucketsMinutesHoursThenDate() {
        assertEquals(V2MeAgo.JustNow, v2MeAgo(now.minusSeconds(30), now))
        assertEquals(V2MeAgo.Minutes(5), v2MeAgo(now.minusSeconds(5 * 60), now))
        assertEquals(V2MeAgo.Hours(3), v2MeAgo(now.minusSeconds(3 * 3600), now))
        // 超过一天落到日期时间：那是数据（带时区），不是文案。
        assertEquals(V2MeAgo.At("9-5 04:00"), v2MeAgo(now.minusSeconds(2 * 86_400), now, ZoneOffset.UTC))
    }

    @Test
    fun wallpaperEntryIsHonestBeforeTheServiceShips() {
        // 三种状态各自有独立的 meta/value 资源键；这层只保证「状态枚举能被区分」，
        // 具体措辞在 `values*/strings.xml`（渲染见 `V2MeLabels.kt`）。
        assertEquals(3, V2WallpaperState.entries.size)
        assertEquals(
            V2WallpaperState.entries.toSet(),
            setOf(V2WallpaperState.Unavailable, V2WallpaperState.Available, V2WallpaperState.Active)
        )
    }

    @Test
    fun widgetValueCountsPlacedInstances() {
        assertEquals(V2MeWidgetValue.Add, v2MeWidgetValue(0))
        assertEquals(V2MeWidgetValue.Placed(3), v2MeWidgetValue(3))
    }
}
