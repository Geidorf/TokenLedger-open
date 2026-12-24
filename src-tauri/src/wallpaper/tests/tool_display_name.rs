//! 工具显示名测试：fixture 驱动的名字表与回退。

use super::tool_display_name;
use serde_json::Value;

const FIXTURE: &str = include_str!("../../../../fixtures/tool-display-names-v1/names.json");

const GOLDEN: &[(&str, &str)] = &[
    ("opencode", "OpenCode"),
    ("OpenCode", "OpenCode"),
    ("workbuddy", "WorkBuddy"),
    ("deepseek", "DeepSeek"),
    ("deepseekgui", "DeepSeek"),
    ("dsh", "DeepSeek"),
    ("qclaw", "QClaw"),
    ("minimax", "MiniMax"),
    ("zcode", "ZCode"),
    ("kimidesktop", "Kimi"),
    ("KimiDesktop", "Kimi"),
    ("mavis", "Marvis"),
    ("marvis", "Marvis"),
    ("codex", "Codex"),
    (" codex ", "Codex"),
    ("CODEX", "Codex"),
    ("claude", "Claude"),
    ("reasonix", "ReasoniX"),
    ("antigravity", "Antigravity"),
    ("gemini", "Gemini"),
    ("hermes", "Hermes"),
    ("pi", "Pi"),
    ("grok", "Grok"),
    ("kilo", "Kilo"),
    ("kimi", "Kimi"),
    ("trae", "Trae"),
    ("qwen", "Qwen Code"),
    ("copilot", "Copilot"),
    ("cline", "Cline"),
    ("roo", "Roo Code"),
    ("kilocode", "Kilo Code"),
    ("goose", "Goose"),
    ("", "未命名工具"),
    ("   ", "未命名工具"),
    ("cursor", "Cursor"),
    ("未来工具", "未来工具"),
    ("\u{feff}codex", "Codex"),
    ("\u{0085}codex", "\u{0085}codex"),
];

#[test]
fn golden_names_match_the_shared_fixture_and_the_desktop_table() {
    for (id, name) in GOLDEN {
        assert_eq!(tool_display_name(id), *name, "{id:?}");
    }

    let fixture: Value = serde_json::from_str(FIXTURE).expect("names.json");
    let names = fixture["names"].as_object().expect("names");
    let aliases = fixture["aliases"].as_object().expect("aliases");
    assert_eq!(fixture["emptyLabel"], "未命名工具");
    for (id, name) in names {
        assert!(
            aliases.get(id).is_none(),
            "{id} is both a name and an alias"
        );
        assert_eq!(tool_display_name(id), name.as_str().unwrap(), "{id}");
    }
    for (alias, canonical) in aliases {
        let canonical = canonical.as_str().unwrap();
        let expected = names
            .get(canonical)
            .and_then(Value::as_str)
            .unwrap_or_else(|| panic!("{alias} -> {canonical} missing from names"));
        assert_eq!(tool_display_name(alias), expected, "{alias}");
    }
}
