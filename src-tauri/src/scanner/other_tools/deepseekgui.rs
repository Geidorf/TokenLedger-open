//! DeepSeek GUI 的 events JSONL 扫描。

use super::super::checkpoints::*;
use super::super::helpers::*;
use super::super::jsonl::{bounded_lines, read_text_capped, MAX_SIDECAR_BYTES};
use super::super::types::LogRecord;
use serde_json::Value;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::BufReader;
use std::path::{Path, PathBuf};

pub(crate) const DEEPSEEKGUI_CHECKPOINT_SOURCE_KIND: &str = "deepseekgui-events-jsonl-v1";

/// DeepSeek GUI thread directory, honouring the app's `dataDir` override
/// (shared with the project index, T10.165).
pub(crate) fn deepseekgui_threads_dir() -> PathBuf {
    let base_dir = if cfg!(target_os = "macos") {
        get_home_dir().join("Library/Application Support/DeepSeek GUI")
    } else if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| get_home_dir().join("AppData/Roaming"))
            .join("DeepSeek GUI")
    } else {
        xdg_config_home().join("DeepSeek GUI")
    };

    let mut data_dir = get_home_dir().join(".deepseekgui/kun");
    let settings_path = base_dir.join("deepseek-gui-settings.json");
    if settings_path.exists() {
        if let Ok(settings_str) = read_text_capped(&settings_path, MAX_SIDECAR_BYTES) {
            if let Ok(settings) = serde_json::from_str::<Value>(&settings_str) {
                if let Some(custom_dir) = settings
                    .get("agents")
                    .and_then(|a| a.get("kun"))
                    .and_then(|k| k.get("dataDir"))
                    .and_then(|d| d.as_str())
                {
                    if let Some(custom_dir) = custom_dir.strip_prefix("~/") {
                        data_dir = get_home_dir().join(custom_dir);
                    } else if let Some(custom_dir) = custom_dir.strip_prefix('~') {
                        data_dir = get_home_dir().join(custom_dir);
                    } else {
                        data_dir = PathBuf::from(custom_dir);
                    }
                }
            }
        }
    }

    data_dir.join("threads")
}

pub(crate) fn scan_deepseekgui(
    logs: &mut Vec<LogRecord>,
    checkpoints: &HashMap<String, crate::db::ScanCheckpoint>,
    pending_checkpoints: &mut Vec<crate::db::ScanCheckpoint>,
) -> usize {
    let threads_dir = deepseekgui_threads_dir();
    scan_deepseekgui_dir_checkpointed(&threads_dir, logs, checkpoints, pending_checkpoints)
}

#[derive(Clone, Debug)]
pub(crate) struct DeepSeekGuiUsageSnapshot {
    pub(crate) prompt_tokens: i64,
    pub(crate) output_tokens: i64,
    pub(crate) cached_tokens: i64,
    pub(crate) cache_miss_tokens: Option<i64>,
}

impl DeepSeekGuiUsageSnapshot {
    fn delta_from(&self, previous: &Self) -> Option<Self> {
        let prompt_tokens = self.prompt_tokens.saturating_sub(previous.prompt_tokens);
        let output_tokens = self.output_tokens.saturating_sub(previous.output_tokens);
        let cached_tokens = self.cached_tokens.saturating_sub(previous.cached_tokens);
        let cache_miss_tokens = match (self.cache_miss_tokens, previous.cache_miss_tokens) {
            (Some(current), Some(previous)) => Some(current.saturating_sub(previous)),
            _ => None,
        };

        let cache_miss_valid = cache_miss_tokens.map(|v| v >= 0).unwrap_or(true);
        if prompt_tokens < 0 || output_tokens < 0 || cached_tokens < 0 || !cache_miss_valid {
            return None;
        }

        Some(Self {
            prompt_tokens,
            output_tokens,
            cached_tokens,
            cache_miss_tokens,
        })
    }

    fn record_tokens(&self) -> (i64, i64, i64) {
        let input_tokens = self
            .cache_miss_tokens
            .unwrap_or_else(|| self.prompt_tokens.saturating_sub(self.cached_tokens))
            .max(0);
        (
            input_tokens,
            self.output_tokens.max(0),
            self.cached_tokens.max(0),
        )
    }
}

fn deepseekgui_int_field(value: &Value, names: &[&str]) -> (i64, bool) {
    for name in names {
        if let Some(field) = value.get(*name) {
            return (to_int(field), true);
        }
    }
    (0, false)
}

#[cfg(test)]
pub(crate) fn scan_deepseekgui_dir(threads_dir: &Path, logs: &mut Vec<LogRecord>) -> usize {
    scan_deepseekgui_dir_checkpointed(threads_dir, logs, &HashMap::new(), &mut Vec::new())
}

pub(crate) fn scan_deepseekgui_dir_checkpointed(
    threads_dir: &Path,
    logs: &mut Vec<LogRecord>,
    checkpoints: &HashMap<String, crate::db::ScanCheckpoint>,
    pending_checkpoints: &mut Vec<crate::db::ScanCheckpoint>,
) -> usize {
    if !threads_dir.exists() {
        return 0;
    }

    let mut count = 0;
    let mut previous_by_turn: HashMap<(String, String), DeepSeekGuiUsageSnapshot> = HashMap::new();
    if let Ok(entries) = fs::read_dir(threads_dir) {
        for entry in entries.flatten() {
            let thread_path = entry.path();
            if thread_path.is_dir() {
                let thread_hint = thread_path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("unknown_thread")
                    .to_string();

                let events_path = thread_path.join("events.jsonl");
                if events_path.exists() {
                    let Some(before) = checkpointed_file_before(
                        &events_path,
                        DEEPSEEKGUI_CHECKPOINT_SOURCE_KIND,
                        checkpoints,
                    ) else {
                        continue;
                    };
                    if let Ok(file) = File::open(&events_path) {
                        let reader = BufReader::new(file);
                        for (line_num, line) in bounded_lines(reader).enumerate() {
                            if let Ok(line_content) = line {
                                if line_content.trim().is_empty() {
                                    continue;
                                }
                                if let Ok(data) = serde_json::from_str::<Value>(&line_content) {
                                    if data.get("kind").and_then(|v| v.as_str()) == Some("usage") {
                                        let usage = data.get("usage").unwrap_or(&Value::Null);
                                        if usage.is_object() {
                                            let (prompt_tokens, _) = deepseekgui_int_field(
                                                usage,
                                                &["promptTokens", "prompt_tokens"],
                                            );

                                            let (output_tokens, _) = deepseekgui_int_field(
                                                usage,
                                                &["completionTokens", "completion_tokens"],
                                            );

                                            let (cached_tokens, _) = deepseekgui_int_field(
                                                usage,
                                                &[
                                                    "cacheHitTokens",
                                                    "cachedTokens",
                                                    "cached_tokens",
                                                ],
                                            );

                                            let (cache_miss_tokens, has_cache_miss) =
                                                deepseekgui_int_field(
                                                    usage,
                                                    &["cacheMissTokens", "cache_miss_tokens"],
                                                );

                                            if prompt_tokens <= 0
                                                && output_tokens <= 0
                                                && cached_tokens <= 0
                                            {
                                                continue;
                                            }

                                            let snapshot = DeepSeekGuiUsageSnapshot {
                                                prompt_tokens,
                                                output_tokens,
                                                cached_tokens,
                                                cache_miss_tokens: if has_cache_miss {
                                                    Some(cache_miss_tokens)
                                                } else {
                                                    None
                                                },
                                            };

                                            let model = data
                                                .get("model")
                                                .and_then(|v| v.as_str())
                                                .unwrap_or("deepseek-unknown")
                                                .to_string();

                                            let ts = data.get("timestamp").unwrap_or(&Value::Null);
                                            let Some(timestamp) = parse_timestamp(ts) else {
                                                continue;
                                            };

                                            let session_id = data
                                                .get("threadId")
                                                .and_then(|v| v.as_str())
                                                .unwrap_or(&thread_hint)
                                                .to_string();

                                            let turn_id = data
                                                .get("turnId")
                                                .and_then(|v| v.as_str())
                                                .filter(|v| !v.is_empty())
                                                .map(|v| v.to_string());

                                            let seq = data
                                                .get("seq")
                                                .and_then(|v| v.as_i64())
                                                .unwrap_or(line_num as i64);

                                            let record_snapshot = if let Some(turn_id) = &turn_id {
                                                let key = (session_id.clone(), turn_id.clone());
                                                let next_snapshot = previous_by_turn
                                                    .get(&key)
                                                    .and_then(|previous| {
                                                        snapshot.delta_from(previous)
                                                    })
                                                    .unwrap_or_else(|| snapshot.clone());
                                                previous_by_turn.insert(key, snapshot);
                                                next_snapshot
                                            } else {
                                                snapshot
                                            };

                                            let (input_tokens, output_tokens, cached_tokens) =
                                                record_snapshot.record_tokens();
                                            if input_tokens <= 0
                                                && output_tokens <= 0
                                                && cached_tokens <= 0
                                            {
                                                continue;
                                            }

                                            let unique_key =
                                                format!("deepseekgui_{}_{}", session_id, seq);

                                            logs.push(LogRecord {
                                                tool: "deepseek".to_string(),
                                                model,
                                                input_tokens,
                                                output_tokens,
                                                cached_tokens,
                                                cache_write_tokens: 0,
                                                timestamp,
                                                session_id,
                                                unique_key,
                                                cost_usd: None,
                                                cumulative: false,
                                            });
                                            count += 1;
                                        }
                                    }
                                }
                            }
                        }
                        finish_checkpointed_file(
                            &events_path,
                            before,
                            DEEPSEEKGUI_CHECKPOINT_SOURCE_KIND,
                            pending_checkpoints,
                        );
                    }
                }
            }
        }
    }

    count
}

// DeepSeek's official DSH agent stores each session as a zstd-compressed
// JSONL stream. A completed model request appears twice: first as an
// `assistant/chunk` usage snapshot and then as the canonical
// `assistant/message`. Only the latter is ledgered so a request cannot be
// counted twice.
