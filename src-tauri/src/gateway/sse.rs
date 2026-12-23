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
                return Err("上游 SSE 单行超过 1MiB。".into());
            }
            if part.len() > MAX_SSE_EVENT_BYTES.saturating_sub(self.event_bytes) {
                return Err("上游 SSE 单事件超过 2MiB。".into());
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

pub(super) fn sse_data(line: &str) -> Option<&str> {
    line.strip_prefix("data:").map(str::trim_start)
}

#[cfg(test)]
mod tests {
    use super::*;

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
