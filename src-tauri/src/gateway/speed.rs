//! Model speed board: how fast each provider's model has answered lately,
//! from the gateway's own diagnostic ledger. It reads rows the gateway already
//! wrote and never contacts an upstream.
//!
//! Output speed is the output over the whole call, the wait for the first
//! token in it, as on the usage page. Timing only the part after the first
//! token would read a model that thinks out of sight and then lets its answer
//! go at once many times over its real pace.

use std::collections::BTreeMap;

use serde::Serialize;

use super::health::{percentile, row_code};
use super::LedgerRecord;

/// Days of calls a board covers.
pub(super) const WINDOW_DAYS: i64 = 7;
/// Fewer replies than this say nothing about a model.
const MIN_REPLIES: usize = 5;
/// A shorter reply is mostly the wait, so its speed tells nothing.
const MIN_OUTPUT: u64 = 100;

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelSpeed {
    pub provider: String,
    pub model: String,
    /// Successful replies the speed is measured over.
    pub replies: usize,
    pub output_tps: f64,
    /// Median wait for the first token; `None` when no reply was streamed.
    pub first_token_ms: Option<u64>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpeedReport {
    pub window_days: i64,
    pub min_replies: usize,
    /// Fastest first.
    pub models: Vec<ModelSpeed>,
}

#[derive(Default)]
struct Sums {
    replies: usize,
    output: u64,
    latency_ms: u64,
    first_tokens: Vec<u64>,
}

pub(super) fn summarize(records: &[LedgerRecord]) -> SpeedReport {
    let mut by_model: BTreeMap<(&str, &str), Sums> = BTreeMap::new();
    for record in records {
        if row_code(record) != Some("answered")
            || record.output < MIN_OUTPUT
            || record.latency_ms == 0
        {
            continue;
        }
        let sums = by_model
            .entry((record.provider.as_str(), record.upstream_model.as_str()))
            .or_default();
        sums.replies += 1;
        sums.output = sums.output.saturating_add(record.output);
        sums.latency_ms = sums.latency_ms.saturating_add(record.latency_ms);
        sums.first_tokens.extend(record.first_token_ms);
    }
    let mut models: Vec<ModelSpeed> = by_model
        .into_iter()
        .filter(|(_, sums)| sums.replies >= MIN_REPLIES)
        .map(|((provider, model), mut sums)| {
            sums.first_tokens.sort_unstable();
            ModelSpeed {
                provider: provider.to_string(),
                model: model.to_string(),
                replies: sums.replies,
                output_tps: sums.output as f64 * 1000.0 / sums.latency_ms as f64,
                first_token_ms: percentile(&sums.first_tokens, 50),
            }
        })
        .collect();
    models.sort_by(|a, b| b.output_tps.total_cmp(&a.output_tps));
    SpeedReport {
        window_days: WINDOW_DAYS,
        min_replies: MIN_REPLIES,
        models,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(provider: &str, output: u64, latency_ms: u64, first: Option<u64>) -> LedgerRecord {
        serde_json::from_value(serde_json::json!({
            "ts": "2027-01-01T08:00:00Z", "requestId": "r", "endpoint": "responses",
            "provider": provider, "requestedModel": "m", "upstreamModel": "m",
            "wire": "responses", "stream": first.is_some(), "status": 200, "ok": true,
            "input": 1, "output": output, "cacheRead": 0, "cacheWrite": 0,
            "latencyMs": latency_ms, "firstTokenMs": first,
        }))
        .unwrap()
    }

    #[test]
    fn ranks_by_output_over_the_whole_call() {
        let mut rows = Vec::new();
        for first in [300, 500, 400, 900, 200] {
            rows.push(reply("steady", 1_000, 10_000, Some(first)));
            // Thinks for 19 s, then lets 1,000 tokens go in one: 50 tok/s, not 1,000.
            rows.push(reply("burst", 1_000, 20_000, Some(19_000)));
        }
        let report = summarize(&rows);
        let read: Vec<_> = report
            .models
            .iter()
            .map(|m| (m.provider.as_str(), m.output_tps, m.first_token_ms))
            .collect();
        assert_eq!(
            read,
            [("steady", 100.0, Some(400)), ("burst", 50.0, Some(19_000))]
        );
    }

    #[test]
    fn leaves_out_failures_short_replies_and_models_rarely_used() {
        let mut rows: Vec<_> = (0..4).map(|_| reply("rare", 500, 1_000, None)).collect();
        rows.push(reply("rare", 99, 1_000, None));
        let mut failed = reply("rare", 500, 1_000, None);
        failed.ok = false;
        failed.status = 500;
        rows.push(failed);
        assert!(summarize(&rows).models.is_empty());

        rows.push(reply("rare", 500, 1_000, None));
        let report = summarize(&rows);
        assert_eq!(report.models[0].replies, 5);
        assert_eq!(report.models[0].first_token_ms, None);
    }
}
