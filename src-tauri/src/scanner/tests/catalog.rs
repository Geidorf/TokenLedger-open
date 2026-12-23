//! 工具清单的黄金值：设置开关、检测、扫描顺序与占位模型名。
//!
//! 这里逐条写死，不从清单推导：改动清单里的任何一项都必须同时改这里，才算有意为之。

use super::*;

/// `(设置开关 id, 检测页名称, 任一存在即视为已安装的路径)`，次序即扫描与展示次序。
/// 路径前缀 `~`、`$config`、`$data` 分别是用户目录、XDG 配置目录、XDG 数据目录。
const DETECTION: &[(&str, &str, &[&str])] = &[
    ("claude", "Claude Code", &["~/.claude"]),
    ("codex", "Codex", &["~/.codex"]),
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
    ("kimi", "Kimi CLI", &["~/.kimi"]),
    ("kimidesktop", "Kimi Desktop", &["~/.kimidesktop"]),
    ("pi", "Pi", &["~/.pi"]),
    ("qwen", "Qwen Code", &["~/.qwen"]),
    ("copilot", "Copilot CLI", &["~/.copilot"]),
    ("cline", "Cline", &["~/.cline"]),
    ("goose", "Goose", &["$config/goose", "~/.config/goose"]),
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
    ] {
        assert_eq!(model_discovery_key(placeholder), None, "{placeholder}");
    }
    // 扫描器也会写出这些占位名，但它们至今没有被过滤，会作为待定价型号出现在价格表里。
    for unfiltered in [
        "dsh-unknown",
        "minimax-unknown",
        "marvis-unknown",
        "hermes-model",
        "qclaw-model",
        "workbuddy-model",
        "workbuddy-agent",
    ] {
        assert_eq!(
            model_discovery_key(unfiltered).as_deref(),
            Some(unfiltered),
            "{unfiltered}"
        );
    }
}
