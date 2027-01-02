//! Usage budgets and overspend alerts.
//!
//! A budget caps estimated cost or effective tokens (input + output) for one
//! calendar period (today, this week from Monday, this month) over everything,
//! one Agent (`tools`), one model or one gateway account (`providers`, contract
//! §2.7). Usage is read from the same local Stats v2 snapshot the dashboard
//! shows, so a budget never drifts from the numbers on screen. Nothing is
//! extrapolated: a rule only reacts to usage that already happened.
//!
//! Each rule notifies once per period when it reaches its warning percent and
//! once more when it goes over, at most four times per hour overall. Settings
//! and dedup state live only in the app data directory; the notification text
//! carries the rule label, period and percent — never an amount or path.

use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::alert_delivery::{AlertNotifier, PlannedAlert};
use crate::app_paths::AppContext;
use crate::usage::{DayStart, StatsRange};

pub(crate) mod publish;

const SETTINGS_FILE: &str = "budget_settings.json";
const STATE_FILE: &str = "budget_alert_state.json";
const MAX_SETTINGS_BYTES: usize = 32 * 1024;
/// Room for `MAX_FIRED_ENTRIES` entries at the longest id and scope id, so a
/// full state written here is never rejected on the next read.
const MAX_STATE_BYTES: usize = 256 * 1024;
pub(crate) const MAX_RULES: usize = 32;
const MAX_ID_CHARS: usize = 64;
const MAX_SCOPE_ID_CHARS: usize = 128;
pub(crate) const DEFAULT_WARN_PERCENT: u8 = 80;
const MIN_WARN_PERCENT: u8 = 50;
const MAX_WARN_PERCENT: u8 = 99;
const GLOBAL_LIMIT: usize = 4;
const FIRED_RETENTION_DAYS: i64 = 40;
const MAX_FIRED_ENTRIES: usize = 256;

static EVALUATION_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BudgetPeriod {
    Day,
    Week,
    Month,
}

impl BudgetPeriod {
    fn range(self) -> StatsRange {
        match self {
            Self::Day => StatsRange::Today,
            Self::Week => StatsRange::Week,
            Self::Month => StatsRange::Month,
        }
    }

    pub(crate) fn stats_range(self) -> &'static str {
        self.range().as_str()
    }

    fn label(self) -> &'static str {
        match self {
            Self::Day => pick!("今日", "Today"),
            Self::Week => pick!("本周", "This week"),
            Self::Month => pick!("本月", "This month"),
        }
    }

    /// First day of the period `now` falls in. Same rule as the stats window
    /// the usage is read from, so the alert key and the figure never describe
    /// different days.
    fn start(self, now: NaiveDateTime, day_start: DayStart) -> NaiveDate {
        day_start
            .period_start(self.range(), now)
            .map_or(now.date(), |start| start.date())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BudgetMetric {
    /// Estimated USD, same figure as the dashboard's cost.
    Cost,
    /// Effective tokens (input + output); cache is never added back.
    Tokens,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BudgetScopeKind {
    All,
    Tool,
    Model,
    Provider,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetRule {
    pub id: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub period: BudgetPeriod,
    pub metric: BudgetMetric,
    pub scope_kind: BudgetScopeKind,
    #[serde(default)]
    pub scope_id: String,
    pub limit: f64,
    #[serde(default = "default_warn_percent")]
    pub warn_percent: u8,
    /// Gateway accounts only: once over, routing groups try this one last.
    #[serde(default)]
    pub route_around: bool,
}

fn default_true() -> bool {
    true
}

fn default_warn_percent() -> u8 {
    DEFAULT_WARN_PERCENT
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetSettings {
    /// System notifications on/off. Rules are still evaluated for the
    /// settings page and the tray tooltip when this is off. `None` until the
    /// user decides; the settings page turns it on with the first budget, and
    /// a stored `false` is always a choice it keeps. Left out of the file while
    /// undecided, because older versions only read a boolean here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notify: Option<bool>,
    /// Publish a redacted status snapshot for the phone (budget-snapshot-v1).
    /// Off by default; turning it off deletes this computer's snapshot.
    #[serde(default)]
    pub sync_to_phone: bool,
    #[serde(default)]
    pub rules: Vec<BudgetRule>,
}

impl BudgetSettings {
    pub(crate) fn reminders_on(&self) -> bool {
        self.notify == Some(true)
    }

    /// Drops malformed rules instead of rejecting the whole file, so one bad
    /// row written by an older build never hides the rest.
    pub(crate) fn sanitized(mut self) -> Self {
        let mut seen = HashSet::new();
        self.rules.retain_mut(|rule| {
            rule.id = rule.id.trim().to_string();
            rule.scope_id = rule.scope_id.trim().to_string();
            if rule.scope_kind == BudgetScopeKind::All {
                rule.scope_id.clear();
            }
            rule.route_around &= rule.scope_kind == BudgetScopeKind::Provider;
            rule.warn_percent = rule.warn_percent.clamp(MIN_WARN_PERCENT, MAX_WARN_PERCENT);
            let id_ok = !rule.id.is_empty()
                && rule.id.chars().count() <= MAX_ID_CHARS
                && rule
                    .id
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_'));
            let scope_ok = (rule.scope_kind == BudgetScopeKind::All || !rule.scope_id.is_empty())
                && rule.scope_id.chars().count() <= MAX_SCOPE_ID_CHARS
                && !rule.scope_id.chars().any(char::is_control);
            let limit_ok = rule.limit.is_finite()
                && rule.limit > 0.0
                && (rule.metric == BudgetMetric::Cost || rule.limit >= 1.0);
            if rule.metric == BudgetMetric::Tokens {
                rule.limit = rule.limit.round();
            }
            id_ok && scope_ok && limit_ok && seen.insert(rule.id.clone())
        });
        self.rules.truncate(MAX_RULES);
        self
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BudgetLevel {
    Ok,
    Warn,
    Over,
    /// The usage figure cannot be read (cost unpriced, account dimension
    /// missing, stats failed). Never treated as zero.
    Unavailable,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetStatus {
    pub rule_id: String,
    pub period_start: String,
    pub used: Option<f64>,
    pub limit: f64,
    /// `used / limit * 100`, rounded to one decimal; absent when unavailable.
    pub percent: Option<f64>,
    pub level: BudgetLevel,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetStatusReport {
    pub generated_at: String,
    pub statuses: Vec<BudgetStatus>,
    /// Scope ids seen this month, offered as suggestions on the settings page.
    pub choices: BudgetChoices,
    pub phone_sync: publish::PhoneSyncStatus,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetChoices {
    pub tools: Vec<String>,
    pub models: Vec<String>,
    /// Seen this month, plus every account set up in the gateway.
    pub providers: Vec<String>,
    pub providers_available: bool,
}

fn choices_from(stats: Option<&Value>) -> BudgetChoices {
    let keys = |group: &str| -> Option<Vec<String>> {
        let mut keys: Vec<String> = stats?
            .get(group)?
            .as_object()?
            .keys()
            .filter(|key| !key.trim().is_empty())
            .cloned()
            .collect();
        keys.sort();
        Some(keys)
    };
    let providers = keys("providers");
    BudgetChoices {
        tools: keys("tools").unwrap_or_default(),
        models: keys("models").unwrap_or_default(),
        providers_available: providers.is_some(),
        providers: providers.unwrap_or_default(),
    }
}

pub(crate) type AlertState = crate::alert_state::AlertState<FiredEntry, DateTime<Utc>>;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FiredEntry {
    rule_id: String,
    period_start: String,
    level: BudgetLevel,
    /// What the rule measured when it fired. Editing the scope, metric,
    /// period or limit makes a new budget that re-arms both tiers.
    definition: String,
    fired_at: DateTime<Utc>,
}

#[tauri::command]
pub fn get_budget_settings(
    app_state: tauri::State<'_, std::sync::Arc<AppContext>>,
) -> Result<BudgetSettings, String> {
    Ok(load_settings(app_state.inner().app_data_dir()))
}

// Stats aggregation reads the whole period from the ledger, so this
// runs off the UI thread (async + spawn_blocking, like `save_prices`).
#[tauri::command]
pub async fn get_budget_status(
    app_state: tauri::State<'_, std::sync::Arc<AppContext>>,
) -> Result<BudgetStatusReport, String> {
    let app = app_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let settings = load_settings(app.app_data_dir());
        evaluate_report(&app, &settings)
    })
    .await
    .map_err(|error| format!("get_budget_status task panicked: {error}"))
}

pub(crate) fn load_settings(app_data_dir: &Path) -> BudgetSettings {
    crate::private_app_data::read_private_app_data_file(
        app_data_dir,
        SETTINGS_FILE,
        MAX_SETTINGS_BYTES,
    )
    .ok()
    .flatten()
    .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
    .map(|value| settings_from_value(&value))
    .unwrap_or_default()
}

/// Each rule is parsed on its own: one row an older or newer build cannot
/// read is dropped without hiding the other rules or the notify choice.
fn settings_from_value(value: &Value) -> BudgetSettings {
    let rules = value
        .get("rules")
        .and_then(Value::as_array)
        .map(|rules| {
            rules
                .iter()
                .filter_map(|rule| serde_json::from_value::<BudgetRule>(rule.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    BudgetSettings {
        notify: value.get("notify").and_then(Value::as_bool),
        sync_to_phone: value
            .get("syncToPhone")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        rules,
    }
    .sanitized()
}

pub(crate) fn save_settings(app_data_dir: &Path, settings: &BudgetSettings) -> Result<(), String> {
    let bytes = serde_json::to_vec(settings).map_err(|error| error.to_string())?;
    if bytes.len() > MAX_SETTINGS_BYTES {
        return Err("budget settings are too large".to_string());
    }
    crate::private_app_data::write_private_app_data_file(app_data_dir, SETTINGS_FILE, &bytes)
}

pub(crate) fn evaluate_report(app: &AppContext, settings: &BudgetSettings) -> BudgetStatusReport {
    evaluate_report_at(app, settings, Local::now())
}

fn evaluate_report_at(
    app: &AppContext,
    settings: &BudgetSettings,
    now: DateTime<Local>,
) -> BudgetStatusReport {
    let fetch = |period: BudgetPeriod| {
        crate::usage::get_stats_impl_at(app, period.stats_range().to_string(), now)
    };
    let month = fetch(BudgetPeriod::Month).ok();
    let statuses = evaluate(
        settings,
        now.naive_local(),
        DayStart::from_settings(app),
        |period| match (period, &month) {
            (BudgetPeriod::Month, Some(stats)) => Ok(stats.clone()),
            _ => fetch(period),
        },
    );
    let mut choices = choices_from(month.as_ref());
    let gateway_dir = app.app_data_dir().join("gateway");
    for provider in crate::gateway::load_providers_readonly(&gateway_dir).unwrap_or_default() {
        if !choices.providers.contains(&provider.id) {
            choices.providers.push(provider.id);
        }
    }
    BudgetStatusReport {
        generated_at: now.with_timezone(&Utc).to_rfc3339(),
        statuses,
        choices,
        phone_sync: publish::status(),
    }
}

/// Evaluates every enabled rule. Stats are fetched once per period in use.
pub(crate) fn evaluate(
    settings: &BudgetSettings,
    now: NaiveDateTime,
    day_start: DayStart,
    mut fetch: impl FnMut(BudgetPeriod) -> Result<Value, String>,
) -> Vec<BudgetStatus> {
    let mut snapshots: BTreeMap<BudgetPeriod, Option<Value>> = BTreeMap::new();
    settings
        .rules
        .iter()
        .filter(|rule| rule.enabled)
        .map(|rule| {
            let stats = snapshots.entry(rule.period).or_insert_with(|| {
                fetch(rule.period)
                    .map_err(|error| log::debug!("budget stats unavailable: {error}"))
                    .ok()
            });
            let used = stats.as_ref().and_then(|stats| used_for(rule, stats));
            status_for(rule, used, rule.period.start(now, day_start))
        })
        .collect()
}

fn status_for(rule: &BudgetRule, used: Option<f64>, period_start: NaiveDate) -> BudgetStatus {
    let percent = used.map(|used| (used / rule.limit * 1000.0).round() / 10.0);
    let level = match used {
        None => BudgetLevel::Unavailable,
        Some(used) if used >= rule.limit => BudgetLevel::Over,
        Some(used) if used * 100.0 >= rule.limit * f64::from(rule.warn_percent) => {
            BudgetLevel::Warn
        }
        Some(_) => BudgetLevel::Ok,
    };
    BudgetStatus {
        rule_id: rule.id.clone(),
        period_start: period_start.format("%Y-%m-%d").to_string(),
        used,
        limit: rule.limit,
        percent,
        level,
    }
}

/// Reads the rule's figure from a local Stats v2 snapshot. A scope that has
/// no row in the period simply has no usage (0); a missing account dimension
/// or an unpriced cost is unavailable instead.
pub(crate) fn used_for(rule: &BudgetRule, stats: &Value) -> Option<f64> {
    let (row, tokens_key, cost_key) = match rule.scope_kind {
        BudgetScopeKind::All => (stats.get("summary")?, "totalTokens", "totalCost"),
        kind => {
            let group = match kind {
                BudgetScopeKind::Tool => "tools",
                BudgetScopeKind::Model => "models",
                _ => "providers",
            };
            let group = stats.get(group)?.as_object()?;
            match group.get(&rule.scope_id) {
                Some(row) => (row, "total", "cost"),
                None => return Some(0.0),
            }
        }
    };
    let value = match rule.metric {
        BudgetMetric::Tokens => row.get(tokens_key)?.as_f64(),
        BudgetMetric::Cost => row.get(cost_key)?.as_f64(),
    }?;
    (value.is_finite() && value >= 0.0).then_some(value.abs())
}

/// Hook called whenever local stats may have changed (scan, manual refresh,
/// day change, settings saved). Returns the statuses for the tray tooltip.
/// `steer` gets the gateway accounts to route around.
pub(crate) fn check_budget_alerts(
    app: &AppContext,
    steer: impl FnOnce(HashSet<String>),
) -> Vec<BudgetStatus> {
    let settings = load_settings(app.app_data_dir());
    if settings.rules.is_empty() {
        steer(HashSet::new());
        return Vec::new();
    }
    let statuses = evaluate_report(app, &settings).statuses;
    steer(routed_around(&settings, &statuses));
    publish::hand_over(&settings, &statuses);
    if settings.reminders_on() {
        if let Some(notifier) = crate::alert_delivery::notifier() {
            run_alerts(
                app.app_data_dir(),
                &settings,
                &statuses,
                Utc::now(),
                notifier,
            );
        }
    }
    statuses
}

/// Gateway accounts that routing groups should try last right now. A figure
/// that cannot be read never counts as over.
pub(crate) fn routed_around(
    settings: &BudgetSettings,
    statuses: &[BudgetStatus],
) -> HashSet<String> {
    settings
        .rules
        .iter()
        .filter(|rule| rule.enabled && rule.route_around)
        .filter(|rule| {
            statuses
                .iter()
                .any(|status| status.rule_id == rule.id && status.level == BudgetLevel::Over)
        })
        .map(|rule| rule.scope_id.clone())
        .collect()
}

/// Whether any budget steers routing, so it is worth checking often.
pub(crate) fn steers_routing(app_data_dir: &Path) -> bool {
    load_settings(app_data_dir)
        .rules
        .iter()
        .any(|rule| rule.enabled && rule.route_around)
}

pub(crate) fn run_alerts(
    app_data_dir: &Path,
    settings: &BudgetSettings,
    statuses: &[BudgetStatus],
    now: DateTime<Utc>,
    notifier: &dyn AlertNotifier,
) -> Vec<PlannedAlert> {
    let planned = crate::alert_state::run_round(
        &EVALUATION_LOCK,
        app_data_dir,
        STATE_FILE,
        MAX_STATE_BYTES,
        "budget alert state",
        |state| plan_alerts(settings, state, statuses, now),
    );
    crate::alert_delivery::deliver_alerts(
        app_data_dir,
        crate::alert_webhook::AlertKind::Budget,
        notifier,
        "budget alert",
        &planned,
    );
    planned
}

pub(crate) fn plan_alerts(
    settings: &BudgetSettings,
    state: &mut AlertState,
    statuses: &[BudgetStatus],
    now: DateTime<Utc>,
) -> Vec<PlannedAlert> {
    // 清理必须先于开关判断：否则关掉通知期间 fired 会一直涨，重新打开时被旧记录挡住。
    if !crate::alert_throttle::prepare_round(
        state,
        |entry| entry.fired_at,
        now,
        FIRED_RETENTION_DAYS,
        settings.reminders_on(),
    ) {
        return Vec::new();
    }
    // An entry expires once its rule is deleted or its evaluated period has
    // moved on, so a month's entries never get evicted by daily churn. A
    // disabled rule is not evaluated and keeps its entries (age-bounded), so
    // re-enabling it within the same period stays quiet.
    state.fired.retain(|entry| {
        settings.rules.iter().any(|rule| rule.id == entry.rule_id)
            && statuses
                .iter()
                .filter(|status| status.rule_id == entry.rule_id)
                .all(|status| status.period_start == entry.period_start)
    });

    // Over first, then the fullest budgets, so a capped hour reports the
    // budgets that matter most.
    let mut candidates: Vec<(&BudgetRule, &BudgetStatus)> = statuses
        .iter()
        .filter(|status| matches!(status.level, BudgetLevel::Warn | BudgetLevel::Over))
        .filter_map(|status| {
            settings
                .rules
                .iter()
                .find(|rule| rule.id == status.rule_id && rule.enabled)
                .map(|rule| (rule, status))
        })
        .collect();
    candidates.sort_by(|(_, a), (_, b)| {
        (b.level == BudgetLevel::Over)
            .cmp(&(a.level == BudgetLevel::Over))
            .then_with(|| {
                b.percent
                    .unwrap_or(0.0)
                    .partial_cmp(&a.percent.unwrap_or(0.0))
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| a.rule_id.cmp(&b.rule_id))
    });

    let mut planned = Vec::new();
    for (rule, status) in candidates {
        let definition = rule_definition(rule);
        let fired = |level: BudgetLevel| {
            state.fired.iter().any(|entry| {
                entry.rule_id == rule.id
                    && entry.period_start == status.period_start
                    && entry.level == level
                    && entry.definition == definition
            })
        };
        if fired(status.level) {
            continue;
        }
        if state.sent.len() >= GLOBAL_LIMIT {
            // Rate-limited alerts stay unfired so a later check delivers them.
            continue;
        }
        // Passing straight to over also settles the warning tier.
        let mut levels = vec![status.level];
        if status.level == BudgetLevel::Over && !fired(BudgetLevel::Warn) {
            levels.push(BudgetLevel::Warn);
        }
        for level in levels {
            state.fired.push(FiredEntry {
                rule_id: rule.id.clone(),
                period_start: status.period_start.clone(),
                level,
                definition: definition.clone(),
                fired_at: now,
            });
        }
        state.sent.push(now);
        let (title, body) = notification_text(rule, status);
        planned.push(PlannedAlert {
            source_id: rule.id.clone(),
            title,
            webhook_title: None,
            body,
            cost: cost_text(rule, status),
        });
    }
    if state.fired.len() > MAX_FIRED_ENTRIES {
        state.fired.sort_by_key(|entry| entry.fired_at);
        let excess = state.fired.len() - MAX_FIRED_ENTRIES;
        state.fired.drain(..excess);
    }
    planned
}

pub(crate) fn rule_definition(rule: &BudgetRule) -> String {
    serde_json::to_string(&(
        rule.period,
        rule.metric,
        rule.scope_kind,
        &rule.scope_id,
        rule.limit,
    ))
    .unwrap_or_default()
}

fn notification_text(rule: &BudgetRule, status: &BudgetStatus) -> (String, String) {
    let scope = scope_label(rule);
    let percent = status.percent.unwrap_or(0.0).floor() as i64;
    let title = match status.level {
        BudgetLevel::Over => msg!("{scope} 已超出预算", "{scope} is over budget"),
        _ => msg!(
            "{scope} 预算已用 {percent}%",
            "{scope}: {percent}% of the budget used"
        ),
    };
    let metric = match rule.metric {
        BudgetMetric::Cost => pick!("费用", "cost"),
        BudgetMetric::Tokens => "Token",
    };
    let body = msg!(
        "{}{metric}预算已用 {percent}%",
        "{} {metric} budget: {percent}% used",
        rule.period.label()
    );
    (title, body)
}

/// `已用 $40.00 / 上限 $50.00` for cost budgets; Token budgets carry no cost.
fn cost_text(rule: &BudgetRule, status: &BudgetStatus) -> Option<String> {
    if rule.metric != BudgetMetric::Cost {
        return None;
    }
    let used = status.used?;
    Some(msg!(
        "已用 ${used:.2} / 上限 ${:.2}",
        "${used:.2} used of ${:.2}",
        rule.limit
    ))
}

pub(crate) fn scope_label(rule: &BudgetRule) -> String {
    let fallback = match rule.scope_kind {
        BudgetScopeKind::All => return msg!("全部用量", "All usage"),
        BudgetScopeKind::Tool => "Agent",
        BudgetScopeKind::Model => pick!("模型", "Model"),
        BudgetScopeKind::Provider => pick!("账号", "Account"),
    };
    let label = match rule.scope_kind {
        BudgetScopeKind::Tool => crate::wallpaper::tool_display_name(&rule.scope_id),
        _ => rule.scope_id.clone(),
    };
    crate::redact::notification_label(&label).unwrap_or_else(|| fallback.to_string())
}

/// One extra tooltip line when any budget is near or over, e.g.
/// `预算：1 项超出 · 2 项接近`. `None` keeps the tooltip unchanged.
pub(crate) fn tray_summary(statuses: &[BudgetStatus]) -> Option<String> {
    let over = statuses
        .iter()
        .filter(|status| status.level == BudgetLevel::Over)
        .count();
    let warn = statuses
        .iter()
        .filter(|status| status.level == BudgetLevel::Warn)
        .count();
    match (over, warn) {
        (0, 0) => None,
        (over, 0) => Some(msg!("预算：{over} 项超出", "Budgets: {over} over")),
        (0, warn) => Some(msg!(
            "预算：{warn} 项接近上限",
            "Budgets: {warn} near the limit"
        )),
        (over, warn) => Some(msg!(
            "预算：{over} 项超出 · {warn} 项接近上限",
            "Budgets: {over} over · {warn} near the limit"
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;
    use serde_json::json;

    fn rule(id: &str, period: BudgetPeriod, metric: BudgetMetric, limit: f64) -> BudgetRule {
        BudgetRule {
            id: id.to_string(),
            enabled: true,
            period,
            metric,
            scope_kind: BudgetScopeKind::All,
            scope_id: String::new(),
            limit,
            warn_percent: DEFAULT_WARN_PERCENT,
            route_around: false,
        }
    }

    fn scoped(mut rule: BudgetRule, kind: BudgetScopeKind, id: &str) -> BudgetRule {
        rule.scope_kind = kind;
        rule.scope_id = id.to_string();
        rule
    }

    fn stats(total_tokens: i64, total_cost: Value) -> Value {
        json!({
            "summary": { "totalTokens": total_tokens, "totalCost": total_cost },
            "tools": { "codex": { "total": 600, "cost": 3.0 } },
            "models": { "gpt-5": { "total": 400, "cost": 2.5 } },
        })
    }

    fn day(value: &str) -> NaiveDate {
        NaiveDate::parse_from_str(value, "%Y-%m-%d").unwrap()
    }

    fn at(value: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(value)
            .unwrap()
            .with_timezone(&Utc)
    }

    #[test]
    fn reads_summary_scopes_and_treats_missing_rows_as_zero() {
        let snapshot = stats(1_000, json!(4.0));
        let all = rule("a", BudgetPeriod::Day, BudgetMetric::Tokens, 10.0);
        assert_eq!(used_for(&all, &snapshot), Some(1_000.0));
        let cost = rule("b", BudgetPeriod::Day, BudgetMetric::Cost, 10.0);
        assert_eq!(used_for(&cost, &snapshot), Some(4.0));
        let tool = scoped(cost.clone(), BudgetScopeKind::Tool, "codex");
        assert_eq!(used_for(&tool, &snapshot), Some(3.0));
        let model = scoped(all.clone(), BudgetScopeKind::Model, "gpt-5");
        assert_eq!(used_for(&model, &snapshot), Some(400.0));
        let idle = scoped(all.clone(), BudgetScopeKind::Tool, "claude");
        assert_eq!(used_for(&idle, &snapshot), Some(0.0));
    }

    #[test]
    fn unpriced_cost_and_missing_account_dimension_are_unavailable_not_zero() {
        let cost = rule("b", BudgetPeriod::Day, BudgetMetric::Cost, 10.0);
        assert_eq!(used_for(&cost, &stats(5, Value::Null)), None);
        assert_eq!(used_for(&cost, &stats(5, json!(-1.0))), None);
        let account = scoped(cost, BudgetScopeKind::Provider, "relay-a");
        assert_eq!(used_for(&account, &stats(5, json!(1.0))), None);
        let mut with_accounts = stats(5, json!(1.0));
        with_accounts["providers"] = json!({ "relay-a": { "total": 9, "cost": 0.75 } });
        assert_eq!(used_for(&account, &with_accounts), Some(0.75));
    }

    #[test]
    fn levels_follow_warn_percent_and_limit() {
        let mut budget = rule("a", BudgetPeriod::Week, BudgetMetric::Cost, 10.0);
        budget.warn_percent = 90;
        let start = day("2026-10-19");
        assert_eq!(
            status_for(&budget, Some(8.99), start).level,
            BudgetLevel::Ok
        );
        assert_eq!(
            status_for(&budget, Some(9.0), start).level,
            BudgetLevel::Warn
        );
        let over = status_for(&budget, Some(10.0), start);
        assert_eq!(over.level, BudgetLevel::Over);
        assert_eq!(over.percent, Some(100.0));
        assert_eq!(
            status_for(&budget, None, start).level,
            BudgetLevel::Unavailable
        );
    }

    #[test]
    fn period_starts_match_dashboard_calendar_ranges() {
        // 2026-10-24 is a Saturday.
        let start = |period: BudgetPeriod, date: &str| {
            period.start(
                day(date).and_time(chrono::NaiveTime::MIN),
                DayStart::CALENDAR,
            )
        };
        assert_eq!(start(BudgetPeriod::Day, "2026-10-24"), day("2026-10-24"));
        assert_eq!(start(BudgetPeriod::Week, "2026-10-24"), day("2026-10-19"));
        assert_eq!(start(BudgetPeriod::Week, "2026-10-19"), day("2026-10-19"));
        assert_eq!(start(BudgetPeriod::Month, "2026-10-24"), day("2026-10-01"));
    }

    #[test]
    fn period_key_and_usage_describe_the_same_day_before_the_day_start() {
        use chrono::TimeZone;

        let (app, _) = crate::usage::overlay_test_support::test_app("budget_day_start");
        let app_settings = crate::settings::AppSettings {
            day_rollover_hour: 4,
            ..Default::default()
        };
        crate::settings::save_settings_file(&app, &app_settings).unwrap();
        let conn = crate::db::get_connection(&app.db_path()).unwrap();
        for (key, timestamp) in [
            ("sunday", "2026-05-31 12:00:00"),
            ("before-four", "2026-06-01 01:00:00"),
            ("monday", "2026-06-01 09:00:00"),
        ] {
            conn.execute(
                "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, timestamp, \
                 session_id, unique_key, machine_id) \
                 VALUES ('codex', 'gpt-5', 60, 40, ?1, 's', ?2, 'machine')",
                rusqlite::params![timestamp, key],
            )
            .unwrap();
        }
        let settings = BudgetSettings {
            notify: Some(true),
            rules: vec![
                rule("day", BudgetPeriod::Day, BudgetMetric::Tokens, 100.0),
                rule("week", BudgetPeriod::Week, BudgetMetric::Tokens, 1e6),
                rule("month", BudgetPeriod::Month, BudgetMetric::Tokens, 1e6),
            ],
            ..Default::default()
        };
        // 2026-06-01 is both a Monday and the first of the month.
        let statuses_at = |hour| {
            let now = Local.with_ymd_and_hms(2026, 6, 1, hour, 0, 0).unwrap();
            evaluate_report_at(&app, &settings, now).statuses
        };
        let read = |statuses: &[BudgetStatus]| -> Vec<(String, f64)> {
            statuses
                .iter()
                .map(|status| (status.period_start.clone(), status.used.unwrap()))
                .collect()
        };
        let before = statuses_at(2);
        assert_eq!(
            read(&before),
            [
                ("2026-05-31".to_string(), 200.0),
                ("2026-05-25".to_string(), 200.0),
                ("2026-06-01".to_string(), 100.0),
            ]
        );
        let after = statuses_at(10);
        assert_eq!(after[0].period_start, "2026-06-01");
        assert_eq!(after[0].used, Some(100.0));

        // Sunday's overspend must not use up Monday's own alert.
        let mut state = AlertState::default();
        let first = plan_alerts(&settings, &mut state, &before, at("2026-06-01T02:00:00Z"));
        let second = plan_alerts(&settings, &mut state, &after, at("2026-06-01T10:00:00Z"));
        assert_eq!((first.len(), second.len()), (1, 1));
    }

    #[test]
    fn evaluate_fetches_each_period_once_and_skips_disabled_rules() {
        let mut disabled = rule("c", BudgetPeriod::Month, BudgetMetric::Cost, 1.0);
        disabled.enabled = false;
        let settings = BudgetSettings {
            notify: Some(true),
            sync_to_phone: false,
            rules: vec![
                rule("a", BudgetPeriod::Day, BudgetMetric::Tokens, 2_000.0),
                rule("b", BudgetPeriod::Day, BudgetMetric::Cost, 4.0),
                disabled,
                rule("d", BudgetPeriod::Week, BudgetMetric::Cost, 4.0),
            ],
        };
        let mut calls = Vec::new();
        let now = day("2026-10-24").and_time(chrono::NaiveTime::MIN);
        let statuses = evaluate(&settings, now, DayStart::CALENDAR, |period| {
            calls.push(period);
            match period {
                BudgetPeriod::Week => Err("boom".to_string()),
                _ => Ok(stats(1_000, json!(4.0))),
            }
        });
        assert_eq!(calls, vec![BudgetPeriod::Day, BudgetPeriod::Week]);
        let levels: Vec<_> = statuses
            .iter()
            .map(|s| (s.rule_id.as_str(), s.level))
            .collect();
        assert_eq!(
            levels,
            vec![
                ("a", BudgetLevel::Ok),
                ("b", BudgetLevel::Over),
                ("d", BudgetLevel::Unavailable),
            ]
        );
        assert_eq!(statuses[2].period_start, "2026-10-19");
    }

    #[test]
    fn only_an_over_account_budget_that_asks_for_it_steers_routing() {
        let cap = |id: &str, provider: &str| {
            let mut rule = scoped(
                rule(id, BudgetPeriod::Day, BudgetMetric::Cost, 5.0),
                BudgetScopeKind::Provider,
                provider,
            );
            rule.route_around = true;
            rule
        };
        let mut watching = cap("watching", "b");
        watching.route_around = false;
        let mut paused = cap("paused", "c");
        paused.enabled = false;
        let mut unread = cap("unread", "d");
        unread.limit = 1.0;
        let under = cap("under", "e");
        let rules = [cap("over", "a"), watching, paused, unread, under];
        let day = day_of("2027-01-01");
        let statuses: Vec<_> = rules
            .iter()
            .zip([Some(5.0), Some(9.0), Some(9.0), None, Some(4.9)])
            .map(|(rule, used)| status_for(rule, used, day))
            .collect();
        let settings = BudgetSettings {
            rules: rules.to_vec(),
            ..BudgetSettings::default()
        };
        assert_eq!(
            routed_around(&settings, &statuses),
            HashSet::from(["a".to_string()])
        );

        // Other scopes have no account to move; the switch is dropped.
        let mut agent = scoped(cap("agent", "codex"), BudgetScopeKind::Tool, "codex");
        agent.route_around = true;
        let kept = BudgetSettings {
            rules: vec![agent],
            ..BudgetSettings::default()
        };
        assert!(!kept.sanitized().rules[0].route_around);
    }

    #[test]
    fn sanitize_drops_bad_rules_and_clamps_warn_percent() {
        let mut low = rule("ok-1", BudgetPeriod::Day, BudgetMetric::Tokens, 1_500.4);
        low.warn_percent = 10;
        let mut all_with_id = rule("ok-2", BudgetPeriod::Day, BudgetMetric::Cost, 1.0);
        all_with_id.scope_id = "ignored".to_string();
        let settings = BudgetSettings {
            notify: Some(true),
            sync_to_phone: false,
            rules: vec![
                low,
                all_with_id,
                rule("ok-1", BudgetPeriod::Day, BudgetMetric::Cost, 1.0),
                rule("bad id", BudgetPeriod::Day, BudgetMetric::Cost, 1.0),
                rule("zero", BudgetPeriod::Day, BudgetMetric::Cost, 0.0),
                rule("nan", BudgetPeriod::Day, BudgetMetric::Cost, f64::NAN),
                rule("tiny", BudgetPeriod::Day, BudgetMetric::Tokens, 0.5),
                scoped(
                    rule("noscope", BudgetPeriod::Day, BudgetMetric::Cost, 1.0),
                    BudgetScopeKind::Tool,
                    "  ",
                ),
            ],
        }
        .sanitized();
        let ids: Vec<_> = settings.rules.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, vec!["ok-1", "ok-2"]);
        assert_eq!(settings.rules[0].warn_percent, MIN_WARN_PERCENT);
        assert_eq!(settings.rules[0].limit, 1_500.0);
        assert_eq!(settings.rules[1].scope_id, "");

        let many = BudgetSettings {
            notify: Some(false),
            sync_to_phone: false,
            rules: (0..40)
                .map(|i| rule(&format!("r{i}"), BudgetPeriod::Day, BudgetMetric::Cost, 1.0))
                .collect(),
        }
        .sanitized();
        assert_eq!(many.rules.len(), MAX_RULES);
    }

    #[test]
    fn settings_round_trip_with_camel_case_and_defaults() {
        let parsed: BudgetSettings = serde_json::from_value(json!({
            "notify": true,
            "rules": [{
                "id": "m1", "period": "month", "metric": "cost",
                "scopeKind": "provider", "scopeId": "relay-a", "limit": 50
            }]
        }))
        .unwrap();
        assert!(parsed.rules[0].enabled);
        assert_eq!(parsed.rules[0].warn_percent, DEFAULT_WARN_PERCENT);
        let value = serde_json::to_value(&parsed).unwrap();
        assert_eq!(value["rules"][0]["scopeKind"], "provider");
        assert_eq!(value["rules"][0]["warnPercent"], 80);
    }

    fn statuses_for(rules: &[BudgetRule], used: &[f64], start: &str) -> Vec<BudgetStatus> {
        rules
            .iter()
            .zip(used)
            .map(|(rule, used)| status_for(rule, Some(*used), day(start)))
            .collect()
    }

    #[test]
    fn alerts_fire_once_per_level_per_period_and_rearm_next_period() {
        let budget = rule("a", BudgetPeriod::Day, BudgetMetric::Cost, 10.0);
        let settings = BudgetSettings {
            notify: Some(true),
            sync_to_phone: false,
            rules: vec![budget.clone()],
        };
        let mut state = AlertState::default();
        let now = at("2026-10-24T08:00:00Z");

        let warn = statuses_for(std::slice::from_ref(&budget), &[8.5], "2026-10-24");
        let first = plan_alerts(&settings, &mut state, &warn, now);
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].title, "全部用量 预算已用 85%");
        assert_eq!(first[0].body, "今日费用预算已用 85%");
        assert!(plan_alerts(&settings, &mut state, &warn, now).is_empty());

        let over = statuses_for(std::slice::from_ref(&budget), &[12.0], "2026-10-24");
        let second = plan_alerts(&settings, &mut state, &over, now + Duration::minutes(1));
        assert_eq!(second.len(), 1);
        assert_eq!(second[0].title, "全部用量 已超出预算");
        assert!(plan_alerts(&settings, &mut state, &over, now + Duration::minutes(2)).is_empty());

        let next_day = statuses_for(&[budget], &[12.0], "2026-10-25");
        let third = plan_alerts(&settings, &mut state, &next_day, now + Duration::hours(16));
        assert_eq!(third.len(), 1, "a new period re-arms the rule");
    }

    #[test]
    fn jumping_straight_over_skips_the_warning_and_raised_limit_rearms() {
        let budget = rule("a", BudgetPeriod::Month, BudgetMetric::Tokens, 1_000.0);
        let mut settings = BudgetSettings {
            notify: Some(true),
            sync_to_phone: false,
            rules: vec![budget.clone()],
        };
        let mut state = AlertState::default();
        let now = at("2026-10-24T08:00:00Z");
        let over = statuses_for(std::slice::from_ref(&budget), &[1_500.0], "2026-10-01");
        assert_eq!(plan_alerts(&settings, &mut state, &over, now).len(), 1);
        // Dropping back to a warning in the same period stays quiet.
        let warn = statuses_for(std::slice::from_ref(&budget), &[900.0], "2026-10-01");
        assert!(plan_alerts(&settings, &mut state, &warn, now).is_empty());

        let mut raised = budget;
        raised.limit = 1_800.0;
        settings.rules = vec![raised.clone()];
        let warn_again = statuses_for(std::slice::from_ref(&raised), &[1_500.0], "2026-10-01");
        assert_eq!(
            plan_alerts(&settings, &mut state, &warn_again, now).len(),
            1
        );
    }

    #[test]
    fn editing_the_scope_with_the_same_limit_rearms_the_rule() {
        let budget = scoped(
            rule("a", BudgetPeriod::Month, BudgetMetric::Cost, 10.0),
            BudgetScopeKind::Provider,
            "relay-a",
        );
        let mut settings = BudgetSettings {
            notify: Some(true),
            sync_to_phone: false,
            rules: vec![budget.clone()],
        };
        let mut state = AlertState::default();
        let now = at("2026-10-24T08:00:00Z");
        let over = statuses_for(std::slice::from_ref(&budget), &[12.0], "2026-10-01");
        assert_eq!(plan_alerts(&settings, &mut state, &over, now).len(), 1);
        let moved = scoped(budget, BudgetScopeKind::Provider, "relay-b");
        settings.rules = vec![moved.clone()];
        let over = statuses_for(std::slice::from_ref(&moved), &[12.0], "2026-10-01");
        assert_eq!(plan_alerts(&settings, &mut state, &over, now).len(), 1);
    }

    #[test]
    fn an_undecided_reminder_choice_survives_the_file_and_an_old_off_stays_off() {
        // Older versions read a plain boolean, so an undecided choice is left out.
        let undecided = settings_from_value(&json!({ "syncToPhone": true, "rules": [] }));
        assert_eq!(undecided.notify, None);
        assert!(!undecided.reminders_on());
        let stored = serde_json::to_value(&undecided).unwrap();
        assert!(stored.get("notify").is_none());
        // The settings page sends null back for the same state.
        let sent: BudgetSettings =
            serde_json::from_value(json!({ "notify": null, "rules": [] })).unwrap();
        assert_eq!(sent.notify, None);

        let off = settings_from_value(&json!({ "notify": false, "rules": [] }));
        assert_eq!(off.notify, Some(false));
    }

    #[test]
    fn one_unreadable_rule_keeps_the_others_and_the_notify_choice() {
        let settings = settings_from_value(&json!({
            "notify": true,
            "rules": [
                { "id": "bad", "period": "year", "metric": "cost", "scopeKind": "all", "limit": 1 },
                { "id": "nolimit", "period": "day", "metric": "cost", "scopeKind": "all" },
                { "id": "ok", "period": "day", "metric": "cost", "scopeKind": "all", "limit": 2 },
            ]
        }));
        assert_eq!(settings.notify, Some(true));
        let ids: Vec<_> = settings.rules.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, vec!["ok"]);
        assert_eq!(settings_from_value(&json!([])), BudgetSettings::default());
    }

    #[test]
    fn daily_churn_never_evicts_a_monthly_entry_still_in_its_period() {
        let monthly = rule("month", BudgetPeriod::Month, BudgetMetric::Cost, 10.0);
        let dailies: Vec<_> = (0..8)
            .map(|i| rule(&format!("d{i}"), BudgetPeriod::Day, BudgetMetric::Cost, 1.0))
            .collect();
        let mut rules = vec![monthly.clone()];
        rules.extend(dailies.iter().cloned());
        let settings = BudgetSettings {
            notify: Some(true),
            sync_to_phone: false,
            rules: rules.clone(),
        };
        let mut state = AlertState::default();
        let start = at("2026-10-01T08:00:00Z");
        let mut monthly_alerts = 0;
        for day in 1..=30u32 {
            let date = format!("2026-10-{day:02}");
            let mut statuses = vec![status_for(&monthly, Some(12.0), day_of("2026-10-01"))];
            statuses.extend(
                dailies
                    .iter()
                    .map(|rule| status_for(rule, Some(2.0), day_of(&date))),
            );
            // Several checks a day, spread past the hourly cap.
            for hour in 0..4 {
                let now = start + Duration::days(i64::from(day) - 1) + Duration::hours(hour * 2);
                let sent = plan_alerts(&settings, &mut state, &statuses, now);
                monthly_alerts += sent
                    .iter()
                    .filter(|alert| alert.source_id == "month")
                    .count();
            }
            assert!(state.fired.len() <= rules.len() * 2);
        }
        assert_eq!(
            monthly_alerts, 1,
            "the monthly budget alerts once per month"
        );
    }

    #[test]
    fn disabling_and_re_enabling_within_the_period_stays_quiet() {
        let budget = rule("a", BudgetPeriod::Month, BudgetMetric::Cost, 10.0);
        let mut settings = BudgetSettings {
            notify: Some(true),
            sync_to_phone: false,
            rules: vec![budget.clone()],
        };
        let mut state = AlertState::default();
        let now = at("2026-10-24T08:00:00Z");
        let over = statuses_for(std::slice::from_ref(&budget), &[12.0], "2026-10-01");
        assert_eq!(plan_alerts(&settings, &mut state, &over, now).len(), 1);
        // Disabled: not evaluated, so no status for it.
        settings.rules[0].enabled = false;
        assert!(plan_alerts(&settings, &mut state, &[], now).is_empty());
        settings.rules[0].enabled = true;
        assert!(plan_alerts(&settings, &mut state, &over, now + Duration::hours(2)).is_empty());
        // Deleting the rule drops its entries.
        settings.rules.clear();
        plan_alerts(&settings, &mut state, &[], now);
        assert!(state.fired.is_empty());
    }

    fn day_of(value: &str) -> NaiveDate {
        day(value)
    }

    #[test]
    fn a_full_alert_state_fits_the_read_limit() {
        let now = at("2026-10-24T08:00:00Z");
        let long_id = "x".repeat(MAX_ID_CHARS);
        let long_scope = "账".repeat(MAX_SCOPE_ID_CHARS);
        let mut budget = scoped(
            rule(
                &long_id,
                BudgetPeriod::Month,
                BudgetMetric::Cost,
                123_456.789_012,
            ),
            BudgetScopeKind::Provider,
            &long_scope,
        );
        budget.limit = f64::MAX;
        let state = AlertState {
            fired: (0..MAX_FIRED_ENTRIES)
                .map(|_| FiredEntry {
                    rule_id: long_id.clone(),
                    period_start: "2026-10-01".to_string(),
                    level: BudgetLevel::Unavailable,
                    definition: rule_definition(&budget),
                    fired_at: now,
                })
                .collect(),
            sent: vec![now; GLOBAL_LIMIT],
        };
        let bytes = serde_json::to_vec(&state).unwrap();
        assert!(bytes.len() < MAX_STATE_BYTES, "{} bytes", bytes.len());
    }

    #[test]
    fn global_rate_limit_defers_and_disabled_notify_stays_silent() {
        let rules: Vec<_> = (0..6)
            .map(|i| {
                rule(
                    &format!("r{i}"),
                    BudgetPeriod::Day,
                    BudgetMetric::Cost,
                    10.0,
                )
            })
            .collect();
        let settings = BudgetSettings {
            notify: Some(true),
            sync_to_phone: false,
            rules: rules.clone(),
        };
        let used = [11.0, 9.0, 12.0, 8.0, 15.0, 9.5];
        let statuses = statuses_for(&rules, &used, "2026-10-24");
        let mut state = AlertState::default();
        let now = at("2026-10-24T08:00:00Z");
        let first = plan_alerts(&settings, &mut state, &statuses, now);
        let ids: Vec<_> = first.iter().map(|a| a.source_id.as_str()).collect();
        // Over budgets first (fullest first), then the fullest warning.
        assert_eq!(ids, vec!["r4", "r2", "r0", "r5"]);
        assert!(
            plan_alerts(&settings, &mut state, &statuses, now + Duration::minutes(5)).is_empty()
        );
        let later = plan_alerts(
            &settings,
            &mut state,
            &statuses,
            now + Duration::minutes(61),
        );
        assert_eq!(later.len(), 2, "deferred alerts arrive after the hour");

        let quiet = BudgetSettings {
            notify: Some(false),
            sync_to_phone: false,
            rules,
        };
        assert!(plan_alerts(&quiet, &mut AlertState::default(), &statuses, now).is_empty());
    }

    #[test]
    fn notification_text_uses_safe_labels_and_no_amounts() {
        let codex = scoped(
            rule("a", BudgetPeriod::Week, BudgetMetric::Tokens, 100.0),
            BudgetScopeKind::Tool,
            "codex",
        );
        let status = status_for(&codex, Some(93.0), day("2026-10-19"));
        assert_eq!(
            notification_text(&codex, &status),
            (
                "Codex 预算已用 93%".to_string(),
                "本周Token预算已用 93%".to_string()
            )
        );
        let account = scoped(
            rule("b", BudgetPeriod::Month, BudgetMetric::Cost, 5.0),
            BudgetScopeKind::Provider,
            "me@example.com",
        );
        let status = status_for(&account, Some(7.5), day("2026-10-01"));
        let (title, body) = notification_text(&account, &status);
        assert_eq!(title, "账号 已超出预算");
        assert!(!body.contains('$') && !body.contains("7.5"));
    }

    #[test]
    fn english_alerts_have_no_chinese() {
        use crate::language::{has_chinese, with_lang, Lang};
        with_lang(Lang::En, || {
            let codex = scoped(
                rule("a", BudgetPeriod::Week, BudgetMetric::Tokens, 100.0),
                BudgetScopeKind::Tool,
                "codex",
            );
            let (title, body) =
                notification_text(&codex, &status_for(&codex, Some(93.0), day("2026-10-19")));
            assert_eq!(title, "Codex: 93% of the budget used");
            assert!(body.contains("93%") && !has_chinese(&body), "{body}");
            for (kind, id) in [
                (BudgetScopeKind::All, ""),
                (BudgetScopeKind::Model, "gpt-5"),
                (BudgetScopeKind::Provider, "me@example.com"),
            ] {
                for period in [BudgetPeriod::Day, BudgetPeriod::Week, BudgetPeriod::Month] {
                    let cost = scoped(rule("b", period, BudgetMetric::Cost, 5.0), kind, id);
                    let status = status_for(&cost, Some(7.5), day("2026-10-01"));
                    let (title, body) = notification_text(&cost, &status);
                    let amount = cost_text(&cost, &status).unwrap();
                    for text in [title, body, amount] {
                        assert!(!has_chinese(&text), "{text}");
                    }
                }
            }
        });
    }

    #[test]
    fn webhook_cost_text_only_for_cost_budgets() {
        let cost = rule("c", BudgetPeriod::Month, BudgetMetric::Cost, 50.0);
        let status = status_for(&cost, Some(42.5), day("2026-10-01"));
        assert_eq!(
            cost_text(&cost, &status).as_deref(),
            Some("已用 $42.50 / 上限 $50.00")
        );
        let unavailable = status_for(&cost, None, day("2026-10-01"));
        assert_eq!(cost_text(&cost, &unavailable), None);
        let tokens = rule("t", BudgetPeriod::Month, BudgetMetric::Tokens, 1000.0);
        let status = status_for(&tokens, Some(900.0), day("2026-10-01"));
        assert_eq!(cost_text(&tokens, &status), None);
    }

    #[test]
    fn tray_summary_counts_near_and_over() {
        let budget = rule("a", BudgetPeriod::Day, BudgetMetric::Cost, 10.0);
        let rules = vec![budget.clone(), budget.clone(), budget];
        assert_eq!(
            tray_summary(&statuses_for(&rules, &[1.0, 2.0, 3.0], "2026-10-24")),
            None
        );
        assert_eq!(
            tray_summary(&statuses_for(&rules, &[11.0, 8.0, 3.0], "2026-10-24")).as_deref(),
            Some("预算：1 项超出 · 1 项接近上限")
        );
        assert_eq!(
            tray_summary(&statuses_for(&rules, &[11.0, 12.0, 3.0], "2026-10-24")).as_deref(),
            Some("预算：2 项超出")
        );
    }

    #[test]
    fn choices_list_scope_ids_and_flag_missing_accounts() {
        let snapshot = stats(1, json!(1.0));
        let choices = choices_from(Some(&snapshot));
        assert_eq!(choices.tools, vec!["codex"]);
        assert_eq!(choices.models, vec!["gpt-5"]);
        assert!(!choices.providers_available);
        let mut with_accounts = snapshot;
        with_accounts["providers"] = json!({ "b": {}, "a": {}, " ": {} });
        let choices = choices_from(Some(&with_accounts));
        assert_eq!(choices.providers, vec!["a", "b"]);
        assert!(choices.providers_available);
        assert_eq!(choices_from(None), BudgetChoices::default());
    }

    #[test]
    fn run_alerts_persists_dedup_state_across_calls() {
        let dir =
            std::env::temp_dir().join(format!("tokenledger_budget_alerts_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let budget = rule("a", BudgetPeriod::Day, BudgetMetric::Cost, 10.0);
        let settings = BudgetSettings {
            notify: Some(true),
            sync_to_phone: false,
            rules: vec![budget.clone()],
        };
        save_settings(&dir, &settings).unwrap();
        assert_eq!(load_settings(&dir), settings);
        let statuses = statuses_for(&[budget], &[10.5], "2026-10-24");
        let recorder = crate::alert_delivery::test_support::RecordingNotifier::default();
        let now = at("2026-10-24T08:00:00Z");
        assert_eq!(
            run_alerts(&dir, &settings, &statuses, now, &recorder).len(),
            1
        );
        assert!(run_alerts(&dir, &settings, &statuses, now, &recorder).is_empty());
        assert_eq!(recorder.notified().len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
