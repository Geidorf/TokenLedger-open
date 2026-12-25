package com.jeidorf.tokenledger.mobile

import java.io.File
import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Test

class QuotaCardPresentationTest {
    private val now = Instant.parse("2026-09-07T02:00:00Z")
    private fun provider(): QuotaProviderEnvelope {
        val raw = QuotaSnapshotJson.parseFixtureProviders(File("../../../fixtures/quota-provider-v1/complete-v1.json").readText(), QuotaParseMode.OrdinaryReader).first()
        val fresh = raw.windows.first().copy(status = QuotaWindowStatus.Ok, windowId = "fresh", observedAt = "2026-09-07T01:59:50Z", fetchedAt = "2026-09-07T01:59:55Z", resetsAt = "2026-09-08T00:00:00Z", staleAfterSeconds = 60, reasonCode = null)
        val old = fresh.copy(windowId = "old", observedAt = "2026-09-06T01:00:00Z", fetchedAt = "2026-09-06T01:00:05Z")
        return raw.copy(status = QuotaProviderStatus.Ok, reasonCode = null, windows = listOf(fresh, old))
    }

    @Test fun mixedAgeOnlyDisclosesPartialHistoryWithoutChangingContractStatus() {
        val provider = provider()
        val actual = quotaCardPresentation(provider, now, false)
        assertEquals(QuotaProviderStatus.Stale, provider.effectiveStatus(now))
        assertEquals(QuotaProviderStatus.Stale, actual.status)
        assertEquals(QuotaProviderHeadline.PartialHistory, actual.headline)
        assertEquals(listOf(QuotaWindowStatus.Ok, QuotaWindowStatus.Stale), actual.windows.map { it.status })
        assertEquals(provider.windows, actual.windows.map { it.window })
        assertTrue(actual.windows.all { it.value != null })
        // A later transport/read does not renew the old window.
        val reread = provider.copy(windows = provider.windows.map { it.copy(fetchedAt = now.toString()) })
        assertEquals(QuotaWindowStatus.Stale, quotaCardPresentation(reread, now, false).windows.last().status)
    }

    @Test fun explicitProviderFailureAndAuthOverrideEveryWindowAndValue() {
        for (status in listOf(QuotaProviderStatus.Error, QuotaProviderStatus.AuthRequired, QuotaProviderStatus.Unsupported)) {
            val actual = quotaCardPresentation(provider().copy(status = status), now, false)
            assertEquals(QuotaProviderHeadline.ProviderStatus(status), actual.headline)
            assertTrue(actual.windows.all { it.value == null })
            assertTrue(actual.windows.none { it.status == QuotaWindowStatus.Ok })
        }
    }

    @Test fun explicitStaleAndCachedSnapshotRemainHistorical() {
        val explicit = quotaCardPresentation(provider().copy(status = QuotaProviderStatus.Stale, reasonCode = "upstream_unavailable"), now, false)
        assertEquals(QuotaProviderHeadline.Historical, explicit.headline)
        assertTrue(explicit.windows.all { it.status == QuotaWindowStatus.Stale })
        val cached = quotaCardPresentation(provider(), now, true)
        assertEquals(QuotaProviderHeadline.CachedSnapshot, cached.headline)
        assertTrue(cached.windows.all { it.status == QuotaWindowStatus.Stale })
    }

    @Test fun allFreshAllOldAndWindowFailureKeepCorrectPriority() {
        val p = provider()
        assertEquals(
            QuotaProviderHeadline.Updated,
            quotaCardPresentation(p.copy(windows = listOf(p.windows.first())), now, false).headline
        )
        assertEquals(
            QuotaProviderHeadline.Historical,
            quotaCardPresentation(p.copy(windows = listOf(p.windows.last())), now, false).headline
        )
        val error = p.copy(windows = listOf(p.windows.first(), p.windows.last().copy(status = QuotaWindowStatus.Error)))
        assertTrue(quotaCardPresentation(error, now, false).windows.all { it.value == null })
        val reset = p.copy(windows = listOf(p.windows.first().copy(resetsAt = "2026-09-07T01:59:59Z")))
        assertEquals(QuotaProviderHeadline.Historical, quotaCardPresentation(reset, now, false).headline)
    }

    @Test fun detailTimesRetainDateSecondsAndTimezoneAndNeverEchoInvalidInput() {
        // 云端给的是 UTC，写出来的是手机所在地的时间；带别的时区的也换算过来。
        val shanghai = ZoneId.of("Asia/Shanghai")
        assertEquals("2026-09-07 10:00:03 +08:00", quotaFullTimestamp("2026-09-07T10:00:03+08:00", shanghai))
        assertEquals("2026-09-07 10:00:03 +08:00", quotaFullTimestamp("2026-09-07T02:00:03Z", shanghai))
        assertEquals("2026-09-06 22:00:03 -04:00", quotaFullTimestamp("2026-09-07T10:00:03+08:00", ZoneId.of("America/New_York")))
        assertEquals("2026-09-07 10:00:00 +08:00", quotaCacheTimestamp(now.toEpochMilli(), shanghai))
        // ADR-ARCH-258：不可得时返回 null，「未知」这两个字由调用点从资源取。
        assertNull(quotaCacheTimestamp(0))
        assertNull(quotaFullTimestamp(null))
        assertNull(quotaFullTimestamp("/Users/private/token-secret"))
    }

    @Test fun amountsKeepDirectionAndUnknownLimitNeverBecomesZero() {
        // ADR-ARCH-256：这里断的是**语义**（可用/已用/上限/不限额/未知 + 数字与单位），
        // 「可用 X」这类句子由 `QuotaValueText.render(res)` 决定。
        // A-Q2：百分比额度一律整数，可用 = 100 − round(已用)（与桌面 readQuotaWindow 相同）。
        assertEquals(QuotaValueText.Available(QuotaAmount("72", QuotaUnit.Percent, null)), quotaValueText(QuotaDisplayValue.Progress(27.5, 100.0, 72.5, QuotaUnit.Percent, .275f)))
        assertEquals(QuotaValueText.Used(QuotaAmount("17", QuotaUnit.Requests, null)), quotaValueText(QuotaDisplayValue.Absolute(17.0, null, null, QuotaUnit.Requests)))
        assertEquals(QuotaValueText.Available(QuotaAmount("2.5", QuotaUnit.Credits, null)), quotaValueText(QuotaDisplayValue.Absolute(null, null, 2.5, QuotaUnit.Credits)))
        assertEquals(QuotaValueText.Limit(QuotaAmount("100", QuotaUnit.Tokens, null)), quotaValueText(QuotaDisplayValue.Absolute(null, 100.0, null, QuotaUnit.Tokens)))
        assertEquals(QuotaValueText.Unlimited, quotaValueText(QuotaDisplayValue.UnlimitedCredits))
        assertNull(quotaValueText(null))
        assertEquals(QuotaValueText.Unknown, quotaValueText(QuotaDisplayValue.Absolute(null, null, null, QuotaUnit.Credits)))
    }

    @Test fun amountsAreRoundedToTheUnitSoFloatErrorNeverReachesTheCard() {
        // remaining 往往是 limit - used 的浮点差。100.0 - 99.9 在 IEEE-754 下是
        // 0.09999999999999432，曾经原样显示成「可用 0.09999999999999432%」。T10.207 起百分比额度
        // 只从 used 取整（A-Q2），remaining 的浮点差根本进不了卡片。
        assertEquals(QuotaValueText.Available(QuotaAmount("0", QuotaUnit.Percent, null)), quotaValueText(QuotaDisplayValue.Progress(99.9, 100.0, 100.0 - 99.9, QuotaUnit.Percent, .999f)))
        assertEquals(QuotaValueText.Available(QuotaAmount("33", QuotaUnit.Percent, null)), quotaValueText(QuotaDisplayValue.Progress(66.6, 100.0, 100.0 - 66.6, QuotaUnit.Percent, .666f)))
        // remaining 缺省时同样按 used 取整。
        assertEquals(QuotaValueText.Available(QuotaAmount("0", QuotaUnit.Percent, null)), quotaValueText(QuotaDisplayValue.Progress(99.9, 100.0, null, QuotaUnit.Percent, .999f)))
        // Token / 请求数是整数口径；美元保留两位；Credits 保留一位。
        assertEquals(QuotaValueText.Available(QuotaAmount("12", QuotaUnit.Tokens, null)), quotaValueText(QuotaDisplayValue.Absolute(null, null, 12.4, QuotaUnit.Tokens)))
        assertEquals(QuotaValueText.Available(QuotaAmount("13", QuotaUnit.Requests, null)), quotaValueText(QuotaDisplayValue.Absolute(null, null, 12.5, QuotaUnit.Requests)))
        assertEquals(QuotaValueText.Available(QuotaAmount("3.5", QuotaUnit.Usd, null)), quotaValueText(QuotaDisplayValue.Absolute(null, null, 3.499999, QuotaUnit.Usd)))
        assertEquals(QuotaValueText.Available(QuotaAmount("3.46", QuotaUnit.Usd, null)), quotaValueText(QuotaDisplayValue.Absolute(null, null, 3.4551, QuotaUnit.Usd)))
        assertEquals(QuotaValueText.Available(QuotaAmount("2.5", QuotaUnit.Credits, null)), quotaValueText(QuotaDisplayValue.Absolute(null, null, 2.4999, QuotaUnit.Credits)))
    }

    @Test fun recoveryGuidanceNeverCreatesPhoneAuthorizationOrImmediateRateLimitPromise() {
        // ADR-ARCH-257：只断「归到哪一档」——「等待 / 桌面端 / 不承诺立即」这些措辞在资源里，
        // 而「不把 reasonCode 原样端给用户」是结构约束：未知码必须落到 Default 档，不会回显原码。
        assertEquals(QuotaRecoveryGuide.RateLimited, quotaRecoveryGuide(provider().copy(reasonCode = "rate_limited")))
        assertEquals(
            QuotaRecoveryGuide.Default,
            quotaRecoveryGuide(provider().copy(reasonCode = "secret-private-path"))
        )
    }
}
