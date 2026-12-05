//! Bounded SSE parsing and incremental rendering for gateway reply streams.
//!
//! This mechanism owns event framing and protocol-specific accumulation; body
//! capture owns recursive JSON sanitization. Keeping them separate makes stream
//! state and whole-body privacy handling independently understandable.

use super::content_sanitize::sanitize_argument;
use serde_json::{json, Map, Value};

/// 上游 SSE 的资源边界：单行不超过 1MiB、单事件不超过 2MiB。
///
/// 这是**网关对上游的统一口径**，不是某个解析器自己的决定（ADR-ARCH-500）：
/// `ledger::SseLines`（转发主路径，超限返回 Err）与 `content_capture`（内容采样旁路，
/// 超限丢弃该行/事件并标记 truncated）用同一组上限，但失败策略有意不同。
/// 上限若各写一份，漂开时两条路径会对同一个上游给出不同结论。
pub(crate) const MAX_SSE_LINE_BYTES: usize = 1024 * 1024;
pub(crate) const MAX_SSE_EVENT_BYTES: usize = 2 * 1024 * 1024;
const MAX_TOOL_CALLS: usize = 128;
const MAX_IDENTIFIER_BYTES: usize = 256;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Protocol {
    Chat,
    Responses,
    Messages,
    Gemini,
}

impl Protocol {
    fn as_str(self) -> &'static str {
        match self {
            Self::Chat => "chat",
            Self::Responses => "responses",
            Self::Messages => "messages",
            Self::Gemini => "gemini",
        }
    }
}

#[derive(Clone, Default)]
pub(super) struct ToolCall {
    key: String,
    id: Option<String>,
    call_id: Option<String>,
    name: Option<String>,
    arguments: String,
    index: Option<u64>,
    arguments_from_delta: bool,
}

#[derive(Default)]
pub(super) struct StreamAccumulator {
    pub(super) protocol: Option<Protocol>,
    pub(super) text: String,
    pub(super) reasoning: String,
    pub(super) tool_calls: Vec<ToolCall>,
    stored_bytes: usize,
    pub(super) truncated: bool,
    pub(super) failed: bool,
    pub(super) invalid_event: bool,
}

impl StreamAccumulator {
    fn remaining(&self, max_bytes: usize) -> usize {
        max_bytes.saturating_sub(self.stored_bytes)
    }

    fn append_text(&mut self, field: TextField, value: &str, max_bytes: usize) {
        if value.is_empty() {
            return;
        }
        let prefix = utf8_prefix(value, self.remaining(max_bytes));
        match field {
            TextField::Text => self.text.push_str(prefix),
            TextField::Reasoning => self.reasoning.push_str(prefix),
        }
        self.stored_bytes = self.stored_bytes.saturating_add(prefix.len());
        if prefix.len() != value.len() {
            self.truncated = true;
        }
    }

    fn append_arguments(&mut self, call: usize, value: &str, max_bytes: usize) {
        if value.is_empty() {
            return;
        }
        if !self.tool_calls[call].arguments_from_delta {
            self.stored_bytes = self
                .stored_bytes
                .saturating_sub(self.tool_calls[call].arguments.len());
            self.tool_calls[call].arguments.clear();
            self.tool_calls[call].arguments_from_delta = true;
        }
        let prefix = utf8_prefix(value, self.remaining(max_bytes));
        self.tool_calls[call].arguments.push_str(prefix);
        self.stored_bytes = self.stored_bytes.saturating_add(prefix.len());
        if prefix.len() != value.len() {
            self.truncated = true;
        }
    }

    fn replace_arguments(&mut self, call: usize, value: &str, max_bytes: usize) {
        if self.tool_calls[call].arguments_from_delta || value.is_empty() {
            return;
        }
        let available = self
            .remaining(max_bytes)
            .saturating_add(self.tool_calls[call].arguments.len());
        let prefix = utf8_prefix(value, available);
        self.stored_bytes = self
            .stored_bytes
            .saturating_sub(self.tool_calls[call].arguments.len())
            .saturating_add(prefix.len());
        self.tool_calls[call].arguments.clear();
        self.tool_calls[call].arguments.push_str(prefix);
        if prefix.len() != value.len() {
            self.truncated = true;
        }
    }

    fn set_identifier(
        &mut self,
        call: usize,
        field: IdentifierField,
        value: &str,
        max_bytes: usize,
    ) {
        if value.is_empty() {
            return;
        }
        let target = match field {
            IdentifierField::Id => &self.tool_calls[call].id,
            IdentifierField::CallId => &self.tool_calls[call].call_id,
            IdentifierField::Name => &self.tool_calls[call].name,
        };
        if target.as_deref() == Some(value) {
            return;
        }
        let old_len = target.as_ref().map_or(0, String::len);
        let available = self
            .remaining(max_bytes)
            .saturating_add(old_len)
            .min(MAX_IDENTIFIER_BYTES);
        let prefix = utf8_prefix(value, available);
        if prefix.is_empty() {
            self.truncated = true;
            return;
        }
        self.stored_bytes = self
            .stored_bytes
            .saturating_sub(old_len)
            .saturating_add(prefix.len());
        let target = match field {
            IdentifierField::Id => &mut self.tool_calls[call].id,
            IdentifierField::CallId => &mut self.tool_calls[call].call_id,
            IdentifierField::Name => &mut self.tool_calls[call].name,
        };
        *target = Some(prefix.to_string());
        if prefix.len() != value.len() {
            self.truncated = true;
        }
    }

    /// Chat streams may split a function name across deltas; clients join
    /// the fragments, so the sample does too.
    fn append_name(&mut self, call: usize, value: &str, max_bytes: usize) {
        if value.is_empty() {
            return;
        }
        let current = self.tool_calls[call].name.as_ref().map_or(0, String::len);
        let available = self
            .remaining(max_bytes)
            .min(MAX_IDENTIFIER_BYTES.saturating_sub(current));
        let prefix = utf8_prefix(value, available);
        if prefix.len() != value.len() {
            self.truncated = true;
        }
        if prefix.is_empty() {
            return;
        }
        self.stored_bytes = self.stored_bytes.saturating_add(prefix.len());
        self.tool_calls[call]
            .name
            .get_or_insert_with(String::new)
            .push_str(prefix);
    }

    fn tool_call(&mut self, key: String, index: Option<u64>, _max_bytes: usize) -> Option<usize> {
        if let Some(position) = self.tool_calls.iter().position(|call| call.key == key) {
            if index.is_some() {
                self.tool_calls[position].index = index;
            }
            return Some(position);
        }
        if self.tool_calls.len() >= MAX_TOOL_CALLS {
            self.truncated = true;
            return None;
        }
        self.tool_calls.push(ToolCall {
            key,
            index,
            ..ToolCall::default()
        });
        Some(self.tool_calls.len() - 1)
    }

    pub(super) fn sanitize_tool_arguments(&mut self, max_bytes: usize) {
        let mut remaining = self.remaining(max_bytes);
        for call in &mut self.tool_calls {
            if call.arguments.is_empty() {
                continue;
            }
            let old_len = call.arguments.len();
            let available = remaining.saturating_add(old_len);
            let sanitized = sanitize_argument(&call.arguments, available);
            self.stored_bytes = self.stored_bytes.saturating_sub(old_len);
            match sanitized {
                Some((arguments, truncated)) => {
                    self.stored_bytes = self.stored_bytes.saturating_add(arguments.len());
                    self.truncated |= truncated;
                    call.arguments = arguments;
                }
                None => {
                    self.truncated = true;
                    call.arguments.clear();
                }
            }
            remaining = max_bytes.saturating_sub(self.stored_bytes);
        }
    }

    pub(super) fn handle_event(&mut self, data: &[u8], max_bytes: usize) {
        let data = trim_ascii(data);
        if data.is_empty() || data == b"[DONE]" {
            return;
        }
        let value = match serde_json::from_slice::<Value>(data) {
            Ok(value) => value,
            Err(_) => {
                self.invalid_event = true;
                return;
            }
        };
        if value_contains_error(&value) {
            self.failed = true;
        }
        let protocol = self.protocol.or_else(|| detect_protocol(&value));
        if let Some(protocol) = protocol {
            self.protocol = Some(protocol);
        }
        match protocol {
            Some(Protocol::Chat) => self.handle_chat(&value, max_bytes),
            Some(Protocol::Responses) => self.handle_responses(&value, max_bytes),
            Some(Protocol::Messages) => self.handle_messages(&value, max_bytes),
            Some(Protocol::Gemini) => self.handle_gemini(&value, max_bytes),
            None => {}
        }
    }

    fn handle_chat(&mut self, value: &Value, max_bytes: usize) {
        let Some(choices) = value.get("choices").and_then(Value::as_array) else {
            return;
        };
        for (choice_position, choice) in choices.iter().enumerate() {
            let choice_index = choice
                .get("index")
                .and_then(Value::as_u64)
                .unwrap_or(choice_position as u64);
            if let Some(delta) = choice.get("delta").and_then(Value::as_object) {
                if let Some(text) = delta.get("content").and_then(Value::as_str) {
                    self.append_text(TextField::Text, text, max_bytes);
                }
                for key in ["reasoning_content", "reasoning"] {
                    if let Some(text) = delta.get(key).and_then(Value::as_str) {
                        self.append_text(TextField::Reasoning, text, max_bytes);
                    }
                }
                if let Some(calls) = delta.get("tool_calls").and_then(Value::as_array) {
                    for (position, call) in calls.iter().enumerate() {
                        let tool_index = call
                            .get("index")
                            .and_then(Value::as_u64)
                            .unwrap_or(position as u64);
                        let key = format!("chat:{choice_index}:{tool_index}");
                        let Some(call_position) = self.tool_call(key, Some(tool_index), max_bytes)
                        else {
                            continue;
                        };
                        if let Some(id) = call.get("id").and_then(Value::as_str) {
                            self.set_identifier(call_position, IdentifierField::Id, id, max_bytes);
                        }
                        if let Some(function) = call.get("function") {
                            if let Some(name) = function.get("name").and_then(Value::as_str) {
                                self.append_name(call_position, name, max_bytes);
                            }
                            if let Some(arguments) =
                                function.get("arguments").and_then(Value::as_str)
                            {
                                self.append_arguments(call_position, arguments, max_bytes);
                            }
                        }
                    }
                }
            }

            // Some compatible providers put one full message in the final
            // chunk. It is only a fallback for streams that sent no deltas.
            if let Some(message) = choice.get("message").and_then(Value::as_object) {
                if self.text.is_empty() {
                    if let Some(text) = message.get("content").and_then(Value::as_str) {
                        self.append_text(TextField::Text, text, max_bytes);
                    }
                }
                if self.reasoning.is_empty() {
                    for key in ["reasoning_content", "reasoning"] {
                        if let Some(text) = message.get(key).and_then(Value::as_str) {
                            self.append_text(TextField::Reasoning, text, max_bytes);
                        }
                    }
                }
                if let Some(calls) = message.get("tool_calls").and_then(Value::as_array) {
                    for (position, call) in calls.iter().enumerate() {
                        let tool_index = position as u64;
                        let key = format!("chat:{choice_index}:{tool_index}");
                        let Some(call_position) = self.tool_call(key, Some(tool_index), max_bytes)
                        else {
                            continue;
                        };
                        if let Some(id) = call.get("id").and_then(Value::as_str) {
                            self.set_identifier(call_position, IdentifierField::Id, id, max_bytes);
                        }
                        if let Some(function) = call.get("function") {
                            if let Some(name) = function.get("name").and_then(Value::as_str) {
                                self.set_identifier(
                                    call_position,
                                    IdentifierField::Name,
                                    name,
                                    max_bytes,
                                );
                            }
                            if let Some(arguments) =
                                function.get("arguments").and_then(Value::as_str)
                            {
                                self.replace_arguments(call_position, arguments, max_bytes);
                            }
                        }
                    }
                }
            }
        }
    }

    fn handle_responses(&mut self, value: &Value, max_bytes: usize) {
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        if let Some(delta) = value.get("delta").and_then(Value::as_str) {
            match kind {
                "response.output_text.delta" => self.append_text(TextField::Text, delta, max_bytes),
                "response.reasoning_summary_text.delta" | "response.reasoning_text.delta" => {
                    self.append_text(TextField::Reasoning, delta, max_bytes)
                }
                "response.function_call_arguments.delta" => {
                    let position = self.response_call_position(value, max_bytes);
                    if let Some(position) = position {
                        self.append_arguments(position, delta, max_bytes);
                    }
                }
                _ => {}
            }
        }

        match kind {
            "response.output_text.done" => {
                if self.text.is_empty() {
                    if let Some(text) = value.get("text").and_then(Value::as_str) {
                        self.append_text(TextField::Text, text, max_bytes);
                    }
                }
            }
            "response.reasoning_summary_text.done" | "response.reasoning_text.done" => {
                if self.reasoning.is_empty() {
                    if let Some(text) = value.get("text").and_then(Value::as_str) {
                        self.append_text(TextField::Reasoning, text, max_bytes);
                    }
                }
            }
            "response.function_call_arguments.done" => {
                let position = self.response_call_position(value, max_bytes);
                if let Some(position) = position {
                    if let Some(arguments) = value.get("arguments").and_then(Value::as_str) {
                        self.replace_arguments(position, arguments, max_bytes);
                    }
                }
            }
            "response.output_item.added" => {
                if let Some(item) = value.get("item") {
                    self.absorb_responses_item(item, value, max_bytes, false);
                }
            }
            "response.output_item.done" => {
                if let Some(item) = value.get("item") {
                    self.absorb_responses_item(item, value, max_bytes, true);
                }
            }
            "response.completed" | "response.incomplete" | "response.failed" => {
                if let Some(output) = value.pointer("/response/output").and_then(Value::as_array) {
                    for (index, item) in output.iter().enumerate() {
                        self.absorb_responses_output_item(item, index as u64, max_bytes);
                    }
                }
            }
            _ => {}
        }
    }

    fn response_call_position(&mut self, value: &Value, max_bytes: usize) -> Option<usize> {
        let output_index = value.get("output_index").and_then(Value::as_u64);
        let item_id = value.get("item_id").and_then(Value::as_str);
        let call_id = value.get("call_id").and_then(Value::as_str);
        let key = if let Some(index) = output_index {
            format!("responses:index:{index}")
        } else if let Some(id) = item_id.or(call_id) {
            format!("responses:id:{}", utf8_prefix(id, MAX_IDENTIFIER_BYTES))
        } else {
            "responses:unknown".to_string()
        };
        let position = self.tool_call(key, output_index, max_bytes)?;
        if let Some(id) = item_id {
            self.set_identifier(position, IdentifierField::Id, id, max_bytes);
        }
        if let Some(id) = call_id {
            self.set_identifier(position, IdentifierField::CallId, id, max_bytes);
        }
        Some(position)
    }

    fn absorb_responses_item(
        &mut self,
        item: &Value,
        event: &Value,
        max_bytes: usize,
        final_item: bool,
    ) {
        match item.get("type").and_then(Value::as_str) {
            Some("message") => {
                if self.text.is_empty() {
                    if let Some(content) = item.get("content").and_then(Value::as_array) {
                        for part in content {
                            if part.get("type").and_then(Value::as_str) == Some("output_text") {
                                if let Some(text) = part.get("text").and_then(Value::as_str) {
                                    self.append_text(TextField::Text, text, max_bytes);
                                }
                            }
                        }
                    }
                }
            }
            Some("function_call") => {
                let output_index = event.get("output_index").and_then(Value::as_u64);
                let key = output_index
                    .map(|index| format!("responses:index:{index}"))
                    .or_else(|| {
                        item.get("id")
                            .and_then(Value::as_str)
                            .map(|id| format!("responses:id:{}", utf8_prefix(id, 256)))
                    })
                    .unwrap_or_else(|| "responses:unknown".to_string());
                let Some(position) = self.tool_call(key, output_index, max_bytes) else {
                    return;
                };
                if let Some(id) = item.get("id").and_then(Value::as_str) {
                    self.set_identifier(position, IdentifierField::Id, id, max_bytes);
                }
                if let Some(id) = item.get("call_id").and_then(Value::as_str) {
                    self.set_identifier(position, IdentifierField::CallId, id, max_bytes);
                }
                if let Some(name) = item.get("name").and_then(Value::as_str) {
                    self.set_identifier(position, IdentifierField::Name, name, max_bytes);
                }
                if final_item {
                    if let Some(arguments) = item.get("arguments").and_then(Value::as_str) {
                        self.replace_arguments(position, arguments, max_bytes);
                    }
                }
            }
            Some("reasoning") if self.reasoning.is_empty() => {
                if let Some(summary) = item.get("summary").and_then(Value::as_array) {
                    for part in summary {
                        if let Some(text) = part.get("text").and_then(Value::as_str) {
                            self.append_text(TextField::Reasoning, text, max_bytes);
                        }
                    }
                }
            }
            _ => {}
        }
    }

    fn absorb_responses_output_item(&mut self, item: &Value, index: u64, max_bytes: usize) {
        let event = json!({"output_index": index});
        self.absorb_responses_item(item, &event, max_bytes, true);
    }

    fn handle_messages(&mut self, value: &Value, max_bytes: usize) {
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        match kind {
            "content_block_start" => {
                let block_index = value.get("index").and_then(Value::as_u64).unwrap_or(0);
                let Some(block) = value.get("content_block") else {
                    return;
                };
                match block.get("type").and_then(Value::as_str) {
                    Some("text") => {
                        if let Some(text) = block.get("text").and_then(Value::as_str) {
                            self.append_text(TextField::Text, text, max_bytes);
                        }
                    }
                    Some("thinking") => {
                        if let Some(text) = block.get("thinking").and_then(Value::as_str) {
                            self.append_text(TextField::Reasoning, text, max_bytes);
                        }
                    }
                    Some("tool_use") => {
                        let key = format!("messages:{block_index}");
                        let Some(position) = self.tool_call(key, Some(block_index), max_bytes)
                        else {
                            return;
                        };
                        if let Some(id) = block.get("id").and_then(Value::as_str) {
                            self.set_identifier(position, IdentifierField::Id, id, max_bytes);
                        }
                        if let Some(name) = block.get("name").and_then(Value::as_str) {
                            self.set_identifier(position, IdentifierField::Name, name, max_bytes);
                        }
                        if let Some(input) = block.get("input") {
                            if !input.is_null() && input != &json!({}) {
                                self.replace_arguments(position, &input.to_string(), max_bytes);
                            }
                        }
                    }
                    _ => {}
                }
            }
            "content_block_delta" => {
                let block_index = value.get("index").and_then(Value::as_u64).unwrap_or(0);
                let Some(delta) = value.get("delta").and_then(Value::as_object) else {
                    return;
                };
                match delta.get("type").and_then(Value::as_str) {
                    Some("text_delta") => {
                        if let Some(text) = delta.get("text").and_then(Value::as_str) {
                            self.append_text(TextField::Text, text, max_bytes);
                        }
                    }
                    Some("thinking_delta") => {
                        if let Some(text) = delta.get("thinking").and_then(Value::as_str) {
                            self.append_text(TextField::Reasoning, text, max_bytes);
                        }
                    }
                    Some("input_json_delta") => {
                        if let Some(partial) = delta.get("partial_json").and_then(Value::as_str) {
                            let key = format!("messages:{block_index}");
                            if let Some(position) =
                                self.tool_call(key, Some(block_index), max_bytes)
                            {
                                self.append_arguments(position, partial, max_bytes);
                            }
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }

    fn handle_gemini(&mut self, value: &Value, max_bytes: usize) {
        let Some(candidates) = value.get("candidates").and_then(Value::as_array) else {
            return;
        };
        for (candidate_position, candidate) in candidates.iter().enumerate() {
            let candidate_index = candidate
                .get("index")
                .and_then(Value::as_u64)
                .unwrap_or(candidate_position as u64);
            let Some(parts) = candidate
                .pointer("/content/parts")
                .and_then(Value::as_array)
            else {
                continue;
            };
            for (part_position, part) in parts.iter().enumerate() {
                if let Some(text) = part.get("text").and_then(Value::as_str) {
                    if part
                        .get("thought")
                        .and_then(Value::as_bool)
                        .unwrap_or(false)
                    {
                        self.append_text(TextField::Reasoning, text, max_bytes);
                    } else {
                        self.append_gemini_text(text, max_bytes);
                    }
                }
                if let Some(call) = part.get("functionCall") {
                    let name = call.get("name").and_then(Value::as_str);
                    let key = format!(
                        "gemini:{candidate_index}:{part_position}:{}",
                        utf8_prefix(name.unwrap_or(""), MAX_IDENTIFIER_BYTES)
                    );
                    let Some(position) = self.tool_call(key, Some(part_position as u64), max_bytes)
                    else {
                        continue;
                    };
                    if let Some(id) = call.get("id").and_then(Value::as_str) {
                        self.set_identifier(position, IdentifierField::Id, id, max_bytes);
                    }
                    if let Some(name) = name {
                        self.set_identifier(position, IdentifierField::Name, name, max_bytes);
                    }
                    if let Some(arguments) = call.get("args") {
                        self.replace_arguments(position, &arguments.to_string(), max_bytes);
                    }
                }
            }
        }
    }

    fn append_gemini_text(&mut self, text: &str, max_bytes: usize) {
        self.append_text(TextField::Text, text, max_bytes);
    }
}

#[derive(Clone, Copy)]
enum TextField {
    Text,
    Reasoning,
}

#[derive(Clone, Copy)]
enum IdentifierField {
    Id,
    CallId,
    Name,
}

pub(super) fn render_stream(
    protocol: Option<Protocol>,
    text: &str,
    reasoning: &str,
    calls: &[ToolCall],
    unavailable: bool,
    max_bytes: usize,
) -> (Option<String>, bool) {
    let value = stream_value(protocol, text, reasoning, calls, unavailable);
    let Ok(rendered) = serde_json::to_vec(&value) else {
        return (None, true);
    };
    if rendered.len() <= max_bytes {
        return (String::from_utf8(rendered).ok(), false);
    }
    if max_bytes == 0 {
        return (None, true);
    }
    if max_bytes < 2 {
        return (None, true);
    }
    let empty = stream_value(protocol, "", "", &[], unavailable);
    if serde_json::to_vec(&empty).map_or(true, |bytes| bytes.len() > max_bytes) {
        return (None, true);
    }

    // Keep the structure valid while using the remaining budget for the most
    // valuable field first: text, then reasoning, then tool arguments.
    let mut text = text.to_string();
    let mut reasoning = reasoning.to_string();
    let mut calls = calls.to_vec();
    for field in 0..3 {
        let high = match field {
            0 => text.len(),
            1 => reasoning.len(),
            _ => calls
                .iter()
                .map(|call| call.arguments.len())
                .max()
                .unwrap_or(0),
        };
        let mut low = 0usize;
        let mut high = high;
        while low < high {
            let middle = low + (high - low).div_ceil(2);
            let candidate = match field {
                0 => stream_value(
                    protocol,
                    utf8_prefix(&text, middle),
                    &reasoning,
                    &calls,
                    unavailable,
                ),
                1 => stream_value(
                    protocol,
                    &text,
                    utf8_prefix(&reasoning, middle),
                    &calls,
                    unavailable,
                ),
                _ => {
                    let mut candidate_calls = calls.clone();
                    for call in &mut candidate_calls {
                        call.arguments = utf8_prefix(&call.arguments, middle).to_string();
                    }
                    stream_value(protocol, &text, &reasoning, &candidate_calls, unavailable)
                }
            };
            if serde_json::to_vec(&candidate).is_ok_and(|bytes| bytes.len() <= max_bytes) {
                low = middle;
            } else {
                high = middle.saturating_sub(1);
            }
        }
        match field {
            0 => text = utf8_prefix(&text, low).to_string(),
            1 => reasoning = utf8_prefix(&reasoning, low).to_string(),
            _ => {
                for call in &mut calls {
                    call.arguments = utf8_prefix(&call.arguments, low).to_string();
                }
            }
        }
    }
    let fitted = stream_value(protocol, &text, &reasoning, &calls, unavailable);
    let Ok(bytes) = serde_json::to_vec(&fitted) else {
        return (None, true);
    };
    if bytes.len() > max_bytes {
        return (None, true);
    }
    (String::from_utf8(bytes).ok(), true)
}

fn stream_value(
    protocol: Option<Protocol>,
    text: &str,
    reasoning: &str,
    calls: &[ToolCall],
    unavailable: bool,
) -> Value {
    let mut value = Map::new();
    value.insert(
        "protocol".to_string(),
        json!(protocol.map_or("unknown", Protocol::as_str)),
    );
    value.insert("text".to_string(), json!(text));
    value.insert("reasoning".to_string(), json!(reasoning));
    value.insert(
        "tool_calls".to_string(),
        Value::Array(
            calls
                .iter()
                .map(|call| {
                    let mut item = Map::new();
                    item.insert("type".to_string(), json!("function"));
                    if let Some(index) = call.index {
                        item.insert("index".to_string(), json!(index));
                    }
                    if let Some(id) = &call.id {
                        item.insert("id".to_string(), json!(id));
                    }
                    if let Some(id) = &call.call_id {
                        item.insert("call_id".to_string(), json!(id));
                    }
                    if let Some(name) = &call.name {
                        item.insert("name".to_string(), json!(name));
                    }
                    item.insert("arguments".to_string(), json!(call.arguments));
                    Value::Object(item)
                })
                .collect(),
        ),
    );
    if unavailable {
        value.insert("unavailable".to_string(), json!(true));
    }
    Value::Object(value)
}

fn detect_protocol(value: &Value) -> Option<Protocol> {
    if value.get("choices").and_then(Value::as_array).is_some() {
        return Some(Protocol::Chat);
    }
    if value.get("candidates").and_then(Value::as_array).is_some()
        || value.get("promptFeedback").is_some()
    {
        return Some(Protocol::Gemini);
    }
    let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
    if kind.starts_with("response.") || value.get("response").is_some() {
        return Some(Protocol::Responses);
    }
    if matches!(
        kind,
        "message_start"
            | "message_delta"
            | "message_stop"
            | "content_block_start"
            | "content_block_delta"
            | "content_block_stop"
    ) {
        return Some(Protocol::Messages);
    }
    None
}

pub(super) fn value_contains_error(value: &Value) -> bool {
    if value.get("error").is_some_and(|error| !error.is_null()) {
        return true;
    }
    if value
        .pointer("/response/error")
        .is_some_and(|error| !error.is_null())
    {
        return true;
    }
    matches!(
        value.get("type").and_then(Value::as_str),
        Some("error" | "response.failed")
    )
}

pub(super) fn trim_ascii(mut value: &[u8]) -> &[u8] {
    while value.first().is_some_and(u8::is_ascii_whitespace) {
        value = &value[1..];
    }
    while value.last().is_some_and(u8::is_ascii_whitespace) {
        value = &value[..value.len() - 1];
    }
    value
}

pub(super) fn utf8_prefix(value: &str, max_bytes: usize) -> &str {
    if value.len() <= max_bytes {
        return value;
    }
    let mut end = max_bytes.min(value.len());
    while !value.is_char_boundary(end) {
        end -= 1;
    }
    &value[..end]
}
