//! 工具清单的黄金值：设置开关、检测、扫描顺序与占位模型名。
//!
//! 这里逐条写死，不从清单推导：改动清单里的任何一项都必须同时改这里，才算有意为之。

use super::super::catalog::{ledger_tools, record_sources, SourceFamily, SCAN_TOOLS};
use super::*;

/// `(设置开关 id, 检测页名称, 任一存在即视为已安装的路径)`，次序即扫描与展示次序。
/// 路径前缀 `~`、`$config`、`$data` 分别是用户目录、XDG 配置目录、XDG 数据目录。
/// 路径留空的工具按扫描函数实际读的位置检测，会看本机环境变量，由
/// `fuzz_tests/catalog_rows.rs` 在干净环境的子进程里核对。
const DETECTION: &[(&str, &str, &[&str])] = &[
    ("claude", "Claude Code", &["~/.claude"]),
    ("codex", "Codex", &[]),
    (
        "opencode",
        "OpenCode",
        &["$config/opencode", "$data/opencode/opencode.db"],
    ),
    ("kilo", "Kilo", &["$config/kilo", "$data/kilo/kilo.db"]),
    ("antigravity", "Antigravity", &["~/.gemini/antigravity"]),
    ("minimax", "MiniMax", &["~/.minimax", "~/.mavis"]),
    ("tencent-marvis", "Tencent Marvis", &["~/.marvis"]),
    ("workbuddy", "WorkBuddy", &["~/.workbuddy"]),
    ("qclaw", "QClaw", &["~/.qclaw"]),
    ("hermes", "Hermes", &["~/.hermes"]),
    ("reasonix", "Reasonix", &["~/.reasonix"]),
    ("trae", "Trae", &["~/.trae"]),
    ("deepseekgui", "DeepSeek GUI", &["~/.deepseekgui"]),
    ("dsh", "DSH", &["~/.dsh"]),
    ("grok", "Grok", &["~/.grok"]),
    ("gemini", "Gemini CLI", &["~/.gemini"]),
    ("zcode", "ZCode", &["~/.zcode"]),
    ("kimi", "Kimi CLI", &[]),
    ("kimidesktop", "Kimi Desktop", &[]),
    ("pi", "Pi", &["~/.pi"]),
    ("qwen", "Qwen Code", &["~/.qwen"]),
    ("copilot", "Copilot CLI", &["~/.copilot"]),
    ("cline", "Cline", &["~/.cline"]),
    ("goose", "Goose", &[]),
];

#[test]
fn detection_lists_every_tool_in_order_and_probes_only_its_own_paths() {
    for (id, _, paths) in DETECTION {
        for path in *paths {
            let root = temp_root("detect");
            let (home, config, data) = (root.join("h"), root.join("c"), root.join("d"));
            fs::create_dir_all(
                path.replace('~', &home.to_string_lossy())
                    .replace("$config", &config.to_string_lossy())
                    .replace("$data", &data.to_string_lossy()),
            )
            .unwrap();
            let agents = detect_local_agents_in(&home, &config, &data);
            assert_eq!(
                agents
                    .iter()
                    .map(|agent| (agent.id.as_str(), agent.label.as_str()))
                    .collect::<Vec<_>>(),
                DETECTION
                    .iter()
                    .map(|(id, label, _)| (*id, *label))
                    .collect::<Vec<_>>()
            );
            let detected: Vec<&str> = agents
                .iter()
                .filter(|agent| agent.detected)
                .filter(|agent| {
                    DETECTION
                        .iter()
                        .any(|(id, _, paths)| *id == agent.id && !paths.is_empty())
                })
                .map(|agent| agent.id.as_str())
                .collect();
            // Antigravity 的目录在 Gemini 目录之下，两者会一起亮。
            let expected: &[&str] = if *id == "antigravity" {
                &["antigravity", "gemini"]
            } else {
                &[id]
            };
            assert_eq!(detected, expected, "{path}");
            let _ = fs::remove_dir_all(root);
        }
    }
}

#[test]
fn placeholder_models_never_enter_price_discovery() {
    for placeholder in [
        "unknown",
        "unknown-model",
        "default",
        "claude-unknown",
        "codex-agent",
        "gemini-3.5-flash-agent",
        "minimax-model",
        "reasonix-agent",
        "hermes-agent",
        "kimi-unknown",
        "grok-unknown",
        "gemini-unknown",
        "antigravity-unknown",
        "pi-unknown",
        "qwen-unknown",
        "copilot-unknown",
        "cline-unknown",
        "roo-unknown",
        "kilocode-unknown",
        "goose-unknown",
        "trae-unknown",
        "deepseek-unknown",
        "dsh-unknown",
        "minimax-unknown",
        "marvis-unknown",
        "hermes-model",
        "qclaw-model",
        "workbuddy-model",
        "workbuddy-workbuddy-agent",
        "opencode-model",
        "kilo-model",
    ] {
        assert_eq!(model_discovery_key(placeholder), None, "{placeholder}");
    }
}

#[test]
fn every_tool_loads_its_own_checkpoints() {
    let kinds: Vec<(&str, &str)> = SCAN_TOOLS
        .iter()
        .filter_map(|tool| Some((tool.id, tool.flow.checkpoint_kind()?)))
        .collect();
    assert_eq!(
        kinds,
        [
            ("antigravity", "antigravity-transcript-jsonl-v3"),
            ("workbuddy", "workbuddy-project-jsonl-v1"),
            ("trae", "trae-ai-agent-log-v1"),
            ("deepseekgui", "deepseekgui-events-jsonl-v1"),
            ("dsh", "dsh-session-zstd-v1"),
            ("grok", "grok-unified-jsonl-v1"),
            ("gemini", "gemini-cli-chats-v2"),
            ("kimi", "kimi-wire-jsonl-v2"),
            ("kimidesktop", "kimidesktop-wire-jsonl-v2"),
            ("pi", "pi-session-jsonl-v1"),
            ("qwen", "qwen-code-chats-jsonl-v1"),
            ("copilot", "copilot-cli-events-jsonl-v1"),
            ("cline", "cline-family-ui-messages-v1"),
        ]
    );
}

#[test]
fn record_prefixes_map_to_their_source_family() {
    use SourceFamily::*;
    let prefixes: Vec<(&str, SourceFamily)> = record_sources()
        .map(|source| (source.prefix, source.family))
        .collect();
    assert_eq!(
        prefixes,
        [
            ("claude_", Claude),
            ("codex_", Codex),
            ("opencode_", OpenCode),
            ("kilo_", Kilo),
            ("antigravity_", Antigravity),
            ("mavis_", MiniMax),
            ("marvis_tencent_", MarvisTencent),
            ("workbuddy_project_", WorkBuddyProject),
            ("workbuddy_", WorkBuddyAgent),
            ("qclaw_jsonl_", Qclaw),
            ("hermes_", Hermes),
            ("hermes_", Hermes),
            ("reasonix_", Reasonix),
            ("trae_", Trae),
            ("deepseekgui_", DeepSeekGui),
            ("dsh_", Dsh),
            ("grok_", Grok),
            ("gemini_cli_", Gemini),
            ("zcode_", Zcode),
            ("kimi_", Kimi),
            ("kimidesktop_", KimiDesktop),
            ("pi_", Pi),
            // 项目索引还不支持这几个来源，记录按未知来源处理。
            ("qwen_", Unknown),
            ("copilot_", Unknown),
            ("cline_", Unknown),
            ("roo_", Unknown),
            ("kilocode_", Unknown),
            ("goose_", Unknown),
        ]
    );
    // 查找取第一个匹配：短前缀排在它的加长版前面会把后者的记录认错。
    for (index, (prefix, family)) in prefixes.iter().enumerate() {
        for (later, later_family) in &prefixes[index + 1..] {
            assert!(
                !later.starts_with(prefix) || family == later_family,
                "{prefix} 挡住了 {later}"
            );
        }
    }
}

#[test]
fn every_tool_declares_its_identities_and_repeated_ones_agree() {
    let mut seen = HashMap::new();
    for tool in SCAN_TOOLS {
        assert!(!tool.detect.is_empty(), "{} 没有检测路径", tool.id);
        assert!(!tool.ledger.is_empty(), "{} 没有账本身份", tool.id);
        assert!(!tool.sources.is_empty(), "{} 没有记录前缀", tool.id);
        for ledger in tool.ledger {
            let policy = (
                ledger.cost_is_estimated,
                ledger.fallback_price,
                ledger.per_request,
            );
            assert_eq!(*seen.entry(ledger.id).or_insert(policy), policy);
        }
    }
}

#[test]
fn every_fallback_price_is_in_the_bundled_table() {
    let prices: Value = serde_json::from_str(include_str!("../../../prices.json")).unwrap();
    for tool in ledger_tools() {
        let placeholder = tool.placeholder_price.map(|(_, price)| price);
        for key in std::iter::once(tool.fallback_price).chain(placeholder) {
            assert!(
                prices.get(key).is_some(),
                "{} 的兜底价 {key} 不在 prices.json 里",
                tool.id
            );
        }
    }
}

/// 有意不登记的工具：显示名取首字母大写，图表色按名字哈希。
const UNLISTED: [&str; 6] = ["qwen", "copilot", "cline", "roo", "kilocode", "goose"];

/// 新工具要么在两份共享表里都登记，要么写进 [`UNLISTED`]；只登记一半也不行。
#[test]
fn display_names_and_chart_slots_cover_every_ledger_tool() {
    let names: Value = serde_json::from_str(include_str!(
        "../../../../fixtures/tool-display-names-v1/names.json"
    ))
    .unwrap();
    let slots: Value = serde_json::from_str(include_str!(
        "../../../../fixtures/tool-chart-slots-v1/slots.json"
    ))
    .unwrap();
    let has = |table: &Value, group: &str, id: &str| table[group].get(id).is_some();
    for tool in ledger_tools() {
        let listed = !UNLISTED.contains(&tool.id);
        assert_eq!(
            has(&names, "names", tool.id) || has(&names, "aliases", tool.id),
            listed,
            "{} 的显示名",
            tool.id
        );
        assert_eq!(
            has(&slots, "registered", tool.id) || has(&slots, "aliases", tool.id),
            listed,
            "{} 的图表槽位",
            tool.id
        );
    }
    // 别名在两份表里指向同一个本名。
    for (alias, canonical) in names["aliases"].as_object().unwrap() {
        assert_eq!(
            slots["aliases"][alias],
            slots["registered"][canonical.as_str().unwrap()],
            "{alias}"
        );
    }
}
