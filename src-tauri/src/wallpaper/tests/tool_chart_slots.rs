//! 工具配色槽位测试：与 `src/types.ts`、Android 共用同一份 fixture 与同一套 trim 语义。

use super::*;
use serde_json::Value;

const FIXTURE: &str = include_str!("../../../../fixtures/tool-chart-slots-v1/slots.json");
const PALETTE_B_FIXTURE: &str =
    include_str!("../../../../fixtures/tool-chart-slots-v1/palette-b.json");

fn fixture() -> Value {
    serde_json::from_str(FIXTURE).expect("slots.json must be valid JSON")
}

fn palette_b_fixture() -> Value {
    serde_json::from_str(PALETTE_B_FIXTURE).expect("palette-b.json must be valid JSON")
}

/// Parses a `#rrggbb` (or `rrggbb`) fixture literal into the same `Rgba<u8>`
/// shape the production colour tables use, so the two can be compared
/// directly with `assert_eq!` instead of re-stringifying one side.
fn hex_to_rgba(hex: &str) -> Rgba<u8> {
    let hex = hex.trim_start_matches('#');
    let value = u32::from_str_radix(hex, 16).expect("fixture colour must be valid hex");
    Rgba([
        ((value >> 16) & 0xff) as u8,
        ((value >> 8) & 0xff) as u8,
        (value & 0xff) as u8,
        255,
    ])
}

fn assert_slot(name: &str, expected: u64) {
    assert_eq!(
        u64::from(tool_chart_slot(name)),
        expected,
        "tool_chart_slot({name:?})"
    );
}

fn fixture_slots(fx: &Value, key: &str) -> Vec<(String, u64)> {
    fx[key]
        .as_object()
        .unwrap_or_else(|| panic!("fixture.{key} must be an object"))
        .iter()
        .map(|(name, slot)| (name.clone(), slot.as_u64().expect("slot must be a number")))
        .collect()
}

#[test]
fn fixture_registered_names_match_the_shared_slot_table() {
    let fx = fixture();
    let entries = fixture_slots(&fx, "registered");
    assert!(!entries.is_empty());
    for (name, slot) in entries {
        assert_slot(&name, slot);
    }
}

#[test]
fn fixture_aliases_resolve_to_their_canonical_slot() {
    let fx = fixture();
    let entries = fixture_slots(&fx, "aliases");
    assert!(!entries.is_empty());
    for (name, slot) in entries {
        assert_slot(&name, slot);
    }
}

#[test]
fn fixture_hashed_unregistered_names_match_the_shared_fnv_vectors() {
    let fx = fixture();
    let entries = fixture_slots(&fx, "hashedUnregistered");
    assert!(!entries.is_empty());
    for (name, slot) in entries {
        assert_slot(&name, slot);
    }
}

fn fixture_names(case: &Value) -> Vec<String> {
    case["namesInRankOrder"]
        .as_array()
        .expect("namesInRankOrder must be an array")
        .iter()
        .map(|v| v.as_str().expect("name must be a string").to_string())
        .collect()
}

#[test]
fn fixture_collision_and_wrap_sequence_matches_assign_tool_chart_slots() {
    let fx = fixture();
    let case = &fx["collisionAndWrap"];
    let names = fixture_names(case);
    let expected: Vec<u32> = case["slots"]
        .as_array()
        .expect("slots must be an array")
        .iter()
        .map(|v| v.as_u64().expect("slot must be a number") as u32)
        .collect();
    let got: Vec<u32> = assign_tool_chart_slots(&names)
        .into_iter()
        .map(|assignment| match assignment {
            ToolChartSlotAssignment::Slot(slot) => slot,
            ToolChartSlotAssignment::Other => {
                panic!("collisionAndWrap fixture must not overflow into 'other'")
            }
        })
        .collect();
    assert_eq!(got, expected, "names {names:?}");
}

#[test]
fn fixture_nine_tool_view_gives_the_ninth_entry_the_neutral_other_slot() {
    let fx = fixture();
    let case = &fx["nineToolView"];
    let names = fixture_names(case);
    let expected = case["assignment"]
        .as_array()
        .expect("assignment must be an array");
    let got = assign_tool_chart_slots(&names);
    assert_eq!(got.len(), expected.len());
    for (assignment, expected_value) in got.iter().zip(expected.iter()) {
        match assignment {
            ToolChartSlotAssignment::Slot(slot) => {
                assert_eq!(
                    u64::from(*slot),
                    expected_value.as_u64().expect("expected a slot number")
                );
            }
            ToolChartSlotAssignment::Other => {
                assert_eq!(expected_value.as_str(), Some("other"));
            }
        }
    }
}

#[test]
fn fnv1a_fixed_vectors_match_the_desktop_and_android_implementations() {
    // Same vectors as src/types.test.ts's "R-8(a) fixed hash vectors" test
    // (T10.178 review §2.1/§2.2 cross-checked these against Android too):
    // both ends hash the same normalised UTF-16 code units, so an
    // unregistered name lands on the same slot everywhere it is drawn.
    for (name, expected) in [
        ("", 6u32),
        ("x", 8),
        ("some_future_tool", 5),
        ("未来工具", 1),
        ("cursor", 8),
        ("cline", 1),
    ] {
        assert_eq!(tool_chart_slot(name), expected, "tool_chart_slot({name:?})");
    }
    // Leading/trailing whitespace is trimmed before hashing.
    assert_eq!(tool_chart_slot("  cursor  "), tool_chart_slot("cursor"));
    assert_eq!(tool_chart_slot("\tcline\n"), tool_chart_slot("cline"));
}

#[test]
fn tool_chart_slot_is_case_insensitive_and_resolves_aliases_before_the_table() {
    assert_eq!(tool_chart_slot("CLAUDE"), tool_chart_slot("claude"));
    assert_eq!(tool_chart_slot("Codex"), tool_chart_slot("codex"));
    assert_eq!(tool_chart_slot("mavis"), tool_chart_slot("marvis"));
    assert_eq!(tool_chart_slot(" MAVIS "), tool_chart_slot("marvis"));
}

#[test]
fn assign_tool_chart_slots_shifts_a_same_slot_collision_and_wraps_from_8_to_1() {
    assert_eq!(
        assign_tool_chart_slots(&["codex".to_string(), "marvis".to_string()]),
        vec![
            ToolChartSlotAssignment::Slot(2),
            ToolChartSlotAssignment::Slot(3)
        ]
    );
    assert_eq!(
        assign_tool_chart_slots(&[
            "antigravity".to_string(),
            "claude".to_string(),
            "gemini".to_string()
        ]),
        vec![
            ToolChartSlotAssignment::Slot(1),
            ToolChartSlotAssignment::Slot(6),
            ToolChartSlotAssignment::Slot(2),
        ],
        "claude (slot 6) must not move just because a later name collides elsewhere"
    );
    assert_eq!(
        assign_tool_chart_slots(&["minimax".to_string(), "zcode".to_string(), "x".to_string()]),
        vec![
            ToolChartSlotAssignment::Slot(8),
            ToolChartSlotAssignment::Slot(1),
            ToolChartSlotAssignment::Slot(2),
        ],
        "zcode must wrap from slot 8 to slot 1"
    );
}

#[test]
fn assign_tool_chart_slots_gives_the_9th_plus_ranked_tool_the_other_slot() {
    let eight_distinct: Vec<String> = [
        "antigravity",
        "codex",
        "pi",
        "opencode",
        "reasonix",
        "claude",
        "kilo",
        "minimax",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let one_through_eight: Vec<ToolChartSlotAssignment> =
        (1..=8u32).map(ToolChartSlotAssignment::Slot).collect();
    assert_eq!(assign_tool_chart_slots(&eight_distinct), one_through_eight);

    let mut with_overflow = eight_distinct.clone();
    with_overflow.push("gemini".to_string());
    with_overflow.push("workbuddy".to_string());
    let got = assign_tool_chart_slots(&with_overflow);
    assert_eq!(got[0..8].to_vec(), one_through_eight);
    assert_eq!(got[8], ToolChartSlotAssignment::Other);
    assert_eq!(got[9], ToolChartSlotAssignment::Other);
}

#[test]
fn hud_tool_color_matches_palette_b_dark_values_in_slot_order() {
    // Palette B (T10.187, user decision U-4), dark values, in slot order.
    let expected_dark_hex = [
        "6b9dff", "907adc", "2dd4bf", "fbbf24", "fb7185", "3fe480", "3dbdf7", "fb923c",
    ];
    let slot_probe = [
        "antigravity",
        "codex",
        "pi",
        "opencode",
        "reasonix",
        "claude",
        "kilo",
        "minimax",
    ];
    for (tool, hex) in slot_probe.iter().zip(expected_dark_hex.iter()) {
        let want = u32::from_str_radix(hex, 16).expect("valid hex fixture literal");
        let want_rgba = Rgba([
            ((want >> 16) & 0xff) as u8,
            ((want >> 8) & 0xff) as u8,
            (want & 0xff) as u8,
            255,
        ]);
        assert_eq!(hud_tool_color(tool), want_rgba, "{tool} (#{hex})");
    }
}

#[test]
fn colors_for_view_gives_the_9th_plus_ranked_tool_one_shared_neutral_other_colour() {
    let slot_probe = [
        "antigravity",
        "codex",
        "pi",
        "opencode",
        "reasonix",
        "claude",
        "kilo",
        "minimax",
    ];
    let with_overflow: Vec<String> = slot_probe
        .iter()
        .map(|s| s.to_string())
        .chain(["gemini".to_string(), "workbuddy".to_string()])
        .collect();
    let colors = hud_tool_colors_for_view(&with_overflow);
    assert_eq!(
        colors[8], colors[9],
        "rank 9 and rank 10 share the same 'other' colour"
    );
    assert_eq!(colors[8], TOOL_CHART_COLOR_OTHER_DARK);
    assert!(
        !colors[0..8].contains(&TOOL_CHART_COLOR_OTHER_DARK),
        "the neutral colour must be none of the 8 identity slots"
    );
}

#[test]
fn colors_for_view_matches_the_single_tool_lookup_when_nothing_collides() {
    let names = vec!["claude".to_string(), "codex".to_string(), "pi".to_string()];
    let view_colors = hud_tool_colors_for_view(&names);
    for (name, color) in names.iter().zip(view_colors.iter()) {
        assert_eq!(hud_tool_color(name), *color, "{name}");
    }
}

#[test]
fn palette_b_fixture_dark_slots_match_the_wallpaper_table_and_other_colour() {
    // T10.187 review P2-1: reads the SAME external fixture
    // tests/frontend-contracts.test.mjs checks tokens.css, types.ts and
    // chartTheme.ts's fallback against, so this file's own colour table
    // drifting away from any of those three desktop copies turns a test
    // red on at least one side -- unlike
    // `hud_tool_color_matches_palette_b_dark_values_in_slot_order` above,
    // which only guards this file's table against a literal hex list
    // copied into this same file (it would not notice tokens.css,
    // types.ts or chartTheme.ts changing without this file changing too).
    let fx = palette_b_fixture();
    let dark_slots = fx["dark"]["slots"]
        .as_array()
        .expect("fixture.dark.slots must be an array");
    assert_eq!(
        dark_slots.len(),
        8,
        "fixture.dark.slots must hold exactly 8 colours"
    );
    let expected: Vec<Rgba<u8>> = dark_slots
        .iter()
        .map(|v| hex_to_rgba(v.as_str().expect("fixture.dark.slots[] must be a string")))
        .collect();
    assert_eq!(
        TOOL_CHART_SLOT_COLORS_DARK.to_vec(),
        expected,
        "TOOL_CHART_SLOT_COLORS_DARK vs fixture.dark.slots"
    );

    let other = fx["dark"]["other"]
        .as_str()
        .expect("fixture.dark.other must be a string");
    assert_eq!(
        TOOL_CHART_COLOR_OTHER_DARK,
        hex_to_rgba(other),
        "TOOL_CHART_COLOR_OTHER_DARK vs fixture.dark.other"
    );
}

#[test]
fn ecmascript_trim_probes_match_the_shared_fixture_vectors() {
    // T10.187 review P3-1: 12 vectors ported from Android's
    // LedgerTokensTest.kt trimProbes map, added to the shared fixture so
    // desktop TS, this file and (eventually) Android all read the same
    // vectors. Each exercises the full tool_chart_slot pipeline (trim,
    // then alias/table/hash), not is_ecmascript_trimmable in isolation --
    // see fixtures/tool-chart-slots-v1/slots.json's "trimProbes" comment
    // for why each individual case is interesting.
    let fx = fixture();
    let cases = fx["trimProbes"]["cases"]
        .as_array()
        .expect("fixture.trimProbes.cases must be an array");
    assert!(!cases.is_empty());
    for case in cases {
        let name = case["name"]
            .as_str()
            .expect("trimProbes.cases[].name must be a string");
        let slot = case["slot"]
            .as_u64()
            .expect("trimProbes.cases[].slot must be a number");
        assert_slot(name, slot);
    }
}
