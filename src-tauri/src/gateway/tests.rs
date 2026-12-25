use super::store::{MemorySecrets, WireApi, LOCAL_TOKEN_ACCOUNT};
use super::*;
use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::service::service_fn;
use serde_json::{json, Value};
use std::convert::Infallible;

#[derive(Default)]
struct Seen {
    body: Mutex<Option<Value>>,
    auth: Mutex<Option<String>>,
    api_key: Mutex<Option<String>>,
    anthropic_version: Mutex<Option<String>>,
}

async fn spawn_upstream(seen: Arc<Seen>) -> u16 {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            let seen = seen.clone();
            tokio::spawn(async move {
                let service = service_fn(move |request: hyper::Request<hyper::body::Incoming>| {
                    let seen = seen.clone();
                    async move {
                        let path = request.uri().path().to_string();
                        *seen.auth.lock().unwrap() = request
                            .headers()
                            .get("authorization")
                            .and_then(|value| value.to_str().ok())
                            .map(str::to_string);
                        let header = |name: &str| {
                            request
                                .headers()
                                .get(name)
                                .and_then(|value| value.to_str().ok())
                                .map(str::to_string)
                        };
                        *seen.api_key.lock().unwrap() = header("x-api-key");
                        *seen.anthropic_version.lock().unwrap() = header("anthropic-version");
                        if path == "/v1/models" {
                            // Active health probe: an empty model list.
                            return Ok::<_, Infallible>(hyper::Response::new(Full::new(
                                Bytes::from(json!({"object": "list", "data": []}).to_string()),
                            )));
                        }
                        let body = request.into_body().collect().await.unwrap().to_bytes();
                        let body: Value = serde_json::from_slice(&body).unwrap();
                        let stream = body["stream"] == true;
                        *seen.body.lock().unwrap() = Some(body);
                        let reply = match (path.as_str(), stream) {
                                ("/v1/responses", _) => json!({"id": "resp_up", "object": "response", "status": "completed", "output": [],
                                    "usage": {"input_tokens": 30, "output_tokens": 3, "input_tokens_details": {"cached_tokens": 20}}}).to_string(),
                                ("/v1/chat/completions", false) => json!({"choices": [{"finish_reason": "stop", "message": {"content": "hi"}}],
                                    "usage": {"prompt_tokens": 12, "completion_tokens": 2, "prompt_cache_hit_tokens": 8}}).to_string(),
                                ("/v1/messages", false) => json!({"id": "msg_up", "type": "message", "role": "assistant",
                                    "content": [{"type": "text", "text": "hi"}], "stop_reason": "end_turn",
                                    "usage": {"input_tokens": 7, "output_tokens": 2, "cache_read_input_tokens": 500, "cache_creation_input_tokens": 60}}).to_string(),
                                ("/v1/messages", true) => [
                                    ("message_start", json!({"type": "message_start", "message": {"id": "msg_up", "usage":
                                        {"input_tokens": 9, "output_tokens": 1, "cache_read_input_tokens": 700, "cache_creation_input_tokens": 0}}})),
                                    ("content_block_delta", json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "yo"}})),
                                    ("message_delta", json!({"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 15}})),
                                    ("message_stop", json!({"type": "message_stop"})),
                                ]
                                .iter()
                                .map(|(name, data)| format!("event: {name}\ndata: {data}\n\n"))
                                .collect(),
                                _ => [
                                    json!({"choices": [{"delta": {"content": "he"}}]}),
                                    json!({"choices": [{"delta": {"content": "llo"}, "finish_reason": "stop"}]}),
                                    json!({"choices": [], "usage": {"prompt_tokens": 40, "completion_tokens": 4, "prompt_tokens_details": {"cached_tokens": 32}}}),
                                ]
                                .iter()
                                .map(|chunk| format!("data: {chunk}\n\n"))
                                .chain(std::iter::once("data: [DONE]\n\n".to_string()))
                                .collect(),
                            };
                        Ok::<_, Infallible>(hyper::Response::new(Full::new(Bytes::from(reply))))
                    }
                });
                let _ = hyper::server::conn::http1::Builder::new()
                    .serve_connection(hyper_util::rt::TokioIo::new(stream), service)
                    .await;
            });
        }
    });
    port
}

fn temp_dir(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("tl-gateway-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

fn provider(id: &str, port: u16, wire: WireApi) -> ProviderRecord {
    ProviderRecord {
        id: id.into(),
        name: id.into(),
        base_url: format!("http://127.0.0.1:{port}/v1"),
        wire,
        auth_mode: store::AuthMode::Key,
        models: vec!["m1".into()],
        enabled: true,
    }
}

#[test]
fn provider_changes_discard_inflight_health_observations() {
    for change in 0..3 {
        let dir = temp_dir(&format!("health-config-{change}"));
        let gateway = Gateway::new(&dir, Arc::new(MemorySecrets::default()), 0);
        gateway.set_enabled(false);
        gateway
            .upsert_provider(provider("p", 1, WireApi::Chat))
            .unwrap();
        let now = chrono::Utc::now();
        let record: LedgerRecord = serde_json::from_value(json!({
            "ts": now.to_rfc3339(), "requestId": "health-fixture",
            "endpoint": "chat", "provider": "p", "requestedModel": "p/m1",
            "upstreamModel": "m1", "wire": "chat", "stream": false,
            "status": 503, "ok": false, "input": 0, "output": 0,
            "cacheRead": 0, "cacheWrite": 0, "latencyMs": 1,
            "error": "上游返回 503"
        }))
        .unwrap();
        let health = &gateway.shared.routing_health;
        for _ in 0..3 {
            health.observe(health.begin(), &record, now);
        }
        assert!(health
            .snapshot(&Default::default(), now)
            .is_unhealthy("p/m1"));
        let pending = [health.begin(), health.begin(), health.begin()];
        match change {
            0 => gateway
                .set_provider_key(SetProviderKeyInput {
                    id: "p".into(),
                    key: "fixture-key-next".into(),
                })
                .unwrap(),
            1 => {
                gateway
                    .upsert_provider(provider("p", 2, WireApi::Chat))
                    .unwrap();
            }
            _ => {
                gateway.delete_provider("p").unwrap();
            }
        }
        for ticket in pending {
            health.observe(ticket, &record, now);
        }
        assert!(!health
            .snapshot(&Default::default(), now)
            .is_unhealthy("p/m1"));
        drop(gateway);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

struct Harness {
    gateway: Gateway,
    secrets: Arc<MemorySecrets>,
    seen: Arc<Seen>,
    base: String,
    token: String,
    dir: std::path::PathBuf,
}

#[test]
fn startup_recovery_skips_configs_without_journals() {
    let dir = temp_dir("startup-no-journal");
    std::fs::create_dir_all(&dir).unwrap();
    let gateway = Gateway::new(&dir, Arc::new(MemorySecrets::default()), 0);
    gateway.recover_pending_configs().unwrap();
    assert!(!dir.join("codex-backup-v1").exists());
    assert!(!dir.join("agent-backup-v1").exists());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn startup_recovery_covers_every_takeover_agent() {
    let dir = temp_dir("startup-every-agent");
    let journal = |agent: &str| {
        let backup = dir.join("agent-backup-v1").join(agent);
        std::fs::create_dir_all(&backup).unwrap();
        std::fs::write(backup.join("transaction-v1.json"), b"invalid journal").unwrap();
        backup
    };
    let gateway = Gateway::new(&dir, Arc::new(MemorySecrets::default()), 0);
    for agent in [
        "opencode",
        "crush",
        "gemini-cli",
        "pi",
        "kimi-cli",
        "hermes",
        "goose",
        "omp",
        "zed",
        "claude-code",
        "oh-my-opencode",
        "minimax-code",
    ] {
        let backup = journal(agent);
        assert!(gateway.recover_pending_configs().is_err(), "{agent}");
        std::fs::remove_dir_all(backup).unwrap();
    }
    journal("nobody");
    gateway.recover_pending_configs().unwrap();
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn damaged_pending_journal_prevents_listener_start() {
    let dir = temp_dir("startup-damaged-journal");
    let backup = dir.join("codex-backup-v1");
    std::fs::create_dir_all(&backup).unwrap();
    let journal = backup.join("transaction-v1.json");
    std::fs::write(&journal, b"invalid journal").unwrap();
    let secrets = Arc::new(MemorySecrets::default());
    let gateway = Gateway::new(&dir, secrets.clone(), 0);
    *gateway.shared.providers.write().unwrap() = vec![provider("chat", 1, WireApi::Chat)];
    gateway.start_if_needed();
    let status = gateway.status();
    assert!(!status.running);
    // 「当前并发 / 上限」是只增字段：没在监听时并发为 0，上限是契约里的 8。
    let shape = serde_json::to_value(&status).unwrap();
    assert_eq!(shape["activeRequests"], 0);
    assert_eq!(shape["maxActiveRequests"], 8);
    assert!(status.error.unwrap().contains("配置事务"));
    assert_eq!(std::fs::read(journal).unwrap(), b"invalid journal");
    assert_eq!(secrets.get(LOCAL_TOKEN_ACCOUNT).unwrap(), None);
    std::fs::remove_dir_all(dir).unwrap();
}

fn harness(name: &str) -> Harness {
    let dir = temp_dir(name);
    let seen = Arc::new(Seen::default());
    let upstream_port = tauri::async_runtime::block_on(spawn_upstream(seen.clone()));
    let secrets = Arc::new(MemorySecrets::default());
    let gateway = Gateway::new(&dir, secrets.clone(), 0);
    gateway
        .upsert_provider(provider("resp", upstream_port, WireApi::Responses))
        .unwrap();
    gateway
        .upsert_provider(provider("chat", upstream_port, WireApi::Chat))
        .unwrap();
    for id in ["resp", "chat"] {
        gateway
            .set_provider_key(SetProviderKeyInput {
                id: id.into(),
                key: format!("sk-{id}"),
            })
            .unwrap();
    }
    let status = gateway.status();
    assert!(status.running, "{status:?}");
    let token = secrets.get(LOCAL_TOKEN_ACCOUNT).unwrap().unwrap();
    Harness {
        base: status.base_url.unwrap(),
        gateway,
        secrets,
        seen,
        token,
        dir,
    }
}

#[test]
fn probe_lists_models_with_the_stored_key_and_skips_keyless() {
    let harness = harness("probe-models");
    let gateway = &harness.gateway;
    gateway
        .upsert_provider(provider("nokey", 1, WireApi::Chat))
        .unwrap();
    tauri::async_runtime::block_on(gateway.probe_providers());
    // Providers are probed concurrently, so either key may be the last seen.
    let auth = harness.seen.auth.lock().unwrap().clone();
    assert!(
        matches!(auth.as_deref(), Some("Bearer sk-chat" | "Bearer sk-resp")),
        "the probe sends the provider's own key"
    );
    let report = gateway.provider_health().unwrap();
    assert!(!report.probe.enabled, "probing is off unless turned on");
    let by_id = |id: &str| report.providers.iter().find(|p| p.provider == id).unwrap();
    for id in ["resp", "chat"] {
        let probes = &by_id(id).probes;
        assert_eq!(
            (probes.len(), probes[0].ok, probes[0].status),
            (1, true, Some(200))
        );
        assert_eq!(by_id(id).status, "healthy");
    }
    assert!(by_id("nokey").probes.is_empty());
    // Editing only the name keeps the probe; moving the endpoint drops it.
    let mut resp = gateway
        .providers()
        .into_iter()
        .find(|p| p.id == "resp")
        .unwrap();
    resp.name = "Renamed".into();
    gateway.upsert_provider(resp.clone()).unwrap();
    let probes_of = |id: &str| {
        gateway
            .provider_health()
            .unwrap()
            .providers
            .into_iter()
            .find(|p| p.provider == id)
            .unwrap()
            .probes
    };
    assert_eq!(probes_of("resp").len(), 1);
    resp.base_url = "http://127.0.0.1:9/v1".into();
    gateway.upsert_provider(resp).unwrap();
    assert!(probes_of("resp").is_empty());
    // Removing a key forgets that provider's earlier probe.
    gateway
        .set_provider_key(SetProviderKeyInput {
            id: "chat".into(),
            key: String::new(),
        })
        .unwrap();
    let report = gateway.provider_health().unwrap();
    assert!(report
        .providers
        .iter()
        .find(|p| p.provider == "chat")
        .unwrap()
        .probes
        .is_empty());
    // Probes never reach the usage ledger.
    assert!(gateway.recent_requests(10).unwrap().is_empty());
}

#[test]
fn a_timed_round_queued_behind_a_click_stops_once_probing_is_off() {
    let harness = harness("probe-queued");
    let gateway = &harness.gateway;
    gateway
        .set_health_probe(ProbeSettings {
            enabled: true,
            interval_mins: 15,
        })
        .unwrap();
    tauri::async_runtime::block_on(async {
        let held = gateway.prober.round().await;
        let release = async move {
            tokio::task::yield_now().await;
            gateway
                .set_health_probe(ProbeSettings {
                    enabled: false,
                    interval_mins: 15,
                })
                .unwrap();
            drop(held);
        };
        futures_util::join!(gateway.probe_scheduled(), release);
    });
    assert_eq!(
        harness.seen.auth.lock().unwrap().as_deref(),
        None,
        "no request after probing was turned off"
    );
    assert!(gateway.prober.results().is_empty());
}

async fn post(harness: &Harness, path: &str, body: Value, token: &str) -> (u16, String) {
    let response = reqwest::Client::new()
        .post(format!("{}{path}", harness.base))
        .bearer_auth(token)
        .header("user-agent", "codex_cli_rs/0.50.0")
        .json(&body)
        .send()
        .await
        .unwrap();
    (response.status().as_u16(), response.text().await.unwrap())
}

#[test]
fn gateway_end_to_end() {
    let h = harness("e2e");
    tauri::async_runtime::block_on(async {
        let (status, _) = post(
            &h,
            "/responses",
            json!({"model": "resp/m1", "input": "hi"}),
            "wrong",
        )
        .await;
        assert_eq!(status, 401);

        let (status, body) = post(
            &h,
            "/responses",
            json!({"model": "resp/m1", "input": "hi"}),
            &h.token,
        )
        .await;
        assert_eq!(status, 200, "{body}");
        assert_eq!(h.seen.body.lock().unwrap().as_ref().unwrap()["model"], "m1");
        assert_eq!(
            h.seen.auth.lock().unwrap().as_deref(),
            Some("Bearer sk-resp")
        );

        let (status, body) = post(
            &h,
            "/responses",
            json!({"model": "chat/m1", "input": "hi"}),
            &h.token,
        )
        .await;
        assert_eq!(status, 200, "{body}");
        let response: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(response["output"][0]["content"][0]["text"], "hi");
        assert_eq!(
            h.seen.body.lock().unwrap().as_ref().unwrap()["messages"][0]["role"],
            "user"
        );

        let (status, body) = post(
            &h,
            "/responses",
            json!({"model": "chat/m1", "input": "hi", "stream": true}),
            &h.token,
        )
        .await;
        assert_eq!(status, 200);
        assert!(body.contains("event: response.output_text.delta"));
        assert!(body.contains("\"text\":\"hello\""));
        assert!(
            body.trim_end().ends_with('}'),
            "stream should end with response.completed"
        );

        let (status, _) = post(
            &h,
            "/chat/completions",
            json!({"model": "resp/m1", "messages": []}),
            &h.token,
        )
        .await;
        assert_eq!(status, 400);
        let (status, _) = post(
            &h,
            "/responses",
            json!({"model": "nobody/m1", "input": "hi"}),
            &h.token,
        )
        .await;
        assert_eq!(status, 404);

        let models: Value = reqwest::Client::new()
            .get(format!("{}/models", h.base))
            .bearer_auth(&h.token)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(models["data"].as_array().unwrap().len(), 2);
    });

    let mut records = Vec::new();
    for _ in 0..50 {
        records = h.gateway.recent_requests(10).unwrap();
        if records.len() == 4 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(records.len(), 4);
    let find = |provider: &str, stream: bool, ok: bool| {
        records
            .iter()
            .find(|record| {
                record.provider == provider && record.stream == stream && record.ok == ok
            })
            .unwrap_or_else(|| panic!("missing {provider} stream={stream} ok={ok}: {records:?}"))
    };
    let streamed = find("chat", true, true);
    assert_eq!(
        (streamed.input, streamed.output, streamed.cache_read),
        (8, 4, 32)
    );
    assert_eq!(streamed.agent.as_deref(), Some("codex"));
    let whole_chat = find("chat", false, true);
    assert_eq!((whole_chat.input, whole_chat.cache_read), (4, 8));
    let passthrough = find("resp", false, true);
    assert_eq!(
        (
            passthrough.input,
            passthrough.output,
            passthrough.cache_read
        ),
        (10, 3, 20)
    );
    assert_eq!(find("resp", false, false).status, 400);
    let _ = std::fs::remove_dir_all(&h.dir);
}

#[test]
fn anthropic_messages_end_to_end() {
    let h = harness("messages");
    let upstream_port = h
        .gateway
        .providers()
        .into_iter()
        .find(|provider| provider.id == "chat")
        .map(|provider| provider.base_url)
        .unwrap();
    let mut anth = provider("anth", 0, WireApi::Anthropic);
    anth.base_url = upstream_port;
    h.gateway.upsert_provider(anth).unwrap();
    h.gateway
        .set_provider_key(SetProviderKeyInput {
            id: "anth".into(),
            key: "sk-anth".into(),
        })
        .unwrap();
    let send = |body: Value, beta: bool| {
        let mut request = reqwest::Client::new()
            .post(format!("{}/messages", h.base))
            .header("x-api-key", &h.token)
            .header("user-agent", "claude-cli/2.0.0 (external, cli)")
            .header("anthropic-version", "2023-06-01");
        if beta {
            request = request.header("anthropic-beta", "prompt-caching-2024-07-31");
        }
        async move {
            let response = request.json(&body).send().await.unwrap();
            (response.status().as_u16(), response.text().await.unwrap())
        }
    };
    let message = |model: &str, stream: bool| {
        json!({"model": model, "max_tokens": 64, "stream": stream,
                "system": [{"type": "text", "text": "sys", "cache_control": {"type": "ephemeral"}}],
                "messages": [{"role": "user", "content": "hi"}]})
    };
    let chat_message = |stream: bool| {
        let mut request = message("chat/m1", stream);
        request["system"][0]
            .as_object_mut()
            .unwrap()
            .remove("cache_control");
        request
    };
    tauri::async_runtime::block_on(async {
        let (status, body) = send(message("anth/m1", false), true).await;
        assert_eq!(status, 200, "{body}");
        let sent = h.seen.body.lock().unwrap().clone().unwrap();
        assert_eq!(sent["model"], "m1");
        assert_eq!(sent["system"][0]["cache_control"]["type"], "ephemeral");
        assert_eq!(h.seen.api_key.lock().unwrap().as_deref(), Some("sk-anth"));
        assert_eq!(h.seen.auth.lock().unwrap().as_deref(), None);
        assert_eq!(
            h.seen.anthropic_version.lock().unwrap().as_deref(),
            Some("2023-06-01")
        );

        let (status, body) = send(message("anth/m1", true), false).await;
        assert_eq!(status, 200);
        assert!(body.contains("event: message_stop"), "{body}");

        // Cache semantics require native Anthropic; refuse instead of
        // silently stripping the marker, and do not contact the upstream.
        let before = h.seen.body.lock().unwrap().clone();
        let (status, body) = send(message("chat/m1", false), false).await;
        assert_eq!(status, 400, "{body}");
        assert!(body.contains("cache_control"));
        assert_eq!(*h.seen.body.lock().unwrap(), before);

        let (status, body) = send(chat_message(false), false).await;
        assert_eq!(status, 200, "{body}");
        let reply: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(reply["type"], "message");
        assert_eq!(reply["content"][0]["text"], "hi");
        assert_eq!(reply["usage"]["input_tokens"], 4);
        let sent = h.seen.body.lock().unwrap().clone().unwrap();
        assert_eq!(
            sent["messages"][0],
            json!({"role": "system", "content": "sys"})
        );
        assert_eq!(
            h.seen.auth.lock().unwrap().as_deref(),
            Some("Bearer sk-chat")
        );

        let (status, body) = send(chat_message(true), false).await;
        assert_eq!(status, 200);
        assert!(body.contains("event: message_start"));
        assert!(body.contains("\"text\":\"he\""));
        assert!(body.contains("event: message_stop"));

        let (status, body) = send(message("resp/m1", false), false).await;
        assert_eq!(status, 400, "{body}");
        assert!(body.contains("\"type\":\"error\""));

        let count: Value = reqwest::Client::new()
            .post(format!("{}/messages/count_tokens", h.base))
            .header("x-api-key", &h.token)
            .json(&message("anth/m1", false))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(count["input_tokens"].as_u64().unwrap() >= 1);
    });

    let mut records = Vec::new();
    for _ in 0..50 {
        records = h.gateway.recent_requests(10).unwrap();
        if records.len() == 6 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(records.len(), 6, "{records:?}");
    let find = |provider: &str, stream: bool| {
        records
            .iter()
            .find(|record| record.provider == provider && record.stream == stream && record.ok)
            .unwrap_or_else(|| panic!("missing {provider} stream={stream}: {records:?}"))
    };
    let whole = find("anth", false);
    assert_eq!(
        (
            whole.input,
            whole.output,
            whole.cache_read,
            whole.cache_write
        ),
        (7, 2, 500, 60)
    );
    assert_eq!(whole.agent.as_deref(), Some("claude-code"));
    let streamed = find("anth", true);
    assert_eq!(
        (streamed.input, streamed.output, streamed.cache_read),
        (9, 15, 700)
    );
    let converted = find("chat", true);
    assert_eq!(
        (converted.input, converted.output, converted.cache_read),
        (8, 4, 32)
    );

    assert!(h
        .gateway
        .check_agent_wire("claude-code", "resp/m1")
        .is_err());
    assert!(h.gateway.check_agent_wire("claude-code", "chat/m1").is_ok());
    assert!(h.gateway.check_agent_wire("claude-code", "anth/m1").is_ok());
    assert!(h.gateway.check_agent_wire("codex", "anth/m1").is_err());
    assert!(h.gateway.check_agent_wire("opencode", "group/any").is_ok());
    let _ = std::fs::remove_dir_all(&h.dir);
}

#[test]
fn foreign_host_header_is_rejected() {
    let h = harness("host");
    let status = tauri::async_runtime::block_on(async {
        reqwest::Client::new()
            .get(format!("{}/models", h.base))
            .header("host", "evil.example:3462")
            .bearer_auth(&h.token)
            .send()
            .await
            .unwrap()
            .status()
            .as_u16()
    });
    assert_eq!(status, 403);
    let _ = std::fs::remove_dir_all(&h.dir);
}

#[test]
fn gemini_endpoints_convert_to_chat() {
    let h = harness("gemini");
    let root = h.base.trim_end_matches("/v1").to_string();
    let ask = json!({"contents": [{"role": "user", "parts": [{"text": "hi"}]}]});
    let client = reqwest::Client::new();
    let call = |path: &str, auth: Option<(&'static str, String)>| {
        let mut request = client
            .post(format!("{root}{path}"))
            .header(
                "user-agent",
                "GeminiCLI/0.62.0/chat/m1 (darwin; arm64; terminal)",
            )
            .json(&ask);
        if let Some((name, value)) = auth {
            request = request.header(name, value);
        }
        request.send()
    };
    tauri::async_runtime::block_on(async {
        let denied = call("/v1beta/models/chat/m1:generateContent", None)
            .await
            .unwrap();
        assert_eq!(denied.status().as_u16(), 401);
        let error: Value = denied.json().await.unwrap();
        assert_eq!(error["error"]["status"], "UNAUTHENTICATED");

        let unprefixed = call(
            "/v1beta/models/gemini-2.5-flash-lite:generateContent",
            Some(("x-goog-api-key", h.token.clone())),
        )
        .await
        .unwrap();
        assert_eq!(unprefixed.status().as_u16(), 400);

        let whole = call(
            "/v1beta/models/chat/m1:generateContent",
            Some(("x-goog-api-key", h.token.clone())),
        )
        .await
        .unwrap();
        assert_eq!(whole.status().as_u16(), 200);
        let reply: Value = whole.json().await.unwrap();
        assert_eq!(reply["candidates"][0]["content"]["parts"][0]["text"], "hi");
        assert_eq!(reply["usageMetadata"]["cachedContentTokenCount"], 8);
        let sent = h.seen.body.lock().unwrap().clone().unwrap();
        assert_eq!(sent["model"], "m1");
        assert_eq!(sent["messages"][0]["content"], "hi");

        let helper = call(
            "/v1beta/models/gemini-2.5-flash-lite:generateContent",
            Some(("x-goog-api-key", h.token.clone())),
        )
        .await
        .unwrap();
        assert_eq!(
            helper.status().as_u16(),
            400,
            "bare model must never reuse another client's last model"
        );

        let path = format!(
            "/v1beta/models/chat/m1:streamGenerateContent?alt=sse&key={}",
            h.token
        );
        let streamed = call(&path, None).await.unwrap().text().await.unwrap();
        assert!(streamed.contains("\"text\":\"he\""), "{streamed}");
        assert!(streamed.contains("\"finishReason\":\"STOP\""));

        let counted: Value = call(
            "/v1beta/models/chat/m1:countTokens",
            Some(("x-goog-api-key", h.token.clone())),
        )
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
        assert_eq!(counted["totalTokens"], 1);

        let missing = call(
            "/v1beta/models/nobody/m1:generateContent",
            Some(("x-goog-api-key", h.token.clone())),
        )
        .await
        .unwrap();
        assert_eq!(missing.status().as_u16(), 404);
        let error: Value = missing.json().await.unwrap();
        assert_eq!(error["error"]["status"], "NOT_FOUND");

        let models: Value = client
            .get(format!("{root}/v1beta/models"))
            .header("x-goog-api-key", &h.token)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(models["models"][0]["name"], "models/resp/m1");
    });

    let mut records = Vec::new();
    for _ in 0..50 {
        records = h.gateway.recent_requests(10).unwrap();
        if records.len() == 2 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(records.len(), 2, "{records:?}");
    assert!(records.iter().all(|record| record.endpoint == "gemini"));
    assert!(records
        .iter()
        .all(|record| record.agent.as_deref() == Some("gemini-cli")));
    let streamed = records.iter().find(|record| record.stream).unwrap();
    assert_eq!(
        (streamed.input, streamed.output, streamed.cache_read),
        (8, 4, 32)
    );
    let _ = std::fs::remove_dir_all(&h.dir);
}

#[test]
fn provider_keys_stay_out_of_views_and_files() {
    let h = harness("keys");
    let views = h.gateway.list_providers().unwrap();
    assert!(views.iter().all(|view| view.has_key));
    let serialized = serde_json::to_string(&views).unwrap();
    assert!(!serialized.contains("sk-resp"));
    let file = std::fs::read_to_string(h.dir.join("providers-v1.json")).unwrap();
    assert!(!file.contains("sk-"));

    h.gateway.delete_provider("resp").unwrap();
    assert!(h.secrets.get("provider:resp").unwrap().is_none());
    let reloaded = Gateway::new(&h.dir, h.secrets.clone(), 0);
    assert_eq!(reloaded.providers().len(), 1);
    let _ = std::fs::remove_dir_all(&h.dir);
}

#[test]
fn codex_config_gets_local_token_and_never_provider_key() {
    let h = harness("codex");
    let codex = CodexConfig::new(h.dir.join("codex-home/config.toml"), &h.dir);
    assert!(h.gateway.codex_preview(&codex, "nobody/m1").is_err());
    assert!(h.gateway.codex_preview(&codex, "no-slash").is_err());
    let preview = h.gateway.codex_preview(&codex, "resp/other").unwrap();
    assert_eq!(
        preview.warnings.len(),
        1,
        "model missing from provider list"
    );
    assert!(!preview.diff.contains(&h.token));

    h.gateway
        .codex_apply(
            &codex,
            CodexApplyInput {
                model: "resp/m1".into(),
                expected_version: Some(preview.before_version),
            },
        )
        .unwrap();
    let written = std::fs::read_to_string(h.dir.join("codex-home/config.toml")).unwrap();
    assert!(written.contains(&h.token));
    assert!(written.contains(&format!("base_url = \"{}\"", h.base)));
    assert!(!written.contains("sk-"));
    let inspection = h.gateway.codex_inspect(&codex).unwrap();
    assert!(inspection.points_to_gateway);
    assert!(!serde_json::to_string(&inspection)
        .unwrap()
        .contains(&h.token));

    h.gateway.codex_restore(&codex, false).unwrap();
    assert!(!h.dir.join("codex-home/config.toml").exists());
    let _ = std::fs::remove_dir_all(&h.dir);
}

#[derive(Clone, Copy)]
enum Behave {
    Ok,
    Status(u16),
    /// 200 SSE that drops the connection after the first event.
    Truncated,
}

async fn spawn_scripted(behave: Behave, hits: Arc<std::sync::atomic::AtomicUsize>) -> u16 {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let (mut stream, _) = listener.accept().await.unwrap();
            let hits = hits.clone();
            tokio::spawn(async move {
                let mut request = Vec::new();
                let mut chunk = [0u8; 8192];
                loop {
                    let read = stream.read(&mut chunk).await.unwrap_or(0);
                    if read == 0 {
                        return;
                    }
                    request.extend_from_slice(&chunk[..read]);
                    let text = String::from_utf8_lossy(&request).to_string();
                    if let Some(end) = text.find("\r\n\r\n") {
                        let length = text[..end]
                            .lines()
                            .find_map(|line| {
                                line.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .map(|value| value.trim().parse::<usize>().unwrap_or(0))
                            })
                            .unwrap_or(0);
                        if request.len() >= end + 4 + length {
                            break;
                        }
                    }
                }
                hits.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let reply = match behave {
                    Behave::Ok => {
                        let body = json!({"id": "resp_ok", "object": "response", "status": "completed", "output": [],
                                "usage": {"input_tokens": 5, "output_tokens": 2}})
                            .to_string();
                        format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len())
                    }
                    Behave::Status(code) => {
                        let body = r#"{"error":{"message":"scripted"}}"#;
                        format!("HTTP/1.1 {code} Scripted\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len())
                    }
                    Behave::Truncated => {
                        let event = "data: {\"type\":\"response.created\"}\n\n";
                        format!("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n{:x}\r\n{event}\r\n", event.len())
                    }
                };
                let _ = stream.write_all(reply.as_bytes()).await;
                let _ = stream.flush().await;
            });
        }
    });
    port
}

struct RouteHarness {
    gateway: Gateway,
    base: String,
    token: String,
    dir: std::path::PathBuf,
    hits: std::collections::HashMap<String, Arc<std::sync::atomic::AtomicUsize>>,
}

impl RouteHarness {
    fn hits(&self, id: &str) -> usize {
        self.hits[id].load(std::sync::atomic::Ordering::SeqCst)
    }
}

/// `None` is a closed port, so connecting fails.
fn route_harness(name: &str, specs: &[(&str, Option<Behave>)]) -> RouteHarness {
    let dir = temp_dir(name);
    let secrets = Arc::new(MemorySecrets::default());
    let gateway = Gateway::new(&dir, secrets.clone(), 0);
    let mut hits = std::collections::HashMap::new();
    for (id, behave) in specs {
        let counter = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let port = match behave {
            Some(behave) => {
                tauri::async_runtime::block_on(spawn_scripted(*behave, counter.clone()))
            }
            None => std::net::TcpListener::bind("127.0.0.1:0")
                .unwrap()
                .local_addr()
                .unwrap()
                .port(),
        };
        gateway
            .upsert_provider(provider(id, port, WireApi::Responses))
            .unwrap();
        gateway
            .set_provider_key(SetProviderKeyInput {
                id: id.to_string(),
                key: format!("sk-{id}"),
            })
            .unwrap();
        hits.insert(id.to_string(), counter);
    }
    let status = gateway.status();
    RouteHarness {
        base: status.base_url.unwrap(),
        token: secrets.get(LOCAL_TOKEN_ACCOUNT).unwrap().unwrap(),
        gateway,
        dir,
        hits,
    }
}

fn routing_group(id: &str, strategy: routing::Strategy, members: &[&str]) -> RoutingGroup {
    RoutingGroup {
        id: id.into(),
        name: id.into(),
        strategy,
        members: members.iter().map(|m| m.to_string()).collect(),
        manual_member: None,
        rules: Vec::new(),
        weights: Default::default(),
        session_ttl_secs: 600,
        enabled: true,
    }
}

async fn send(h: &RouteHarness, body: Value, session: Option<&str>) -> (u16, String) {
    let mut request = reqwest::Client::new()
        .post(format!("{}/responses", h.base))
        .bearer_auth(&h.token)
        .header("user-agent", "codex_cli_rs/0.160.0")
        .json(&body);
    if let Some(session) = session {
        request = request.header("session_id", session);
    }
    let response = request.send().await.unwrap();
    (response.status().as_u16(), response.text().await.unwrap())
}

fn wait_for_records(gateway: &Gateway, count: usize) -> Vec<LedgerRecord> {
    let mut records = Vec::new();
    for _ in 0..100 {
        records = gateway.recent_requests(100).unwrap();
        if records.len() >= count {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    records
}

#[test]
fn routing_group_fails_over_only_before_a_reply_starts() {
    let h = route_harness(
        "route-failover",
        &[
            ("down", None),
            ("busy", Some(Behave::Status(429))),
            ("broken", Some(Behave::Status(503))),
            ("bad", Some(Behave::Status(400))),
            ("trunc", Some(Behave::Truncated)),
            ("ok", Some(Behave::Ok)),
        ],
    );
    use routing::Strategy::Failover;
    for group in [
        routing_group("g", Failover, &["down/m1", "busy/m1", "broken/m1", "ok/m1"]),
        routing_group("h", Failover, &["bad/m1", "ok/m1"]),
        routing_group("t", Failover, &["trunc/m1", "ok/m1"]),
    ] {
        h.gateway.upsert_routing_group(group).unwrap();
    }
    tauri::async_runtime::block_on(async {
        let (status, body) = send(&h, json!({"model": "group/g", "input": "hi"}), None).await;
        assert_eq!(status, 200, "{body}");
        assert_eq!((h.hits("busy"), h.hits("broken"), h.hits("ok")), (1, 1, 1));

        let (status, _) = send(&h, json!({"model": "group/h", "input": "hi"}), None).await;
        assert_eq!(status, 400, "plain 4xx is not retried");
        assert_eq!(h.hits("ok"), 1);

        let (status, body) = send(
            &h,
            json!({"model": "group/t", "input": "hi", "stream": true}),
            None,
        )
        .await;
        assert_eq!(status, 200);
        assert!(body.contains("response.created"));
        assert_eq!(h.hits("trunc"), 1);
        assert_eq!(h.hits("ok"), 1, "a started stream is never switched");

        let models: Value = reqwest::Client::new()
            .get(format!("{}/models", h.base))
            .bearer_auth(&h.token)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let ids: Vec<&str> = models["data"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|model| model["id"].as_str())
            .collect();
        assert!(ids.contains(&"group/g") && ids.contains(&"group/t"));
    });

    let decisions = h.gateway.recent_route_decisions(10);
    let failover = decisions.iter().find(|d| d.group == "g").unwrap();
    assert_eq!(failover.chosen.as_deref(), Some("ok/m1"));
    assert_eq!(
        failover
            .attempts
            .iter()
            .map(|a| (a.outcome, a.status))
            .collect::<Vec<_>>(),
        vec![
            ("failed", None),
            ("failed", Some(429)),
            ("failed", Some(503)),
            ("ok", Some(200))
        ]
    );
    let rejected = decisions.iter().find(|d| d.group == "h").unwrap();
    assert_eq!(rejected.chosen, None);
    assert_eq!(rejected.attempts.len(), 1);

    let records = wait_for_records(&h.gateway, 7);
    let served = records.iter().find(|r| r.provider == "ok" && r.ok).unwrap();
    assert_eq!(served.group.as_deref(), Some("g"));
    assert_eq!(served.member.as_deref(), Some("ok/m1"));
    assert_eq!(served.requested_model, "group/g");
    assert_eq!((served.input, served.output), (5, 2));
    assert!(records
        .iter()
        .any(|r| r.provider == "busy" && r.status == 429 && !r.ok));
    let _ = std::fs::remove_dir_all(&h.dir);
}

#[test]
fn routing_group_keeps_sessions_and_applies_rules() {
    let h = route_harness(
        "route-affinity",
        &[("a", Some(Behave::Ok)), ("b", Some(Behave::Ok))],
    );
    let mut group = routing_group("mix", routing::Strategy::Rotate, &["a/m1", "b/m1"]);
    group.rules.push(routing::RoutingRule {
        condition: routing::RuleCondition::HasImage,
        member: "b/m1".into(),
    });
    h.gateway.upsert_routing_group(group).unwrap();
    tauri::async_runtime::block_on(async {
        for _ in 0..3 {
            let (status, _) =
                send(&h, json!({"model": "group/mix", "input": "hi"}), Some("s1")).await;
            assert_eq!(status, 200);
        }
        assert!(
            (h.hits("a"), h.hits("b")) == (3, 0) || (h.hits("a"), h.hits("b")) == (0, 3),
            "one session stays on one member"
        );
        let before = (h.hits("a"), h.hits("b"));
        send(&h, json!({"model": "group/mix", "input": "x"}), None).await;
        send(&h, json!({"model": "group/mix", "input": "y"}), None).await;
        assert_eq!(
            (h.hits("a") - before.0, h.hits("b") - before.1),
            (1, 1),
            "rotation"
        );
        let before = (h.hits("a"), h.hits("b"));
        for _ in 0..3 {
            let body = json!({"model": "group/mix", "input": "hi", "prompt_cache_key": "conv-7"});
            assert_eq!(send(&h, body, None).await.0, 200);
        }
        let moved = (h.hits("a") - before.0, h.hits("b") - before.1);
        assert!(
            moved == (3, 0) || moved == (0, 3),
            "a body cache key pins without a session header"
        );
        let image = json!({"model": "group/mix", "input": [{"role": "user", "content": [
                {"type": "input_image", "image_url": "data:image/png;base64,AAAA"}]}]});
        let b_before = h.hits("b");
        send(&h, image, Some("s1")).await;
        assert_eq!(h.hits("b"), b_before + 1, "image rule beats affinity");
    });
    let latest = &h.gateway.recent_route_decisions(1)[0];
    assert_eq!(
        (latest.reason, latest.detail.as_str()),
        ("rule", "含图片输入")
    );
    let codex = CodexConfig::new(h.dir.join("codex-home/config.toml"), &h.dir);
    assert!(h.gateway.codex_preview(&codex, "group/mix").is_ok());
    assert!(h.gateway.codex_preview(&codex, "group/none").is_err());
    let _ = std::fs::remove_dir_all(&h.dir);
}

#[test]
fn invalid_providers_and_keys_are_rejected() {
    let dir = temp_dir("invalid");
    let gateway = Gateway::new(&dir, Arc::new(MemorySecrets::default()), 0);
    let mut bad = provider("Bad_ID", 1, WireApi::Chat);
    assert!(gateway.upsert_provider(bad.clone()).is_err());
    bad.id = "ok".into();
    bad.base_url = "https://user:pw@example.com/v1".into();
    assert!(gateway.upsert_provider(bad).is_err());
    assert!(gateway
        .set_provider_key(SetProviderKeyInput {
            id: "missing".into(),
            key: "sk-x".into()
        })
        .is_err());
    assert!(
        !gateway.status().running,
        "no enabled provider means no listener"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn switched_off_gateway_never_listens_and_stopping_frees_the_port() {
    let dir = temp_dir("switch");
    let gateway = Gateway::new(&dir, Arc::new(MemorySecrets::default()), 0);
    gateway.set_enabled(false);
    gateway
        .upsert_provider(provider("a", 1, WireApi::Chat))
        .unwrap();
    gateway.start_if_needed();
    assert!(!gateway.status().running, "switched off: no listener");

    gateway.set_enabled(true);
    let status = gateway.status();
    assert!(status.running, "{status:?}");
    let port = status.port;
    assert!(std::net::TcpListener::bind(("127.0.0.1", port)).is_err());

    gateway.set_enabled(false);
    let status = gateway.status();
    assert!(!status.running && status.base_url.is_none());
    let mut freed = false;
    for _ in 0..100 {
        if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            freed = true;
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert!(freed, "port {port} is released after switching off");
    gateway
        .upsert_provider(provider("b", 1, WireApi::Chat))
        .unwrap();
    assert!(
        !gateway.status().running,
        "provider edits do not restart it"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn was_in_use_requires_unrestored_agent_backups() {
    let h = harness("in-use");
    assert!(
        !h.gateway.was_in_use(),
        "enabled providers alone do not count as in use without agent backups"
    );

    let dir = temp_dir("in-use-agent");
    let gateway = Gateway::new(&dir, Arc::new(MemorySecrets::default()), 0);
    let mut disabled = provider("off", 1, WireApi::Chat);
    disabled.enabled = false;
    gateway.upsert_provider(disabled).unwrap();
    assert!(
        !gateway.was_in_use(),
        "a disabled provider alone is not use"
    );

    let codex = CodexConfig::new(h.dir.join("codex-home/config.toml"), &h.dir);
    assert!(!h.gateway.was_in_use());
    h.gateway
        .codex_apply(
            &codex,
            CodexApplyInput {
                model: "resp/m1".into(),
                expected_version: None,
            },
        )
        .unwrap();
    assert!(
        h.gateway.was_in_use(),
        "Codex backup manifest marks gateway as in use"
    );
    h.gateway
        .upsert_provider(ProviderRecord {
            enabled: false,
            ..provider("resp", 1, WireApi::Responses)
        })
        .unwrap();
    assert!(h.gateway.was_in_use(), "Codex still points at the gateway");
    h.gateway.codex_restore(&codex, false).unwrap();
    assert!(!h.gateway.was_in_use());

    std::fs::create_dir_all(dir.join("agent-backup-v1/opencode")).unwrap();
    assert!(!gateway.was_in_use());
    std::fs::write(dir.join("agent-backup-v1/opencode/manifest.json"), "{}").unwrap();
    assert!(gateway.was_in_use());
    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&h.dir);
}

#[test]
fn reveal_local_token_is_main_window_only_and_stable() {
    let dir = temp_dir("reveal");
    let secrets = Arc::new(MemorySecrets::default());
    let gateway = Gateway::new(&dir, secrets.clone(), 0);

    for label in ["widget", "wallpaper", "Main", ""] {
        assert_eq!(
            reveal_local_token(label, &gateway).unwrap_err(),
            "网关设置只允许主窗口调用。"
        );
    }
    assert!(
        secrets.get(LOCAL_TOKEN_ACCOUNT).unwrap().is_none(),
        "a rejected caller must not even mint the token"
    );

    let token = reveal_local_token("main", &gateway).unwrap();
    assert!(token.starts_with("tl-") && token.len() >= 35);
    assert_eq!(
        secrets.get(LOCAL_TOKEN_ACCOUNT).unwrap().as_deref(),
        Some(token.as_str())
    );
    assert_eq!(reveal_local_token("main", &gateway).unwrap(), token);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn routing_feed_is_readable_by_main_and_widgets_only() {
    for label in ["main", "widget", "desktop-widget"] {
        assert!(ensure_routing_feed_label(label).is_ok(), "{label}");
    }
    for label in ["wallpaper", "Main", "widget-evil", ""] {
        assert!(ensure_routing_feed_label(label).is_err(), "{label}");
    }
}

#[test]
fn routing_feed_drops_sessions_errors_and_details() {
    let decision = RouteDecision {
        ts: "2026-10-23T00:00:00Z".into(),
        request_id: "r1".into(),
        group: "coding".into(),
        session: Some("session-secret".into()),
        reason: "failover",
        detail: "detail-secret".into(),
        chosen: Some("b/m".into()),
        attempts: vec![routing::RouteAttempt {
            member: "a/m".into(),
            outcome: "failed",
            status: Some(429),
            error: Some("error-secret".into()),
        }],
        trace: vec![routing::MemberTrace {
            member: "a/m".into(),
            rank: Some(0),
            verdict: "failed",
            reasons: vec!["strategy_first", "rate_limited"],
            detail: Some("detail-secret".into()),
        }],
    };
    let record = LedgerRecord {
        ts: "2026-10-23T00:00:01Z".into(),
        request_id: "att-1".into(),
        logical_request_id: Some("r1".into()),
        agent: Some("codex".into()),
        session: Some("session-secret".into()),
        endpoint: "endpoint-secret".into(),
        provider: "b".into(),
        requested_model: "group/coding".into(),
        upstream_model: "m".into(),
        wire: "responses".into(),
        stream: true,
        status: 200,
        ok: true,
        input: 1,
        output: 1,
        cache_read: 0,
        cache_write: 0,
        latency_ms: 5,
        error: Some("error-secret".into()),
        group: Some("coding".into()),
        member: Some("b/m".into()),
        context: None,
        first_token_ms: None,
    };
    let feed = RoutingFeed {
        running: true,
        decisions: vec![decision.into()],
        requests: vec![record.into()],
    };
    let json = serde_json::to_string(&feed).unwrap();
    assert!(!json.contains("secret"), "{json}");
    let value: Value = serde_json::from_str(&json).unwrap();
    assert_eq!(value["decisions"][0]["attempts"][0]["status"], 429);
    assert_eq!(value["decisions"][0]["chosen"], "b/m");
    assert_eq!(value["requests"][0]["logicalRequestId"], "r1");
    assert_eq!(value["requests"][0]["agent"], "codex");
}

/// 真的走一遍每个 Agent 的发现与写入，所以在子进程里换掉主目录。
/// Windows 的主目录不看环境变量，换不掉，不能在那里跑。
#[cfg(unix)]
#[test]
fn a_port_change_moves_every_connected_agent() {
    const HOME: &str = "TL_READDRESS_TEST_HOME";
    let Some(home) = std::env::var_os(HOME).map(std::path::PathBuf::from) else {
        let home = temp_dir("readdress-home");
        std::fs::create_dir_all(&home).unwrap();
        let mut child = std::process::Command::new(std::env::current_exe().unwrap());
        for var in [
            "XDG_CONFIG_HOME",
            "CLAUDE_CONFIG_DIR",
            "GEMINI_CLI_HOME",
            "KIMI_SHARE_DIR",
            "HERMES_HOME",
            "PI_CODING_AGENT_DIR",
            "PI_CONFIG_DIR",
            "CRUSH_GLOBAL_CONFIG",
            "FLATPAK_XDG_CONFIG_HOME",
            "MINIMAX_DATA_DIR",
            "MAVIS_DATA_DIR",
            "OPENCODE_CONFIG",
        ] {
            child.env_remove(var);
        }
        let output = child
            .args([
                "--exact",
                "gateway::tests::a_port_change_moves_every_connected_agent",
            ])
            .env(HOME, &home)
            .env("HOME", &home)
            .env("CODEX_HOME", home.join("codex"))
            .output()
            .unwrap();
        let _ = std::fs::remove_dir_all(&home);
        assert!(
            output.status.success(),
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        return;
    };
    assert_eq!(dirs::home_dir().as_deref(), Some(home.as_path()));

    let h = harness("readdress");
    let codex = CodexConfig::discover(&h.dir).unwrap();
    let apply_codex = CodexApplyInput {
        model: "resp/m1".into(),
        expected_version: None,
    };
    h.gateway.codex_apply(&codex, apply_codex).unwrap();
    for agent in agents::ids() {
        let model = if agent == "claude-code" {
            "chat/m1"
        } else {
            "resp/m1"
        };
        h.gateway
            .agent_apply(AgentApplyInput {
                agent: agent.into(),
                model: model.into(),
                expected_version: None,
            })
            .unwrap_or_else(|error| panic!("{agent}: {error}"));
    }
    assert!(
        h.gateway.readdress_connected_agents().is_empty(),
        "nothing moved yet"
    );

    let free = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = free.local_addr().unwrap().port();
    assert!(h.gateway.set_port(port).is_err(), "taken port is refused");
    assert_eq!(
        h.gateway.status().base_url.as_deref(),
        Some(h.base.as_str())
    );
    drop(free);
    h.gateway.set_port(port).unwrap();

    // 还没换地址时也认得出它们接在网关上，否则暂停、退出的提醒会漏掉它们。
    // oh-my-opencode 借用 OpenCode 的供应商，自己不写地址。
    let moving = |agent: &str| agent != "oh-my-opencode";
    let state = h.gateway.codex_inspect(&codex).unwrap();
    assert!(state.points_to_gateway && state.address_outdated);
    for agent in agents::ids() {
        let state = h.gateway.agent_inspect(agent).unwrap();
        assert!(state.points_to_gateway, "{agent}");
        assert_eq!(state.address_outdated, moving(agent), "{agent}");
    }
    assert!(h.gateway.has_attached_agents());

    // 一个改不了：如实报告它，其余照常，修好后再来一次只补它。
    let claude = home.join(".claude/settings.json");
    let good = std::fs::read(&claude).unwrap();
    std::fs::write(&claude, "{ broken").unwrap();
    let moved = h.gateway.readdress_connected_agents();
    assert_eq!(
        moved.len(),
        agents::ids().filter(|id| moving(id)).count() + 1
    );
    for agent in &moved {
        assert_eq!(
            agent.error.is_some(),
            agent.agent == "claude-code",
            "{agent:?}"
        );
    }
    assert_eq!(std::fs::read(&claude).unwrap(), b"{ broken");
    std::fs::write(&claude, good).unwrap();
    let retried = h.gateway.readdress_connected_agents();
    assert_eq!(retried.len(), 1);
    assert!(retried[0].error.is_none(), "{retried:?}");

    for agent in agents::ids() {
        let state = h.gateway.agent_inspect(agent).unwrap();
        assert!(
            state.points_to_gateway && !state.address_outdated,
            "{agent}"
        );
        assert!(state.backup.unwrap().restorable_without_force, "{agent}");
    }
    let state = h.gateway.codex_inspect(&codex).unwrap();
    assert!(state.points_to_gateway && !state.address_outdated);
    assert!(state.backup.unwrap().restorable_without_force);

    // 一个恢复不了时其余也要恢复，并说清楚。
    std::fs::write(&claude, "{ broken").unwrap();
    let error = h.gateway.restore_connected_agents().unwrap_err();
    assert!(
        error.contains(&format!(
            "已恢复 {} 个，1 个没有恢复",
            agents::ids().count()
        )),
        "{error}"
    );
    assert!(
        h.gateway.has_attached_agents(),
        "unreadable counts as attached"
    );
    let _ = std::fs::remove_dir_all(&h.dir);
}
