//! 改价从哪天起算（U18）：历史金额只有在用户选了「全部历史」、或本来就没有核过的价时才变。

use chrono::{DateTime, Duration, Utc};
use rusqlite::params;
use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::pricing::editor::{
    get_prices_impl, install_test_price_feed, price_overrides_for_backup, reset_prices_impl,
    restore_price_overrides, save_prices_for_editor,
};
use crate::pricing::effective_from::{EffectiveFrom, PriceDay};
use crate::pricing::overrides::{apply_price_overrides, PRICE_OVERRIDES_STATE_FILE};
use crate::pricing::rates::{default_prices, estimate_cost_at, matching_model_price};
use crate::pricing::repricing::tests::ledger;
use crate::pricing::saved::{load_prices, load_prices_read_only};
use crate::{cache, db};

const OPUS: &str = "claude-opus-4-1";
const TERRA: &str = "gpt-5.6-terra";
const PENDING: &str = "relay-opus-turbo";

fn at(value: &str) -> DateTime<Utc> {
    value.parse().unwrap()
}

/// 用户的一天从 20:00 UTC 起；现在是当天 23:00 UTC。
fn day(date: &str) -> PriceDay {
    let began = at(&format!("{date}T20:00:00Z"));
    PriceDay {
        date: date.parse().unwrap(),
        began,
        now: began + Duration::hours(3),
    }
}

fn save(app: &AppContext, table: Value, effective: Option<EffectiveFrom>, on: &str) -> Value {
    save_prices_for_editor(app, table, None, effective, day(on)).unwrap()
}

/// 每项各 100 万 Token 的费用：等于四项单价之和。
fn cost(app: &AppContext, model: &str, time: &str) -> f64 {
    let tool = if model.starts_with("gpt") {
        "opencode"
    } else {
        "claude"
    };
    let million = 1_000_000;
    let cost = |prices: &Value| {
        estimate_cost_at(
            prices, tool, model, time, million, million, million, million,
        )
    };
    let desktop = cost(&load_prices(app));
    // 命令行与 MCP 用只读入口，结果必须相同。
    let conn = db::get_connection(&app.db_path()).unwrap();
    assert_eq!(desktop, cost(&load_prices_read_only(app, &conn)));
    desktop
}

fn assert_cost(app: &AppContext, model: &str, time: &str, expected: f64) {
    let actual = cost(app, model, time);
    assert!(
        (actual - expected).abs() < 1e-9,
        "{model} {time}: {actual}, 应为 {expected}"
    );
}

fn discover(app: &AppContext, model: &str) {
    db::get_connection(&app.db_path())
        .unwrap()
        .execute(
            "INSERT INTO discovered_models(tool, model, model_key, first_seen_at, last_seen_at)
             VALUES('claude', ?1, ?1, '2026-10-01 00:00:00', '2026-10-01 00:00:00')",
            params![model],
        )
        .unwrap();
}

/// 可视化编辑器改一格：待核价行改成用户修改，并记下还没碰过的格子。
fn type_in(table: &mut Value, model: &str, field: &str, value: f64) {
    table[model][field] = json!(value);
    if table[model]["_meta"]["status"] == "auto_discovered" {
        table[model]["_meta"]["status"] = json!("user_edited");
        table[model]["_meta"]["estimated_fields"] =
            json!(["input", "output", "cache_input", "cache_write"]);
    }
    if let Some(Value::Array(left)) = table[model].pointer_mut("/_meta/estimated_fields") {
        left.retain(|name| name != field);
    }
}

fn stored(app: &AppContext) -> Map<String, Value> {
    price_overrides_for_backup(app)
}

#[test]
fn changing_a_known_price_asks_first_and_saves_nothing() {
    let (_dir, app, _) = ledger();
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(7.5);
    table[TERRA]["input"] = json!(1.0);
    let answer = save(&app, table, None, "2026-12-25");
    assert_eq!(answer["saved"], false);
    assert_eq!(
        answer["effective_choice"],
        json!({ "models": [OPUS, TERRA], "today": "2026-12-25" })
    );
    assert!(stored(&app).is_empty());
    // 没改价就不问。
    let same = get_prices_impl(&app).unwrap();
    assert_eq!(save(&app, same, None, "2026-12-25")["saved"], true);
}

#[test]
fn from_today_keeps_every_older_amount_across_repeated_changes() {
    let (_dir, app, _) = ledger();
    // 15 + 75 + 1.5 + 18.75
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(7.5);
    let saved = save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    assert_eq!(saved["from_today"], true);
    assert_cost(&app, OPUS, "2026-11-05T00:00:00Z", 110.25);
    assert_cost(&app, OPUS, "2026-12-25T19:59:59Z", 110.25);
    assert_cost(&app, OPUS, "2026-12-25T20:00:00Z", 102.75);

    // 同一天再改：今天的价换成新的，不多出一段。
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(5.0);
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    assert_eq!(stored(&app)[OPUS]["history"].as_array().unwrap().len(), 1);
    assert_cost(&app, OPUS, "2026-12-25T20:00:00Z", 100.25);

    // 过几天再改一次：前两段都不动。
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["output"] = json!(50.0);
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-30");
    assert_cost(&app, OPUS, "2026-12-01T00:00:00Z", 110.25);
    assert_cost(&app, OPUS, "2026-12-28T00:00:00Z", 100.25);
    assert_cost(&app, OPUS, "2026-12-30T20:00:00Z", 75.25);

    // 原样再存一次什么都不变。
    let before = stored(&app);
    let table = get_prices_impl(&app).unwrap();
    assert_eq!(save(&app, table, None, "2026-12-31")["saved"], true);
    assert_eq!(stored(&app), before);
}

#[test]
fn setting_the_old_price_back_on_the_same_day_leaves_no_trace() {
    let (_dir, app, _) = ledger();
    for input in [7.5, 15.0] {
        let mut table = get_prices_impl(&app).unwrap();
        table[OPUS]["input"] = json!(input);
        save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    }
    assert!(stored(&app).is_empty());
}

#[test]
fn all_history_replaces_the_segments_too() {
    let (_dir, app, _) = ledger();
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(7.5);
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(5.0);
    save(&app, table, Some(EffectiveFrom::All), "2026-12-26");
    assert_eq!(stored(&app)[OPUS], json!({ "input": 5.0 }));
    assert_cost(&app, OPUS, "2026-11-05T00:00:00Z", 100.25);
}

#[test]
fn the_table_own_price_history_survives_a_change_from_today() {
    let (_dir, app, _) = ledger();
    let old = cost(&app, TERRA, "2026-07-01T00:00:00Z");
    let mid = cost(&app, TERRA, "2026-08-15T00:00:00Z");
    let mut table = get_prices_impl(&app).unwrap();
    table[TERRA]["output"] = json!(1.0);
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    assert_cost(&app, TERRA, "2026-07-01T00:00:00Z", old);
    assert_cost(&app, TERRA, "2026-08-15T00:00:00Z", mid);
    assert_cost(&app, TERRA, "2026-12-26T00:00:00Z", mid - 11.0);
}

#[test]
fn only_records_since_today_are_priced_again() {
    let (_dir, app, path) = ledger();
    let conn = db::get_connection(&path).unwrap();
    let began = day("2026-12-25").began;
    let local = |at: DateTime<Utc>| crate::pricing::schedule::ledger_time(at);
    for (key, time) in [("before", began - Duration::seconds(1)), ("since", began)] {
        conn.execute(
            "INSERT INTO token_logs(tool,model,input_tokens,output_tokens,timestamp,session_id,unique_key,machine_id,cost_usd,sync_status)
             VALUES('claude',?1,1,1,?2,'s',?3,'anonymous',1.0,1)",
            params![OPUS, local(time), key],
        )
        .unwrap();
    }
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(7.5);
    let saved = save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    assert_eq!(saved["repriced"], 1);
    let amount = |key: &str| -> Option<f64> {
        conn.query_row(
            "SELECT cost_usd FROM token_logs WHERE unique_key=?1",
            [key],
            |row| row.get(0),
        )
        .unwrap()
    };
    assert_eq!(amount("before"), Some(1.0));
    assert_eq!(amount("since"), None);
}

#[test]
fn a_first_price_applies_to_all_history_without_asking_field_by_field() {
    let (_dir, app, _) = ledger();
    discover(&app, PENDING);
    let mut table = get_prices_impl(&app).unwrap();
    let guess = table[PENDING].clone();
    type_in(&mut table, PENDING, "input", 15.0);
    let saved = save(&app, table, None, "2026-12-25");
    assert_eq!(saved["saved"], true);
    let input_only = cost(&app, PENDING, "2026-11-05T00:00:00Z");
    assert!((input_only - cost(&app, PENDING, "2026-12-26T00:00:00Z")).abs() < 1e-9);

    // 第二天补填其余三格：它们一直是估算，照样用于全部历史、不问。
    let mut table = get_prices_impl(&app).unwrap();
    assert_eq!(
        table[PENDING]["_meta"]["estimated_fields"],
        json!(["output", "cache_input", "cache_write"])
    );
    for (field, value) in [
        ("output", 75.0),
        ("cache_input", 1.5),
        ("cache_write", 18.75),
    ] {
        assert_ne!(guess[field], json!(value));
        type_in(&mut table, PENDING, field, value);
    }
    assert_eq!(save(&app, table, None, "2026-12-26")["saved"], true);
    assert_cost(&app, PENDING, "2026-11-05T00:00:00Z", 110.25);

    // 都核过以后再改就要问了。
    let mut table = get_prices_impl(&app).unwrap();
    type_in(&mut table, PENDING, "input", 1.0);
    assert_eq!(save(&app, table, None, "2026-12-27")["saved"], false);
}

#[test]
fn a_field_filled_later_also_corrects_the_kept_old_price() {
    let (_dir, app, _) = ledger();
    discover(&app, PENDING);
    let mut table = get_prices_impl(&app).unwrap();
    type_in(&mut table, PENDING, "input", 15.0);
    save(&app, table, None, "2026-12-25");
    // 核过的输入价降价，从今天起；其余三格仍是估算。
    let mut table = get_prices_impl(&app).unwrap();
    type_in(&mut table, PENDING, "input", 10.0);
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-26");
    let mut table = get_prices_impl(&app).unwrap();
    for (field, value) in [
        ("output", 75.0),
        ("cache_input", 1.5),
        ("cache_write", 18.75),
    ] {
        type_in(&mut table, PENDING, field, value);
    }
    assert_eq!(save(&app, table, None, "2026-12-27")["saved"], true);
    assert_cost(&app, PENDING, "2026-11-05T00:00:00Z", 110.25);
    assert_cost(&app, PENDING, "2026-12-27T00:00:00Z", 105.25);
}

#[test]
fn restoring_defaults_from_today_keeps_the_custom_price_before_it() {
    let (_dir, app, _) = ledger();
    discover(&app, PENDING);
    let guess = cost(&app, PENDING, "2026-11-05T00:00:00Z");
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(7.5);
    for field in ["input", "output", "cache_input", "cache_write"] {
        type_in(&mut table, PENDING, field, 100.0);
    }
    table["my-model"] =
        json!({ "input": 7.0, "output": 7.0, "cache_input": 7.0, "cache_write": 7.0 });
    save(&app, table, Some(EffectiveFrom::All), "2026-12-25");

    for on in ["2026-12-27", "2026-12-28"] {
        // 再恢复一次也不丢旧价。
        reset_prices_impl(&app, EffectiveFrom::Today, day(on)).unwrap();
        assert_cost(&app, OPUS, "2026-11-05T00:00:00Z", 102.75);
        assert_cost(&app, OPUS, "2026-12-28T00:00:00Z", 110.25);
        assert_cost(&app, PENDING, "2026-11-05T00:00:00Z", 400.0);
        assert_cost(&app, PENDING, "2026-12-28T00:00:00Z", guess);
        assert_cost(&app, "my-model", "2026-11-05T00:00:00Z", 28.0);
        assert!(cost(&app, "my-model", "2026-12-28T00:00:00Z") < 28.0);
    }
    // 换回估算的型号重新待核价；编辑器原样存回去，旧价还在。
    let table = get_prices_impl(&app).unwrap();
    assert_eq!(table[PENDING]["_meta"]["status"], "auto_discovered");
    save(&app, table, None, "2026-12-29");
    assert_cost(&app, PENDING, "2026-11-05T00:00:00Z", 400.0);
    // 之后填价：只补估算的那段，自己用过的旧价不动。
    let mut table = get_prices_impl(&app).unwrap();
    for field in ["input", "output", "cache_input", "cache_write"] {
        type_in(&mut table, PENDING, field, 10.0);
    }
    assert_eq!(save(&app, table, None, "2026-12-29")["saved"], true);
    assert_cost(&app, PENDING, "2026-11-05T00:00:00Z", 400.0);
    assert_cost(&app, PENDING, "2026-12-28T00:00:00Z", 40.0);

    reset_prices_impl(&app, EffectiveFrom::All, day("2026-12-30")).unwrap();
    assert!(stored(&app).is_empty());
    assert_cost(&app, PENDING, "2026-11-05T00:00:00Z", guess);
}

/// `default` 不参与型号匹配，但没有别的价可用的记录都按它算。
#[test]
fn the_generic_fallback_price_follows_the_same_choice() {
    const UNKNOWN: &str = "some-unlisted-model";
    let cost = |app: &AppContext, time: &str| {
        let million = 1_000_000;
        estimate_cost_at(
            &load_prices(app),
            "no-such-tool",
            UNKNOWN,
            time,
            million,
            0,
            0,
            0,
        )
    };
    let (_dir, app, _) = ledger();
    let original = cost(&app, "2026-11-05T00:00:00Z");
    let mut table = get_prices_impl(&app).unwrap();
    table["default"]["input"] = json!(original + 7.0);
    let asked = save(&app, table.clone(), None, "2026-12-25");
    assert_eq!(asked["effective_choice"]["models"], json!(["default"]));
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    assert_eq!(cost(&app, "2026-11-05T00:00:00Z"), original);
    assert_eq!(cost(&app, "2026-12-26T00:00:00Z"), original + 7.0);

    reset_prices_impl(&app, EffectiveFrom::Today, day("2026-12-27")).unwrap();
    assert_eq!(cost(&app, "2026-11-05T00:00:00Z"), original);
    assert_eq!(cost(&app, "2026-12-26T00:00:00Z"), original + 7.0);
    assert_eq!(cost(&app, "2026-12-28T00:00:00Z"), original);
}

#[test]
fn deleting_a_row_in_the_json_view_follows_the_same_choice() {
    let (_dir, app, _) = ledger();
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(7.5);
    save(&app, table, Some(EffectiveFrom::All), "2026-12-25");
    let mut table = get_prices_impl(&app).unwrap();
    table.as_object_mut().unwrap().remove(OPUS);
    assert_eq!(
        save(&app, table.clone(), None, "2026-12-26")["saved"],
        false
    );
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-26");
    assert_cost(&app, OPUS, "2026-11-05T00:00:00Z", 102.75);
    assert_cost(&app, OPUS, "2026-12-27T00:00:00Z", 110.25);
}

#[test]
fn segments_edited_by_hand_are_taken_as_written() {
    let (_dir, app, _) = ledger();
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(7.5);
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    // 改生效日期。
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["history"][0]["until"] = json!("2026-12-01T20:00:00Z");
    assert_eq!(save(&app, table, None, "2026-12-26")["saved"], true);
    assert_cost(&app, OPUS, "2026-12-01T19:00:00Z", 110.25);
    assert_cost(&app, OPUS, "2026-12-02T00:00:00Z", 102.75);
    // 撤回：旧价接着用，回到没改过的样子。
    let mut table = get_prices_impl(&app).unwrap();
    let old = table[OPUS]["history"][0].clone();
    table[OPUS]["input"] = old["input"].clone();
    table[OPUS].as_object_mut().unwrap().remove("history");
    assert_eq!(save(&app, table, None, "2026-12-26")["saved"], true);
    assert!(stored(&app).is_empty());
}

#[test]
fn editing_a_price_that_has_not_started_keeps_its_date() {
    let (_dir, app, _) = ledger();
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(7.5);
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["history"][0]["until"] = json!("2027-01-05T20:00:00Z");
    save(&app, table, None, "2026-12-25");
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(5.0);
    assert_eq!(save(&app, table, None, "2026-12-26")["saved"], true);
    assert_cost(&app, OPUS, "2027-01-05T00:00:00Z", 110.25);
    assert_cost(&app, OPUS, "2027-01-06T00:00:00Z", 100.25);
}

#[test]
fn an_online_price_change_keeps_the_history_of_customised_models() {
    let (_dir, app, _) = ledger();
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(7.5);
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    let mut table = get_prices_impl(&app).unwrap();
    table[TERRA]["input"] = json!(1.0);
    save(&app, table, Some(EffectiveFrom::All), "2026-12-25");
    let terra = cost(&app, TERRA, "2026-12-26T00:00:00Z");

    let mut online = default_prices();
    for model in [OPUS, TERRA] {
        let mut old = online[model].clone();
        old.as_object_mut()
            .unwrap()
            .retain(|field, _| !matches!(field.as_str(), "history" | "tiers"));
        old["until"] = json!("2027-02-01T00:00:00Z");
        let mut history = online[model]["history"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        history.push(old);
        online[model]["history"] = json!(history);
        online[model]["output"] = json!(1.0);
    }
    install_test_price_feed(&app, online);
    cache::invalidate_all(&app.db_path());

    assert_cost(&app, OPUS, "2026-11-05T00:00:00Z", 110.25);
    assert_cost(&app, OPUS, "2027-01-31T00:00:00Z", 102.75);
    assert_cost(&app, OPUS, "2027-02-01T00:00:00Z", 28.75);
    assert_cost(&app, TERRA, "2026-07-01T00:00:00Z", terra);
    assert_cost(&app, TERRA, "2027-01-31T00:00:00Z", terra);
    assert_cost(&app, TERRA, "2027-02-01T00:00:00Z", terra - 11.0);
    // 编辑器里看到的是接好的价格段，原样保存不会把默认表的调价存成自己的。
    let before = stored(&app);
    let table = get_prices_impl(&app).unwrap();
    save(&app, table, None, "2027-02-02");
    assert_eq!(stored(&app), before);
}

#[test]
fn pending_models_follow_the_dated_change_of_their_fallback() {
    let (_dir, app, _) = ledger();
    discover(&app, PENDING);
    let table = get_prices_impl(&app).unwrap();
    let key = table[PENDING]["_meta"]["fallback_key"]
        .as_str()
        .unwrap()
        .to_string();
    let guess = cost(&app, PENDING, "2026-11-05T00:00:00Z");
    let mut table = table;
    table[&key]["input"] = json!(50.0);
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    assert_cost(&app, PENDING, "2026-11-05T00:00:00Z", guess);
    assert!(cost(&app, PENDING, "2026-12-26T00:00:00Z") > guess);
}

#[test]
fn custom_prices_saved_by_earlier_versions_keep_their_effect() {
    let defaults = default_prices();
    let old = json!({
        TERRA: { "input": 1.0 },
        OPUS: { "output": 1.0, "history": [{ "until": "2026-10-01T00:00:00Z", "output": 2.0 }] },
    });
    let table = apply_price_overrides(&defaults, old.as_object().unwrap());
    assert!(table[TERRA].get("history").is_none());
    assert_eq!(table[OPUS]["history"], old[OPUS]["history"]);
}

#[test]
fn a_backup_brings_the_dates_along() {
    let (_old_dir, old, _) = ledger();
    let mut table = get_prices_impl(&old).unwrap();
    table[OPUS]["input"] = json!(7.5);
    save(&old, table, Some(EffectiveFrom::Today), "2026-12-25");
    let backup = stored(&old);
    let (_new_dir, new, _) = ledger();
    assert!(restore_price_overrides(&new, |_| backup.clone()).unwrap());
    assert_eq!(stored(&new), backup);
    assert_cost(&new, OPUS, "2026-11-05T00:00:00Z", 110.25);
    assert_cost(&new, OPUS, "2026-12-26T00:00:00Z", 102.75);
}

#[test]
fn kept_prices_survive_without_the_state_record() {
    let (_dir, app, _) = ledger();
    discover(&app, PENDING);
    let mut table = get_prices_impl(&app).unwrap();
    type_in(&mut table, PENDING, "input", 100.0);
    save(&app, table, None, "2026-12-25");
    let old = cost(&app, PENDING, "2026-11-05T00:00:00Z");
    reset_prices_impl(&app, EffectiveFrom::Today, day("2026-12-26")).unwrap();
    std::fs::remove_file(app.app_data_dir().join(PRICE_OVERRIDES_STATE_FILE)).unwrap();
    assert_cost(&app, PENDING, "2026-11-05T00:00:00Z", old);
}

/// 不认识 `history` 的旧版本读新文件：不会缺单价，只是把新价用在全部历史上。
#[test]
fn a_reader_without_history_support_sees_the_new_price() {
    let (_dir, app, _) = ledger();
    let mut table = get_prices_impl(&app).unwrap();
    table[OPUS]["input"] = json!(7.5);
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    let mut without = json!(stored(&app));
    without[OPUS].as_object_mut().unwrap().remove("history");
    let old_reader = apply_price_overrides(&default_prices(), without.as_object().unwrap());
    let (_, entry) = matching_model_price(&old_reader, OPUS).unwrap();
    assert_eq!(entry["input"], json!(7.5));
    assert_eq!(entry["output"], json!(75.0));
}

/// 空闲时段折扣只属于默认价：自己填的价全天一样，改价之前的记录仍带着当时的折扣。
#[test]
fn a_custom_price_is_flat_all_day_and_earlier_records_keep_the_off_peak_discount() {
    const PRO: &str = "deepseek-v4-pro";
    // 2026-12-21 与 12-28 是周一：本机时区可能不是 UTC，所以用 RFC 3339。
    let (peak, off) = ("2026-12-21T02:00:00Z", "2026-12-21T12:00:00Z");
    let (new_peak, new_off) = ("2026-12-28T02:00:00Z", "2026-12-28T12:00:00Z");
    let (_dir, app, _) = ledger();
    let listed = cost(&app, PRO, peak);
    assert_cost(&app, PRO, off, listed / 2.0);

    let mut table = get_prices_impl(&app).unwrap();
    table[PRO]["input"] = json!(3.25);
    save(&app, table, Some(EffectiveFrom::Today), "2026-12-25");
    let custom = listed + 2.0;
    for (time, expected) in [
        (peak, listed),
        (off, listed / 2.0),
        (new_peak, custom),
        (new_off, custom),
    ] {
        assert_cost(&app, PRO, time, expected);
    }
    assert!(get_prices_impl(&app).unwrap()[PRO]
        .get("off_peak")
        .is_none());

    // 恢复默认价：折扣从那天起回来，中间那几天仍是自己填的价。
    reset_prices_impl(&app, EffectiveFrom::Today, day("2026-12-29")).unwrap();
    for (time, expected) in [
        (off, listed / 2.0),
        (new_off, custom),
        ("2026-12-31T02:00:00Z", listed),
        ("2026-12-31T12:00:00Z", listed / 2.0),
    ] {
        assert_cost(&app, PRO, time, expected);
    }

    // 用于全部历史：所有记录全天一个价。
    let mut table = get_prices_impl(&app).unwrap();
    table[PRO]["input"] = json!(3.25);
    save(&app, table, Some(EffectiveFrom::All), "2026-12-31");
    assert_cost(&app, PRO, peak, custom);
    assert_cost(&app, PRO, off, custom);
}
