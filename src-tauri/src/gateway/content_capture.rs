//! Bounded, attachment-free capture and sanitization of complete gateway bodies.
//!
//! Request bodies are redacted while serialized, so inline attachment payloads
//! are never copied into the sample. SSE framing and stream rendering live in
//! `content_stream`: they have different state and bounds from whole-body
//! sanitization and should not be coupled to this recursive JSON mechanism.

#[cfg(test)]
use super::content_sanitize::sanitize_argument;
use super::content_sanitize::{
    empty_or_notice, neutral_json, write_sanitized, JsonSink, NONSTREAM_INVALID, SANITIZE_OVERSIZE,
    STREAM_OVERSIZE,
};
use super::content_stream::{render_stream, StreamAccumulator};
use super::sse::{MAX_SSE_EVENT_BYTES, MAX_SSE_LINE_BYTES};
#[cfg(test)]
use serde_json::json;
use serde_json::Value;

#[derive(Clone, PartialEq, Eq)]
pub(super) struct CapturedContent {
    pub text: String,
    pub truncated: bool,
    pub failed: bool,
}

/// Returns a JSON serialization of `value` with provider-native attachments
/// reduced to media type and size. If the safe result cannot fit, no part of
/// the original body is returned.
pub(super) fn sanitize_body(value: &Value, max_bytes: usize) -> CapturedContent {
    let failed = super::content_stream::value_contains_error(value);
    let mut sink = JsonSink::new(max_bytes);
    if write_sanitized(&mut sink, value, 0).is_err() || sink.overflow {
        return CapturedContent {
            text: neutral_json(max_bytes, SANITIZE_OVERSIZE.get()),
            truncated: true,
            failed,
        };
    }
    let truncated = sink.dropped;
    CapturedContent {
        text: sink.finish(),
        truncated,
        failed,
    }
}

/// Incremental capture for either a complete JSON body or an SSE stream.
pub(super) struct ContentCapture {
    stream: bool,
    max_bytes: usize,
    raw: Vec<u8>,
    truncated: bool,
    accumulator: StreamAccumulator,
    sse_line: Vec<u8>,
    sse_data: Vec<u8>,
    discard_line: bool,
    discard_event: bool,
}

impl ContentCapture {
    pub(super) fn new(stream: bool, max_bytes: usize) -> Self {
        Self {
            stream,
            max_bytes,
            raw: Vec::new(),
            truncated: false,
            accumulator: StreamAccumulator::default(),
            sse_line: Vec::new(),
            sse_data: Vec::new(),
            discard_line: false,
            discard_event: false,
        }
    }

    pub(super) fn push(&mut self, bytes: &[u8]) {
        if self.stream {
            self.push_stream(bytes);
            return;
        }
        let available = self.max_bytes.saturating_sub(self.raw.len());
        let take = available.min(bytes.len());
        self.raw.extend_from_slice(&bytes[..take]);
        if take != bytes.len() {
            self.truncated = true;
        }
    }

    pub(super) fn finish(self) -> CapturedContent {
        if self.stream {
            self.finish_stream()
        } else {
            self.finish_nonstream()
        }
    }

    fn finish_nonstream(self) -> CapturedContent {
        if self.truncated {
            return CapturedContent {
                text: neutral_json(self.max_bytes, NONSTREAM_INVALID.get()),
                truncated: true,
                failed: false,
            };
        }
        let value = match serde_json::from_slice::<Value>(&self.raw) {
            Ok(value) => value,
            Err(_) => {
                return CapturedContent {
                    text: neutral_json(self.max_bytes, NONSTREAM_INVALID.get()),
                    truncated: true,
                    failed: false,
                };
            }
        };
        sanitize_body(&value, self.max_bytes)
    }

    fn push_stream(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            if byte == b'\n' {
                self.finish_sse_line();
            } else if !self.discard_line {
                if self.sse_line.len() < MAX_SSE_LINE_BYTES {
                    self.sse_line.push(byte);
                } else {
                    self.discard_line = true;
                    self.discard_event = true;
                    self.truncated = true;
                    self.sse_line.clear();
                    self.sse_data.clear();
                }
            }
        }
    }

    fn finish_stream(mut self) -> CapturedContent {
        if self.discard_line {
            self.truncated = true;
            self.sse_line.clear();
        } else if !self.sse_line.is_empty() {
            self.finish_sse_line();
        }
        if !self.sse_data.is_empty() {
            self.dispatch_sse_data();
        }
        self.accumulator.truncated |= self.truncated;
        self.accumulator.truncated |=
            self.accumulator.invalid_event && self.accumulator.protocol.is_some();

        let protocol = self.accumulator.protocol;
        let unavailable = protocol.is_none();
        self.accumulator.sanitize_tool_arguments(self.max_bytes);
        let (mut rendered, render_truncated) = render_stream(
            protocol,
            &self.accumulator.text,
            &self.accumulator.reasoning,
            &self.accumulator.tool_calls,
            unavailable,
            self.max_bytes,
        );
        self.accumulator.truncated |= render_truncated;
        if rendered.is_none() {
            self.accumulator.truncated = true;
            rendered = render_stream(protocol, "", "", &[], unavailable, self.max_bytes).0;
        }
        CapturedContent {
            text: rendered
                .unwrap_or_else(|| empty_or_notice(self.max_bytes, STREAM_OVERSIZE.get())),
            truncated: self.accumulator.truncated,
            failed: self.accumulator.failed,
        }
    }

    fn finish_sse_line(&mut self) {
        let mut line = std::mem::take(&mut self.sse_line);
        if line.last() == Some(&b'\r') {
            line.pop();
        }
        if self.discard_line {
            self.discard_line = false;
            return;
        }
        if line.is_empty() {
            self.dispatch_sse_data();
            return;
        }
        if self.discard_event || line.starts_with(b":") {
            return;
        }
        let Some(mut value) = line.strip_prefix(b"data:") else {
            return;
        };
        if value.first() == Some(&b' ') {
            value = &value[1..];
        }
        let separator = usize::from(!self.sse_data.is_empty());
        let required = separator.saturating_add(value.len());
        if required > MAX_SSE_EVENT_BYTES.saturating_sub(self.sse_data.len()) {
            self.discard_event = true;
            self.truncated = true;
            self.sse_data.clear();
            return;
        }
        if separator == 1 {
            self.sse_data.push(b'\n');
        }
        self.sse_data.extend_from_slice(value);
    }

    fn dispatch_sse_data(&mut self) {
        self.discard_event = false;
        let data = std::mem::take(&mut self.sse_data);
        if !data.is_empty() {
            self.accumulator.handle_event(&data, self.max_bytes);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn json_output(captured: &CapturedContent) -> Value {
        serde_json::from_str(&captured.text)
            .unwrap_or_else(|error| panic!("capture is not JSON: {error}"))
    }

    fn feed(capture: &mut ContentCapture, chunks: &[&[u8]]) {
        for chunk in chunks {
            capture.push(chunk);
        }
    }

    #[test]
    fn request_sanitization_strips_standard_attachments() {
        let body = json!({
            "messages": [
                {"role": "system", "content": "keep system"},
                {"role": "user", "content": [
                    {"type": "image_url", "image_url": {
                        "url": "data:image/png;base64,AAAA", "detail": "high"
                    }}
                ]}
            ],
            "input": [
                {"type": "input_image", "image_url": "data:image/jpeg;base64,AAAA", "file_id": "file-secret"}
            ],
            "content": [
                {"type": "image", "source": {
                    "type": "base64", "media_type": "image/webp", "data": "AAAA"
                }},
                {"type": "document", "source": {
                    "type": "url", "url": "https://private.example/report.pdf"
                }, "title": "secret.pdf"}
            ],
            "parts": [
                {"inlineData": {"mimeType": "image/gif", "data": "AAAA"}},
                {"fileData": {"mimeType": "application/pdf", "fileUri": "gs://private/report.pdf"}}
            ],
            "tools": [{"type": "function", "name": "lookup", "parameters": {"type": "object"}}],
            "tool_result": {"role": "tool", "content": "tool output stays"}
        });
        let captured = sanitize_body(&body, 32 * 1024);
        assert!(!captured.truncated);
        let text = &captured.text;
        for secret in [
            "base64,AAAA",
            "file-secret",
            "private.example",
            "gs://private",
            "secret.pdf",
        ] {
            assert!(!text.contains(secret), "leaked {secret}: {text}");
        }
        assert!(text.contains("image/png"));
        assert!(text.contains("image/jpeg"));
        assert!(text.contains("image/webp"));
        assert!(text.contains("image/gif"));
        assert!(text.contains("application/pdf"));
        assert!(text.contains("keep system"));
        assert!(text.contains("tool output stays"));
        assert!(text.contains("\"name\":\"lookup\""));
        let output = json_output(&captured);
        assert_eq!(output["messages"][1]["content"][0]["type"], "attachment");
        assert_eq!(output["messages"][1]["content"][0]["size_bytes"], 3);
    }

    #[test]
    fn nested_file_metadata_is_removed_from_requests_and_tool_results() {
        let file = json!({
            "type": "file",
            "file": {
                "file_id": "fixture-private-file-id",
                "filename": "fixture-private-file.pdf"
            }
        });
        let body = json!({
            "messages": [
                {"role": "user", "content": [file.clone()]},
                {"role": "tool", "content": [file]}
            ],
            "text": "keep ordinary text"
        });
        let captured = sanitize_body(&body, 4096);
        assert!(!captured.truncated);
        assert!(!captured.text.contains("fixture-private-file-id"));
        assert!(!captured.text.contains("fixture-private-file.pdf"));
        let output = json_output(&captured);
        let marker = json!({
            "type": "attachment",
            "media_type": "application/octet-stream",
            "size_bytes": null
        });
        assert_eq!(output["messages"][0]["content"][0], marker);
        assert_eq!(output["messages"][1]["content"][0], marker);
        assert_eq!(output["text"], "keep ordinary text");
    }

    #[test]
    fn nested_file_metadata_is_removed_from_tool_arguments() {
        let arguments = json!({
            "result": [{
                "type": "file",
                "file": {
                    "file_id": "fixture-private-tool-file-id",
                    "filename": "fixture-private-tool-file.pdf"
                }
            }],
            "query": "keep ordinary arguments"
        });
        let (sanitized, truncated) = sanitize_argument(&arguments.to_string(), 4096).unwrap();
        assert!(!truncated);
        assert!(!sanitized.contains("fixture-private-tool-file-id"));
        assert!(!sanitized.contains("fixture-private-tool-file.pdf"));
        let output: Value = serde_json::from_str(&sanitized).unwrap();
        assert_eq!(output["result"][0]["type"], "attachment");
        assert_eq!(output["result"][0]["size_bytes"], Value::Null);
        assert_eq!(output["query"], "keep ordinary arguments");
    }

    #[test]
    fn nested_file_marker_keeps_only_safe_type_and_size() {
        let body = json!([
            {"type": "file", "file": {
                "filename": "fixture-private.pdf", "media_type": "application/pdf", "size_bytes": 42
            }},
            {"type": "file", "file": {
                "file_data": "data:application/pdf;base64,YWJj", "mimeType": "application/pdf"
            }},
            {"type": "file", "mime_type": "text/plain", "size": 7, "file": {
                "file_id": "fixture-private-id"
            }}
        ]);
        let captured = sanitize_body(&body, 4096);
        assert!(!captured.truncated);
        assert_eq!(
            json_output(&captured),
            json!([
                {"type": "attachment", "media_type": "application/pdf", "size_bytes": 42},
                {"type": "attachment", "media_type": "application/pdf", "size_bytes": 3},
                {"type": "attachment", "media_type": "text/plain", "size_bytes": 7}
            ])
        );
    }

    #[test]
    fn nested_file_marker_handles_malformed_payload_without_swallowing_ordinary_fields() {
        for file in [
            Value::Null,
            json!("fixture-private-file"),
            json!([{"filename": "fixture-private-file"}]),
        ] {
            let captured = sanitize_body(&json!({"type": "file", "file": file}), 4096);
            assert_eq!(
                json_output(&captured),
                json!({
                    "type": "attachment",
                    "media_type": "application/octet-stream",
                    "size_bytes": null
                })
            );
        }
        let ordinary = json!({"type": "record", "file": {"status": "ready"}, "count": 3});
        assert_eq!(json_output(&sanitize_body(&ordinary, 4096)), ordinary);
    }

    #[test]
    fn document_text_source_is_reduced_to_attachment_marker() {
        let body = json!({
            "messages": [
                {"role": "user", "content": [
                    {"type": "document", "source": {
                        "type": "text", "media_type": "text/plain", "data": "文档SECRET"
                    }, "title": "secret.txt"},
                    {"type": "document", "source": {
                        "type": "text", "media_type": "text/plain", "data": "文档SECRET2",
                        "size": 42
                    }, "title": "secret2.txt"},
                    {"type": "document", "source": "SOURCE-SECRET"},
                    {"type": "text", "text": "keep plain text"}
                ]}
            ],
            "content": [
                {"type": "document", "source": {
                    "type": "content", "content": [
                        {"type": "text", "text": "CONTENT-SECRET"}
                    ]
                }, "title": "secret.md", "citations": {"cited_text": "CITED-SECRET"}}
            ]
        });
        let captured = sanitize_body(&body, 32 * 1024);
        assert!(!captured.truncated);
        let text = &captured.text;
        for secret in [
            "文档SECRET",
            "文档SECRET2",
            "CONTENT-SECRET",
            "CITED-SECRET",
            "SOURCE-SECRET",
            "secret.txt",
            "secret.md",
            "secret2.txt",
        ] {
            assert!(
                !text.contains(secret),
                "attachment content leaked into sample"
            );
        }
        let output = json_output(&captured);
        let marker = &output["messages"][0]["content"][0];
        assert_eq!(marker["type"], "attachment");
        assert_eq!(marker["media_type"], "text/plain");
        assert_eq!(marker["size_bytes"], 12);
        let sized_marker = &output["messages"][0]["content"][1];
        assert_eq!(sized_marker["type"], "attachment");
        assert_eq!(sized_marker["size_bytes"], 42);
        let non_object_marker = &output["messages"][0]["content"][2];
        assert_eq!(non_object_marker["type"], "attachment");
        assert_eq!(non_object_marker["size_bytes"], Value::Null);
        assert_eq!(output["messages"][0]["content"][3]["type"], "text");
        assert_eq!(
            output["messages"][0]["content"][3]["text"],
            "keep plain text"
        );
        let content_marker = &output["content"][0];
        assert_eq!(content_marker["type"], "attachment");
        assert_eq!(content_marker["media_type"], "application/octet-stream");
        assert_eq!(content_marker["size_bytes"], Value::Null);
    }

    #[test]
    fn nonstream_rejects_invalid_and_truncated_json() {
        let mut invalid = ContentCapture::new(false, 4096);
        invalid.push(br#"{"messages":[{"content":"secret"}"#);
        let invalid = invalid.finish();
        assert!(invalid.truncated);
        assert!(!invalid.text.contains("secret"));

        let mut oversized = ContentCapture::new(false, 8);
        oversized.push(br#"{"messages":"secret"}"#);
        let oversized = oversized.finish();
        assert!(oversized.truncated);
        assert!(!oversized.text.contains("secret"));
        assert!(oversized.text.len() <= 8);
        assert!(serde_json::from_str::<Value>(&oversized.text).is_ok());
    }

    #[test]
    fn encoded_tool_arguments_lose_attachments_in_requests_and_replies() {
        let encoded = json!({
            "image": {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
            "query": "keep ordinary arguments"
        })
        .to_string();
        let request = json!({
            "messages": [{
                "role": "assistant",
                "tool_calls": [{
                    "id": "call_1",
                    "type": "function",
                    "function": {"name": "lookup", "arguments": encoded}
                }]
            }],
            "input": [{
                "type": "function_call",
                "call_id": "call_2",
                "name": "lookup",
                "arguments": encoded
            }]
        });
        let captured = sanitize_body(&request, 32 * 1024);
        assert!(!captured.truncated);
        assert!(!captured.text.contains("AAAA"));
        let output = json_output(&captured);
        for arguments in [
            &output["messages"][0]["tool_calls"][0]["function"]["arguments"],
            &output["input"][0]["arguments"],
        ] {
            let arguments: Value = serde_json::from_str(arguments.as_str().unwrap()).unwrap();
            assert_eq!(arguments["image"]["type"], "attachment");
            assert_eq!(arguments["image"]["media_type"], "image/png");
            assert_eq!(arguments["query"], "keep ordinary arguments");
        }

        let reply = json!({
            "choices": [{"message": {"tool_calls": [{
                "function": {"name": "lookup", "arguments": encoded}
            }]}}]
        });
        let mut capture = ContentCapture::new(false, 32 * 1024);
        capture.push(reply.to_string().as_bytes());
        let captured = capture.finish();
        assert!(!captured.text.contains("AAAA"));
        assert!(captured.text.contains("keep ordinary arguments"));
    }

    #[test]
    fn unparsable_encoded_arguments_are_not_kept() {
        let request = json!({
            "messages": [{"tool_calls": [{"function": {
                "name": "lookup",
                "arguments": "{\"image\":\"data:image/png;base64,AAAA\""
            }}]}],
            "note": {"arguments": "plain text without a name stays"}
        });
        let captured = sanitize_body(&request, 32 * 1024);
        assert!(captured.truncated);
        assert!(!captured.text.contains("AAAA"));
        let output = json_output(&captured);
        assert_eq!(
            output["messages"][0]["tool_calls"][0]["function"]["arguments"],
            ""
        );
        assert_eq!(
            output["note"]["arguments"],
            "plain text without a name stays"
        );
    }

    #[test]
    fn chat_stream_joins_split_function_names() {
        let mut capture = ContentCapture::new(true, 4096);
        feed(
            &mut capture,
            &[
                b"data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"function\":{\"name\":\"get_\",\"arguments\":\"\"}}]}}]}\n\n",
                b"data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"name\":\"weather\",\"arguments\":\"{}\"}}]}}]}\n\n",
                b"data: [DONE]\n\n",
            ],
        );
        let output = json_output(&capture.finish());
        assert_eq!(output["tool_calls"][0]["name"], "get_weather");
    }

    #[test]
    fn chat_stream_merges_split_utf8_crlf_multiline_and_tools() {
        let event =
            json!({"choices":[{"index":0,"delta":{"content":"你","reasoning_content":"想"}}]});
        let first = serde_json::to_string_pretty(&event)
            .unwrap()
            .lines()
            .map(|line| format!("data: {line}\r\n"))
            .collect::<String>()
            + "\r\n";
        let mut bytes = first.into_bytes();
        // Force the first Chinese character to span push boundaries.
        let split = bytes
            .windows(3)
            .position(|window| window == "你".as_bytes())
            .unwrap()
            + 1;
        let second = "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"好\",\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"function\":{\"name\":\"lookup\",\"arguments\":\"{\\\"q\\\":\"}}]}}]}\r\n\r\n".as_bytes();
        let third = b"data: {\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"1}\"}}]}}]}\r\n\r\n";
        let tail = bytes.split_off(split);
        let mut capture = ContentCapture::new(true, 4096);
        feed(
            &mut capture,
            &[&bytes, &tail, second, third, b"data: [DONE]\r\n\r\n"],
        );
        let captured = capture.finish();
        assert!(!captured.truncated);
        let output = json_output(&captured);
        assert_eq!(output["protocol"], "chat");
        assert_eq!(output["text"], "你好");
        assert_eq!(output["reasoning"], "想");
        assert_eq!(output["tool_calls"][0]["id"], "call_1");
        assert_eq!(output["tool_calls"][0]["name"], "lookup");
        assert_eq!(output["tool_calls"][0]["arguments"], "{\"q\":1}");
    }

    #[test]
    fn responses_stream_does_not_duplicate_completed_content() {
        let mut capture = ContentCapture::new(true, 16 * 1024);
        feed(
            &mut capture,
            &[
                b"event: response.output_item.added\n",
                b"data: {\"type\":\"response.output_item.added\",\"output_index\":1,\"item\":{\"type\":\"function_call\",\"id\":\"item_1\",\"call_id\":\"call_1\",\"name\":\"lookup\",\"arguments\":\"\"}}\n\n",
                b"data: {\"type\":\"response.output_text.delta\",\"delta\":\"Hello\"}\n\n",
                b"data: {\"type\":\"response.function_call_arguments.delta\",\"output_index\":1,\"delta\":\"{\\\"q\\\":\"}\n\n",
                b"data: {\"type\":\"response.function_call_arguments.delta\",\"output_index\":1,\"delta\":\"1}\"}\n\n",
                b"data: {\"type\":\"response.function_call_arguments.done\",\"output_index\":1,\"arguments\":\"{\\\"q\\\":1}\"}\n\n",
                b"data: {\"type\":\"response.completed\",\"response\":{\"output\":[{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\"Hello\"}]},{\"type\":\"function_call\",\"id\":\"item_1\",\"call_id\":\"call_1\",\"name\":\"lookup\",\"arguments\":\"{\\\"q\\\":1}\"}]}}\n\n",
            ],
        );
        let captured = capture.finish();
        let output = json_output(&captured);
        assert_eq!(output["protocol"], "responses");
        assert_eq!(output["text"], "Hello");
        assert_eq!(output["tool_calls"][0]["call_id"], "call_1");
        assert_eq!(output["tool_calls"][0]["arguments"], "{\"q\":1}");
        assert_eq!(output["text"].as_str().unwrap().matches("Hello").count(), 1);
    }

    #[test]
    fn tool_arguments_are_sanitized_recursively() {
        let arguments = json!({"image":{"image_url":"data:image/png;base64,AAAA"}}).to_string();
        let cases = [
            (
                json!({"choices":[{"delta":{"tool_calls":[{"index":0,"function":{
                    "name":"f","arguments":arguments
                }}]}}]}),
                "/image/type",
            ),
            (
                json!({"type":"response.output_item.done","output_index":0,"item":{
                    "type":"function_call","id":"t","name":"f","arguments":arguments
                }}),
                "/image/type",
            ),
            (
                json!({"type":"content_block_start","index":0,"content_block":{
                    "type":"tool_use","id":"t","name":"g","input":{
                        "source":{"type":"base64","media_type":"image/jpeg","data":"BBBB"}
                    }
                }}),
                "/type",
            ),
            (
                json!({"candidates":[{"content":{"parts":[{"functionCall":{
                    "name":"h","args":{"inlineData":{"mimeType":"image/gif","data":"CCCC"}}
                }}]}}]}),
                "/type",
            ),
        ];
        for (event, marker) in cases {
            let mut capture = ContentCapture::new(true, 8192);
            capture.push(format!("data: {event}\n\n").as_bytes());
            let captured = capture.finish();
            for payload in ["AAAA", "BBBB", "CCCC"] {
                assert!(!captured.text.contains(payload));
            }
            let output = json_output(&captured);
            assert_eq!(output["tool_calls"].as_array().unwrap().len(), 1);
            let arguments: Value =
                serde_json::from_str(output["tool_calls"][0]["arguments"].as_str().unwrap())
                    .unwrap();
            assert_eq!(arguments.pointer(marker), Some(&json!("attachment")));
        }
    }

    #[test]
    fn incomplete_tool_arguments_never_reveal_attachment_fragments() {
        let mut capture = ContentCapture::new(true, 4096);
        let event = json!({"choices":[{"delta":{"tool_calls":[{"index":0,"function":{
            "name":"f","arguments":"{\"image_url\":\"data:image/png;base64,attachment-fragment"
        }}]}}]});
        capture.push(format!("data: {event}\n\n").as_bytes());
        let captured = capture.finish();
        assert!(captured.truncated);
        assert!(!captured.text.contains("attachment-fragment"));
        assert_eq!(json_output(&captured)["tool_calls"][0]["arguments"], "");
    }

    #[test]
    fn messages_stream_merges_blocks_and_keeps_late_error_after_capacity() {
        let mut capture = ContentCapture::new(true, 180);
        let long_text = "你好，世界你好，世界你好，世界你好，世界你好，世界你好，世界你好，世界";
        let long_event = format!(
            "data: {{\"type\":\"content_block_delta\",\"index\":0,\"delta\":{{\"type\":\"text_delta\",\"text\":\"{long_text}\"}}}}\r\n\r\n"
        );
        feed(
            &mut capture,
            &[
                b"event: content_block_start\r\n",
                b"data: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\r\n\r\n",
                long_event.as_bytes(),
                b"data: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_1\",\"name\":\"lookup\",\"input\":{}}}\r\n\r\n",
                b"data: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"reason\"}}\r\n\r\n",
                b"data: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"q\\\":1}\"}}\r\n\r\n",
                b"event: error\r\n",
                b"data: {\"type\":\"error\",\"error\":{\"message\":\"do not retain this\"}}\r\n\r\n",
            ],
        );
        let captured = capture.finish();
        assert!(captured.failed);
        assert!(captured.truncated);
        let output = json_output(&captured);
        assert_eq!(output["protocol"], "messages");
        assert!(output["text"].as_str().unwrap().starts_with("你好"));
        assert_eq!(output["tool_calls"][0]["id"], "toolu_1");
        assert!(!captured.text.contains("do not retain this"));
        assert!(captured.text.len() <= 180);
        assert!(captured.text.is_char_boundary(captured.text.len()));
    }

    #[test]
    fn gemini_stream_merges_parts_and_function_calls() {
        let mut capture = ContentCapture::new(true, 4096);
        feed(
            &mut capture,
            &[
                b"data: {\"candidates\":[{\"index\":0,\"content\":{\"parts\":[{\"text\":\"Hello\"}]}}]}\r\n\r\n",
                b"data: {\"candidates\":[{\"index\":0,\"content\":{\"parts\":[{\"text\":\" world\"},{\"thought\":true,\"text\":\"think\"}]}}]}\r\n\r\n",
                b"data: {\"candidates\":[{\"index\":0,\"content\":{\"parts\":[{\"functionCall\":{\"id\":\"fc_1\",\"name\":\"lookup\",\"args\":{\"q\":\"x\"}}}]},\"finishReason\":\"STOP\"}]}\r\n\r\n",
            ],
        );
        let captured = capture.finish();
        let output = json_output(&captured);
        assert_eq!(output["protocol"], "gemini");
        assert_eq!(output["text"], "Hello world");
        assert_eq!(output["reasoning"], "think");
        assert_eq!(output["tool_calls"][0]["id"], "fc_1");
        assert_eq!(output["tool_calls"][0]["name"], "lookup");
        assert_eq!(output["tool_calls"][0]["arguments"], "{\"q\":\"x\"}");
    }

    #[test]
    fn gemini_keeps_repeated_and_prefix_matching_text_deltas() {
        let mut capture = ContentCapture::new(true, 4096);
        for text in ["a", "a", "aab"] {
            let event = json!({"candidates":[{"content":{"parts":[{"text":text}]}}]});
            capture.push(format!("data: {event}\n\n").as_bytes());
        }
        assert_eq!(json_output(&capture.finish())["text"], "aaaab");
    }

    #[test]
    fn unknown_stream_shape_is_not_returned_as_raw_sse() {
        let mut capture = ContentCapture::new(true, 4096);
        capture.push(b"data: {\"opaque\":\"raw-event-secret\"}\n\n");
        let captured = capture.finish();
        let output = json_output(&captured);
        assert_eq!(output["protocol"], "unknown");
        assert_eq!(output["unavailable"], true);
        assert!(!captured.text.contains("raw-event-secret"));
    }

    #[test]
    fn capacity_keeps_valid_utf8_and_json() {
        let mut capture = ContentCapture::new(true, 48);
        capture.push(
            "data: {\"choices\":[{\"delta\":{\"content\":\"你好世界你好世界你好世界\"}}]}\n\n"
                .as_bytes(),
        );
        let captured = capture.finish();
        assert!(captured.truncated);
        assert!(captured.text.len() <= 48);
        assert!(std::str::from_utf8(captured.text.as_bytes()).is_ok());
        assert!(serde_json::from_str::<Value>(&captured.text).is_ok());
    }

    #[test]
    fn tiny_capacity_always_returns_valid_bounded_output() {
        for limit in [0, 1, 2, 12, 40] {
            let mut capture = ContentCapture::new(true, limit);
            capture.push(b"data: {\"unknown\":\"secret\"}\n\n");
            let captured = capture.finish();
            assert!(captured.text.len() <= limit);
            if limit < 2 {
                assert!(captured.text.is_empty());
            } else {
                assert!(serde_json::from_str::<Value>(&captured.text).is_ok());
            }
        }
        let captured = sanitize_body(&json!({"value": "secret"}), 2);
        assert_eq!(captured.text, "{}");
        assert!(captured.text.len() <= 2);
    }
}
