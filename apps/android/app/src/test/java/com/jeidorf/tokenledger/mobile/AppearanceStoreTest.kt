package com.jeidorf.tokenledger.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class AppearanceStoreTest {
    @Test
    fun missingOrUnknownChoiceFollowsTheDisplay() {
        listOf(null, "", "sepia").forEach { stored ->
            assertEquals(LedgerAppearance.EInk, resolveAppearance(stored, eInkDisplay = true))
            assertEquals(LedgerAppearance.Dark, resolveAppearance(stored, eInkDisplay = false))
        }
    }

    @Test
    fun savedChoiceWinsOnEveryDisplay() {
        LedgerAppearance.entries.forEach { saved ->
            assertEquals(saved, resolveAppearance(saved.storedValue, eInkDisplay = true))
            assertEquals(saved, resolveAppearance(saved.storedValue, eInkDisplay = false))
        }
    }
}
