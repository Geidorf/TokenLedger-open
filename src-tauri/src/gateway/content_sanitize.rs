//! 内容采样的**脱敏原语**：把任意 JSON 正文/工具参数压成「结构 + 计数」的干净文本。
//!
//! 从 `content_capture.rs` 拆出的第三块。它是这条链路上唯一决定「什么能留下、什么必须丢掉」的
//! 地方：字符串只按类型留占位、附件按安全媒体类型标记、超限以中性提示替代原文，
//! 并且全程受字节上限约束（`JsonSink`）。
//!
//! 单独成文件的理由是**依赖方向**：正文捕获（`content_capture`）与流式累积（`content_stream`）
//! 都要用它，如果把它留在捕获模块里，两个模块就会互相引用——那是最难察觉的耦合形式。

use serde_json::{json, Map, Value};

pub(super) const ATTACHMENT_TYPE: &str = "attachment";
pub(super) const MAX_DEPTH: usize = 128;
pub(super) const NONSTREAM_INVALID: crate::language::Text = crate::language::Text::new(
    "正文不可解析或已截断，未保存原文。",
    "The body could not be parsed or was cut off, so the original text was not saved.",
);
pub(super) const SANITIZE_OVERSIZE: crate::language::Text = crate::language::Text::new(
    "正文超过采样上限，未保存原文。",
    "The body is over the sampling limit, so the original text was not saved.",
);
pub(super) const STREAM_OVERSIZE: crate::language::Text = crate::language::Text::new(
    "采样内容超过上限，已截断。",
    "The sampled content is over the limit and was cut.",
);

pub(super) fn empty_or_notice(max_bytes: usize, notice: &str) -> String {
    if max_bytes >= 2 {
        neutral_json(max_bytes, notice)
    } else {
        String::new()
    }
}

pub(super) fn neutral_json(max_bytes: usize, notice: &str) -> String {
    if max_bytes < 2 {
        return String::new();
    }
    let value = json!({"notice": notice});
    let Ok(rendered) = serde_json::to_string(&value) else {
        return "{}".to_string();
    };
    if rendered.len() <= max_bytes {
        rendered
    } else {
        "{}".to_string()
    }
}

pub(super) struct JsonSink {
    pub(super) output: String,
    pub(super) max_bytes: usize,
    pub(super) overflow: bool,
    /// Set when an encoded tool argument could not be parsed and was omitted.
    pub(super) dropped: bool,
}

impl JsonSink {
    pub(super) fn new(max_bytes: usize) -> Self {
        Self {
            output: String::new(),
            max_bytes,
            overflow: false,
            dropped: false,
        }
    }

    pub(super) fn finish(self) -> String {
        self.output
    }

    pub(super) fn raw(&mut self, value: &str) -> bool {
        if self.overflow {
            return false;
        }
        if value.len() > self.max_bytes.saturating_sub(self.output.len()) {
            self.overflow = true;
            return false;
        }
        self.output.push_str(value);
        true
    }

    pub(super) fn quoted(&mut self, value: &str) -> bool {
        if !self.raw("\"") {
            return false;
        }
        for character in value.chars() {
            let written = match character {
                '"' => self.raw("\\\""),
                '\\' => self.raw("\\\\"),
                '\u{08}' => self.raw("\\b"),
                '\u{0c}' => self.raw("\\f"),
                '\n' => self.raw("\\n"),
                '\r' => self.raw("\\r"),
                '\t' => self.raw("\\t"),
                '\u{00}'..='\u{1f}' => {
                    let escaped = format!("\\u{:04x}", character as u32);
                    self.raw(&escaped)
                }
                _ => {
                    let mut buffer = [0; 4];
                    self.raw(character.encode_utf8(&mut buffer))
                }
            };
            if !written {
                return false;
            }
        }
        self.raw("\"")
    }

    pub(super) fn attachment(&mut self, media_type: &str, size: Option<u64>) -> bool {
        if !self.raw("{\"type\":\"") || !self.raw(ATTACHMENT_TYPE) {
            return false;
        }
        if !self.raw("\",\"media_type\":") || !self.quoted(media_type) {
            return false;
        }
        if !self.raw(",\"size_bytes\":") {
            return false;
        }
        (match size {
            Some(size) => self.raw(&size.to_string()),
            None => self.raw("null"),
        }) && self.raw("}")
    }
}

pub(super) fn write_sanitized(sink: &mut JsonSink, value: &Value, depth: usize) -> Result<(), ()> {
    if sink.overflow {
        return Err(());
    }
    if depth > MAX_DEPTH {
        sink.overflow = true;
        return Err(());
    }
    if let Some((media_type, size)) = attachment_marker(value) {
        return sink.attachment(&media_type, size).then_some(()).ok_or(());
    }
    match value {
        Value::Null => sink.raw("null"),
        Value::Bool(value) => sink.raw(if *value { "true" } else { "false" }),
        Value::Number(value) => sink.raw(&value.to_string()),
        Value::String(value) => sink.quoted(value),
        Value::Array(values) => {
            if !sink.raw("[") {
                return Err(());
            }
            for (index, value) in values.iter().enumerate() {
                if index != 0 && !sink.raw(",") {
                    return Err(());
                }
                write_sanitized(sink, value, depth + 1)?;
            }
            sink.raw("]")
        }
        Value::Object(values) => {
            if !sink.raw("{") {
                return Err(());
            }
            for (index, (key, value)) in values.iter().enumerate() {
                if index != 0 && !sink.raw(",") {
                    return Err(());
                }
                if !sink.quoted(key) || !sink.raw(":") {
                    return Err(());
                }
                match encoded_arguments(values, key, value) {
                    Some(encoded) => write_encoded_arguments(sink, encoded, depth + 1)?,
                    None => write_sanitized(sink, value, depth + 1)?,
                }
            }
            sink.raw("}")
        }
    }
    .then_some(())
    .ok_or(())
}

pub(super) fn encoded_arguments<'a>(
    object: &Map<String, Value>,
    key: &str,
    value: &'a Value,
) -> Option<&'a str> {
    if key != "arguments" || !object.get("name").is_some_and(Value::is_string) {
        return None;
    }
    value.as_str()
}

/// 把脱敏后的参数字档写回成字符串；不是合法 JSON 的参数一律写成空串，而不是原样保留。
pub(super) fn write_encoded_arguments(
    sink: &mut JsonSink,
    encoded: &str,
    depth: usize,
) -> Result<(), ()> {
    if encoded.is_empty() {
        return sink.quoted("").then_some(()).ok_or(());
    }
    let Ok(parsed) = serde_json::from_str::<Value>(encoded) else {
        sink.dropped = true;
        return sink.quoted("").then_some(()).ok_or(());
    };
    let mut inner = JsonSink::new(sink.max_bytes.saturating_sub(sink.output.len()));
    if write_sanitized(&mut inner, &parsed, depth).is_err() || inner.overflow {
        sink.overflow = true;
        return Err(());
    }
    sink.dropped |= inner.dropped;
    sink.quoted(&inner.finish()).then_some(()).ok_or(())
}

pub(super) fn attachment_marker(value: &Value) -> Option<(String, Option<u64>)> {
    let object = value.as_object()?;
    let kind = object.get("type").and_then(Value::as_str).unwrap_or("");

    if kind == "file" {
        if let Some(file) = object.get("file") {
            return Some((
                inline_media_type(file, &kind_media_type(kind, object)),
                file.as_object()
                    .and_then(object_payload_size)
                    .or_else(|| explicit_size(value)),
            ));
        }
    }
    if let Some(inline) = object
        .get("inlineData")
        .or_else(|| object.get("inline_data"))
    {
        return Some((
            inline_media_type(inline, "application/octet-stream"),
            inline_size(inline),
        ));
    }
    if let Some(file) = object.get("fileData").or_else(|| object.get("file_data")) {
        return Some((
            inline_media_type(file, "application/octet-stream"),
            explicit_size(file),
        ));
    }
    if let Some(source) = object.get("source").and_then(Value::as_object) {
        // Documents can carry text/content sources; the body itself must
        // never reach the sample, so every document source counts as an
        // attachment.
        if kind == "document" || is_attachment_source(source) {
            return Some((source_media_type(source, kind), source_size(source)));
        }
    }
    if kind == "document" && object.contains_key("source") {
        return Some((kind_media_type(kind, object), object_payload_size(object)));
    }
    if let Some(image) = object.get("image_url") {
        return Some((image_media_type(image, "image"), inline_size(image)));
    }
    if let Some(audio) = object.get("input_audio").or_else(|| object.get("audio")) {
        return Some((inline_media_type(audio, "audio"), inline_size(audio)));
    }
    if let Some(video) = object.get("video_url") {
        return Some((image_media_type(video, "video"), inline_size(video)));
    }

    let attachment_kind = matches!(
        kind,
        "image_url"
            | "input_image"
            | "input_file"
            | "input_audio"
            | "file"
            | "image"
            | "audio"
            | "video"
            | "document"
    );
    let has_payload = [
        "data",
        "base64",
        "url",
        "file_data",
        "file_url",
        "file_id",
        "fileId",
        "filename",
    ]
    .iter()
    .any(|key| object.contains_key(*key));
    if attachment_kind && (has_payload || matches!(kind, "input_image" | "input_file")) {
        return Some((kind_media_type(kind, object), object_payload_size(object)));
    }
    None
}

pub(super) fn is_attachment_source(source: &Map<String, Value>) -> bool {
    let kind = source.get("type").and_then(Value::as_str).unwrap_or("");
    matches!(kind, "base64" | "url" | "file")
        && ["data", "url", "file_id", "fileId"]
            .iter()
            .any(|key| source.contains_key(*key))
}

pub(super) fn kind_media_type(kind: &str, object: &Map<String, Value>) -> String {
    let fallback = match kind {
        "image" | "image_url" | "input_image" => "image",
        "audio" | "input_audio" => "audio",
        "video" => "video",
        "file" | "input_file" | "document" => "application/octet-stream",
        _ => "application/octet-stream",
    };
    object
        .get("media_type")
        .or_else(|| object.get("mimeType"))
        .or_else(|| object.get("mime_type"))
        .and_then(Value::as_str)
        .map(|value| safe_media_type(value, fallback))
        .unwrap_or_else(|| fallback.to_string())
}

pub(super) fn source_media_type(source: &Map<String, Value>, parent_kind: &str) -> String {
    let fallback = match parent_kind {
        "image" => "image",
        "audio" => "audio",
        "video" => "video",
        "document" => "application/octet-stream",
        _ => "application/octet-stream",
    };
    source
        .get("media_type")
        .or_else(|| source.get("mimeType"))
        .or_else(|| source.get("mime_type"))
        .and_then(Value::as_str)
        .map(|value| safe_media_type(value, fallback))
        .unwrap_or_else(|| fallback.to_string())
}

pub(super) fn inline_media_type(value: &Value, fallback: &str) -> String {
    value
        .get("mimeType")
        .or_else(|| value.get("mime_type"))
        .or_else(|| value.get("media_type"))
        .and_then(Value::as_str)
        .map(|value| safe_media_type(value, fallback))
        .unwrap_or_else(|| fallback.to_string())
}

pub(super) fn image_media_type(value: &Value, fallback: &str) -> String {
    if let Some(text) = value.as_str() {
        return data_uri_media_type(text).unwrap_or_else(|| fallback.to_string());
    }
    value
        .get("url")
        .and_then(Value::as_str)
        .and_then(data_uri_media_type)
        .or_else(|| {
            value
                .get("media_type")
                .or_else(|| value.get("mimeType"))
                .and_then(Value::as_str)
                .map(|value| safe_media_type(value, fallback))
        })
        .unwrap_or_else(|| fallback.to_string())
}

pub(super) fn safe_media_type(value: &str, fallback: &str) -> String {
    if value.len() <= 128
        && !value.is_empty()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"/+-.;=_.*".contains(&byte))
    {
        value.to_string()
    } else {
        fallback.to_string()
    }
}

pub(super) fn data_uri_media_type(value: &str) -> Option<String> {
    let rest = value.strip_prefix("data:")?;
    let end = rest.find([';', ','])?;
    let media_type = &rest[..end];
    (!media_type.is_empty()).then(|| safe_media_type(media_type, "application/octet-stream"))
}

pub(super) fn explicit_size(value: &Value) -> Option<u64> {
    explicit_object_size(value.as_object()?)
}

pub(super) fn explicit_object_size(value: &Map<String, Value>) -> Option<u64> {
    value
        .get("size_bytes")
        .or_else(|| value.get("sizeBytes"))
        .or_else(|| value.get("fileSize"))
        .or_else(|| value.get("size"))
        .and_then(Value::as_u64)
}

pub(super) fn inline_size(value: &Value) -> Option<u64> {
    if let Some(text) = value.as_str() {
        return data_uri_payload_size(text);
    }
    explicit_size(value).or_else(|| {
        value
            .get("data")
            .or_else(|| value.get("base64"))
            .and_then(Value::as_str)
            .map(payload_size)
            .or_else(|| {
                value
                    .get("url")
                    .and_then(Value::as_str)
                    .and_then(data_uri_payload_size)
            })
    })
}

pub(super) fn source_size(source: &Map<String, Value>) -> Option<u64> {
    explicit_object_size(source).or_else(|| {
        source.get("data").and_then(Value::as_str).map(|data| {
            let is_text_source = source.get("type").and_then(Value::as_str) == Some("text");
            if is_text_source {
                data.len() as u64
            } else {
                payload_size(data)
            }
        })
    })
}

pub(super) fn object_payload_size(object: &Map<String, Value>) -> Option<u64> {
    explicit_object_size(object).or_else(|| {
        ["data", "base64"]
            .iter()
            .find_map(|key| object.get(*key).and_then(Value::as_str).map(payload_size))
            .or_else(|| {
                ["url", "file_url", "file_data"].iter().find_map(|key| {
                    object
                        .get(*key)
                        .and_then(Value::as_str)
                        .and_then(data_uri_payload_size)
                })
            })
    })
}

pub(super) fn data_uri_payload_size(value: &str) -> Option<u64> {
    value.starts_with("data:").then(|| payload_size(value))
}

pub(super) fn sanitize_argument(value: &str, max_bytes: usize) -> Option<(String, bool)> {
    if max_bytes == 0 {
        return Some((String::new(), !value.is_empty()));
    }
    let parsed = serde_json::from_str::<Value>(value).ok()?;
    let mut sink = JsonSink::new(max_bytes);
    write_sanitized(&mut sink, &parsed, 0).ok()?;
    let dropped = sink.dropped;
    Some((sink.finish(), dropped))
}

pub(super) fn payload_size(value: &str) -> u64 {
    let payload = value
        .find(',')
        .filter(|_| value.starts_with("data:"))
        .map_or(value, |comma| &value[comma + 1..]);
    let mut characters = 0u64;
    let mut padding = 0u64;
    for byte in payload.bytes() {
        if byte.is_ascii_whitespace() {
            continue;
        }
        characters = characters.saturating_add(1);
        if byte == b'=' {
            padding = padding.saturating_add(1);
        }
    }
    if characters == 0 {
        return 0;
    }
    characters
        .saturating_add(3)
        .saturating_div(4)
        .saturating_mul(3)
        .saturating_sub(padding)
}
