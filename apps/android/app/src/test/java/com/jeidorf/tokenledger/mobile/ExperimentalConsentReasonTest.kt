package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.QuotaRecoveryGuide
import com.jeidorf.tokenledger.mobile.quotaRecoveryGuide
import com.jeidorf.tokenledger.mobile.ui.foundation.QuotaReasonText
import com.jeidorf.tokenledger.mobile.ui.foundation.quotaReasonText
import java.io.File
import org.junit.Assert.*
import org.junit.Test

class ExperimentalConsentReasonTest {
    private fun provider(): QuotaProviderEnvelope =
        QuotaSnapshotJson.parseFixtureProviders(File("../../../fixtures/quota-provider-v1/complete-v1.json").readText(), QuotaParseMode.OrdinaryReader).first()

    @Test fun experimentalConsentRequiredIsLocalizedInsteadOfFallback() {
        // ADR-ARCH-253：只断语义；「需要在桌面端确认实验性风险提示」这句措辞在资源里。
        val reason = quotaReasonText("experimental_consent_required", QuotaScope.ConsumerSubscription)
        assertEquals(QuotaReasonText.ExperimentalConsent, reason)
        assertNotEquals(quotaReasonText("unregistered_reason_code"), reason)
    }

    @Test fun experimentalConsentRequiredPointsToDesktopRiskConfirmation() {
        val provider = provider().copy(status = QuotaProviderStatus.AuthRequired, reasonCode = "experimental_consent_required", windows = emptyList())
        // ADR-ARCH-257：实验性同意要有自己的一档，不能和「未知原因」混在一起。
        assertEquals(QuotaRecoveryGuide.ExperimentalConsent, quotaRecoveryGuide(provider))
        assertNotEquals(QuotaRecoveryGuide.ExperimentalConsent, quotaRecoveryGuide(provider.copy(reasonCode = "unregistered_reason_code")))
    }
}
