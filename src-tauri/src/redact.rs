//! 不把敏感信息带出去的两处口径：
//!
//! 1. `Debug` for values that carry a secret: the secret's field prints only
//!    whether it is set, so a stray `{:?}` in a log or a panic message never
//!    carries a key, password or token.
//! 2. 通知与托盘标题里的自由文字：预算、额度告警与用量异常三处都会把用户配置或上游来源里
//!    的名字带进系统通知。名字里可能藏着路径、URL、账号或金额，取值前必须过同一道闸。

use std::fmt;

/// A secret string as `Debug` shows it: `""` when empty, else a mask.
pub struct Hidden<'a>(pub &'a str);

impl fmt::Debug for Hidden<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.0.is_empty() {
            f.write_str("\"\"")
        } else {
            f.write_str("<redacted>")
        }
    }
}

/// 系统通知里允许出现的最长自由文字（字符数）。
pub(crate) const MAX_NOTIFICATION_LABEL_CHARS: usize = 32;

/// 通知/托盘里可用的标签：去掉首尾空白后必须非空、不超长、且不含任何
/// 控制字符或可能标识路径 / URL / 账号 / 金额的符号。
///
/// 预算提醒、额度告警与用量异常共用这一道闸：此前三个模块各写一份相同实现，
/// 注释靠「和预算那边一致」维持同步——新增一个可疑字符时漏改一处就等于放行。
pub(crate) fn notification_label(value: &str) -> Option<String> {
    let trimmed = value.trim();
    let shown = !trimmed.is_empty()
        && trimmed.chars().count() <= MAX_NOTIFICATION_LABEL_CHARS
        && is_plain_label(trimmed);
    shown.then(|| trimmed.to_string())
}

/// 不含控制字符，也不含可能标识路径 / URL / 账号 / 金额的符号。
pub(crate) fn is_plain_label(value: &str) -> bool {
    !value.chars().any(|ch| {
        ch.is_control() || matches!(ch, '/' | '\\' | '@' | ':' | '$' | '¥' | '€' | '£' | '~')
    })
}

/// An optional secret string as `Debug` shows it.
pub fn hidden_opt(value: &Option<String>) -> Option<Hidden<'_>> {
    value.as_deref().map(Hidden)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_secret_prints_only_whether_it_is_set() {
        assert_eq!(format!("{:?}", Hidden("sk-live-secret")), "<redacted>");
        assert_eq!(format!("{:?}", Hidden("")), "\"\"");
        assert_eq!(format!("{:?}", hidden_opt(&None)), "None");
        assert_eq!(
            format!("{:?}", hidden_opt(&Some("pw".into()))),
            "Some(<redacted>)"
        );
    }

    #[test]
    fn notification_labels_keep_plain_names() {
        assert_eq!(notification_label("  Claude  "), Some("Claude".to_string()));
        assert_eq!(notification_label("团队账号"), Some("团队账号".to_string()));
    }

    #[test]
    fn notification_labels_reject_paths_urls_accounts_and_amounts() {
        for rejected in [
            "~/.claude/settings.json",
            "C:/Users/me/app",
            "\\server\\share",
            "https://example.com/usage",
            "me@example.com",
            "sk:live",
            "$12.00",
            "平衡 ¥30",
            "€20",
            "£5",
            "配额~1",
        ] {
            assert_eq!(notification_label(rejected), None, "{rejected}");
        }
    }

    #[test]
    fn notification_labels_reject_empty_control_and_overlong_text() {
        assert_eq!(notification_label(""), None);
        assert_eq!(notification_label("   "), None);
        assert_eq!(notification_label("a\nb"), None);
        assert_eq!(notification_label("a\u{7}b"), None);
        let longest = "x".repeat(MAX_NOTIFICATION_LABEL_CHARS);
        assert_eq!(notification_label(&longest), Some(longest.clone()));
        assert_eq!(
            notification_label(&("x".repeat(MAX_NOTIFICATION_LABEL_CHARS + 1))),
            None
        );
    }
}
