package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.ui.controls.v2FilterOptions
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** 工具显示名与桌面、壁纸同一份 `fixtures/tool-display-names-v1/names.json`；安卓的 Kotlin 表逐条核对。 */
class ToolDisplayNameTest {
    private val fixture = JSONObject(sharedFixture("fixtures/tool-display-names-v1/names.json"))
    private val look = MapTextLookup(mapOf(R.string.tool_unnamed to fixture.getString("emptyLabel")))

    private fun entries(key: String): Map<String, String> =
        fixture.getJSONObject(key).let { table -> table.keys().asSequence().associateWith(table::getString) }

    @Test
    fun theTableIsTheSharedTable() {
        assertEquals(entries("names"), TOOL_DISPLAY_NAMES)
        assertEquals(entries("aliases"), TOOL_ALIASES)
        val zh = Regex("""<string name="tool_unnamed">([^<]*)</string>""")
            .find(sharedFixture("apps/android/app/src/main/res/values/strings.xml"))
        assertEquals(fixture.getString("emptyLabel"), zh?.groupValues?.get(1))
    }

    /** 与 `src/utils/toolDisplayName.test.ts` 的黄金用例同样的结果。 */
    @Test
    fun lookupMatchesTheDesktop() {
        for ((id, name) in entries("names")) assertEquals(id, name, toolDisplayName(id, look))
        for ((alias, id) in entries("aliases")) assertEquals(alias, entries("names")[id], toolDisplayName(alias, look))
        listOf(
            "OpenCode" to "OpenCode",
            "CODEX" to "Codex",
            " codex " to "Codex",
            "KimiDesktop" to "Kimi",
            "cursor" to "Cursor",
            " cursor " to "Cursor",
            "未来工具" to "未来工具",
            "" to "未命名工具",
            "   " to "未命名工具",
            "\uFEFFcodex" to "Codex",
            "\u0085codex" to "\u0085codex",
        ).forEach { (id, name) -> assertEquals("[$id]", name, toolDisplayName(id, look)) }
    }

    /** 只换看得见的字：选中的值、顺序和发出去的筛选仍是账本里的原名。 */
    @Test
    fun filterOptionsKeepTheLedgerIdAsTheValue() {
        val options = v2FilterOptions(ledgerSnapshotFixture().visibleData, allMachinesLabel = "全部设备", look = look)
        assertEquals(
            listOf("claude" to "Claude", "codex" to "Codex", "minimax" to "MiniMax", "opencode" to "OpenCode"),
            options.tools
        )
    }
}
