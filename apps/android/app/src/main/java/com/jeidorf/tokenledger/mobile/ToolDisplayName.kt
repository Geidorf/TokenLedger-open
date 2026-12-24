package com.jeidorf.tokenledger.mobile

import android.content.res.Resources

/**
 * 工具 id → 显示名，每个工具一行。照抄 `fixtures/tool-display-names-v1/names.json` 的 `names`，
 * `ToolDisplayNameTest` 逐条核对；桌面加了名字，这里也加一行。
 */
internal val TOOL_DISPLAY_NAMES: Map<String, String> = mapOf(
    "antigravity" to "Antigravity",
    "gemini" to "Gemini",
    "codex" to "Codex",
    "marvis" to "Marvis",
    "hermes" to "Hermes",
    "pi" to "Pi",
    "opencode" to "OpenCode",
    "workbuddy" to "WorkBuddy",
    "reasonix" to "ReasoniX",
    "deepseek" to "DeepSeek",
    "grok" to "Grok",
    "claude" to "Claude",
    "qclaw" to "QClaw",
    "kilo" to "Kilo",
    "kimi" to "Kimi",
    "trae" to "Trae",
    "minimax" to "MiniMax",
    "zcode" to "ZCode",
    "qwen" to "Qwen Code",
    "copilot" to "Copilot",
    "cline" to "Cline",
    "roo" to "Roo Code",
    "kilocode" to "Kilo Code",
    "goose" to "Goose",
)

/**
 * 工具名只在画出来或念出来时换成显示名，规则与桌面 `toolDisplayName` 相同：表里没有的只把首字母大写，
 * 空名写「未命名工具」。筛选、分组、取色、跳转和请求一律用账本里的原名。
 */
internal fun toolDisplayName(name: String, look: TextLookup): String {
    TOOL_DISPLAY_NAMES[canonicalToolName(name)]?.let { return it }
    val trimmed = name.trim(::isEcmaScriptTrimmable)
    if (trimmed.isEmpty()) return look.text(R.string.tool_unnamed)
    return trimmed.first().uppercase() + trimmed.drop(1)
}

internal fun toolDisplayName(name: String, res: Resources): String = toolDisplayName(name, ResourceTextLookup(res))
