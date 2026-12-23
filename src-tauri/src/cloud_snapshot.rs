//! 云端快照的「内容是否变化」判据与体积口径。
//!
//! 三处同步（路由、预算、用量维度）都按同一套规则决定「这份快照要不要再传一次」：
//!
//! - `content_key`：去掉 `generatedAt` 后的紧凑 JSON。时间戳每次生成都不同，拿它比较等于
//!   每次都「变了」，心跳会退化成无条件重传；反过来说，如果哪天要忽略的字段在两个模块里
//!   不一致，同一次改动会在一个模块里判成「没变」而在另一个模块里重传。
//! - `server_text_len`：按服务端 `octet_length(jsonb::text)` 的算法估算体积。估小了会被
//!   服务端拒绝，估大了会把能传的快照降到更细的粒度。
//!
//! 两份实现此前分别长在 `routing_publish` 与 `usage_dimensions_publish`（`content_key`
//! 还在 `budget::publish` 复制了一份），规则由注释维持一致。现在规则只有一份。

use std::time::Instant;

use serde_json::Value;

/// 一次成功发布的记账：同一 user + device + key 在心跳窗口内不重传。
///
/// budget::publish 与 routing_publish 此前各定义一份逐字相同的四字段结构。
/// 它承载的是**发布去重**这一条语义：两处的 TICK / HEARTBEAT 有意不同
///（预算 30 分钟、路由 60 秒），但「记什么」没有区别——
/// 哪天有人给其中一处加上「账号变了就清空」，另一处不会跟着改，
/// 而那类问题只在切换账号时出现。
#[derive(Clone)]
pub(crate) struct Published {
    pub(crate) user: String,
    pub(crate) device: String,
    pub(crate) key: String,
    pub(crate) at: Instant,
}

/// 服务器按 `octet_length(jsonb::text)` 量出来的长度：紧凑形式，加上 jsonb 在每个 `:`
/// 与项目之间的 `,` 后打印的一个空格。
pub(crate) fn server_text_len(snapshot: &Value) -> usize {
    fn separators(value: &Value) -> usize {
        match value {
            Value::Array(items) => {
                items.len().saturating_sub(1) + items.iter().map(separators).sum::<usize>()
            }
            Value::Object(map) => {
                map.len() * 2 - usize::from(!map.is_empty())
                    + map.values().map(separators).sum::<usize>()
            }
            _ => 0,
        }
    }
    snapshot.to_string().len() + separators(snapshot)
}

/// 去掉时间戳的快照文本：内容没变就不必在心跳之前重传。
pub(crate) fn content_key(snapshot: &Value) -> String {
    let mut copy = snapshot.clone();
    if let Some(object) = copy.as_object_mut() {
        object.remove("generatedAt");
    }
    copy.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn content_key_ignores_only_the_timestamp() {
        let one = json!({"generatedAt": "2026-10-24T00:00:00Z", "v": 1, "rows": [1, 2]});
        let two = json!({"generatedAt": "2026-10-24T01:00:00Z", "v": 1, "rows": [1, 2]});
        assert_eq!(content_key(&one), content_key(&two));

        let changed = json!({"generatedAt": "2026-10-24T00:00:00Z", "v": 2, "rows": [1, 2]});
        assert_ne!(content_key(&one), content_key(&changed));
    }

    #[test]
    fn content_key_keeps_a_payload_that_is_not_an_object() {
        assert_eq!(content_key(&json!([1, 2])), "[1,2]");
    }

    #[test]
    fn server_text_len_counts_jsonb_separator_spaces() {
        // 紧凑形式 `{"a":1}` 是 7 字节；jsonb::text 打印成 `{"a": 1}`，8 字节。
        assert_eq!(server_text_len(&json!({"a": 1})), 8);
        // 数组：紧凑 `[1,2]` 5 字节，加 1 个分隔空格。
        assert_eq!(server_text_len(&json!([1, 2])), 6);
        // 空容器不产生分隔符。
        assert_eq!(server_text_len(&json!({})), 2);
        assert_eq!(server_text_len(&json!([])), 2);
        // 标量没有分隔符。
        assert_eq!(server_text_len(&json!(1)), 1);
    }
}
