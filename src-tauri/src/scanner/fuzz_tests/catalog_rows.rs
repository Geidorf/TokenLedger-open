//! 清单里登记的账本身份、记录前缀与占位型号，要和扫描器实际写出的一致。
//!
//! 每个工具在一份假用户目录里各放一条最小记录，再从清单登记的入口跑真正的扫描并入账。扫描器从
//! 环境变量找目录，所以扫描放在单独的子进程里，不改本进程的环境、也读不到这台机器上的真实数据。
//! 新增一个工具时在 [`write_home`] 里给它一条记录，否则这里会失败。

use super::{join, render, targets, write_file, Target, TempDir};
use crate::scanner::catalog::SCAN_TOOLS;
use crate::scanner::detect_local_agents;
use crate::scanner::goose::goose_db_candidates;
use crate::scanner::helpers::{
    get_home_dir, opencode_like_db_path, xdg_config_home, xdg_data_home,
};
use crate::scanner::kimi::kimi_desktop_wire_candidates;
use crate::scanner::other_tools::{deepseekgui_threads_dir, hermes_state_db_path, zcode_db_path};
use crate::scanner::runner::run_scan_with_options;
use crate::scanner::types::ScanOptions;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

/// 应用数据目录：Electron 类桌面应用在三个系统上的位置。
fn app_support() -> PathBuf {
    if cfg!(target_os = "windows") {
        get_home_dir().join("AppData/Roaming")
    } else if cfg!(target_os = "macos") {
        get_home_dir().join("Library/Application Support")
    } else {
        xdg_config_home()
    }
}

fn database(path: &Path, statements: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    Connection::open(path)
        .unwrap()
        .execute_batch(statements)
        .unwrap();
}

/// 去掉记录里的型号字段，留给扫描器写占位名。
fn without_models(value: &mut Value) {
    match value {
        Value::Object(fields) => {
            fields.retain(|key, _| !matches!(key.as_str(), "model" | "modelId" | "model_id"));
            // 有一家的型号写在键名里。
            if let Some(Value::Object(metrics)) = fields.get_mut("modelMetrics") {
                *metrics = metrics
                    .values()
                    .take(1)
                    .map(|usage| (String::new(), usage.clone()))
                    .collect();
            }
            fields.values_mut().for_each(without_models);
        }
        Value::Array(items) => items.iter_mut().for_each(without_models),
        _ => {}
    }
}

fn seed_bytes(target: &Target, models: bool) -> Vec<u8> {
    let mut seed = (target.seed)();
    if !models {
        // 有一家的型号来自切换型号的那条消息。
        seed.retain(|row| row["type"] != "USER_INPUT");
        seed.iter_mut().for_each(without_models);
    }
    join(&render(target.shape, &seed), b"\n", true)
}

/// 给清单里的每个工具写一份最小数据；`models` 为假时不写型号。
fn write_home(models: bool) {
    let home = get_home_dir();
    let support = app_support();
    let globals = support.join("Code/User/globalStorage");
    let seeded = [
        ("claude", home.join(".claude")),
        ("codex", home.join(".codex/sessions")),
        ("antigravity", home.join(".gemini/antigravity")),
        ("gemini-jsonl", home.join(".gemini")),
        ("reasonix", home.clone()),
        ("dsh", home.join(".dsh/sessions")),
        ("grok", home.join(".grok")),
        ("kimi", home.join(".kimi")),
        ("pi", home.join(".pi/agent")),
        ("qwen", home.join(".qwen/projects")),
        ("copilot-events", home.join(".copilot/session-state")),
        (
            "deepseekgui",
            deepseekgui_threads_dir().parent().unwrap().to_path_buf(),
        ),
        (
            "cline-document",
            globals.join("saoudrizwan.claude-dev/tasks"),
        ),
        (
            "roo-document",
            globals.join("rooveterinaryinc.roo-cline/tasks"),
        ),
        (
            "kilocode-document",
            globals.join("kilocode.kilo-code/tasks"),
        ),
    ];
    let targets = targets();
    let target = |name: &str| targets.iter().find(|target| target.name == name).unwrap();
    for (name, root) in seeded {
        (target(name).write)(&root, &seed_bytes(target(name), models));
    }
    // 编辑器插件的型号写在另一份元数据里。
    if !models {
        for entry in walkdir::WalkDir::new(&globals).into_iter().flatten() {
            if entry.file_name() == "task_metadata.json" {
                fs::remove_file(entry.path()).unwrap();
            }
        }
    }
    let kimi_desktop = kimi_desktop_wire_candidates().remove(0);
    write_file(
        &kimi_desktop.join("wd_a/session_b/agents/main/wire.jsonl"),
        &seed_bytes(target("kimi"), models),
    );
    let goose_root = TempDir::new("catalog_goose");
    (target("local-usage-db").write)(&goose_root.0, &seed_bytes(target("local-usage-db"), models));
    let goose_db = goose_db_candidates(&home).remove(0);
    fs::create_dir_all(goose_db.parent().unwrap()).unwrap();
    fs::copy(goose_root.0.join("sessions/sessions.db"), goose_db).unwrap();

    let model = if models { "'fixture-model'" } else { "NULL" };
    let model_field = |key: &str| {
        if models {
            json!({ key: "fixture-model" })
        } else {
            json!({})
        }
    };

    for tool in ["opencode", "kilo"] {
        let mut data = model_field("modelID");
        data["tokens"] = json!({ "input": 10, "output": 2 });
        database(
            &opencode_like_db_path(tool),
            &format!(
                "CREATE TABLE message (id TEXT, session_id TEXT, time_created, time_updated, data TEXT);
                 INSERT INTO message VALUES ('msg-1', 's', 1760000000000, 1760000000000, '{data}');"
            ),
        );
    }
    database(
        &home.join(".minimax/v2/sqlite/runtime-state.sqlite"),
        &format!(
            "CREATE TABLE local_runtime_token_usage (
                 id INTEGER PRIMARY KEY, session_id, agent_name, framework_type, model, ts,
                 input_tokens, output_tokens, cache_read_tokens, cache_write_tokens);
             INSERT INTO local_runtime_token_usage VALUES
                 (1, 's', 'agent', 'pi-agent', {model}, 1760000000000, 10, 2, 0, 0),
                 (2, 's', 'agent', 'opencode', {model}, 1760000001000, 10, 2, 0, 0),
                 (3, 's', 'agent', 'kilo', {model}, 1760000002000, 10, 2, 0, 0);"
        ),
    );
    let marvis = if cfg!(target_os = "macos") {
        support.join("com.tencent.mac.marvis/MarvisData/User")
    } else {
        support.join("Tencent/Marvis/User")
    };
    database(
        &marvis.join("user-1/database/data.db"),
        &format!(
            "CREATE TABLE llm_token_usage (id INTEGER PRIMARY KEY, conversation_id, model_id,
                 input_tokens, output_tokens, cached_tokens, created_at);
             INSERT INTO llm_token_usage VALUES (1, 'c', {model}, 10, 2, 0, 1760000000000);"
        ),
    );
    let mut project = model_field("model");
    project["id"] = json!("m1");
    project["sessionId"] = json!("s");
    project["timestamp"] = json!(1_760_000_000_000_i64);
    project["usage"] = json!({ "inputTokens": 10, "outputTokens": 2 });
    write_file(
        &home.join(".workbuddy/projects/p/s.jsonl"),
        format!("{project}\n").as_bytes(),
    );
    let workbuddy_logs = if cfg!(target_os = "linux") {
        xdg_data_home().join("WorkBuddy/logs")
    } else {
        support.join("WorkBuddy/logs")
    };
    write_file(
        &workbuddy_logs.join("WorkBuddy.log"),
        b"2026-10-01 08:00:00.000 [info] [AgentReporter] [ab12] Agent execution successful with usage: {\"inputTokens\":10,\"outputTokens\":2}\n",
    );
    let mut message = model_field("model");
    message["usage"] = json!({ "input": 10, "output": 2 });
    write_file(
        &home.join(".qclaw/agents/a/s.jsonl"),
        format!(
            "{}\n",
            json!({ "id": "m1", "timestamp": 1_760_000_000_000_i64, "message": message })
        )
        .as_bytes(),
    );
    let mut response = model_field("model");
    response["usage"] = json!({ "input_tokens": 10, "output_tokens": 2 });
    database(
        &home.join(".qclaw-hermes/response_store.db"),
        &format!(
            "CREATE TABLE responses (response_id TEXT, data TEXT, accessed_at TEXT);
             INSERT INTO responses VALUES ('r1', '{}', '2026-10-01T08:00:00Z');",
            json!({ "response": response })
        ),
    );
    // 这两家的型号列不允许为空，没有占位名可写。
    if models {
        database(
            &hermes_state_db_path(&home),
            "CREATE TABLE sessions (id TEXT, model TEXT, started_at REAL, input_tokens INTEGER,
                 output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER,
                 actual_cost_usd REAL, estimated_cost_usd REAL);
             INSERT INTO sessions VALUES ('h1', 'fixture-model', 1760000000.0, 10, 2, 0, 0, NULL, NULL);",
        );
        database(
            &zcode_db_path(&home),
            "CREATE TABLE model_usage (id TEXT, session_id TEXT, model_id TEXT, started_at INTEGER,
                 input_tokens INTEGER, output_tokens INTEGER, reasoning_tokens INTEGER,
                 cache_creation_input_tokens INTEGER, cache_read_input_tokens INTEGER);
             INSERT INTO model_usage VALUES ('z1', 's', 'fixture-model', 1760000000000, 10, 2, 0, 0, 0);",
        );
    }
    write_file(
        &support.join("Trae/logs/ai-agent_1_stdout.log"),
        format!(
            "2026-10-01T08:00:00.000Z HistoryEvent {{ history_id: \"h1\", conversation_id: \"c\", item_token_usage: 10 }} {}\n",
            if models { r#"{\"model\":\"fixture-model\"}"# } else { "" }
        )
        .as_bytes(),
    );
}

#[derive(Default)]
struct Written {
    ledger: BTreeSet<String>,
    prefixes: BTreeSet<&'static str>,
    models: BTreeSet<String>,
}

/// 只开一个工具的扫描选项。
fn only(id: &str) -> ScanOptions {
    ScanOptions {
        disabled_tools: SCAN_TOOLS
            .iter()
            .filter(|other| other.id != id)
            .map(|other| other.id.to_string())
            .collect(),
        ..ScanOptions::default()
    }
}

/// 只开一个工具跑一遍完整扫描，收下它入账的身份、前缀与型号。
fn scan_into(written: &mut Written, tool: &crate::scanner::catalog::ScanTool) {
    let dir = TempDir::new("catalog_db");
    let db = dir.0.join("ledger.db");
    crate::db::init_test_db(&db).unwrap();
    run_scan_with_options(&db, &only(tool.id)).unwrap();
    let conn = crate::db::get_connection(&db).unwrap();
    let mut rows = conn
        .prepare("SELECT tool, unique_key, model FROM token_logs")
        .unwrap();
    let rows = rows
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .unwrap();
    for row in rows {
        let (ledger, key, model) = row.unwrap();
        let source = tool
            .sources
            .iter()
            .find(|source| key.starts_with(source.prefix))
            .unwrap_or_else(|| panic!("{} 写出了没登记的前缀：{key}", tool.id));
        written.ledger.insert(ledger);
        written.prefixes.insert(source.prefix);
        written.models.insert(model);
    }
}

fn scan_home() -> BTreeMap<&'static str, Written> {
    let mut all = BTreeMap::new();
    for tool in SCAN_TOOLS {
        scan_into(all.entry(tool.id).or_default(), tool);
    }
    // 这两个工具有更优先的来源时不读后备来源：拿掉前者再扫一次。
    for name in ["opencode", "kilo"] {
        fs::remove_file(opencode_like_db_path(name)).unwrap();
    }
    fs::remove_dir_all(get_home_dir().join(".workbuddy/projects")).unwrap();
    for tool in SCAN_TOOLS {
        if ["minimax", "workbuddy"].contains(&tool.id) {
            scan_into(all.entry(tool.id).or_default(), tool);
        }
    }
    all
}

/// 登记了、但现在的扫描器不再写的占位名：只为过滤旧账本里的行。
const LEGACY_PLACEHOLDERS: [&str; 3] = ["gemini-3.5-flash-agent", "minimax-model", "hermes-agent"];

/// 旧版本把没写的型号记成真实型号。重读同一份日志不能改写、也不能重复那些行。
fn rescan_keeps_rows_with_an_invented_model() {
    for (id, invented) in [("trae", "MiniMax-M2.7"), ("deepseekgui", "deepseek-v4-pro")] {
        let dir = TempDir::new("catalog_rescan");
        let db = dir.0.join("ledger.db");
        crate::db::init_test_db(&db).unwrap();
        let options = only(id);
        run_scan_with_options(&db, &options).unwrap();
        let conn = crate::db::get_connection(&db).unwrap();
        let rows = || -> (i64, i64, i64) {
            conn.query_row(
                "SELECT COUNT(*), SUM(model = ?1), SUM(sync_status = 1) FROM token_logs",
                [invented],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap()
        };
        let (total, ..) = rows();
        assert!(total > 0, "{id}");
        assert_eq!(rows(), (total, 0, 0), "{id} 不再写真实型号");
        conn.execute("UPDATE token_logs SET model = ?1", [invented])
            .unwrap();
        conn.execute("UPDATE token_logs SET sync_status = 1", [])
            .unwrap();
        assert_eq!(rows(), (total, total, total), "{id}");
        conn.execute("DELETE FROM scan_checkpoints", []).unwrap();
        run_scan_with_options(&db, &options).unwrap();
        assert_eq!(rows(), (total, total, total), "{id}");
    }
}

fn detected() -> Vec<String> {
    detect_local_agents()
        .into_iter()
        .filter(|agent| agent.detected)
        .map(|agent| agent.id)
        .collect()
}

/// 只有配置、没有扫描器要读的数据时不算装了；数据一出现就查得到。
fn check_detection_follows_the_scanned_paths() {
    assert_eq!(detected(), Vec::<String>::new());
    let home = get_home_dir();
    for config_only in [".config/goose", ".kimi", ".kimidesktop"] {
        fs::create_dir_all(home.join(config_only)).unwrap();
    }
    assert_eq!(detected(), Vec::<String>::new());
    write_home(true);
    let found = detected();
    for id in ["codex", "kimi", "kimidesktop", "goose"] {
        assert!(found.iter().any(|agent| agent == id), "{id}: {found:?}");
    }
}

fn check_home(models: bool) {
    if models {
        check_detection_follows_the_scanned_paths();
    } else {
        write_home(models);
    }
    if !models {
        rescan_keeps_rows_with_an_invented_model();
    }
    let mut problems = Vec::new();
    for (id, written) in scan_home() {
        let tool = SCAN_TOOLS.iter().find(|tool| tool.id == id).unwrap();
        if models {
            let ledger: BTreeSet<String> = tool.ledger.iter().map(|row| row.id.into()).collect();
            let prefixes: BTreeSet<&str> = tool.sources.iter().map(|row| row.prefix).collect();
            if written.ledger != ledger {
                problems.push(format!(
                    "{id} 的账本身份：{:?} ≠ {ledger:?}",
                    written.ledger
                ));
            }
            if written.prefixes != prefixes {
                problems.push(format!(
                    "{id} 的记录前缀：{:?} ≠ {prefixes:?}",
                    written.prefixes
                ));
            }
        } else {
            let registered: BTreeSet<&str> = tool.placeholder_models.iter().copied().collect();
            let seen: BTreeSet<&str> = written.models.iter().map(String::as_str).collect();
            let missing: Vec<&&str> = registered
                .difference(&seen)
                .filter(|model| !LEGACY_PLACEHOLDERS.contains(model))
                .collect();
            let extra: Vec<&&str> = seen.difference(&registered).collect();
            if !missing.is_empty() {
                problems.push(format!("{id} 登记了却没写出：{missing:?}"));
            }
            if !extra.is_empty() {
                problems.push(format!("{id} 写出了没登记的占位名：{extra:?}"));
            }
        }
    }
    assert!(problems.is_empty(), "{problems:#?}");
}

#[test]
fn scanned_rows_match_the_tool_catalog() {
    const NAME: &str = "scanner::fuzz_tests::catalog_rows::scanned_rows_match_the_tool_catalog";
    const NAMED: &str = "catalog_named";
    const UNNAMED: &str = "catalog_unnamed";
    // 主目录是下面建的假目录，说明这就是子进程；只有这时才会写文件。
    let home = get_home_dir();
    let is_fixture = |label: &str| {
        let name = home.file_name().unwrap_or_default().to_string_lossy();
        name.starts_with(&format!("tokenledger_fuzz_{label}_"))
    };
    if is_fixture(NAMED) || is_fixture(UNNAMED) {
        check_home(is_fixture(NAMED));
        return;
    }
    for label in [NAMED, UNNAMED] {
        let home = TempDir::new(label);
        let mut child = std::process::Command::new(std::env::current_exe().unwrap());
        child
            .args(["--exact", NAME, "--test-threads=1"])
            .env_clear();
        // Windows 起进程与临时目录要用到的几项；其余一律不带，免得扫到真实数据。
        for name in ["PATH", "SystemRoot", "TEMP", "TMP", "TMPDIR"] {
            if let Some(value) = std::env::var_os(name) {
                child.env(name, value);
            }
        }
        let output = child
            .env("HOME", &home.0)
            .env("USERPROFILE", &home.0)
            .env("APPDATA", home.0.join("AppData/Roaming"))
            .env("LOCALAPPDATA", home.0.join("AppData/Local"))
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{label}: {}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
    }
}
