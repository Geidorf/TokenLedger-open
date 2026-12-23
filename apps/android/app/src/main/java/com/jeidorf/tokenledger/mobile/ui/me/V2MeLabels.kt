package com.jeidorf.tokenledger.mobile.ui.me

import android.content.res.Resources
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.dashboardErrorText
import com.jeidorf.tokenledger.mobile.ui.onboarding.V2WallpaperState

// 「我的」页展示模型 → 文案（ADR-ARCH-251）。模型层只回答「哪一种」，措辞全在这里。

internal fun V2MeAccount.title(res: Resources): String = when (kind) {
    V2MeAccountKind.SignedIn -> emailName ?: res.getString(R.string.me_account_status_signed_in)
    V2MeAccountKind.Expired -> res.getString(R.string.me_account_title_expired)
    V2MeAccountKind.Restoring -> res.getString(R.string.me_account_title_restoring)
    V2MeAccountKind.SignedOut -> res.getString(R.string.me_account_title_signed_out)
}

internal fun V2MeAccount.status(res: Resources): String = when (kind) {
    V2MeAccountKind.SignedIn ->
        if (machineCount > 0) {
            res.getString(R.string.me_account_status_devices, machineCount)
        } else {
            res.getString(R.string.me_account_status_signed_in)
        }
    // 过期原因来自后端，是外部原文：原样显示，不翻译。
    V2MeAccountKind.Expired -> detail.orEmpty()
    V2MeAccountKind.Restoring -> res.getString(R.string.me_account_status_restoring)
    V2MeAccountKind.SignedOut -> res.getString(R.string.me_account_status_signed_out)
}

internal fun V2MeAgo.render(res: Resources): String = when (this) {
    V2MeAgo.JustNow -> res.getString(R.string.me_ago_just_now)
    is V2MeAgo.Minutes -> res.getString(R.string.me_ago_minutes, minutes)
    is V2MeAgo.Hours -> res.getString(R.string.me_ago_hours, hours)
    is V2MeAgo.At -> text
}

internal fun V2MeSyncState.render(res: Resources): String = when (this) {
    V2MeSyncState.Loading -> res.getString(R.string.me_sync_loading)
    is V2MeSyncState.Failed -> res.getString(R.string.me_sync_failed, dashboardErrorText(error, res))
    V2MeSyncState.NoData -> res.getString(R.string.me_sync_no_data)
    is V2MeSyncState.Offline -> ago?.let { res.getString(R.string.me_sync_offline_ago, it.render(res)) }
        ?: res.getString(R.string.me_sync_offline_cached)
    V2MeSyncState.Connected -> res.getString(R.string.me_sync_connected)
    is V2MeSyncState.Synced -> res.getString(R.string.me_sync_synced, ago.render(res))
}

internal fun V2WallpaperState.meta(res: Resources): String = res.getString(
    when (this) {
        V2WallpaperState.Unavailable -> R.string.me_wallpaper_meta_unavailable
        V2WallpaperState.Available -> R.string.me_wallpaper_meta_available
        V2WallpaperState.Active -> R.string.me_wallpaper_meta_active
    }
)

internal fun V2WallpaperState.value(res: Resources): String = res.getString(
    when (this) {
        V2WallpaperState.Unavailable -> R.string.me_wallpaper_value_preparing
        V2WallpaperState.Available -> R.string.me_wallpaper_value_setup
        V2WallpaperState.Active -> R.string.me_wallpaper_value_on
    }
)

internal fun V2MeWidgetValue.render(res: Resources): String = when (this) {
    is V2MeWidgetValue.Placed -> res.getString(R.string.me_widget_placed, count)
    V2MeWidgetValue.Add -> res.getString(R.string.me_widget_add)
}
