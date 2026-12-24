//! 额度的剩余百分比怎么取整、算哪一档：托盘徽章、额度提醒、命令行与 MCP 都从这里取，
//! 与前端、安卓、编辑器扩展对同一份 `fixtures/quota-display-v1/cases.json`。

/// 剩余低于这个百分比算告急。
pub(crate) const CRITICAL_BELOW: u8 = 20;
/// 剩余低于这个百分比算偏紧。
const TIGHT_BELOW: u8 = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum QuotaLevel {
    Critical,
    Tight,
    Plenty,
}

impl QuotaLevel {
    /// 按显示出来的整数分档，都是严格小于。
    pub(crate) fn of(remaining: u8) -> Self {
        if remaining < CRITICAL_BELOW {
            Self::Critical
        } else if remaining < TIGHT_BELOW {
            Self::Tight
        } else {
            Self::Plenty
        }
    }

    /// 界面英文文案里的同一个词（`widgetCard.tier.*`）；MCP 的指引是英文。
    pub(crate) fn word(self) -> &'static str {
        match self {
            Self::Critical => "critical",
            Self::Tight => "tight",
            Self::Plenty => "plenty",
        }
    }
}

/// 显示出来的剩余百分比：先对已用取整再取差，已用与剩余两个数总能凑成 100。
pub(crate) fn shown_remaining(used: f64) -> u8 {
    (100.0 - used.round()).clamp(0.0, 100.0) as u8
}
