//! `usage_dimensions_publish` 的测试：分块、到期、故障分类、发布循环与去重状态。
//!
//! 从 `mod.rs` 外迁（原内联 1,102 行，占全文 44%）。本文件是它的子模块，`use super::*` 仍可
//! 访问该模块的私有项。

use super::*;
use crate::poisoned_lock;
use std::sync::atomic::{AtomicBool, AtomicUsize};

const SECRET: [u8; 32] = [7u8; 32];

#[test]
fn providers_map_to_the_whitelist_and_the_rest_merge_into_other() {
    let golden: Value = serde_json::from_str(include_str!(
        "../../../fixtures/usage-dimension-providers-v1/names.json"
    ))
    .unwrap();
    let allowed: Vec<&str> = payload::PROVIDER_WHITELIST
        .iter()
        .copied()
        .chain([OTHER_PROVIDER])
        .collect();
    assert_eq!(golden["names"], json!(allowed));
    assert_eq!(provider_bucket("  OpenAI "), "openai");
    assert_eq!(provider_bucket("deepseek"), "deepseek");
    assert_eq!(provider_bucket("openai-work"), OTHER_PROVIDER);
    assert_eq!(provider_bucket("someone@example.com"), OTHER_PROVIDER);
    assert_eq!(provider_bucket(""), OTHER_PROVIDER);
    assert_eq!(provider_bucket("other"), OTHER_PROVIDER);

    let stats = json!({ "providers": {
        "OpenAI": { "name": "OpenAI", "input": 400, "output": 50, "cached": 500, "cacheWrite": 0, "requests": 6, "cost": 0.12 },
        "my-proxy": { "name": "my-proxy", "input": 10, "output": 5, "cached": 0, "requests": 1, "cost": 0.5 },
        "Acme Corp": { "name": "Acme Corp", "input": 20, "output": 5, "cached": 1, "cacheWrite": 2, "requests": 2, "cost": 0.25 },
    }});
    let day = provider_day("2026-10-24", &stats);
    let rows = day["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["provider"], "openai");
    assert_eq!(rows[0]["cost"], 0.12);
    assert_eq!(rows[1]["provider"], "other", "other sorts last");
    assert_eq!(rows[1]["input"], 30);
    assert_eq!(rows[1]["output"], 10);
    assert_eq!(rows[1]["cacheWrite"], 2);
    assert_eq!(rows[1]["requests"], 3);
    assert_eq!(rows[1]["cost"], 0.75);
    let text = day.to_string();
    assert!(!text.contains("proxy") && !text.contains("Acme"), "{text}");
}

#[test]
fn a_merged_bucket_with_any_unknown_cost_has_a_null_cost() {
    let stats = json!({ "providers": {
        "a": { "name": "a", "input": 1, "output": 1, "requests": 1, "cost": 0.5 },
        "b": { "name": "b", "input": 1, "output": 1, "requests": 1, "cost": null },
    }});
    let day = provider_day("2026-10-24", &stats);
    assert_eq!(day["rows"][0]["provider"], "other");
    assert!(day["rows"][0]["cost"].is_null());
    assert_eq!(provider_day("2026-10-24", &json!({}))["rows"], json!([]));
}

#[test]
fn session_keys_are_32_hex_stable_and_keyed() {
    let key = session_key(&SECRET, "codex", "sess-1");
    assert_eq!(key.len(), 32);
    assert!(key
        .bytes()
        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
    assert_eq!(key, session_key(&SECRET, "codex", "sess-1"));
    assert_ne!(key, session_key(&SECRET, "claude", "sess-1"));
    assert_ne!(key, session_key(&[8u8; 32], "codex", "sess-1"));
    // Known answer: HMAC-SHA256(key = 32 × 0x07, "codex\nsess-1"), first 16 bytes.
    assert_eq!(key, "a4974143ba568957f96651875c6211bc");
}

#[test]
fn the_secret_is_created_once_and_reused() {
    let store = crate::gateway::MemorySecrets::default();
    let first = load_or_create_session_secret(&store).unwrap();
    let second = load_or_create_session_secret(&store).unwrap();
    assert_eq!(first, second);
    let stored = store.get(SESSION_SECRET_ACCOUNT).unwrap().unwrap();
    assert_eq!(stored.len(), 64);
    assert_eq!(parse_secret(&stored), Some(first));
    store.set(SESSION_SECRET_ACCOUNT, "not-hex").unwrap();
    assert!(load_or_create_session_secret(&store).is_err());
    assert_eq!(
        store.get(SESSION_SECRET_ACCOUNT).unwrap().as_deref(),
        Some("not-hex")
    );
}

#[test]
fn times_truncate_to_local_minutes() {
    assert_eq!(hh_mm("2026-10-24 08:00:59").as_deref(), Some("08:00"));
    assert_eq!(hh_mm("2026-10-24T23:59:00").as_deref(), Some("23:59"));
    assert_eq!(hh_mm("2026-10-24 11:15").as_deref(), Some("11:15"));
    assert_eq!(hh_mm("2026-10-24"), None);
    assert_eq!(hh_mm("2026-10-24 24:00:00"), None);
    assert_eq!(hh_mm("2026-10-24 ab:cd:00"), None);
    assert_eq!(hh_mm(""), None);
}

fn behavior() -> Value {
    json!({
        "meta": { "sessionsTruncated": false },
        "summary": { "sessionCount": 2 },
        "sessions": [
            { "id": "sess-SECRET-1", "tool": "codex", "tokens": 550, "requests": 3, "cost": 0.27,
              "firstAt": "2026-10-24 08:00:12", "lastAt": "2026-10-24 11:15:40", "topModel": "gpt-5",
              "project": { "name": "secret-project" } },
            { "id": "sess-2", "tool": "claude", "tokens": 10, "requests": 1, "cost": null,
              "firstAt": "2026-10-24 09:00:00", "lastAt": "2026-10-24 09:00:00", "topModel": null },
            { "id": "unknown_session", "tool": "claude", "tokens": 10, "requests": 1, "cost": 0.0,
              "firstAt": "2026-10-24 09:00:00", "lastAt": "2026-10-24 09:00:00", "topModel": null },
        ]
    })
}

#[test]
fn session_rows_carry_only_keys_sizes_and_times() {
    let day = session_day("2026-10-24", &behavior(), &SECRET);
    let rows = day["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(
        rows[0]["key"],
        session_key(&SECRET, "codex", "sess-SECRET-1")
    );
    assert_eq!(rows[0]["firstAt"], "08:00");
    assert_eq!(rows[0]["lastAt"], "11:15");
    assert_eq!(rows[0]["topModel"], "gpt-5");
    assert!(rows[1]["cost"].is_null());
    assert!(rows[1]["topModel"].is_null());
    assert_eq!(
        day["truncated"], true,
        "the placeholder session was dropped"
    );
    let text = day.to_string();
    for leaked in ["SECRET", "sess-", "secret-project", "unknown_session"] {
        assert!(!text.contains(leaked), "{leaked} leaked: {text}");
    }
}

#[test]
fn session_days_cap_at_500_rows_and_keep_the_largest() {
    let sessions: Vec<Value> = (0..600)
        .map(|i| {
            json!({ "id": format!("s{i}"), "tool": "codex", "tokens": i, "requests": 1, "cost": 0.0,
                             "firstAt": "2026-10-24 08:00:00", "lastAt": "2026-10-24 08:01:00" })
        })
        .collect();
    let behavior = json!({ "meta": { "sessionsTruncated": false }, "sessions": sessions });
    let day = session_day("2026-10-24", &behavior, &SECRET);
    let rows = day["rows"].as_array().unwrap();
    assert_eq!(rows.len(), MAX_SESSION_ROWS_PER_DAY);
    assert_eq!(rows[0]["tokens"], 599);
    assert_eq!(day["truncated"], true);
    let local_truncated = json!({ "meta": { "sessionsTruncated": true }, "sessions": [] });
    assert_eq!(
        session_day("d", &local_truncated, &SECRET)["truncated"],
        true
    );
}

#[test]
fn context_rows_copy_the_composition_or_are_null() {
    let stats = json!({ "contextComposition": {
        "requests": 6, "promptTokens": 900, "systemBytes": 12, "toolsBytes": 3, "historyBytes": 4,
        "toolResultsBytes": 5, "attachmentsBytes": 6, "messages": 7, "toolResults": 8, "attachments": 9
    }});
    let day = context_day("2026-10-24", &stats);
    assert_eq!(day["row"]["requests"], 6);
    assert_eq!(day["row"]["promptTokens"], 900);
    assert_eq!(day["row"]["attachments"], 9);
    assert_eq!(day["row"].as_object().unwrap().len(), 10);
    assert!(context_day("2026-10-24", &json!({}))["row"].is_null());
}

fn full_day(date: &str, sessions: usize) -> DayParts {
    let rows: Vec<Value> = (0..sessions)
            .map(|i| json!({ "key": format!("{i:032x}"), "tool": "codex", "tokens": 1, "requests": 1, "cost": 0.1,
                             "firstAt": "08:00", "lastAt": "09:00", "topModel": "gpt-5" }))
            .collect();
    DayParts {
        date: date.to_string(),
        entries: [
            Some(json!({ "date": date, "truncated": false, "rows": rows })),
            Some(json!({ "date": date, "rows": [] })),
            Some(json!({ "date": date, "row": null })),
        ],
    }
}

#[test]
fn chunks_stay_inside_the_contract_limits() {
    let days: Vec<DayParts> = (0..90)
        .map(|i| full_day(&format!("2026-07-{i:02}"), 100))
        .collect();
    let chunks = build_chunks("MacBook-Pro", &days);
    assert!(chunks.len() > 1);
    let mut covered = 0;
    for chunk in &chunks {
        assert!(crate::cloud_snapshot::server_text_len(&chunk.payload) <= MAX_PAYLOAD_BYTES);
        let mut rows = 0;
        for dimension in Dimension::ALL {
            let list = chunk.payload[dimension.as_str()]["days"]
                .as_array()
                .unwrap();
            assert!(list.len() <= MAX_DATES_PER_CALL);
            rows += list.iter().map(entry_rows).sum::<usize>();
        }
        assert!(rows <= MAX_ROWS_PER_CALL);
        assert_eq!(chunk.payload["v"], 1);
        assert_eq!(chunk.payload["machine"], "MacBook-Pro");
        covered += chunk.covers.len();
    }
    assert_eq!(covered, 90 * 3, "every day of every dimension is sent once");
}

#[test]
fn disabled_dimensions_are_omitted_from_the_payload() {
    let data = DayData {
        stats: Some(json!({ "providers": {}, "contextComposition": null })),
        behavior: Some(behavior()),
    };
    let wanted = Mask([false, true, false]);
    let parts = day_parts("2026-10-24", wanted, &data, Some(&SECRET));
    let chunks = build_chunks("m", &[parts]);
    assert_eq!(chunks.len(), 1);
    let payload = &chunks[0].payload;
    assert!(payload.get("sessions").is_none());
    assert!(payload.get("context").is_none());
    assert_eq!(payload["providers"]["days"][0]["date"], "2026-10-24");
    assert_eq!(
        chunks[0].covers,
        [(Dimension::Providers, "2026-10-24".to_string())]
    );
    assert!(build_chunks("m", &[DayParts::default()]).is_empty());
}

fn date(text: &str) -> NaiveDate {
    NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
}

#[test]
fn the_window_is_90_days_inside_the_server_floor() {
    let window = window_dates(date("2026-10-24"), date("2026-10-24"));
    assert_eq!(window.len(), 90);
    assert_eq!(
        window.last(),
        Some(&date("2026-07-27")),
        "a day above the UTC floor"
    );
    assert_eq!(window[0], date("2026-10-24"));
    let behind = window_dates(date("2026-10-23"), date("2026-10-24"));
    assert_eq!(behind.last(), Some(&date("2026-07-27")));
    let ahead = window_dates(date("2026-10-25"), date("2026-10-24"));
    assert_eq!(ahead.len(), 90);
}

#[test]
fn due_dates_are_today_yesterday_and_changed_days() {
    let window = window_dates(date("2026-10-24"), date("2026-10-24"));
    let mut current = BTreeMap::new();
    current.insert("2026-10-20".to_string(), "3:30".to_string());
    current.insert("2026-10-10".to_string(), "1:10".to_string());
    // First enable: today, yesterday and every day with data.
    assert_eq!(
        due_dates(&window, &current, &BTreeMap::new()),
        ["2026-10-24", "2026-10-23", "2026-10-20", "2026-10-10"]
    );
    let mut uploaded = current.clone();
    uploaded.insert("2026-10-01".to_string(), "9:9".to_string());
    uploaded.insert("2026-10-10".to_string(), "1:5".to_string());
    // Steady state: a changed day and a day deleted locally come back.
    assert_eq!(
        due_dates(&window, &current, &uploaded),
        ["2026-10-24", "2026-10-23", "2026-10-10", "2026-10-01"]
    );
}

#[test]
fn fingerprints_detect_price_and_context_changes_with_identical_token_counts() {
    let mask = Mask([false, true, true]);
    let mut data = DayData {
        stats: Some(json!({
            "providers": { "openai": { "input": 10, "output": 5, "requests": 1, "cost": 0.25 } },
            "contextComposition": { "requests": 1, "promptTokens": 10, "systemBytes": 50 }
        })),
        behavior: None,
    };
    let before = day_fingerprint(&day_parts("2026-10-24", mask, &data, None));
    data.stats.as_mut().unwrap()["providers"]["openai"]["cost"] = json!(0.5);
    let repriced = day_fingerprint(&day_parts("2026-10-24", mask, &data, None));
    assert_ne!(before, repriced);
    data.stats.as_mut().unwrap()["contextComposition"]["systemBytes"] = json!(60);
    let changed_context = day_fingerprint(&day_parts("2026-10-24", mask, &data, None));
    assert_ne!(repriced, changed_context);
    assert_eq!(
        changed_context,
        day_fingerprint(&day_parts("2026-10-24", mask, &data, None))
    );
}

#[test]
fn missing_rpc_is_reported_as_not_deployed() {
    assert_eq!(
        classify_failure(404, br#"{"code":"PGRST202","message":"Could not find"}"#),
        RpcError::NotDeployed
    );
    assert_eq!(
        classify_failure(
            400,
            br#"{"code":"22023","message":"usage_dimensions_provider_not_allowed"}"#
        ),
        RpcError::Failed("usage_dimensions_provider_not_allowed".to_string())
    );
    assert_eq!(
        classify_failure(
            500,
            br#"{"message":"relation private.x at /internal/path"}"#
        ),
        RpcError::Failed("HTTP 500".to_string())
    );
    assert_eq!(
        classify_failure(
            400,
            br#"{"message":"usage_dimensions_invalid_payload: private details"}"#
        ),
        RpcError::Failed("HTTP 400".to_string())
    );
}

#[derive(Default)]
struct FakeIo {
    mask: Mutex<Mask>,
    user: Mutex<Option<String>>,
    markers: Mutex<[BTreeSet<String>; 3]>,
    state: Mutex<UploadState>,
    nudge: AtomicU8,
    paused: AtomicBool,
    pause_before_send: AtomicBool,
    not_deployed: AtomicBool,
    off_before_send: AtomicBool,
    account_change_after_send: AtomicBool,
    invalid_clear_reply: AtomicBool,
    invalid_upload_reply: AtomicBool,
    fail_marker_write: AtomicBool,
    fail_state_write: AtomicBool,
    commit_race: Mutex<Option<CommitRace>>,
    day_reads: AtomicUsize,
    secret_reads: AtomicUsize,
    sent: Mutex<Vec<(String, Value)>>,
}

#[derive(Clone, Copy)]
enum CommitRace {
    SwitchAccount,
    SignOut,
    Disable,
}

impl FakeIo {
    fn on(mask: [bool; 3]) -> Self {
        let io = FakeIo::default();
        *io.mask.lock().unwrap() = Mask(mask);
        *io.user.lock().unwrap() = Some("user-1".to_string());
        io
    }

    fn set_mask(&self, mask: [bool; 3]) {
        *self.mask.lock().unwrap() = Mask(mask);
    }

    fn marker(&self, dimension: Dimension) -> Result<Option<String>, String> {
        Ok(self.owners(dimension)?.into_iter().next())
    }

    fn set_marker(&self, dimension: Dimension, user: Option<&str>) -> Result<(), String> {
        self.save_owners(dimension, &user.into_iter().map(str::to_string).collect())
    }

    fn nudge(&self, nudge: Nudge) {
        self.nudge.store(nudge as u8, Ordering::SeqCst);
    }

    fn sent(&self) -> Vec<(String, Value)> {
        std::mem::take(&mut self.sent.lock().unwrap())
    }

    fn apply_race_before_state_save(&self) {
        if matches!(
            *self.commit_race.lock().unwrap(),
            Some(CommitRace::SwitchAccount)
        ) {
            *self.user.lock().unwrap() = Some("user-2".to_string());
        }
    }

    fn apply_race_after_state_save(&self) {
        match self.commit_race.lock().unwrap().take() {
            Some(CommitRace::SignOut) => {
                *self.user.lock().unwrap() = None;
            }
            Some(CommitRace::Disable) => self.set_mask([false; 3]),
            _ => {}
        }
    }
}

impl PublishIo for FakeIo {
    type Fence = String;

    fn commit(
        &self,
        fence: &Self::Fence,
        wanted: Option<Mask>,
        mutation: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), RpcError> {
        self.apply_race_before_state_save();
        self.apply_race_after_state_save();
        let user = self.user.lock().unwrap();
        let mask = self.mask.lock().unwrap();
        if user.as_deref() != Some(fence.as_str()) {
            return Err(RpcError::AccountChanged);
        }
        if wanted.is_some_and(|wanted| !wanted.still_covered_by(*mask)) {
            return Err(RpcError::Cancelled);
        }
        mutation().map_err(RpcError::Failed)
    }

    fn mask(&self) -> Mask {
        *self.mask.lock().unwrap()
    }
    fn stored_user(&self) -> Option<String> {
        Some(self.user.lock().unwrap().clone().unwrap_or_default())
    }
    fn owners(&self, dimension: Dimension) -> Result<BTreeSet<String>, String> {
        Ok(self.markers.lock().unwrap()[dimension.index()].clone())
    }
    fn save_owners(&self, dimension: Dimension, owners: &BTreeSet<String>) -> Result<(), String> {
        if self.fail_marker_write.load(Ordering::SeqCst) {
            return Err("marker write failed".to_string());
        }
        self.markers.lock().unwrap()[dimension.index()] = owners.clone();
        Ok(())
    }
    fn load_state(&self) -> Result<UploadState, String> {
        Ok(self.state.lock().unwrap().clone())
    }
    fn save_state(&self, state: &UploadState) -> Result<(), String> {
        if self.fail_state_write.load(Ordering::SeqCst) {
            return Err("state write failed".to_string());
        }
        self.apply_race_before_state_save();
        *self.state.lock().unwrap() = state.clone();
        self.apply_race_after_state_save();
        Ok(())
    }
    fn session_secret(&self) -> Result<[u8; 32], String> {
        self.secret_reads.fetch_add(1, Ordering::SeqCst);
        Ok(SECRET)
    }
    fn take_nudge(&self) -> Nudge {
        Nudge::from_u8(self.nudge.swap(Nudge::None as u8, Ordering::SeqCst))
    }
    fn nudge_pending(&self) -> bool {
        self.nudge.load(Ordering::SeqCst) != Nudge::None as u8
    }
    fn background_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }
    fn today(&self) -> (NaiveDate, NaiveDate) {
        (date("2026-10-24"), date("2026-10-24"))
    }
    async fn fingerprints(
        &self,
        _oldest: &str,
        _newest: &str,
    ) -> Result<BTreeMap<String, String>, String> {
        let mut prints = BTreeMap::new();
        for day in ["2026-10-24", "2026-10-01", "2026-08-01"] {
            prints.insert(day.to_string(), "1:1".to_string());
        }
        Ok(prints)
    }
    async fn day(
        &self,
        _date: &str,
        _stats: bool,
        behavior_wanted: bool,
    ) -> Result<DayData, String> {
        self.day_reads.fetch_add(1, Ordering::SeqCst);
        Ok(DayData {
            stats: Some(
                json!({ "providers": { "openai": { "name": "openai", "input": 1, "output": 1, "requests": 1, "cost": 0.1 } } }),
            ),
            behavior: behavior_wanted.then(behavior),
        })
    }
    async fn rpc(
        &self,
        user: &str,
        function: &str,
        body: Value,
        still_wanted: &(dyn Fn() -> bool + Send + Sync),
    ) -> Result<RpcReply<Self::Fence>, RpcError> {
        if self.pause_before_send.swap(false, Ordering::SeqCst) {
            self.paused.store(true, Ordering::SeqCst);
        }
        if self.off_before_send.load(Ordering::SeqCst) {
            self.set_mask([false, false, false]);
        }
        if !still_wanted() {
            return Err(RpcError::Cancelled);
        }
        self.sent
            .lock()
            .unwrap()
            .push((function.to_string(), body.clone()));
        if self.account_change_after_send.swap(false, Ordering::SeqCst) {
            *self.user.lock().unwrap() = Some("user-2".to_string());
        }
        if self.not_deployed.load(Ordering::SeqCst) {
            return Err(RpcError::NotDeployed);
        }
        let value = if function == "clear_usage_dimension_v1" {
            if self.invalid_clear_reply.load(Ordering::SeqCst) {
                json!({})
            } else {
                json!({ "deleted": 1 })
            }
        } else {
            json!({
                "stored": if self.invalid_upload_reply.load(Ordering::SeqCst) {
                    json!({})
                } else {
                    stored_counts(&body["p_payload"])
                },
                "purged": 0,
                "retentionDays": 90
            })
        };
        Ok(RpcReply {
            value,
            fence: user.to_string(),
        })
    }
    async fn sleep(&self, _duration: Duration) {}
}

fn block_on<F: std::future::Future>(future: F) -> F::Output {
    static PUBLISHER_TEST_LOCK: Mutex<()> = Mutex::new(());
    let _guard = poisoned_lock::lock(&PUBLISHER_TEST_LOCK);
    tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap()
        .block_on(future)
}

const SYNC: &str = "sync_usage_dimensions_v1";
const CLEAR: &str = "clear_usage_dimension_v1";

#[test]
fn all_off_reads_nothing_and_sends_nothing() {
    let io = FakeIo::default();
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(async {
        for _ in 0..3 {
            io.nudge(Nudge::Background);
            publisher.tick(&io).await;
        }
    });
    assert!(io.sent().is_empty());
    assert_eq!(io.day_reads.load(Ordering::SeqCst), 0);
    assert_eq!(io.secret_reads.load(Ordering::SeqCst), 0);
}

#[test]
fn first_enable_backfills_then_only_today_and_yesterday_resend() {
    let io = FakeIo::on([false, true, true]);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    let sent = io.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].0, SYNC);
    let payload = &sent[0].1["p_payload"];
    assert!(payload.get("sessions").is_none());
    let dates: Vec<&str> = payload["providers"]["days"]
        .as_array()
        .unwrap()
        .iter()
        .map(|day| day["date"].as_str().unwrap())
        .collect();
    assert_eq!(
        dates,
        ["2026-10-24", "2026-10-23", "2026-10-01", "2026-08-01"]
    );
    assert_eq!(
        io.secret_reads.load(Ordering::SeqCst),
        0,
        "sessions off: no keychain"
    );
    assert_eq!(
        io.marker(Dimension::Providers).unwrap().as_deref(),
        Some("user-1")
    );
    assert!(io.marker(Dimension::Sessions).unwrap().is_none());

    // No nudge: nothing to do.
    block_on(publisher.tick(&io));
    assert!(io.sent().is_empty());
    // The sync cycle nudges: today and yesterday only.
    io.nudge(Nudge::Background);
    block_on(publisher.tick(&io));
    let sent = io.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!(
        sent[0].1["p_payload"]["context"]["days"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    // A restart keeps the state: no second backfill.
    let mut restarted = Publisher::new("m".to_string(), &io).unwrap();
    block_on(restarted.tick(&io));
    let sent = io.sent();
    assert_eq!(
        sent[0].1["p_payload"]["providers"]["days"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn switching_one_off_clears_only_that_dimension() {
    let io = FakeIo::on([true, true, false]);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    io.sent();
    io.set_mask([false, true, false]);
    block_on(publisher.tick(&io));
    let sent = io.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].0, CLEAR);
    assert_eq!(sent[0].1, json!({ "p_dimension": "sessions" }));
    assert!(io.marker(Dimension::Sessions).unwrap().is_none());
    assert_eq!(
        io.marker(Dimension::Providers).unwrap().as_deref(),
        Some("user-1")
    );
    io.nudge(Nudge::Background);
    block_on(publisher.tick(&io));
    let sent = io.sent();
    assert!(sent
        .iter()
        .all(|(_, body)| body["p_payload"].get("sessions").is_none()));
}

#[test]
fn switching_off_before_the_upload_leaves_cancels_it_and_clears() {
    let io = FakeIo::on([false, false, true]);
    io.off_before_send.store(true, Ordering::SeqCst);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    let next = block_on(publisher.tick(&io));
    assert_eq!(next.delay, Duration::ZERO);
    assert!(io.sent().is_empty());
    io.off_before_send.store(false, Ordering::SeqCst);
    block_on(publisher.tick(&io));
    assert_eq!(
        io.sent()
            .iter()
            .map(|(f, _)| f.as_str())
            .collect::<Vec<_>>(),
        [CLEAR]
    );
}

#[test]
fn a_marker_left_from_the_last_run_clears_on_launch_for_the_same_account_only() {
    let io = FakeIo::default();
    *io.user.lock().unwrap() = Some("user-1".to_string());
    io.set_marker(Dimension::Context, Some("user-1")).unwrap();
    io.set_marker(Dimension::Sessions, Some("someone-else"))
        .unwrap();
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    let sent = io.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].1, json!({ "p_dimension": "context" }));
    assert!(io.marker(Dimension::Context).unwrap().is_none());
    assert_eq!(
        io.marker(Dimension::Sessions).unwrap().as_deref(),
        Some("someone-else")
    );
}

#[test]
fn a_pending_clear_waits_while_signed_out() {
    let io = FakeIo::default();
    io.set_marker(Dimension::Providers, Some("user-1")).unwrap();
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    assert!(io.sent().is_empty());
    assert_eq!(
        io.marker(Dimension::Providers).unwrap().as_deref(),
        Some("user-1")
    );
    *io.user.lock().unwrap() = Some("user-1".to_string());
    block_on(publisher.tick(&io));
    assert_eq!(io.sent().len(), 1);
}

#[test]
fn not_deployed_waits_five_minutes_even_when_nudged() {
    let io = FakeIo::on([false, true, false]);
    io.not_deployed.store(true, Ordering::SeqCst);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    assert_eq!(io.sent().len(), 1);
    assert!(publisher.failing);
    io.nudge(Nudge::Background);
    block_on(publisher.tick(&io));
    assert!(
        io.sent().is_empty(),
        "the nudge does not cut the retry delay"
    );
    let at = publisher.cycle_at.unwrap();
    assert!(at > Instant::now() + NOT_DEPLOYED_RETRY - Duration::from_secs(5));
}

/// Call only inside `block_on`: the status is shared with tests running in parallel.
fn status_state(dimension: Dimension) -> &'static str {
    status_cell().lock().unwrap().get_mut(dimension).state
}

fn synced(sent: &[(String, Value)]) -> usize {
    sent.iter().filter(|(function, _)| function == SYNC).count()
}

#[test]
fn a_paused_background_sync_holds_the_launch_backfill_until_resumed() {
    let io = FakeIo::on([false, true, false]);
    io.paused.store(true, Ordering::SeqCst);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(async {
        for _ in 0..3 {
            publisher.tick(&io).await;
            assert_eq!(status_state(Dimension::Providers), "paused");
        }
        assert!(io.sent().is_empty(), "launch backfill must wait");
        assert_eq!(io.day_reads.load(Ordering::SeqCst), 0);
        assert!(io.marker(Dimension::Providers).unwrap().is_none());

        io.paused.store(false, Ordering::SeqCst);
        publisher.tick(&io).await;
        assert_eq!(status_state(Dimension::Providers), "ok");
        assert_eq!(synced(&io.sent()), 1, "resuming runs the held backfill");
    });
}

#[test]
fn a_paused_background_sync_holds_failure_retries() {
    let io = FakeIo::on([false, true, false]);
    io.invalid_upload_reply.store(true, Ordering::SeqCst);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(async {
        publisher.tick(&io).await;
        assert_eq!(synced(&io.sent()), 1);
        assert!(publisher.failing);

        io.invalid_upload_reply.store(false, Ordering::SeqCst);
        io.paused.store(true, Ordering::SeqCst);
        io.nudge(Nudge::Manual);
        publisher.tick(&io).await;
        assert!(
            io.sent().is_empty(),
            "a manual sync does not cut the retry delay"
        );
        publisher.cycle_at = Some(Instant::now());
        publisher.tick(&io).await;
        assert!(
            io.sent().is_empty(),
            "the due retry must wait for the pause"
        );
        assert_eq!(status_state(Dimension::Providers), "paused");

        io.nudge(Nudge::Manual);
        publisher.tick(&io).await;
        assert_eq!(
            synced(&io.sent()),
            1,
            "a manual sync runs the held retry while paused"
        );
        assert!(!publisher.failing);
    });
}

#[test]
fn while_paused_only_a_manual_sync_nudge_uploads() {
    let io = FakeIo::on([true, false, true]);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(async {
        publisher.tick(&io).await;
        assert_eq!(synced(&io.sent()), 1);

        io.paused.store(true, Ordering::SeqCst);
        io.nudge(Nudge::Background);
        publisher.tick(&io).await;
        assert!(io.sent().is_empty());
        assert_eq!(
            status_state(Dimension::Sessions),
            "ok",
            "nothing pending: keep the last upload time"
        );

        io.nudge(Nudge::Manual);
        publisher.tick(&io).await;
        assert_eq!(synced(&io.sent()), 1, "a manual sync still uploads");
    });
}

#[test]
fn a_manual_nudge_outranks_a_waiting_background_one() {
    let slot = AtomicU8::new(Nudge::None as u8);
    record_nudge(&slot, true);
    record_nudge(&slot, false);
    assert_eq!(
        Nudge::from_u8(slot.swap(Nudge::None as u8, Ordering::SeqCst)),
        Nudge::Manual
    );
    record_nudge(&slot, false);
    assert_eq!(
        Nudge::from_u8(slot.swap(Nudge::None as u8, Ordering::SeqCst)),
        Nudge::Background
    );
}

#[test]
fn pausing_mid_pass_stops_an_automatic_upload_before_it_is_sent() {
    let io = FakeIo::on([false, false, true]);
    io.pause_before_send.store(true, Ordering::SeqCst);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    assert!(io.sent().is_empty());
    block_on(publisher.tick(&io));
    assert!(io.sent().is_empty(), "still paused: the pass stays held");

    io.paused.store(false, Ordering::SeqCst);
    block_on(publisher.tick(&io));
    assert_eq!(synced(&io.sent()), 1);
}

#[test]
fn a_pending_clear_still_runs_while_background_sync_is_paused() {
    let io = FakeIo::default();
    *io.user.lock().unwrap() = Some("user-1".to_string());
    io.paused.store(true, Ordering::SeqCst);
    io.set_marker(Dimension::Context, Some("user-1")).unwrap();
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    let sent = io.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].0, CLEAR);
    assert!(io.marker(Dimension::Context).unwrap().is_none());
}

#[test]
fn signed_out_uploads_nothing_and_writes_no_marker() {
    let io = FakeIo::on([true, true, true]);
    *io.user.lock().unwrap() = None;
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    assert!(io.sent().is_empty());
    assert!(Dimension::ALL
        .iter()
        .all(|d| io.marker(*d).unwrap().is_none()));
}

#[test]
fn an_account_change_during_upload_cannot_record_the_old_receipt() {
    let io = FakeIo::on([false, true, false]);
    io.account_change_after_send.store(true, Ordering::SeqCst);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    assert!(publisher.state.uploaded.is_empty());
    assert!(io.load_state().unwrap().uploaded.is_empty());
}

#[test]
fn an_account_change_after_rpc_cannot_commit_the_old_receipt() {
    block_on(async {
        set_status_for(Mask([true; 3]), |status| *status = off_status());
        let io = FakeIo::on([false, true, false]);
        *io.commit_race.lock().unwrap() = Some(CommitRace::SwitchAccount);
        let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
        publisher.tick(&io).await;
        assert!(publisher.state.uploaded.is_empty());
        assert!(io.load_state().unwrap().uploaded.is_empty());
        let state = status_cell().lock().unwrap().providers.state;
        assert_ne!(state, "ok");
    });
}

#[test]
fn sign_out_after_rpc_cannot_publish_an_ok_status() {
    block_on(async {
        set_status_for(Mask([true; 3]), |status| *status = off_status());
        let io = FakeIo::on([false, true, false]);
        *io.commit_race.lock().unwrap() = Some(CommitRace::SignOut);
        let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
        publisher.tick(&io).await;
        let state = status_cell().lock().unwrap().providers.state;
        assert_ne!(state, "ok");
    });
}

#[test]
fn disabling_after_rpc_cannot_publish_an_ok_status() {
    block_on(async {
        set_status_for(Mask([true; 3]), |status| *status = off_status());
        let io = FakeIo::on([false, true, false]);
        *io.commit_race.lock().unwrap() = Some(CommitRace::Disable);
        let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
        publisher.tick(&io).await;
        let state = status_cell().lock().unwrap().providers.state;
        assert_ne!(state, "ok");
    });
}

#[test]
fn a_failed_upload_state_write_keeps_the_receipt_retryable() {
    block_on(async {
        set_status_for(Mask([true; 3]), |status| *status = off_status());
        let io = FakeIo::on([false, true, false]);
        io.fail_state_write.store(true, Ordering::SeqCst);
        let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
        publisher.tick(&io).await;
        assert!(publisher.state.uploaded.is_empty());
        assert!(io.load_state().unwrap().uploaded.is_empty());
        let status = status_cell().lock().unwrap().providers.clone();
        assert_eq!(status.state, "error");
        assert_eq!(status.error.as_deref(), Some("state write failed"));
        assert!(status.last_uploaded_at.is_none());

        io.fail_state_write.store(false, Ordering::SeqCst);
        publisher.cycle_at = Some(Instant::now());
        publisher.tick(&io).await;
        assert!(!publisher.state.uploaded.is_empty());
        assert_eq!(io.load_state().unwrap(), publisher.state);
        let state = status_cell().lock().unwrap().providers.state;
        assert_eq!(state, "ok");
    });
}

#[test]
fn a_malformed_clear_receipt_keeps_the_pending_marker() {
    let io = FakeIo::default();
    *io.user.lock().unwrap() = Some("user-1".to_string());
    io.set_marker(Dimension::Context, Some("user-1")).unwrap();
    io.invalid_clear_reply.store(true, Ordering::SeqCst);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    assert_eq!(
        io.marker(Dimension::Context).unwrap().as_deref(),
        Some("user-1")
    );
}

#[test]
fn a_failed_marker_write_prevents_any_upload() {
    let io = FakeIo::on([false, true, false]);
    io.fail_marker_write.store(true, Ordering::SeqCst);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    assert!(io.sent().is_empty());
    assert!(publisher.markers.iter().all(BTreeSet::is_empty));
    assert_eq!(io.day_reads.load(Ordering::SeqCst), 0);
}

#[test]
fn clear_state_write_failure_keeps_the_durable_retry_marker() {
    let io = FakeIo::on([false, true, false]);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    io.sent();
    io.set_mask([false; 3]);
    io.fail_state_write.store(true, Ordering::SeqCst);
    block_on(publisher.tick(&io));
    assert!(io.sent().is_empty());
    assert_eq!(
        io.marker(Dimension::Providers).unwrap().as_deref(),
        Some("user-1")
    );
    assert!(publisher.clear_at.is_some());
    io.fail_state_write.store(false, Ordering::SeqCst);
    publisher.clear_at = None;
    block_on(publisher.tick(&io));
    assert!(io.marker(Dimension::Providers).unwrap().is_none());
    assert!(io
        .load_state()
        .unwrap()
        .dimension(Dimension::Providers)
        .is_empty());
}

#[test]
fn switching_accounts_during_clear_keeps_the_original_owner_marker() {
    let io = FakeIo::default();
    *io.user.lock().unwrap() = Some("user-1".to_string());
    io.set_marker(Dimension::Context, Some("user-1")).unwrap();
    io.account_change_after_send.store(true, Ordering::SeqCst);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    assert_eq!(
        io.marker(Dimension::Context).unwrap().as_deref(),
        Some("user-1")
    );
}

#[test]
fn enabling_after_an_uncertain_clear_backfills_history_again() {
    let io = FakeIo::on([false, true, false]);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    io.sent();
    io.set_mask([false; 3]);
    io.invalid_clear_reply.store(true, Ordering::SeqCst);
    block_on(publisher.tick(&io));
    io.sent();
    io.set_mask([false, true, false]);
    block_on(publisher.tick(&io));
    let sent = io.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!(
        sent[0].1["p_payload"]["providers"]["days"]
            .as_array()
            .unwrap()
            .len(),
        4
    );
}

#[test]
fn an_incomplete_upload_receipt_is_not_persisted() {
    let io = FakeIo::on([false, true, false]);
    io.invalid_upload_reply.store(true, Ordering::SeqCst);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    assert!(publisher.state.uploaded.is_empty());
    assert!(io.load_state().unwrap().uploaded.is_empty());
    assert_eq!(
        io.marker(Dimension::Providers).unwrap().as_deref(),
        Some("user-1")
    );
}

#[test]
fn switching_accounts_preserves_each_accounts_cleanup_across_restarts() {
    let io = FakeIo::on([false, true, false]);
    let mut publisher = Publisher::new("m".to_string(), &io).unwrap();
    block_on(publisher.tick(&io));
    io.sent();
    *io.user.lock().unwrap() = Some("user-2".to_string());
    io.nudge(Nudge::Background);
    block_on(publisher.tick(&io));
    assert_eq!(io.sent().len(), 1);
    assert_eq!(
        io.owners(Dimension::Providers).unwrap(),
        BTreeSet::from(["user-1".to_string(), "user-2".to_string()])
    );
    io.set_mask([false; 3]);
    let mut restarted = Publisher::new("m".to_string(), &io).unwrap();
    block_on(restarted.tick(&io));
    assert_eq!(io.sent()[0].0, CLEAR);
    assert_eq!(
        io.owners(Dimension::Providers).unwrap(),
        BTreeSet::from(["user-1".to_string()])
    );
    *io.user.lock().unwrap() = Some("user-1".to_string());
    block_on(restarted.tick(&io));
    assert_eq!(io.sent()[0].0, CLEAR);
    assert!(io.owners(Dimension::Providers).unwrap().is_empty());
}

#[test]
fn cleanup_markers_accept_legacy_accounts_and_reject_corrupt_sets() {
    assert_eq!(
        parse_marker_owners(" user-1 ").unwrap(),
        BTreeSet::from(["user-1".to_string()])
    );
    assert_eq!(
        parse_marker_owners(r#"["user-1","user-2"]"#).unwrap().len(),
        2
    );
    for text in ["", "[]", r#"[""]"#, r#"["user-1",]"#] {
        assert!(parse_marker_owners(text).is_err());
    }
}
