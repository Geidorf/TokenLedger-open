package com.jeidorf.tokenledger.mobile

import android.app.Activity
import android.content.Context
import android.content.res.Resources
import android.os.Build

/** 应用外观的本机存储，主应用与小组件配置页共用。 */
internal object AppearanceStore {
    private const val PREFS_NAME = "tokenledger_appearance"
    private const val KEY_APPEARANCE = "ledger_appearance"

    fun load(context: Context): LedgerAppearance = resolveAppearance(
        stored = context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_APPEARANCE, null),
        eInkDisplay = isLikelyEInkDisplay(readAndroidDisplayIdentity(context.applicationContext))
    )

    fun save(context: Context, appearance: LedgerAppearance) {
        context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_APPEARANCE, appearance.storedValue)
            .apply()
    }
}

/**
 * 下次打开时，应用画第一帧之前的那一屏也用 [appearance] 的底色。那一屏只认主题，清单里写的是深色；
 * 系统从 Android 12 起可以替应用记住另一个，选了浅色的人就不再每次先闪一屏深色。更早的系统换不了。
 */
internal fun Activity.keepLaunchWindowIn(appearance: LedgerAppearance) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    splashScreen.setSplashScreenTheme(
        when (appearance) {
            LedgerAppearance.Dark -> Resources.ID_NULL
            LedgerAppearance.Light -> R.style.Theme_TokenLedger_Light
            LedgerAppearance.EInk -> R.style.Theme_TokenLedger_EInk
        }
    )
}

/** 用户没选过外观时，墨水屏设备用墨水屏外观，其余用深色。 */
internal fun resolveAppearance(stored: String?, eInkDisplay: Boolean): LedgerAppearance =
    LedgerAppearance.fromStored(
        stored,
        fallback = if (eInkDisplay) LedgerAppearance.EInk else LedgerAppearance.Dark
    )
