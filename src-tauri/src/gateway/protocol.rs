//! 协议规则：客户端接口（[`Endpoint`]）与上游接口（[`WireApi`]）各自的地址、凭据头、
//! 用量字段和流事件含义，都只在这里写一份。请求与回包的格式互转在 `convert`、`anthropic`、
//! `gemini`；这里不碰网络，也不碰账本。

use reqwest::{RequestBuilder, Url};
use serde_json::Value;

use super::store::{AuthMode, ProviderRecord, WireApi};

/// 上游没指定时发送的 `anthropic-version`。
const ANTHROPIC_VERSION: &str = "2023-06-01";

/// Accepts both styles users copy from vendor docs: `https://host/anthropic`
/// (what `ANTHROPIC_BASE_URL` takes) and `https://host/v1`.
fn messages_url(base_url: &str) -> String {
    let base = base_url.trim_end_matches('/');
    if base.ends_with("/v1") {
        format!("{base}/messages")
    } else {
        format!("{base}/v1/messages")
    }
}

/// 客户端请求（以及采样到的回包）用的接口。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Endpoint {
    Responses,
    Chat,
    Messages,
    Gemini,
}

impl Endpoint {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Responses => "responses",
            Self::Chat => "chat",
            Self::Messages => "messages",
            Self::Gemini => "gemini",
        }
    }
}

/// 转发请求发往的地址。
pub(super) fn request_url(provider: &ProviderRecord) -> Result<Url, String> {
    let base = provider.base_url.trim_end_matches('/');
    parse_url(&match provider.wire {
        WireApi::Responses => format!("{base}/responses"),
        WireApi::Chat => format!("{base}/chat/completions"),
        WireApi::Anthropic => messages_url(&provider.base_url),
    })
}

/// The documented model-list endpoint next to the provider's API.
pub(super) fn models_url(provider: &ProviderRecord) -> Result<Url, String> {
    parse_url(&match provider.wire {
        WireApi::Anthropic => {
            let messages = messages_url(&provider.base_url);
            format!("{}/models", messages.trim_end_matches("/messages"))
        }
        WireApi::Chat | WireApi::Responses => {
            format!("{}/models", provider.base_url.trim_end_matches('/'))
        }
    })
}

fn parse_url(text: &str) -> Result<Url, String> {
    Url::parse(text).map_err(|_| {
        msg!(
            "供应商接口地址无效。",
            "The provider’s API address is invalid."
        )
    })
}

/// 凭据头与协议版本头。`forwarded` 是客户端带来、只有 Anthropic 上游该看到的头。
pub(super) fn authorize(
    mut request: RequestBuilder,
    provider: &ProviderRecord,
    key: &str,
    forwarded: &[(&'static str, String)],
) -> RequestBuilder {
    let with_key = provider.auth_mode == AuthMode::Key;
    if provider.wire != WireApi::Anthropic {
        return if with_key {
            request.bearer_auth(key)
        } else {
            request
        };
    }
    if with_key {
        request = request.header("x-api-key", key);
    }
    for (name, value) in forwarded {
        request = request.header(*name, value);
    }
    if !forwarded
        .iter()
        .any(|(name, _)| *name == "anthropic-version")
    {
        request = request.header("anthropic-version", ANTHROPIC_VERSION);
    }
    request
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct Usage {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
}

fn num(value: &Value, path: &[&str]) -> Option<u64> {
    let mut current = value;
    for key in path {
        current = current.get(key)?;
    }
    current.as_u64()
}

impl Usage {
    /// `usage` of a Responses API reply: input_tokens includes cached tokens.
    pub fn from_responses(usage: &Value) -> Option<Self> {
        let input = num(usage, &["input_tokens"])?;
        let output = num(usage, &["output_tokens"]).unwrap_or(0);
        let cached = num(usage, &["input_tokens_details", "cached_tokens"]).unwrap_or(0);
        Some(Self {
            input: input.saturating_sub(cached),
            output,
            cache_read: cached,
            cache_write: 0,
        })
    }

    /// `usage` of a Chat Completions reply: prompt_tokens includes cached tokens
    /// (`prompt_tokens_details.cached_tokens`, or DeepSeek's `prompt_cache_hit_tokens`).
    pub fn from_chat(usage: &Value) -> Option<Self> {
        let prompt = num(usage, &["prompt_tokens"])?;
        let output = num(usage, &["completion_tokens"]).unwrap_or(0);
        let cached = num(usage, &["prompt_tokens_details", "cached_tokens"])
            .or_else(|| num(usage, &["prompt_cache_hit_tokens"]))
            .unwrap_or(0);
        Some(Self {
            input: prompt.saturating_sub(cached),
            output,
            cache_read: cached,
            cache_write: 0,
        })
    }

    /// `usage` of an Anthropic Messages reply: `input_tokens` already excludes
    /// cache reads and writes, which are reported separately. A streamed reply
    /// splits usage across `message_start` and `message_delta`; fields present
    /// in the later event replace earlier ones.
    pub fn absorb_anthropic(previous: Option<Self>, usage: &Value) -> Option<Self> {
        let fields = [
            num(usage, &["input_tokens"]),
            num(usage, &["output_tokens"]),
            num(usage, &["cache_read_input_tokens"]),
            num(usage, &["cache_creation_input_tokens"]),
        ];
        if fields.iter().all(Option::is_none) {
            return previous;
        }
        let base = previous.unwrap_or_default();
        Some(Self {
            input: fields[0].unwrap_or(base.input),
            output: fields[1].unwrap_or(base.output),
            cache_read: fields[2].unwrap_or(base.cache_read),
            cache_write: fields[3].unwrap_or(base.cache_write),
        })
    }
}

/// Usage found in one reply or stream event, folded into what was seen before.
pub(super) fn usage_of(wire: WireApi, value: &Value, previous: Option<Usage>) -> Option<Usage> {
    match wire {
        WireApi::Responses => value
            .get("usage")
            .or_else(|| value.pointer("/response/usage"))
            .and_then(Usage::from_responses)
            .or(previous),
        WireApi::Chat => value.get("usage").and_then(Usage::from_chat).or(previous),
        WireApi::Anthropic => match value
            .get("usage")
            .or_else(|| value.pointer("/message/usage"))
        {
            Some(usage) => Usage::absorb_anthropic(previous, usage),
            None => previous,
        },
    }
}

/// 非流式回包是不是这个协议的模型结果。中转站地址填错时常见 200 加一张网页，欠费时有的回
/// 200 加一段错误 JSON，都不算。
pub(super) fn is_reply(wire: WireApi, value: &Value) -> bool {
    let body = match wire {
        WireApi::Chat => "choices",
        WireApi::Responses => "output",
        WireApi::Anthropic => "content",
    };
    value.get(body).is_some_and(Value::is_array)
}

pub(super) fn stream_terminal(wire: WireApi, data: &str) -> bool {
    if data == "[DONE]" {
        return true;
    }
    let Ok(value) = serde_json::from_str::<Value>(data) else {
        return false;
    };
    matches!(
        (wire, value.get("type").and_then(Value::as_str)),
        (
            WireApi::Responses,
            Some("response.completed" | "response.failed" | "response.incomplete")
        ) | (WireApi::Anthropic, Some("message_stop"))
    )
}

/// Protocols commonly include `error: null` on normal lifecycle events.
/// Only a non-null value signals failure; a null top-level field must not
/// mask a non-null nested Responses error.
pub(super) fn upstream_stream_error(value: &Value) -> Option<String> {
    value
        .get("error")
        .filter(|error| !error.is_null())
        .or_else(|| {
            value
                .pointer("/response/error")
                .filter(|error| !error.is_null())
        })
        .map(|error| {
            error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or(pick!(
                    "上游返回流式错误。",
                    "Upstream returned an error in the stream."
                ))
                .to_string()
        })
}

/// Whether a streamed event carries generated output: text, reasoning or a
/// tool call, as opposed to lifecycle events such as `response.created`.
pub(super) fn carries_output(wire: WireApi, event: &Value) -> bool {
    match wire {
        WireApi::Chat => event
            .get("choices")
            .and_then(Value::as_array)
            .is_some_and(|choices| {
                choices.iter().any(|choice| {
                    let Some(delta) = choice.get("delta") else {
                        return false;
                    };
                    ["content", "reasoning_content", "reasoning"]
                        .iter()
                        .any(|key| {
                            delta
                                .get(key)
                                .and_then(Value::as_str)
                                .is_some_and(|text| !text.is_empty())
                        })
                        || delta
                            .get("tool_calls")
                            .and_then(Value::as_array)
                            .is_some_and(|calls| !calls.is_empty())
                })
            }),
        WireApi::Responses => event
            .get("type")
            .and_then(Value::as_str)
            .is_some_and(|kind| kind.starts_with("response.") && kind.ends_with(".delta")),
        WireApi::Anthropic => {
            event.get("type").and_then(Value::as_str) == Some("content_block_delta")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn provider(base: &str, wire: WireApi) -> ProviderRecord {
        ProviderRecord {
            id: "p".into(),
            name: "P".into(),
            base_url: base.into(),
            wire,
            auth_mode: AuthMode::Key,
            models: vec!["m".into()],
            enabled: true,
        }
    }

    #[test]
    fn messages_url_accepts_both_base_styles() {
        assert_eq!(
            messages_url("https://api.deepseek.com/anthropic"),
            "https://api.deepseek.com/anthropic/v1/messages"
        );
        assert_eq!(
            messages_url("https://api.anthropic.com/v1/"),
            "https://api.anthropic.com/v1/messages"
        );
    }

    #[test]
    fn model_list_sits_next_to_the_api() {
        let url = |base, wire| models_url(&provider(base, wire)).unwrap().to_string();
        assert_eq!(
            url("https://api.example.com/v1/", WireApi::Chat),
            "https://api.example.com/v1/models"
        );
        assert_eq!(
            url("https://api.example.com/v1", WireApi::Responses),
            "https://api.example.com/v1/models"
        );
        assert_eq!(
            url("https://api.example.com", WireApi::Anthropic),
            "https://api.example.com/v1/models"
        );
        assert_eq!(
            url("https://relay.example.com/anthropic/v1", WireApi::Anthropic),
            "https://relay.example.com/anthropic/v1/models"
        );
        assert!(models_url(&provider("not a url", WireApi::Chat)).is_err());
    }

    #[test]
    fn requests_go_to_the_protocols_own_path() {
        let url = |base, wire| request_url(&provider(base, wire)).unwrap().to_string();
        assert_eq!(
            url("https://api.example.com/v1/", WireApi::Responses),
            "https://api.example.com/v1/responses"
        );
        assert_eq!(
            url("https://api.example.com/v1", WireApi::Chat),
            "https://api.example.com/v1/chat/completions"
        );
        assert_eq!(
            url("https://relay.example.com/anthropic", WireApi::Anthropic),
            "https://relay.example.com/anthropic/v1/messages"
        );
        assert!(request_url(&provider("not a url", WireApi::Chat)).is_err());
    }

    #[test]
    fn credentials_follow_the_protocol_and_the_auth_mode() {
        let headers = |wire, auth_mode, forwarded: &[(&'static str, String)]| {
            let provider = ProviderRecord {
                auth_mode,
                ..provider("https://api.example.com/v1", wire)
            };
            let request = reqwest::Client::new().get("https://api.example.com/v1");
            let request = authorize(request, &provider, "k", forwarded)
                .build()
                .unwrap();
            [
                "authorization",
                "x-api-key",
                "anthropic-version",
                "anthropic-beta",
            ]
            .map(|name| {
                request
                    .headers()
                    .get(name)
                    .map(|value| value.to_str().unwrap().to_string())
            })
        };
        let some = |text: &str| Some(text.to_string());
        let beta = [("anthropic-beta", "b".to_string())];
        let version = [("anthropic-version", "v".to_string())];
        for wire in [WireApi::Chat, WireApi::Responses] {
            assert_eq!(
                headers(wire, AuthMode::Key, &version),
                [some("Bearer k"), None, None, None]
            );
            assert_eq!(headers(wire, AuthMode::None, &[]), [None, None, None, None]);
        }
        let default = some(ANTHROPIC_VERSION);
        assert_eq!(
            headers(WireApi::Anthropic, AuthMode::Key, &beta),
            [None, some("k"), default.clone(), some("b")]
        );
        assert_eq!(
            headers(WireApi::Anthropic, AuthMode::None, &version),
            [None, None, some("v"), None]
        );
        assert_eq!(
            headers(WireApi::Anthropic, AuthMode::None, &[]),
            [None, None, default, None]
        );
    }

    #[test]
    fn responses_usage_is_net_of_cache() {
        let usage = Usage::from_responses(&json!({
            "input_tokens": 1200, "output_tokens": 80,
            "input_tokens_details": {"cached_tokens": 1000},
            "output_tokens_details": {"reasoning_tokens": 30}
        }))
        .unwrap();
        assert_eq!(
            usage,
            Usage {
                input: 200,
                output: 80,
                cache_read: 1000,
                cache_write: 0
            }
        );
    }

    #[test]
    fn chat_usage_reads_openai_and_deepseek_cache_fields() {
        let openai = Usage::from_chat(&json!({"prompt_tokens": 500, "completion_tokens": 20, "prompt_tokens_details": {"cached_tokens": 384}})).unwrap();
        assert_eq!((openai.input, openai.cache_read), (116, 384));
        let deepseek = Usage::from_chat(
            &json!({"prompt_tokens": 500, "completion_tokens": 20, "prompt_cache_hit_tokens": 448}),
        )
        .unwrap();
        assert_eq!((deepseek.input, deepseek.cache_read), (52, 448));
    }

    #[test]
    fn anthropic_usage_keeps_cache_out_of_input_and_merges_stream_events() {
        let start = Usage::absorb_anthropic(
            None,
            &json!({
                "input_tokens": 20, "output_tokens": 1,
                "cache_read_input_tokens": 9000, "cache_creation_input_tokens": 300
            }),
        );
        assert_eq!(
            start,
            Some(Usage {
                input: 20,
                output: 1,
                cache_read: 9000,
                cache_write: 300
            })
        );
        let done = Usage::absorb_anthropic(start, &json!({"output_tokens": 412}));
        assert_eq!(
            done,
            Some(Usage {
                input: 20,
                output: 412,
                cache_read: 9000,
                cache_write: 300
            })
        );
        assert_eq!(Usage::absorb_anthropic(done, &json!({})), done);
        assert_eq!(Usage::absorb_anthropic(None, &json!({})), None);
    }

    #[test]
    fn only_a_model_result_counts_as_a_reply() {
        for (wire, reply) in [
            (WireApi::Chat, json!({"choices": []})),
            (WireApi::Responses, json!({"output": [], "error": null})),
            (
                WireApi::Anthropic,
                json!({"type": "message", "content": []}),
            ),
        ] {
            assert!(is_reply(wire, &reply));
            for other in [
                json!({"error": {"message": "用户额度不足"}}),
                json!({"success": false, "content": "text"}),
                json!("text"),
                json!([]),
            ] {
                assert!(!is_reply(wire, &other), "{other}");
            }
        }
    }

    #[test]
    fn first_output_ignores_lifecycle_events() {
        let cases = [
            (
                WireApi::Chat,
                json!({"choices":[{"delta":{"role":"assistant","content":""}}]}),
                false,
            ),
            (
                WireApi::Chat,
                json!({"choices":[{"delta":{"content":"Hi"}}]}),
                true,
            ),
            (
                WireApi::Chat,
                json!({"choices":[{"delta":{"reasoning_content":"…"}}]}),
                true,
            ),
            (
                WireApi::Chat,
                json!({"choices":[{"delta":{"tool_calls":[{"index":0}]}}]}),
                true,
            ),
            (
                WireApi::Responses,
                json!({"type":"response.created"}),
                false,
            ),
            (
                WireApi::Responses,
                json!({"type":"response.output_text.delta","delta":"a"}),
                true,
            ),
            (WireApi::Anthropic, json!({"type":"message_start"}), false),
            (
                WireApi::Anthropic,
                json!({"type":"content_block_delta"}),
                true,
            ),
        ];
        for (wire, event, expected) in cases {
            assert_eq!(carries_output(wire, &event), expected, "{event}");
        }
    }
}
