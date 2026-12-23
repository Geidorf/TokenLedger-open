package com.jeidorf.tokenledger.mobile

import android.content.Context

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

/** 用户没选过外观时，墨水屏设备用墨水屏外观，其余用深色。 */
internal fun resolveAppearance(stored: String?, eInkDisplay: Boolean): LedgerAppearance =
    LedgerAppearance.fromStored(
        stored,
        fallback = if (eInkDisplay) LedgerAppearance.EInk else LedgerAppearance.Dark
    )
