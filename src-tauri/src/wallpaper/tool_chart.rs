//! 工具身份 → 配色槽位与显示名。
//!
//! 从 `wallpaper/mod.rs` 切出的第二块。壁纸这边要给每个工具一个稳定的颜色与一个可读的名字：
//! 槽位表必须与 `src/types.ts` 的 `TOOL_CHART_SLOT` 逐条一致（同一份契约的两个实现），
//! 显示名走 `fixtures/tool-display-names-v1/names.json`，超出 8 个工具的一律落到中性色。
//!
//! 这里还包含一处容易出错、只能抄的地方：**ECMAScript 的 trim 语义**（桌面端 JS 的
//! `trim()` 与 Android 的 `isEcmaScriptTrimmable` 都按那 12 个码点裁剪），壁纸要做到同一
//! 结果就必须逐字节照抄，`slots.json` 里的 `trimProbes` 钉住这些用例。

use image::Rgba;
use std::sync::OnceLock;

/// Tool identity -> primary chart slot (1-8). Same 18 entries, same slots, as
/// `TOOL_CHART_SLOT` in src/types.ts.
pub(super) const TOOL_CHART_SLOT_TABLE: &[(&str, u32)] = &[
    ("antigravity", 1),
    ("gemini", 1),
    ("codex", 2),
    ("marvis", 2),
    ("hermes", 2),
    ("pi", 3),
    ("opencode", 4),
    ("workbuddy", 4),
    ("reasonix", 5),
    ("deepseek", 5),
    ("grok", 5),
    ("claude", 6),
    ("qclaw", 6),
    ("kilo", 7),
    ("kimi", 7),
    ("trae", 7),
    ("minimax", 8),
    ("zcode", 8),
];

/// Same-product spelling variants, resolved before `TOOL_CHART_SLOT_TABLE` is
/// consulted (R-8(b)). Identical to `TOOL_ALIASES` in src/types.ts.
pub(super) const TOOL_CHART_ALIASES: &[(&str, &str)] = &[
    ("deepseekgui", "deepseek"),
    ("dsh", "deepseek"),
    ("kimidesktop", "kimi"),
    ("mavis", "marvis"),
];

pub(super) const TOOL_CHART_SLOT_COUNT: u32 = 8;

/// Palette B (T10.187, user decision U-4), dark scope only, in slot order.
/// Mirrors `CHART_SLOT_COLORS_DARK` in src/types.ts and `--chart-1..8` (dark
/// scope) in src/styles/tokens.css.
pub(super) const TOOL_CHART_SLOT_COLORS_DARK: [Rgba<u8>; 8] = [
    Rgba([0x6b, 0x9d, 0xff, 255]), // --chart-1 #6b9dff
    Rgba([0x90, 0x7a, 0xdc, 255]), // --chart-2 #907adc
    Rgba([0x2d, 0xd4, 0xbf, 255]), // --chart-3 #2dd4bf
    Rgba([0xfb, 0xbf, 0x24, 255]), // --chart-4 #fbbf24
    Rgba([0xfb, 0x71, 0x85, 255]), // --chart-5 #fb7185
    Rgba([0x3f, 0xe4, 0x80, 255]), // --chart-6 #3fe480
    Rgba([0x3d, 0xbd, 0xf7, 255]), // --chart-7 #3dbdf7
    Rgba([0xfb, 0x92, 0x3c, 255]), // --chart-8 #fb923c
];

/// Neutral "other" colour for the 9th+ ranked tool in one view (R-8(d));
/// mirrors `TOOL_COLOR_OTHER_DARK` in src/types.ts (`--color-text-muted`,
/// dark scope, root decision R-16).
pub(super) const TOOL_CHART_COLOR_OTHER_DARK: Rgba<u8> = Rgba([0xa5, 0xac, 0xb9, 255]); // #a5acb9

/// The character set ECMAScript `String.prototype.trim()` strips: WhiteSpace
/// (TAB, VT, FF, SP, NBSP, ZWNBSP/BOM and the Zs-category spaces) plus
/// LineTerminator (LF, CR, LS, PS). Listed explicitly rather than delegating
/// to `char::is_whitespace()`, which follows Unicode's own White_Space
/// property and disagrees with ECMAScript on two characters: it strips
/// U+0085 NEL (ECMAScript does not) and does not strip U+FEFF ZWNBSP
/// (ECMAScript does). Copied verbatim from Android's `isEcmaScriptTrimmable`
/// (`AuditPresentation.kt`, branch
/// `codex/T10.177-android-visual-a0-foundation`) so this file, desktop JS
/// `trim()` (`src/types.ts`) and Android all trim the same bytes (T10.187
/// review P3-1); the 12 `trimProbes` vectors in
/// `fixtures/tool-chart-slots-v1/slots.json` (ported from Android's
/// `LedgerTokensTest.kt`) pin the cases this changes.
pub(super) fn is_ecmascript_trimmable(c: char) -> bool {
    matches!(
        c,
        '\u{0009}'
            | '\u{000A}'
            | '\u{000B}'
            | '\u{000C}'
            | '\u{000D}'
            | '\u{FEFF}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{0020}'
            | '\u{00A0}'
            | '\u{1680}'
            | '\u{202F}'
            | '\u{205F}'
            | '\u{3000}'
    ) || ('\u{2000}'..='\u{200A}').contains(&c)
}

/// Lower-cases and trims a raw tool name (R-8(a)): the shared input both the
/// hash and the alias table key on. Trims with the ECMAScript character set
/// (see `is_ecmascript_trimmable`), not Rust's own Unicode-whitespace trim,
/// so an edge-case name normalises identically to desktop JS and Android.
pub(super) fn normalize_tool_chart_name(name: &str) -> String {
    name.trim_matches(is_ecmascript_trimmable).to_lowercase()
}

#[derive(serde::Deserialize)]
pub(super) struct ToolDisplayNameTable {
    #[serde(rename = "emptyLabel")]
    empty_label: String,
    names: std::collections::HashMap<String, String>,
    aliases: std::collections::HashMap<String, String>,
}

pub(super) fn tool_display_name_table() -> &'static ToolDisplayNameTable {
    static TABLE: OnceLock<ToolDisplayNameTable> = OnceLock::new();
    TABLE.get_or_init(|| {
        serde_json::from_str(include_str!(
            "../../../fixtures/tool-display-names-v1/names.json"
        ))
        .expect("fixtures/tool-display-names-v1/names.json")
    })
}

pub(super) fn capitalize_first(value: &str) -> String {
    let mut chars = value.chars();
    match chars.next() {
        None => String::new(),
        Some(first) => {
            let mut out = String::new();
            for upper in first.to_uppercase() {
                out.push(upper);
            }
            out.push_str(chars.as_str());
            out
        }
    }
}

/// Tool id -> display name shared with the dashboard and the desktop widget
/// (`src/utils/toolDisplayName.ts`). Both read
/// `fixtures/tool-display-names-v1/names.json` (TOKE-12). Trim matches
/// ECMAScript `trim()` via `is_ecmascript_trimmable`, not Rust's Unicode trim.
pub(crate) fn tool_display_name(name: &str) -> String {
    let table = tool_display_name_table();
    let trimmed = name.trim_matches(is_ecmascript_trimmable);
    let key = trimmed.to_lowercase();
    if let Some(known) = table.names.get(&key) {
        return known.clone();
    }
    if let Some(canonical) = table.aliases.get(&key) {
        if let Some(known) = table.names.get(canonical) {
            return known.clone();
        }
        return capitalize_first(canonical);
    }
    if trimmed.is_empty() {
        return table.empty_label.clone();
    }
    capitalize_first(trimmed)
}

/// Stable, reproducible slot (1-8) for a tool name absent from
/// `TOOL_CHART_SLOT_TABLE`. FNV-1a 32-bit over the UTF-16 code units of the
/// already-normalised name, folded into range with `mod 8` (R-8(a)): the same
/// algorithm as `hashToolSlot` in src/types.ts, so an unregistered name lands
/// on the same slot on the desktop app, Android and this wallpaper.
pub(super) fn hash_tool_chart_slot(normalized_name: &str) -> u32 {
    let mut hash: u32 = 0x811c_9dc5;
    for unit in normalized_name.encode_utf16() {
        hash ^= u32::from(unit);
        hash = hash.wrapping_mul(0x0100_0193);
    }
    (hash % TOOL_CHART_SLOT_COUNT) + 1
}

/// The chart slot (1-8) a tool identity draws with, before same-view
/// collision handling (mirrors `toolChartSlot` in src/types.ts).
pub(super) fn tool_chart_slot(name: &str) -> u32 {
    let normalized = normalize_tool_chart_name(name);
    let resolved = TOOL_CHART_ALIASES
        .iter()
        .find(|(alias, _)| *alias == normalized.as_str())
        .map_or(normalized.as_str(), |(_, canonical)| *canonical);
    TOOL_CHART_SLOT_TABLE
        .iter()
        .find(|(key, _)| *key == resolved)
        .map_or_else(|| hash_tool_chart_slot(resolved), |(_, slot)| *slot)
}

/// A tool's per-view slot assignment: 1-8, or `Other` past the 8th distinct
/// rank (R-8(d)). Mirrors `ToolChartSlotAssignment` in src/types.ts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum ToolChartSlotAssignment {
    Slot(u32),
    Other,
}

/// Resolve chart slots for several distinct tools shown together in one view
/// (the tool-distribution donut and its legend), in rank order (index 0 =
/// highest rank). Mirrors `assignToolChartSlots` in src/types.ts: when two
/// tools would land on the same slot, the lower-ranked one shifts to the next
/// unused slot, wrapping 8 -> 1. A 9th distinct tool onward draws the neutral
/// "other" colour instead of repeating an already-placed primary slot.
pub(super) fn assign_tool_chart_slots(
    names_in_rank_order: &[String],
) -> Vec<ToolChartSlotAssignment> {
    let mut used: std::collections::HashSet<u32> = std::collections::HashSet::new();
    names_in_rank_order
        .iter()
        .enumerate()
        .map(|(index, name)| {
            if index >= TOOL_CHART_SLOT_COUNT as usize {
                return ToolChartSlotAssignment::Other;
            }
            let mut slot = tool_chart_slot(name);
            while used.contains(&slot) {
                slot = if slot >= TOOL_CHART_SLOT_COUNT {
                    1
                } else {
                    slot + 1
                };
            }
            used.insert(slot);
            ToolChartSlotAssignment::Slot(slot)
        })
        .collect()
}

/// One slot assignment resolved to its actual colour: a numbered slot reads
/// `TOOL_CHART_SLOT_COLORS_DARK`, `Other` reads the neutral grey. Shared by
/// `hud_tool_color` and `hud_tool_colors_for_view` so the two never disagree
/// on what a slot number paints.
pub(super) fn color_for_tool_chart_slot(assignment: ToolChartSlotAssignment) -> Rgba<u8> {
    match assignment {
        ToolChartSlotAssignment::Slot(slot) => TOOL_CHART_SLOT_COLORS_DARK[(slot - 1) as usize],
        ToolChartSlotAssignment::Other => TOOL_CHART_COLOR_OTHER_DARK,
    }
}

/// One tool's primary-slot colour, with no notion of "view" or rank (mirrors
/// `colorForTool` in src/types.ts): `codex`/`marvis`/`hermes` all resolve to
/// the same colour, by design. Any view drawing more than one tool at once
/// must use `hud_tool_colors_for_view` instead, so that two tools landing on
/// the same slot in that view are told apart by rank — which is every current
/// call site in this file (the tool-distribution donut always draws several
/// tools together), so this primitive has no production caller of its own
/// right now. Kept, and covered directly by `tool_chart_slot_tests`, as the
/// single-tool building block `hud_tool_colors_for_view` shares its
/// slot-to-colour lookup with, and for any future single-tool badge/legend
/// that does not need collision handling. `#[cfg(test)]` rather than
/// `#[allow(dead_code)]` (R-33 precedent, `store::project_of`): the latter
/// would silently keep suppressing the dead-code warning even if this
/// primitive stops having test callers too, instead of telling us
/// (T10.187 review P3-2). Its only two callers are both in
/// `tool_chart_slot_tests` below.
#[cfg(test)]
pub(super) fn hud_tool_color(tool: &str) -> Rgba<u8> {
    color_for_tool_chart_slot(ToolChartSlotAssignment::Slot(tool_chart_slot(tool)))
}

/// `assign_tool_chart_slots` resolved straight to colours, in rank order
/// (mirrors `colorsForToolsInView` in src/types.ts). Every view in this file
/// that draws more than one tool identity at once must share one call to
/// this function across all of its own tool-coloured elements (donut wedges
/// and legend dots alike), so a tool reads the same colour in both, exactly
/// as the desktop app shares one `colorsForToolsInView` result across its own
/// multi-tool panels (T10.178 review P1-1).
pub(super) fn hud_tool_colors_for_view(names_in_rank_order: &[String]) -> Vec<Rgba<u8>> {
    assign_tool_chart_slots(names_in_rank_order)
        .into_iter()
        .map(color_for_tool_chart_slot)
        .collect()
}
