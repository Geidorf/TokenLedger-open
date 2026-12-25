//! Responses API requests served by a Chat Completions upstream: the request
//! is rewritten to Chat, and the reply (whole or streamed) back to Responses.

use std::collections::{BTreeMap, HashSet};

use serde_json::{json, Map, Value};

use super::protocol::Usage;

pub struct ChatRequest {
    pub body: Value,
    pub custom_tools: HashSet<String>,
}

fn text_of_parts(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter_map(|part| part.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(""),
        _ => String::new(),
    }
}

fn chat_content(content: &Value, assistant: bool) -> Value {
    let Value::Array(parts) = content else {
        return Value::String(text_of_parts(content));
    };
    let has_image = parts
        .iter()
        .any(|part| part.get("type").and_then(Value::as_str) == Some("input_image"));
    if assistant || !has_image {
        return Value::String(text_of_parts(content));
    }
    Value::Array(
        parts
            .iter()
            .filter_map(|part| match part.get("type").and_then(Value::as_str) {
                Some("input_text") | Some("output_text") | Some("text") => Some(
                    json!({"type": "text", "text": part.get("text").cloned().unwrap_or_default()}),
                ),
                Some("input_image") => {
                    let url = part.get("image_url").and_then(Value::as_str)?;
                    let mut image = json!({"url": url});
                    if let Some(detail) = part.get("detail") {
                        image["detail"] = detail.clone();
                    }
                    Some(json!({"type": "image_url", "image_url": image}))
                }
                _ => None,
            })
            .collect(),
    )
}

fn push_tool_call(messages: &mut Vec<Value>, call: Value) {
    if let Some(last) = messages.last_mut() {
        if last.get("role").and_then(Value::as_str) == Some("assistant") {
            let calls = last
                .as_object_mut()
                .expect("message is an object")
                .entry("tool_calls")
                .or_insert_with(|| Value::Array(Vec::new()));
            if let Value::Array(calls) = calls {
                calls.push(call);
                return;
            }
        }
    }
    messages.push(json!({"role": "assistant", "content": null, "tool_calls": [call]}));
}

fn convert_tools(tools: &[Value], custom_tools: &mut HashSet<String>) -> Vec<Value> {
    tools
        .iter()
        .filter_map(|tool| {
            let name = tool.get("name").and_then(Value::as_str)?;
            match tool.get("type").and_then(Value::as_str) {
                Some("function") => {
                    let mut function = json!({
                        "name": name,
                        "parameters": tool.get("parameters").cloned().unwrap_or_else(|| json!({"type": "object", "properties": {}})),
                    });
                    if let Some(strict) = tool.get("strict") {
                        function["strict"] = strict.clone();
                    }
                    if let Some(description) = tool.get("description") {
                        function["description"] = description.clone();
                    }
                    Some(json!({"type": "function", "function": function}))
                }
                Some("custom") => {
                    custom_tools.insert(name.to_string());
                    let description = tool.get("description").and_then(Value::as_str).unwrap_or_default();
                    Some(json!({"type": "function", "function": {
                        "name": name,
                        "description": format!("{description}\n\nPut the complete raw tool input in the `input` string."),
                        "parameters": {"type": "object", "properties": {"input": {"type": "string"}}, "required": ["input"]},
                    }}))
                }
                _ => None,
            }
        })
        .collect()
}

/// Only explicitly represented fields may cross a protocol conversion.
/// Object payloads forwarded verbatim (JSON Schema and tool arguments) are
/// deliberately checked by their outer node only, preserving all their data.
pub(super) fn supported_fields(
    value: &Value,
    fields: &[&str],
    context: &str,
) -> Result<(), String> {
    let object = value
        .as_object()
        .ok_or_else(|| msg!("{context} 必须是对象。", "{context} must be an object."))?;
    if let Some(key) = object.keys().find(|key| !fields.contains(&key.as_str())) {
        return Err(msg!(
            "Chat 转换不支持 {context} 字段「{key}」，请选择原生协议供应商。",
            "Chat conversion does not support the {context} field “{key}”. Choose a provider with the native protocol."
        ));
    }
    // Historical item identity/lifecycle metadata does not change its content
    // or tool linkage. Admit only known, typed metadata, never arbitrary keys.
    if value.get("id").is_some_and(|v| !v.is_string()) {
        return Err(msg!(
            "{context} id 必须是字符串。",
            "{context} id must be a string."
        ));
    }
    if value
        .get("status")
        .is_some_and(|v| !matches!(v.as_str(), Some("completed" | "in_progress" | "incomplete")))
    {
        return Err(msg!(
            "{context} status 不是已知状态。",
            "{context} status is not a known status."
        ));
    }
    Ok(())
}

fn empty_annotations(value: &Value, name: &str, context: &str) -> Result<(), String> {
    if value
        .get(name)
        .is_some_and(|v| !v.as_array().is_some_and(Vec::is_empty))
    {
        return Err(msg!(
            "Chat 转换不能保留 {context} 的 {name}，请选择原生协议供应商。",
            "Chat conversion cannot keep {name} of {context}. Choose a provider with the native protocol."
        ));
    }
    Ok(())
}

/// Validate the complete semantic surface before any upstream connection.
/// Unknown content and server tools cannot be represented by Chat; callers
/// may select another routing member with a native protocol instead.
fn validate_responses(request: &Value) -> Result<(), String> {
    let object = request.as_object().ok_or(pick!(
        "Responses 请求必须是对象。",
        "A Responses request must be an object."
    ))?;
    for key in object.keys() {
        if ![
            "model",
            "input",
            "instructions",
            "tools",
            "tool_choice",
            "parallel_tool_calls",
            "temperature",
            "top_p",
            "max_output_tokens",
            "stream",
            "previous_response_id",
            "reasoning",
            "metadata",
            "store",
        ]
        .contains(&key.as_str())
        {
            return Err(msg!(
                "Chat 转换不支持 Responses 字段「{key}」，请选择原生 Responses 供应商。",
                "Chat conversion does not support the Responses field “{key}”. Choose a native Responses provider."
            ));
        }
    }
    if request.get("store").is_some_and(|v| v != &json!(false)) {
        return Err(msg!(
            "Chat 转换不支持 Responses 服务端存储。",
            "Chat conversion does not support Responses server-side storage."
        ));
    }
    if let Some(value) = request.get("instructions") {
        if !value.is_string() {
            return Err(msg!(
                "instructions 必须是字符串。",
                "instructions must be a string."
            ));
        }
    }
    if let Some(reasoning) = request.get("reasoning") {
        let reasoning = reasoning.as_object().ok_or(pick!(
            "reasoning 必须是对象。",
            "reasoning must be an object."
        ))?;
        if reasoning.keys().any(|key| key != "effort")
            || reasoning.get("effort").is_some_and(|v| !v.is_string())
        {
            return Err(msg!(
                "Chat 转换仅支持 reasoning.effort。",
                "Chat conversion only supports reasoning.effort."
            ));
        }
    }
    fn content(content: &Value, images: bool) -> Result<(), String> {
        if content.is_string() {
            return Ok(());
        }
        let parts = content.as_array().ok_or(pick!(
            "消息内容必须是字符串或内容块数组。",
            "Message content must be a string or an array of content blocks."
        ))?;
        for part in parts {
            match part.get("type").and_then(Value::as_str) {
                Some("input_text" | "output_text" | "text")
                    if part.get("text").is_some_and(Value::is_string) =>
                {
                    supported_fields(
                        part,
                        &["type", "text", "annotations", "id", "status"],
                        pick!("Responses 文本块", "Responses text block"),
                    )?;
                    empty_annotations(
                        part,
                        "annotations",
                        pick!("Responses 文本块", "Responses text block"),
                    )?;
                }
                Some("input_image")
                    if images && part.get("image_url").is_some_and(Value::is_string) =>
                {
                    supported_fields(
                        part,
                        &["type", "image_url", "detail", "id", "status"],
                        pick!("Responses 图片块", "Responses image block"),
                    )?;
                    if part
                        .get("detail")
                        .is_some_and(|v| !matches!(v.as_str(), Some("auto" | "low" | "high")))
                    {
                        return Err(msg!(
                            "图片 detail 不受支持。",
                            "The image detail is not supported."
                        ));
                    }
                }
                _ => {
                    return Err(msg!(
                        "Chat 转换不支持或无法解析内容块：{}。",
                        "Chat conversion does not support or cannot parse the content block: {}.",
                        part.get("type").unwrap_or(&Value::Null)
                    ))
                }
            }
        }
        Ok(())
    }
    if let Some(items) = request.get("input").and_then(Value::as_array) {
        for item in items {
            match item
                .get("type")
                .and_then(Value::as_str)
                .unwrap_or("message")
            {
                "message" => {
                    supported_fields(
                        item,
                        &["type", "role", "content", "id", "status"],
                        pick!("Responses 消息项", "Responses message"),
                    )?;
                    let role = item
                        .get("role")
                        .and_then(Value::as_str)
                        .ok_or(pick!("消息缺少 role。", "A message has no role."))?;
                    if !["user", "assistant", "developer", "system"].contains(&role) {
                        return Err(msg!(
                            "消息 role 不受支持。",
                            "The message role is not supported."
                        ));
                    }
                    content(
                        item.get("content")
                            .ok_or(pick!("消息缺少 content。", "A message has no content."))?,
                        role == "user",
                    )?;
                }
                "function_call" | "custom_tool_call" => {
                    let fields = if item["type"] == "function_call" {
                        &["type", "call_id", "name", "arguments", "id", "status"][..]
                    } else {
                        &["type", "call_id", "name", "input", "id", "status"][..]
                    };
                    supported_fields(
                        item,
                        fields,
                        pick!("Responses 工具调用", "Responses tool call"),
                    )?;
                    for key in ["call_id", "name"] {
                        if !item.get(key).is_some_and(Value::is_string) {
                            return Err(msg!("工具调用缺少 {key}。", "A tool call has no {key}."));
                        }
                    }
                    let key = if item["type"] == "function_call" {
                        "arguments"
                    } else {
                        "input"
                    };
                    if !item.get(key).is_some_and(Value::is_string) {
                        return Err(msg!(
                            "工具调用 {key} 必须是字符串。",
                            "The tool call’s {key} must be a string."
                        ));
                    }
                }
                "function_call_output" | "custom_tool_call_output" => {
                    supported_fields(
                        item,
                        &["type", "call_id", "output", "id", "status"],
                        pick!("Responses 工具结果", "Responses tool result"),
                    )?;
                    if !item.get("call_id").is_some_and(Value::is_string) {
                        return Err(msg!(
                            "工具结果缺少 call_id。",
                            "A tool result has no call_id."
                        ));
                    }
                    content(
                        item.get("output").ok_or(pick!(
                            "工具结果缺少 output。",
                            "A tool result has no output."
                        ))?,
                        false,
                    )?;
                }
                // Empty summaries contain no information. Nonempty or encrypted
                // reasoning must go to a native Responses member.
                "reasoning"
                    if item
                        .get("summary")
                        .is_some_and(|v| v.as_array().is_some_and(Vec::is_empty))
                        && item.get("encrypted_content").is_none() =>
                {
                    supported_fields(
                        item,
                        &["type", "summary", "id", "status"],
                        pick!("Responses reasoning 项", "Responses reasoning item"),
                    )?;
                }
                kind => {
                    return Err(msg!(
                        "Chat 转换不支持 Responses 输入类型「{kind}」。",
                        "Chat conversion does not support the Responses input type “{kind}”."
                    ))
                }
            }
        }
    }
    let mut names = HashSet::new();
    if let Some(tools) = request.get("tools") {
        for tool in tools
            .as_array()
            .ok_or(pick!("tools 必须是数组。", "tools must be an array."))?
        {
            let kind = tool
                .get("type")
                .and_then(Value::as_str)
                .ok_or(pick!("工具缺少 type。", "A tool has no type."))?;
            if !["function", "custom"].contains(&kind) {
                return Err(msg!(
                    "Chat 转换不支持服务端工具「{kind}」。",
                    "Chat conversion does not support the server tool “{kind}”."
                ));
            }
            let fields = if kind == "function" {
                &["type", "name", "parameters", "description", "strict"][..]
            } else {
                &["type", "name", "description", "format"][..]
            };
            supported_fields(
                tool,
                fields,
                pick!("Responses 工具定义", "Responses tool definition"),
            )?;
            if tool.get("description").is_some_and(|v| !v.is_string()) {
                return Err(msg!(
                    "工具 description 必须是字符串。",
                    "A tool’s description must be a string."
                ));
            }
            if tool.get("strict").is_some_and(|v| !v.is_boolean()) {
                return Err(msg!(
                    "工具 strict 必须是布尔值。",
                    "A tool’s strict must be a boolean."
                ));
            }
            if let Some(format) = tool.get("format") {
                supported_fields(
                    format,
                    &["type"],
                    pick!("Responses 自定义工具格式", "Responses custom tool format"),
                )?;
            }
            let name = tool
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or(pick!("工具缺少 name。", "A tool has no name."))?;
            names.insert(name);
            if tool.get("parameters").is_some_and(|v| !v.is_object()) {
                return Err(msg!(
                    "工具 parameters 必须是对象。",
                    "A tool’s parameters must be an object."
                ));
            }
            if kind == "custom"
                && tool
                    .get("format")
                    .is_some_and(|v| v.get("type").and_then(Value::as_str) != Some("text"))
            {
                return Err(msg!(
                    "Chat 转换不支持自定义工具 grammar 格式。",
                    "Chat conversion does not support grammar formats for custom tools."
                ));
            }
        }
    }
    if let Some(choice) = request.get("tool_choice") {
        if choice.is_object() {
            supported_fields(choice, &["type", "name"], "Responses tool_choice")?;
        }
        match choice {
            Value::String(v) if ["auto", "none", "required"].contains(&v.as_str()) => {}
            Value::Object(_)
                if matches!(
                    choice.get("type").and_then(Value::as_str),
                    Some("function" | "custom")
                ) && choice
                    .get("name")
                    .and_then(Value::as_str)
                    .is_some_and(|name| names.contains(name)) => {}
            _ => {
                return Err(msg!(
                "Chat 转换不支持 tool_choice 或其工具不存在。",
                "Chat conversion does not support this tool_choice, or its tool does not exist."
            ))
            }
        }
        if names.is_empty() && choice != "none" {
            return Err(msg!(
                "tool_choice 要求至少一个工具。",
                "tool_choice needs at least one tool."
            ));
        }
    }
    Ok(())
}

pub fn responses_to_chat(
    request: &Value,
    upstream_model: &str,
    stream: bool,
) -> Result<ChatRequest, String> {
    validate_responses(request)?;
    if request
        .get("previous_response_id")
        .is_some_and(|value| !value.is_null())
    {
        return Err(
            msg!(
                "经 Chat 接口转换时不支持 previous_response_id，请让客户端发送完整上下文。",
                "previous_response_id is not supported when converting to the Chat API. Have the client send the full context."
            ),
        );
    }
    let mut messages = Vec::new();
    if let Some(instructions) = request.get("instructions").and_then(Value::as_str) {
        if !instructions.is_empty() {
            messages.push(json!({"role": "system", "content": instructions}));
        }
    }
    match request.get("input") {
        Some(Value::String(text)) => messages.push(json!({"role": "user", "content": text})),
        Some(Value::Array(items)) => {
            for item in items {
                let kind = item
                    .get("type")
                    .and_then(Value::as_str)
                    .unwrap_or("message");
                match kind {
                    "message" => {
                        let role = match item.get("role").and_then(Value::as_str).unwrap_or("user")
                        {
                            "developer" | "system" => "system",
                            "assistant" => "assistant",
                            _ => "user",
                        };
                        let content = chat_content(
                            item.get("content").unwrap_or(&Value::Null),
                            role == "assistant",
                        );
                        messages.push(json!({"role": role, "content": content}));
                    }
                    "function_call" => push_tool_call(
                        &mut messages,
                        json!({"id": item.get("call_id").cloned().unwrap_or_default(), "type": "function", "function": {
                            "name": item.get("name").cloned().unwrap_or_default(),
                            "arguments": item.get("arguments").cloned().unwrap_or_else(|| json!("{}")),
                        }}),
                    ),
                    "custom_tool_call" => {
                        let input = item
                            .get("input")
                            .and_then(Value::as_str)
                            .unwrap_or_default();
                        push_tool_call(
                            &mut messages,
                            json!({"id": item.get("call_id").cloned().unwrap_or_default(), "type": "function", "function": {
                                "name": item.get("name").cloned().unwrap_or_default(),
                                "arguments": json!({"input": input}).to_string(),
                            }}),
                        );
                    }
                    "function_call_output" | "custom_tool_call_output" => messages.push(json!({
                        "role": "tool",
                        "tool_call_id": item.get("call_id").cloned().unwrap_or_default(),
                        "content": text_of_parts(item.get("output").unwrap_or(&Value::Null)),
                    })),
                    _ => {}
                }
            }
        }
        _ => return Err(msg!("请求缺少 input。", "The request has no input.")),
    }

    let mut body = Map::new();
    body.insert("model".into(), json!(upstream_model));
    body.insert("messages".into(), Value::Array(messages));
    let mut custom_tools = HashSet::new();
    if let Some(Value::Array(tools)) = request.get("tools") {
        let tools = convert_tools(tools, &mut custom_tools);
        if !tools.is_empty() {
            body.insert("tools".into(), Value::Array(tools));
            match request.get("tool_choice") {
                Some(Value::String(choice)) => {
                    body.insert("tool_choice".into(), json!(choice));
                }
                Some(choice @ Value::Object(_)) => {
                    if let Some(name) = choice.get("name").and_then(Value::as_str) {
                        body.insert(
                            "tool_choice".into(),
                            json!({"type": "function", "function": {"name": name}}),
                        );
                    }
                }
                _ => {}
            }
            if let Some(parallel) = request.get("parallel_tool_calls") {
                body.insert("parallel_tool_calls".into(), parallel.clone());
            }
        }
    }
    for key in ["temperature", "top_p"] {
        if let Some(value) = request.get(key) {
            body.insert(key.into(), value.clone());
        }
    }
    if let Some(effort) = request.pointer("/reasoning/effort") {
        body.insert("reasoning_effort".into(), effort.clone());
    }
    if let Some(max) = request.get("max_output_tokens") {
        body.insert("max_tokens".into(), max.clone());
    }
    if stream {
        body.insert("stream".into(), json!(true));
        body.insert("stream_options".into(), json!({"include_usage": true}));
    }
    Ok(ChatRequest {
        body: Value::Object(body),
        custom_tools,
    })
}

fn responses_usage(usage: &Value) -> Value {
    let prompt = usage
        .get("prompt_tokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let completion = usage
        .get("completion_tokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let cached = Usage::from_chat(usage)
        .map(|usage| usage.cache_read)
        .unwrap_or(0);
    let reasoning = usage
        .pointer("/completion_tokens_details/reasoning_tokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    json!({
        "input_tokens": prompt,
        "input_tokens_details": {"cached_tokens": cached},
        "output_tokens": completion,
        "output_tokens_details": {"reasoning_tokens": reasoning},
        "total_tokens": prompt + completion,
    })
}

fn custom_input(arguments: &str) -> String {
    serde_json::from_str::<Value>(arguments)
        .ok()
        .and_then(|value| {
            value
                .get("input")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_else(|| arguments.to_string())
}

fn tool_item(id: &str, call_id: &str, name: &str, arguments: &str, custom: bool) -> Value {
    if custom {
        json!({"type": "custom_tool_call", "id": id, "status": "completed", "call_id": call_id, "name": name, "input": custom_input(arguments)})
    } else {
        json!({"type": "function_call", "id": id, "status": "completed", "call_id": call_id, "name": name, "arguments": arguments})
    }
}

fn message_item(id: &str, text: &str) -> Value {
    json!({"type": "message", "id": id, "status": "completed", "role": "assistant",
        "content": [{"type": "output_text", "text": text, "annotations": []}]})
}

fn reasoning_item(id: &str, text: &str) -> Value {
    json!({"type": "reasoning", "id": id, "summary": [{"type": "summary_text", "text": text}]})
}

fn response_shell(id: &str, model: &str, created_at: i64, status: &str) -> Value {
    json!({"id": id, "object": "response", "created_at": created_at, "status": status, "model": model,
        "output": [], "usage": null, "error": null, "incomplete_details": null})
}

fn finish_status(response: &mut Value, finish_reason: Option<&str>) {
    if finish_reason == Some("length") {
        response["status"] = json!("incomplete");
        response["incomplete_details"] = json!({"reason": "max_output_tokens"});
    } else {
        response["status"] = json!("completed");
    }
}

pub fn chat_to_response(
    chat: &Value,
    response_id: &str,
    model: &str,
    created_at: i64,
    custom_tools: &HashSet<String>,
) -> Value {
    let choice = chat.pointer("/choices/0").cloned().unwrap_or_default();
    let message = choice.get("message").cloned().unwrap_or_default();
    let mut output = Vec::new();
    if let Some(reasoning) = message
        .get("reasoning_content")
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
    {
        output.push(reasoning_item(&format!("rs_{response_id}"), reasoning));
    }
    let text = text_of_parts(message.get("content").unwrap_or(&Value::Null));
    if !text.is_empty() {
        output.push(message_item(&format!("msg_{response_id}"), &text));
    }
    if let Some(Value::Array(calls)) = message.get("tool_calls") {
        for (index, call) in calls.iter().enumerate() {
            let name = call
                .pointer("/function/name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let arguments = call
                .pointer("/function/arguments")
                .and_then(Value::as_str)
                .unwrap_or("{}");
            let call_id = call.get("id").and_then(Value::as_str).unwrap_or_default();
            output.push(tool_item(
                &format!("fc_{response_id}_{index}"),
                call_id,
                name,
                arguments,
                custom_tools.contains(name),
            ));
        }
    }
    let mut response = response_shell(response_id, model, created_at, "completed");
    finish_status(
        &mut response,
        choice.get("finish_reason").and_then(Value::as_str),
    );
    response["output"] = Value::Array(output);
    if let Some(usage) = chat.get("usage").filter(|usage| usage.is_object()) {
        response["usage"] = responses_usage(usage);
    }
    response
}

struct OpenText {
    output_index: usize,
    id: String,
    text: String,
}

struct ToolState {
    output_index: usize,
    id: String,
    call_id: String,
    name: String,
    arguments: String,
    custom: bool,
    opened: bool,
}

/// 一个上游 Chat Completions 流式 chunk 里「与输出格式无关」的部分。
///
/// 三处转换器（Responses / Messages / GenerateContent）都要先把这些字段从同一份
/// 上游 chunk 里读出来，再各自决定怎么输出。字段口径此前在三处各写一遍
/// （`reasoning_content` 与 `reasoning` 的回退顺序、`tool_calls` 的 `index` 缺省为 0、
/// `name` / `arguments` 是**增量累加**而不是覆盖），改一处忘另一处的表现是
/// 「某个协议下工具调用参数丢了一半」——只在流式分片时出现，测试很难碰巧覆盖。
///
/// 纯数据：这里不产生任何事件，输出格式留给调用方。
#[derive(Debug, Default, PartialEq, Eq)]
pub struct ChatChunk {
    /// 上游给的用量；`None` 表示这个 chunk 没带（Chat 在 `finish_reason` 之后才给）。
    pub usage: Option<Value>,
    /// 没有 `/choices/0` 时整个 chunk 无意义。
    pub choice: Option<Value>,
    pub delta: Value,
    /// `reasoning_content` 优先，其次 `reasoning`；空串视为没有。
    pub reasoning: Option<String>,
    pub text: Option<String>,
    /// 这个 chunk 里的工具调用分片（可能为空）。
    pub tool_calls: Vec<Value>,
    pub finish_reason: Option<String>,
}

/// 一条工具调用的跨 chunk 累加状态（Messages 与 GenerateContent 共用）。
///
/// `name` 与 `arguments` 是**增量**：上游会把同一次调用拆成多个 chunk，
/// 只能 `push_str` 累加，`id` 则是后到的分片覆盖先到的。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PendingToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

impl PendingToolCall {
    /// 把一个 chunk 里的工具调用分片累加进来。
    pub fn absorb(&mut self, call: &Value) {
        if let Some(id) = call
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
        {
            self.id = id.to_string();
        }
        if let Some(name) = call.pointer("/function/name").and_then(Value::as_str) {
            self.name.push_str(name);
        }
        if let Some(arguments) = call.pointer("/function/arguments").and_then(Value::as_str) {
            self.arguments.push_str(arguments);
        }
    }
}

/// 工具调用的分片键：上游没给 `index` 时按 0 归组。
pub fn tool_call_key(call: &Value) -> u64 {
    call.get("index").and_then(Value::as_u64).unwrap_or(0)
}

/// Turns a Chat Completions chunk stream into the client's event stream.
pub trait ChatStream: Send {
    fn start(&mut self) -> Vec<String>;
    fn push_chunk(&mut self, chunk: &Value) -> Vec<String>;
    fn finish(&mut self) -> Vec<String>;
    fn fail(&mut self, message: &str) -> Vec<String>;
    fn usage(&self) -> Option<Usage>;
}

/// 读出一个上游 chunk 的公共部分。
pub fn chat_chunk(chunk: &Value) -> ChatChunk {
    let usage = chunk
        .get("usage")
        .filter(|usage| usage.is_object())
        .cloned();
    let Some(choice) = chunk.pointer("/choices/0").cloned() else {
        return ChatChunk {
            usage,
            ..ChatChunk::default()
        };
    };
    let delta = choice.get("delta").cloned().unwrap_or_default();
    let reasoning = delta
        .get("reasoning_content")
        .or_else(|| delta.get("reasoning"))
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_string);
    let text = delta
        .get("content")
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_string);
    let tool_calls = match delta.get("tool_calls") {
        Some(Value::Array(calls)) => calls.clone(),
        _ => Vec::new(),
    };
    let finish_reason = choice
        .get("finish_reason")
        .and_then(Value::as_str)
        .map(str::to_string);
    ChatChunk {
        usage,
        choice: Some(choice),
        delta,
        reasoning,
        text,
        tool_calls,
        finish_reason,
    }
}
pub struct StreamConverter {
    response_id: String,
    model: String,
    created_at: i64,
    custom_tools: HashSet<String>,
    sequence: u64,
    next_output_index: usize,
    reasoning: Option<OpenText>,
    text: Option<OpenText>,
    tools: BTreeMap<u64, ToolState>,
    done: Vec<(usize, Value)>,
    finish_reason: Option<String>,
    chat_usage: Option<Value>,
}

impl StreamConverter {
    pub fn new(
        response_id: &str,
        model: &str,
        created_at: i64,
        custom_tools: HashSet<String>,
    ) -> Self {
        Self {
            response_id: response_id.to_string(),
            model: model.to_string(),
            created_at,
            custom_tools,
            sequence: 0,
            next_output_index: 0,
            reasoning: None,
            text: None,
            tools: BTreeMap::new(),
            done: Vec::new(),
            finish_reason: None,
            chat_usage: None,
        }
    }

    fn event(&mut self, kind: &str, mut payload: Value, out: &mut Vec<String>) {
        payload["type"] = json!(kind);
        payload["sequence_number"] = json!(self.sequence);
        self.sequence += 1;
        out.push(format!("event: {kind}\ndata: {payload}\n\n"));
    }

    fn allocate(&mut self) -> usize {
        let index = self.next_output_index;
        self.next_output_index += 1;
        index
    }

    fn close_reasoning(&mut self, out: &mut Vec<String>) {
        let Some(open) = self.reasoning.take() else {
            return;
        };
        let (index, id, text) = (open.output_index, open.id, open.text);
        self.event(
            "response.reasoning_summary_text.done",
            json!({"item_id": id, "output_index": index, "summary_index": 0, "text": text}),
            out,
        );
        self.event("response.reasoning_summary_part.done",
            json!({"item_id": id, "output_index": index, "summary_index": 0, "part": {"type": "summary_text", "text": text}}), out);
        let item = reasoning_item(&id, &text);
        self.event(
            "response.output_item.done",
            json!({"output_index": index, "item": item.clone()}),
            out,
        );
        self.done.push((index, item));
    }

    fn close_text(&mut self, out: &mut Vec<String>) {
        let Some(open) = self.text.take() else { return };
        let (index, id, text) = (open.output_index, open.id, open.text);
        self.event(
            "response.output_text.done",
            json!({"item_id": id, "output_index": index, "content_index": 0, "text": text}),
            out,
        );
        self.event("response.content_part.done",
            json!({"item_id": id, "output_index": index, "content_index": 0, "part": {"type": "output_text", "text": text, "annotations": []}}), out);
        let item = message_item(&id, &text);
        self.event(
            "response.output_item.done",
            json!({"output_index": index, "item": item.clone()}),
            out,
        );
        self.done.push((index, item));
    }

    fn on_reasoning(&mut self, delta: &str, out: &mut Vec<String>) {
        if self.reasoning.is_none() {
            let index = self.allocate();
            let id = format!("rs_{}_{index}", self.response_id);
            self.event("response.output_item.added",
                json!({"output_index": index, "item": {"type": "reasoning", "id": id, "summary": []}}), out);
            self.event("response.reasoning_summary_part.added",
                json!({"item_id": id, "output_index": index, "summary_index": 0, "part": {"type": "summary_text", "text": ""}}), out);
            self.reasoning = Some(OpenText {
                output_index: index,
                id,
                text: String::new(),
            });
        }
        let open = self.reasoning.as_mut().expect("reasoning is open");
        open.text.push_str(delta);
        let (id, index) = (open.id.clone(), open.output_index);
        self.event(
            "response.reasoning_summary_text.delta",
            json!({"item_id": id, "output_index": index, "summary_index": 0, "delta": delta}),
            out,
        );
    }

    fn on_text(&mut self, delta: &str, out: &mut Vec<String>) {
        self.close_reasoning(out);
        if self.text.is_none() {
            let index = self.allocate();
            let id = format!("msg_{}_{index}", self.response_id);
            self.event("response.output_item.added", json!({"output_index": index, "item": {
                "type": "message", "id": id, "status": "in_progress", "role": "assistant", "content": []}}), out);
            self.event(
                "response.content_part.added",
                json!({"item_id": id, "output_index": index, "content_index": 0,
                "part": {"type": "output_text", "text": "", "annotations": []}}),
                out,
            );
            self.text = Some(OpenText {
                output_index: index,
                id,
                text: String::new(),
            });
        }
        let open = self.text.as_mut().expect("text is open");
        open.text.push_str(delta);
        let (id, index) = (open.id.clone(), open.output_index);
        self.event(
            "response.output_text.delta",
            json!({"item_id": id, "output_index": index, "content_index": 0, "delta": delta}),
            out,
        );
    }

    fn on_tool_call(&mut self, call: &Value, out: &mut Vec<String>) {
        self.close_reasoning(out);
        self.close_text(out);
        let key = tool_call_key(call);
        if !self.tools.contains_key(&key) {
            let index = self.allocate();
            let id = format!("fc_{}_{index}", self.response_id);
            self.tools.insert(
                key,
                ToolState {
                    output_index: index,
                    id,
                    call_id: String::new(),
                    name: String::new(),
                    arguments: String::new(),
                    custom: false,
                    opened: false,
                },
            );
        }
        let custom_tools = &self.custom_tools;
        let state = self.tools.get_mut(&key).expect("tool exists");
        if let Some(call_id) = call
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
        {
            state.call_id = call_id.to_string();
        }
        if let Some(name) = call
            .pointer("/function/name")
            .and_then(Value::as_str)
            .filter(|name| !name.is_empty())
        {
            state.name.push_str(name);
            state.custom = custom_tools.contains(&state.name);
        }
        let delta = call
            .pointer("/function/arguments")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        state.arguments.push_str(&delta);
        if state.custom || state.name.is_empty() {
            return;
        }
        let (id, index) = (state.id.clone(), state.output_index);
        let pending = if state.opened {
            delta
        } else {
            state.opened = true;
            let (call_id, name, buffered) = (
                state.call_id.clone(),
                state.name.clone(),
                state.arguments.clone(),
            );
            self.event("response.output_item.added", json!({"output_index": index, "item": {
                "type": "function_call", "id": id, "status": "in_progress", "call_id": call_id, "name": name, "arguments": ""}}), out);
            buffered
        };
        if !pending.is_empty() {
            self.event(
                "response.function_call_arguments.delta",
                json!({"item_id": id, "output_index": index, "delta": pending}),
                out,
            );
        }
    }
}

impl ChatStream for StreamConverter {
    fn start(&mut self) -> Vec<String> {
        let mut out = Vec::new();
        let shell = response_shell(
            &self.response_id,
            &self.model,
            self.created_at,
            "in_progress",
        );
        self.event(
            "response.created",
            json!({"response": shell.clone()}),
            &mut out,
        );
        self.event("response.in_progress", json!({"response": shell}), &mut out);
        out
    }

    fn push_chunk(&mut self, chunk: &Value) -> Vec<String> {
        let mut out = Vec::new();
        let chunk = chat_chunk(chunk);
        if let Some(usage) = chunk.usage {
            self.chat_usage = Some(usage);
        }
        if chunk.choice.is_none() {
            return out;
        }
        if let Some(reasoning) = chunk.reasoning {
            self.on_reasoning(&reasoning, &mut out);
        }
        if let Some(text) = chunk.text {
            self.on_text(&text, &mut out);
        }
        for call in &chunk.tool_calls {
            self.on_tool_call(call, &mut out);
        }
        if let Some(reason) = chunk.finish_reason {
            self.finish_reason = Some(reason);
        }
        out
    }

    fn finish(&mut self) -> Vec<String> {
        let mut out = Vec::new();
        self.close_reasoning(&mut out);
        self.close_text(&mut out);
        let tools = std::mem::take(&mut self.tools);
        for state in tools.into_values() {
            let item = tool_item(
                &state.id,
                &state.call_id,
                &state.name,
                &state.arguments,
                state.custom,
            );
            if state.custom || !state.opened {
                let mut added = item.clone();
                added["status"] = json!("in_progress");
                self.event(
                    "response.output_item.added",
                    json!({"output_index": state.output_index, "item": added}),
                    &mut out,
                );
            } else {
                self.event("response.function_call_arguments.done", json!({
                    "item_id": state.id, "output_index": state.output_index, "arguments": state.arguments}), &mut out);
            }
            self.event(
                "response.output_item.done",
                json!({"output_index": state.output_index, "item": item.clone()}),
                &mut out,
            );
            self.done.push((state.output_index, item));
        }
        self.done.sort_by_key(|(index, _)| *index);
        let mut response =
            response_shell(&self.response_id, &self.model, self.created_at, "completed");
        finish_status(&mut response, self.finish_reason.as_deref());
        response["output"] = Value::Array(self.done.iter().map(|(_, item)| item.clone()).collect());
        if let Some(usage) = &self.chat_usage {
            response["usage"] = responses_usage(usage);
        }
        let kind = if response["status"] == "incomplete" {
            "response.incomplete"
        } else {
            "response.completed"
        };
        self.event(kind, json!({"response": response}), &mut out);
        out
    }

    fn fail(&mut self, message: &str) -> Vec<String> {
        let mut out = Vec::new();
        let mut response =
            response_shell(&self.response_id, &self.model, self.created_at, "failed");
        response["error"] = json!({"code": "upstream_error", "message": message});
        self.event("response.failed", json!({"response": response}), &mut out);
        out
    }

    fn usage(&self) -> Option<Usage> {
        self.chat_usage.as_ref().and_then(Usage::from_chat)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn events(chunks: &[String]) -> Vec<Value> {
        chunks
            .iter()
            .map(|chunk| {
                let data = chunk
                    .lines()
                    .find_map(|line| line.strip_prefix("data: "))
                    .unwrap();
                serde_json::from_str(data).unwrap()
            })
            .collect()
    }

    #[test]
    fn request_maps_items_tools_and_limits() {
        let request = json!({
            "model": "deepseek/deepseek-v4",
            "instructions": "be brief",
            "input": [
                {"type": "message", "role": "developer", "content": [{"type": "input_text", "text": "rules"}]},
                {"type": "message", "role": "user", "content": [
                    {"type": "input_text", "text": "look"},
                    {"type": "input_image", "image_url": "data:image/png;base64,AA"}
                ]},
                {"type": "reasoning", "summary": []},
                {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "ok"}]},
                {"type": "function_call", "call_id": "c1", "name": "shell", "arguments": "{\"cmd\":\"ls\"}"},
                {"type": "custom_tool_call", "call_id": "c2", "name": "apply_patch", "input": "*** Begin Patch"},
                {"type": "function_call_output", "call_id": "c1", "output": "a.txt"},
                {"type": "custom_tool_call_output", "call_id": "c2", "output": "done"}
            ],
            "tools": [
                {"type": "function", "name": "shell", "parameters": {"type": "object"}},
                {"type": "custom", "name": "apply_patch", "description": "patch"}
            ],
            "tool_choice": "auto",
            "max_output_tokens": 512,
            "temperature": 0.2
        });
        let converted = responses_to_chat(&request, "deepseek-v4", true).unwrap();
        let body = converted.body;
        let messages = body["messages"].as_array().unwrap();
        assert_eq!(
            messages[0],
            json!({"role": "system", "content": "be brief"})
        );
        assert_eq!(messages[1], json!({"role": "system", "content": "rules"}));
        assert_eq!(
            messages[2]["content"][1]["image_url"]["url"],
            "data:image/png;base64,AA"
        );
        assert_eq!(messages[3]["content"], "ok");
        let calls = messages[3]["tool_calls"].as_array().unwrap();
        assert_eq!(calls.len(), 2);
        assert_eq!(
            calls[1]["function"]["arguments"],
            "{\"input\":\"*** Begin Patch\"}"
        );
        assert_eq!(
            messages[4],
            json!({"role": "tool", "tool_call_id": "c1", "content": "a.txt"})
        );
        assert_eq!(body["tools"].as_array().unwrap().len(), 2);
        assert_eq!(body["max_tokens"], 512);
        assert_eq!(body["stream_options"]["include_usage"], true);
        assert!(converted.custom_tools.contains("apply_patch"));
    }

    #[test]
    fn previous_response_id_is_rejected() {
        let request = json!({"input": "hi", "previous_response_id": "resp_1"});
        assert!(responses_to_chat(&request, "m", false).is_err());
    }

    #[test]
    fn whole_reply_becomes_response_items() {
        let chat = json!({
            "choices": [{"finish_reason": "tool_calls", "message": {
                "content": "running", "reasoning_content": "think",
                "tool_calls": [
                    {"id": "c1", "type": "function", "function": {"name": "shell", "arguments": "{}"}},
                    {"id": "c2", "type": "function", "function": {"name": "apply_patch", "arguments": "{\"input\":\"P\"}"}}
                ]
            }}],
            "usage": {"prompt_tokens": 100, "completion_tokens": 10, "prompt_cache_hit_tokens": 60}
        });
        let custom = HashSet::from(["apply_patch".to_string()]);
        let response = chat_to_response(&chat, "r1", "deepseek/deepseek-v4", 1, &custom);
        let kinds: Vec<_> = response["output"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["type"].as_str().unwrap())
            .collect();
        assert_eq!(
            kinds,
            vec!["reasoning", "message", "function_call", "custom_tool_call"]
        );
        assert_eq!(response["output"][3]["input"], "P");
        assert_eq!(
            response["usage"]["input_tokens_details"]["cached_tokens"],
            60
        );
        assert_eq!(response["status"], "completed");
    }

    #[test]
    fn stream_emits_ordered_responses_events() {
        let custom = HashSet::from(["apply_patch".to_string()]);
        let mut converter = StreamConverter::new("r1", "deepseek/deepseek-v4", 1, custom);
        let mut chunks = converter.start();
        for chunk in [
            json!({"choices": [{"delta": {"reasoning_content": "hm"}}]}),
            json!({"choices": [{"delta": {"content": "Hel"}}]}),
            json!({"choices": [{"delta": {"content": "lo"}}]}),
            json!({"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "c1", "function": {"name": "shell", "arguments": "{\"a\""}}]}}]}),
            json!({"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {"arguments": ":1}"}}]}}]}),
            json!({"choices": [{"delta": {"tool_calls": [{"index": 1, "id": "c2", "function": {"name": "apply_patch", "arguments": "{\"input\":\"P\"}"}}]}}]}),
            json!({"choices": [{"delta": {}, "finish_reason": "tool_calls"}]}),
            json!({"choices": [], "usage": {"prompt_tokens": 50, "completion_tokens": 5, "prompt_tokens_details": {"cached_tokens": 40}}}),
        ] {
            chunks.extend(converter.push_chunk(&chunk));
        }
        chunks.extend(converter.finish());
        let parsed = events(&chunks);
        let kinds: Vec<_> = parsed
            .iter()
            .map(|event| event["type"].as_str().unwrap())
            .collect();
        assert_eq!(kinds.first(), Some(&"response.created"));
        assert_eq!(kinds.last(), Some(&"response.completed"));
        assert!(parsed
            .iter()
            .enumerate()
            .all(|(index, event)| event["sequence_number"] == index as u64));
        let text_done = parsed
            .iter()
            .find(|event| event["type"] == "response.output_text.done")
            .unwrap();
        assert_eq!(text_done["text"], "Hello");
        let args_done = parsed
            .iter()
            .find(|event| event["type"] == "response.function_call_arguments.done")
            .unwrap();
        assert_eq!(args_done["arguments"], "{\"a\":1}");
        let completed = parsed.last().unwrap();
        let output = completed["response"]["output"].as_array().unwrap();
        assert_eq!(output.len(), 4);
        assert_eq!(output[3]["type"], "custom_tool_call");
        assert_eq!(output[3]["input"], "P");
        assert_eq!(
            converter.usage(),
            Some(Usage {
                input: 10,
                output: 5,
                cache_read: 40,
                cache_write: 0
            })
        );
    }

    #[test]
    fn length_finish_is_incomplete() {
        let mut converter = StreamConverter::new("r1", "m", 1, HashSet::new());
        converter.start();
        converter.push_chunk(
            &json!({"choices": [{"delta": {"content": "x"}, "finish_reason": "length"}]}),
        );
        let last = events(&converter.finish()).pop().unwrap();
        assert_eq!(last["type"], "response.incomplete");
        assert_eq!(
            last["response"]["incomplete_details"]["reason"],
            "max_output_tokens"
        );
    }
}

#[cfg(test)]
mod nested_semantic_tests {
    use super::*;

    fn request() -> Value {
        json!({
            "input":[
                {"type":"message","role":"user","id":"m1","status":"completed","content":[
                    {"type":"input_text","text":"look","id":"t1","status":"completed"},
                    {"type":"input_image","image_url":"data:image/png;base64,AA","detail":"high"}
                ]},
                {"type":"message","role":"assistant","id":"m2","status":"completed","content":[{"type":"output_text","text":"answer","annotations":[]}]},
                {"type":"function_call","id":"fc1","status":"completed","call_id":"c1","name":"f","arguments":"{\"future_semantic_requirement\":\"tool-data\"}"},
                {"type":"function_call_output","id":"o1","status":"completed","call_id":"c1","output":[{"type":"input_text","text":"result"}]},
                {"type":"reasoning","id":"r1","status":"completed","summary":[]},
                {"type":"custom_tool_call","id":"fc2","status":"completed","call_id":"c2","name":"raw","input":"raw-data"},
                {"type":"custom_tool_call_output","id":"o2","status":"completed","call_id":"c2","output":"done"}
            ],
            "tools":[
                {"type":"function","name":"f","description":"run","strict":true,"parameters":{"type":"object","properties":{"future_semantic_requirement":{"type":"string"}},"x-schema-extension":"preserved"}},
                {"type":"custom","name":"raw","description":"raw","format":{"type":"text"}}
            ],
            "tool_choice":{"type":"function","name":"f"}
        })
    }

    #[test]
    fn nested_unknown_fields_are_rejected_at_every_conversion_node() {
        for pointer in [
            "/input/0",
            "/input/0/content/0",
            "/input/0/content/1",
            "/input/1/content/0",
            "/input/2",
            "/input/3",
            "/input/3/output/0",
            "/input/4",
            "/input/5",
            "/input/6",
            "/tools/0",
            "/tools/1",
            "/tools/1/format",
            "/tool_choice",
        ] {
            let mut payload = request();
            payload
                .pointer_mut(pointer)
                .unwrap()
                .as_object_mut()
                .unwrap()
                .insert("future_semantic_requirement".into(), json!("must-preserve"));
            let error = responses_to_chat(&payload, "m", false)
                .err()
                .unwrap_or_else(|| panic!("accepted {pointer}"));
            assert!(
                error.contains("future_semantic_requirement"),
                "{pointer}: {error}"
            );
        }
    }

    #[test]
    fn historical_citation_annotations_require_native_responses() {
        let mut payload = request();
        payload["input"][1]["content"][0]["annotations"] = json!([{
            "type":"url_citation","start_index":0,"end_index":6,
            "url":"https://example.com/evidence","title":"source"
        }]);
        let error = responses_to_chat(&payload, "m", false).err().unwrap();
        assert!(error.contains("annotations"));
    }

    #[test]
    fn known_metadata_and_verbatim_schema_arguments_preserve_normal_conversion() {
        let payload = request();
        let converted = responses_to_chat(&payload, "m", false).unwrap().body;
        assert_eq!(converted["messages"][0]["content"][0]["text"], "look");
        assert_eq!(
            converted["messages"][0]["content"][1]["image_url"],
            json!({"url":"data:image/png;base64,AA","detail":"high"})
        );
        assert_eq!(converted["messages"][1]["content"], "answer");
        assert_eq!(
            converted["messages"][1]["tool_calls"][0]["function"]["arguments"],
            payload["input"][2]["arguments"]
        );
        assert_eq!(
            converted["tools"][0]["function"]["parameters"],
            payload["tools"][0]["parameters"]
        );
        assert_eq!(converted["tools"][0]["function"]["strict"], true);
        assert_eq!(converted["tool_choice"]["function"]["name"], "f");
        for (key, value) in [("id", json!(42)), ("status", json!("future-status"))] {
            let mut bad = payload.clone();
            bad["input"][0][key] = value;
            assert!(responses_to_chat(&bad, "m", false).is_err());
        }
    }
}
