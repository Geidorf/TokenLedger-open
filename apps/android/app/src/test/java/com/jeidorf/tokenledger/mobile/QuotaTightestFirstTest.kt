package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.widget.widgetQuotaBarRows
import com.jeidorf.tokenledger.mobile.widget.widgetQuotaBarsLayout
import java.time.Instant
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 「最紧优先」与桌面 `src/utils/quotaOverview.ts` 的 `collectQuotaHighlights` 同一规则：可用百分比低的在前，
 * 同比例时重置更早的在前（没有重置的在后），再相同按稳定键。首屏额度卡与额度条小组件都用它。
 */
class QuotaTightestFirstTest {
    private val now: Instant = Instant.parse("2026-10-24T02:00:00Z")

    private fun window(
        provider: String,
        id: String,
        used: Double,
        resetInHours: Long? = null,
        minutes: Int = 300,
        observedHoursAgo: Long = 0,
        unit: QuotaUnit = QuotaUnit.Percent
    ) = QuotaWindowSnapshot(
        providerId = provider, windowId = id, windowLabel = id, scope = QuotaScope.ConsumerSubscription,
        source = QuotaSource.LocalAuthorized, status = QuotaWindowStatus.Ok, used = used,
        limit = if (unit == QuotaUnit.Percent) 100.0 else null,
        remaining = if (unit == QuotaUnit.Percent) 100.0 - used else null,
        unit = unit, windowMinutes = minutes, resetsAt = resetInHours?.let { now.plusSeconds(it * 3_600).toString() },
        observedAt = now.minusSeconds(observedHoursAgo * 3_600).toString(),
        fetchedAt = now.minusSeconds(observedHoursAgo * 3_600).toString(),
        staleAfterSeconds = 3_600, reasonCode = null
    )

    private fun provider(
        id: String,
        vararg windows: QuotaWindowSnapshot,
        status: QuotaProviderStatus = QuotaProviderStatus.Ok
    ) = QuotaProviderEnvelope(
        schemaVersion = 1, providerId = id, displayName = id, scope = QuotaScope.ConsumerSubscription,
        mode = QuotaMode.Automatic, capability = QuotaCapability.Stable, status = status,
        windows = windows.toList(), reasonCode = null
    )

    private val codex = provider(CODEX,
        window(CODEX, "five-hour", used = 4.0, resetInHours = 3),
        window(CODEX, "weekly", used = 38.0, resetInHours = 51, minutes = 10_080))
    private val claude = provider(CLAUDE,
        window(CLAUDE, "five-hour", used = 82.0, resetInHours = 1),
        window(CLAUDE, "weekly", used = 62.0, resetInHours = 80, minutes = 10_080))
    private val antigravity = provider(ANTIGRAVITY, window(ANTIGRAVITY, "session", used = 62.0, resetInHours = 2))

    private fun ranked(vararg providers: QuotaProviderEnvelope) =
        providers.toList().rankedQuotaWindowsForDisplay().map { (provider, window) -> provider.providerId to window.windowId }

    @Test
    fun tightestFirstThenTheEarlierReset() {
        val expected = listOf(
            CLAUDE to "five-hour",      // 18%
            ANTIGRAVITY to "session",   // 38%，2 小时后重置
            CLAUDE to "weekly",         // 38%，80 小时后重置
            CODEX to "weekly",          // 62%
            CODEX to "five-hour"        // 96%
        )
        assertEquals(expected, ranked(codex, claude, antigravity))
        val random = Random(20261225)
        repeat(8) {
            val shuffled = listOf(codex, claude, antigravity).shuffled(random).map { it.copy(windows = it.windows.shuffled(random)) }
            assertEquals(expected, ranked(*shuffled.toTypedArray()))
        }
    }

    @Test
    fun aMissingResetComesAfterKnownOnesAndFullTiesUseTheStableKey() {
        assertEquals(
            listOf(CODEX to "z-later", CODEX to "a-none", CODEX to "b-none"),
            ranked(provider(CODEX, window(CODEX, "b-none", 50.0), window(CODEX, "a-none", 50.0),
                window(CODEX, "z-later", 50.0, resetInHours = 99)))
        )
        // 稳定键以来源编号开头，不看来源的固定排列。
        assertEquals(
            listOf(CLAUDE to "w", ANTIGRAVITY to "w", CODEX to "w"),
            ranked(provider(CODEX, window(CODEX, "w", 50.0)), provider(ANTIGRAVITY, window(ANTIGRAVITY, "w", 50.0)),
                provider(CLAUDE, window(CLAUDE, "w", 50.0)))
        )
    }

    @Test
    fun equalDisplayedIntegersAreATieAndTheResetDecides() {
        assertEquals(
            listOf(CODEX to "soon", CODEX to "late"),
            ranked(provider(CODEX, window(CODEX, "late", 50.4, resetInHours = 9), window(CODEX, "soon", 49.6, resetInHours = 1)))
        )
    }

    @Test
    fun expiredReadingsKeepTheirPlaceByNumber() {
        val old = provider(CLAUDE, window(CLAUDE, "five-hour", used = 60.0, observedHoursAgo = 5))
        val rows = widgetQuotaBarRows(listOf(codex, old), now)
        assertEquals(listOf(40, 62, 96), rows.map { it.availablePercent })
        assertEquals(QuotaProviderStatus.Stale, rows.first().status)
    }

    @Test
    fun sourcesWithoutANumberGoLast() {
        val broken = provider(CLAUDE, window(CLAUDE, "five-hour", used = 99.0, resetInHours = 1), status = QuotaProviderStatus.Error)
        val signedOut = provider(ANTIGRAVITY, status = QuotaProviderStatus.AuthRequired)
        val credits = provider("credits-x", window("credits-x", "credits", used = 3.0, unit = QuotaUnit.Credits))
        val rows = widgetQuotaBarRows(listOf(signedOut, broken, credits, codex), now)
        assertEquals(listOf(62, 96, null, null), rows.map { it.availablePercent })
        assertEquals(listOf(CODEX, CODEX, CLAUDE, ANTIGRAVITY), rows.map { it.providerId })
    }

    @Test
    fun oneRowCardShowsTheTightestWindowInsteadOfAFixedSource() {
        val rows = widgetQuotaBarRows(listOf(codex, claude, antigravity), now)
        val plan = widgetQuotaBarsLayout(280f, 64f, 1f, rows, routingRequested = false)
        assertEquals(listOf(CLAUDE to 18), plan.visible.map { it.providerId to it.availablePercent })
        assertEquals(4, plan.hiddenCount)
    }

    @Test
    fun homeCardShowsTheTightestSourcesWithTheirTightestWindow() {
        val burst = codex.copy(windows = listOf(
            window(CODEX, "five-hour", used = 97.0, resetInHours = 3),
            window(CODEX, "weekly", used = 38.0, resetInHours = 51, minutes = 10_080)))
        assertEquals("five-hour", burst.selectPrimaryDisplayWindow()?.windowId)
        fun home(vararg providers: QuotaProviderEnvelope) =
            quotaProgressWindowsForDisplay(providers.toList(), limit = 2).map { (p, w) -> p.providerId to w.windowId }
        assertEquals(listOf(CODEX to "five-hour", CLAUDE to "five-hour"), home(claude, burst, antigravity))
        assertEquals(listOf(CLAUDE to "five-hour", ANTIGRAVITY to "session"), home(codex, claude, antigravity))
    }

    private companion object {
        const val CODEX = "openai-codex-local"
        const val CLAUDE = "anthropic-claude-consumer"
        const val ANTIGRAVITY = "google-antigravity-consumer"
    }
}
