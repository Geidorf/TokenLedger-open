//! Claude statusline 链路的端到端断言（写入 → 读取 → 信封）。

use super::*;
use crate::quota::claude_setup::claude_statusline_output;

struct TempAppData(PathBuf);

impl TempAppData {
    fn new(label: &str) -> Self {
        let counter = ATOMIC_FILE_COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
        let path = env::temp_dir().join(format!(
            "tokenledger-claude-chain-{label}-{}-{counter}",
            std::process::id()
        ));
        fs::create_dir_all(&path).expect("create chain test appdata");
        Self(path)
    }
}

impl Drop for TempAppData {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn input() -> Vec<u8> {
    serde_json::json!({
        "rate_limits": {
            "five_hour": { "used_percentage": 12.0, "resets_at": 1_900_010_000 },
            "seven_day": { "used_percentage": 40.0, "resets_at": 1_900_100_000 }
        }
    })
    .to_string()
    .into_bytes()
}

fn record(app_data_dir: &Path) -> impl FnOnce(&[u8]) -> Result<String, &'static str> + '_ {
    move |input| {
        let observed_at = DateTime::<Utc>::from_timestamp(1_900_000_000, 0).expect("time");
        process_claude_statusline_input(input, app_data_dir, observed_at)
            .map_err(|_| "claude_statusline_snapshot_not_updated")
    }
}

fn chain(app_data_dir: &Path, command: &str) {
    let body = serde_json::to_vec(&serde_json::json!({
        "schemaVersion": 1,
        "statusLine": { "type": "command", "command": command }
    }))
    .expect("chain body");
    write_private_app_data_file(app_data_dir, "claude-statusline-chain-v1.json", &body)
        .expect("write chain");
}

#[test]
fn claude_helper_without_original_prints_the_short_summary() {
    let app = TempAppData::new("summary");
    let line = claude_statusline_output(&app.0, &input(), true, record(&app.0));
    assert_eq!(line, Ok("Claude 5h 12% · 7d 40%".to_string()));
    assert!(app.0.join(CLAUDE_STATUSLINE_FILE).is_file());
}

#[cfg(unix)]
#[test]
fn claude_helper_records_snapshot_before_running_the_original() {
    let app = TempAppData::new("chain");
    let marker = app.0.join("seen.txt");
    let snapshot = app.0.join(CLAUDE_STATUSLINE_FILE);
    chain(
        &app.0,
        &format!(
            "test -f '{}' && cat > '{}'; printf 'my line\\n'",
            snapshot.display(),
            marker.display()
        ),
    );
    let line = claude_statusline_output(&app.0, &input(), true, record(&app.0));
    assert_eq!(line, Ok("my line".to_string()));
    assert_eq!(fs::read(&marker).expect("original got stdin"), input());
}

#[cfg(unix)]
#[test]
fn claude_helper_original_failure_does_not_lose_the_snapshot() {
    let app = TempAppData::new("chain-fail");
    chain(&app.0, "echo boom >&2; exit 7");
    let line = claude_statusline_output(&app.0, &input(), true, record(&app.0));
    assert_eq!(line, Ok(String::new()));
    assert!(app.0.join(CLAUDE_STATUSLINE_FILE).is_file());
}

#[test]
fn claude_helper_with_original_ignores_invalid_quota_input() {
    let app = TempAppData::new("chain-invalid");
    chain(
        &app.0,
        if cfg!(windows) {
            "echo ok"
        } else {
            "printf ok"
        },
    );
    let line = claude_statusline_output(&app.0, b"not json", true, record(&app.0));
    assert_eq!(
        line.map(|text| text.trim().to_string()),
        Ok("ok".to_string())
    );
    assert!(!app.0.join(CLAUDE_STATUSLINE_FILE).exists());
}
