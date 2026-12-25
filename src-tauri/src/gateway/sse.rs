//! 上游 SSE 的分行与资源边界。
//!
//! 单行不超过 1MiB、单事件不超过 2MiB，这是**网关对上游的统一口径**（ADR-ARCH-500）：
//! 转发主路径用 [`SseLines`]，超限返回 Err；内容采样旁路（`content_capture`）自己按字节累积，
//! 超限丢弃该行/事件并标记 truncated。上限只有这一份，失败策略有意不同。

pub(super) const MAX_SSE_LINE_BYTES: usize = 1024 * 1024;
pub(super) const MAX_SSE_EVENT_BYTES: usize = 2 * 1024 * 1024;

/// Split into complete lines without permitting an unterminated line or
/// multi-line event to retain unbounded memory. CRLF counts toward the limits.
#[derive(Default)]
pub(super) struct SseLines {
    buffer: Vec<u8>,
    event_bytes: usize,
}

impl SseLines {
    pub(super) fn push(&mut self, chunk: &[u8]) -> Result<Vec<String>, String> {
        let mut lines = Vec::new();
        for part in chunk.split_inclusive(|byte| *byte == b'\n') {
            if part.len() > MAX_SSE_LINE_BYTES.saturating_sub(self.buffer.len()) {
                return Err(msg!(
                    "上游 SSE 单行超过 1MiB。",
                    "A line of the upstream SSE stream is larger than 1 MiB."
                ));
            }
            if part.len() > MAX_SSE_EVENT_BYTES.saturating_sub(self.event_bytes) {
                return Err(msg!(
                    "上游 SSE 单事件超过 2MiB。",
                    "An event of the upstream SSE stream is larger than 2 MiB."
                ));
            }
            self.event_bytes += part.len();
            self.buffer.extend_from_slice(part);
            if part.last() == Some(&b'\n') {
                let text = String::from_utf8_lossy(&self.buffer)
                    .trim_end_matches(['\n', '\r'])
                    .to_string();
                self.buffer.clear();
                if text.is_empty() {
                    self.event_bytes = 0;
                }
                lines.push(text);
            }
        }
        Ok(lines)
    }

    pub(super) fn finish(&mut self) -> Option<String> {
        if self.buffer.is_empty() {
            return None;
        }
        let text = String::from_utf8_lossy(&self.buffer)
            .trim_end_matches('\r')
            .to_string();
        self.buffer.clear();
        self.event_bytes = 0;
        Some(text)
    }
}

/// 内容的开头像不像事件流；`None` 是还看不出来，要再读几个字节。
pub(super) fn looks_like_sse(head: &[u8]) -> Option<bool> {
    const FIELDS: [&[u8]; 5] = [b":", b"data:", b"event:", b"id:", b"retry:"];
    let start = head.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(head);
    let start = start.trim_ascii_start();
    if FIELDS.iter().any(|field| start.starts_with(field)) {
        Some(true)
    } else if FIELDS.iter().any(|field| field.starts_with(start)) {
        None
    } else {
        Some(false)
    }
}

pub(super) fn sse_data(line: &str) -> Option<&str> {
    line.strip_prefix("data:").map(str::trim_start)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_streams_are_told_from_other_replies_by_their_first_bytes() {
        for head in ["data: {}", "\n\nevent: x", ": keep-alive", "\u{feff}id: 1"] {
            assert_eq!(looks_like_sse(head.as_bytes()), Some(true), "{head}");
        }
        for head in ["", "\r\n", "da", "ev"] {
            assert_eq!(looks_like_sse(head.as_bytes()), None, "{head}");
        }
        for head in ["<!doctype html>", "{\"error\":1}", "database"] {
            assert_eq!(looks_like_sse(head.as_bytes()), Some(false), "{head}");
        }
    }

    #[test]
    fn sse_lines_keep_partial_tail() {
        let mut lines = SseLines::default();
        assert_eq!(lines.push(b"data: {\"a\"").unwrap(), Vec::<String>::new());
        assert_eq!(
            lines.push(b":1}\r\n\ndata: [DO").unwrap(),
            vec!["data: {\"a\":1}".to_string(), String::new()]
        );
        assert_eq!(lines.finish().as_deref(), Some("data: [DO"));
    }
}
