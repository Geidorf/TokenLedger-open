package com.jeidorf.tokenledger.mobile

import android.content.res.Configuration
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.tooling.preview.Preview
import com.android.tools.screenshot.PreviewTest
import com.jeidorf.tokenledger.mobile.share.SharePosterPreviewHost
import com.jeidorf.tokenledger.mobile.share.buildShareSummary
import com.jeidorf.tokenledger.mobile.ui.controls.V2CustomRangeDialogPreviewContent
import com.jeidorf.tokenledger.mobile.ui.me.V2MePage
import com.jeidorf.tokenledger.mobile.ui.navigation.InsightPane
import com.jeidorf.tokenledger.mobile.ui.navigation.MobileDestination
import com.jeidorf.tokenledger.mobile.ui.rhythm.LocalRhythmFeedOverride
import com.jeidorf.tokenledger.mobile.ui.rhythm.RhythmPreviewKind
import com.jeidorf.tokenledger.mobile.ui.rhythm.rhythmPreviewFeed
import com.jeidorf.tokenledger.mobile.ui.routing.LocalRoutingFeedOverride
import com.jeidorf.tokenledger.mobile.ui.routing.RoutingPreviewKind
import com.jeidorf.tokenledger.mobile.ui.routing.routingPreviewFeed
import java.time.Instant

// 英文界面，每个主要页面一张。英文词比中文长一倍多，漏掉的中文、粘在一起的词、挤成两行的标签都只在这里看得见；
// 宽度用最常见的窄屏 360dp，页签条另有一张 412dp（正好全放下）和一张 320dp、字号 200% 的。

private const val DARK = 0xFF08090C
private const val LIGHT = 0xFFF4F5F7

@PreviewTest
@Preview(name = "English overview 360", device = "spec:width=360dp,height=1280dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishOverviewScreenshot() = LedgerDashboardPreviewHost(LedgerAppearance.Dark)

@PreviewTest
@Preview(name = "English overview light 412", device = "spec:width=412dp,height=915dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_NO, showBackground = true, backgroundColor = LIGHT, locale = "en")
@Composable
fun EnglishOverviewLightScreenshot() = LedgerDashboardPreviewHost(LedgerAppearance.Light)

@PreviewTest
@Preview(name = "English overview 320 font200", device = "spec:width=320dp,height=2000dp,dpi=160", fontScale = 2f, uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishOverviewLargeTextScreenshot() = LedgerDashboardPreviewHost(LedgerAppearance.Dark)

@PreviewTest
@Preview(name = "English trend 360", device = "spec:width=360dp,height=1280dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishTrendScreenshot() = LedgerDashboardPreviewHost(LedgerAppearance.Dark, insightPane = InsightPane.Trend)

@PreviewTest
@Preview(name = "English sources 360", device = "spec:width=360dp,height=1280dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishSourcesScreenshot() = LedgerDashboardPreviewHost(LedgerAppearance.Dark, insightPane = InsightPane.Sources)

@PreviewTest
@Preview(name = "English calendar 360", device = "spec:width=360dp,height=1280dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishCalendarScreenshot() = LedgerDashboardPreviewHost(LedgerAppearance.Dark, insightPane = InsightPane.Calendar)

// 后两个页签在窄屏上要滚过去：选中的一项停在渐隐之外。
@PreviewTest
@Preview(name = "English requests 360", device = "spec:width=360dp,height=1100dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishRequestsScreenshot() = LedgerDashboardPreviewHost(LedgerAppearance.Dark, insightPane = InsightPane.Details)

@PreviewTest
@Preview(name = "English sessions 360", device = "spec:width=360dp,height=1600dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishSessionsScreenshot() {
    CompositionLocalProvider(LocalRhythmFeedOverride provides rhythmPreviewFeed(RhythmPreviewKind.Live)) {
        LedgerDashboardPreviewHost(LedgerAppearance.Dark, insightPane = InsightPane.Sessions)
    }
}

@PreviewTest
@Preview(name = "English routing 360", device = "spec:width=360dp,height=844dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishRoutingScreenshot() {
    CompositionLocalProvider(LocalRoutingFeedOverride provides routingPreviewFeed(RoutingPreviewKind.Live)) {
        LedgerDashboardPreviewHost(LedgerAppearance.Dark, destination = MobileDestination.Routing)
    }
}

@PreviewTest
@Preview(name = "English quota 360", device = "spec:width=360dp,height=1280dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishQuotaScreenshot() = LedgerDashboardPreviewHost(
    LedgerAppearance.Dark, state = ledgerFreshQuotaSnapshotFixture(), destination = MobileDestination.Quota
)

// 看的是星期、月份和按钮都说英文。预览画布只给弹窗 320dp，右边缺一截；真机会按内容把窗口放宽到 360dp，不缺。
@PreviewTest
@Preview(name = "English date range 360", device = "spec:width=360dp,height=640dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishDateRangeScreenshot() = V2CustomRangeDialogPreviewContent(LedgerAppearance.Dark)

@PreviewTest
@Preview(name = "English me 360", device = "spec:width=360dp,height=1100dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishMeScreenshot() = LedgerDashboardPreviewHost(LedgerAppearance.Dark, destination = MobileDestination.Me)

@PreviewTest
@Preview(name = "English standby 360", device = "spec:width=360dp,height=1500dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishStandbyScreenshot() = LedgerDashboardPreviewHost(
    LedgerAppearance.Dark, destination = MobileDestination.Me, ambientMode = AmbientMode.Pulse, mePage = V2MePage.Standby
)

@PreviewTest
@Preview(name = "English settings 360", device = "spec:width=360dp,height=1500dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishSettingsScreenshot() = LedgerDashboardPreviewHost(LedgerAppearance.Dark, settingsVisible = true)

@PreviewTest
@Preview(name = "English tool detail 360", device = "spec:width=360dp,height=1500dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishEntityScreenshot() = LedgerDashboardPreviewHost(LedgerAppearance.Dark, state = ledgerEntitySnapshotFixture())

@PreviewTest
@Preview(name = "English filter sheet 360", device = "spec:width=360dp,height=844dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishFilterSheetScreenshot() = LedgerDashboardFilterSheetPreviewHost(LedgerAppearance.Dark, state = ledgerSnapshotFixture())

@PreviewTest
@Preview(name = "English share poster 360", device = "spec:width=360dp,height=844dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishSharePosterScreenshot() = SharePosterPreviewHost(
    summary = buildShareSummary(
        look = ResourceTextLookup(LocalContext.current.resources),
        stats = requireNotNull(ledgerSnapshotFixture(range = RangeKey.Week).data),
        range = RangeKey.Week,
        costMasked = false,
        generatedAt = Instant.parse("2026-07-15T04:41:00Z")
    ),
    appearance = LedgerAppearance.Dark
)

@PreviewTest
@Preview(name = "English ambient console 1194", device = "spec:width=1194dp,height=834dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishAmbientConsoleScreenshot() = LowPowerDisplayPreviewHost(LedgerAppearance.Dark, ambientMode = AmbientMode.Console)

@PreviewTest
@Preview(name = "English ambient glance 844", device = "spec:width=844dp,height=390dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishAmbientGlanceScreenshot() = LowPowerDisplayPreviewHost(LedgerAppearance.Dark, ambientMode = AmbientMode.Glance)

@PreviewTest
@Preview(name = "English ambient ledger 360", device = "spec:width=360dp,height=844dp,dpi=160", uiMode = Configuration.UI_MODE_NIGHT_YES, showBackground = true, backgroundColor = DARK, locale = "en")
@Composable
fun EnglishAmbientLedgerScreenshot() = LowPowerDisplayPreviewHost(LedgerAppearance.Dark, ambientMode = AmbientMode.Ledger)
