package com.jeidorf.tokenledger.mobile

import android.content.Context

/** 应用外观的本机存储，主应用与小组件配置页共用。 */
internal object AppearanceStore {
    private const val PREFS_NAME = "tokenledger_appearance"
    private const val KEY_APPEARANCE = "ledger_appearance"

    fun load(context: Context, fallback: LedgerAppearance): LedgerAppearance = LedgerAppearance.fromStored(
        context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_APPEARANCE, null),
        fallback = fallback
    )

    fun save(context: Context, appearance: LedgerAppearance) {
        context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_APPEARANCE, appearance.storedValue)
            .apply()
    }
}
