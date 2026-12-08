// 提醒的投递：桌面通知 + webhook 转发。
//
// 预算、额度与用量异常三类提醒各自算完 `PlannedAlert` 之后要做同一件事：
//
// 1. 逐条发桌面通知——**发失败只记日志**，不能因为通知发不出去就让整轮提醒失败；
// 2. 无论通知成功与否，都按各自的 `AlertKind` 转发 webhook（用户可能只开了 webhook）。
//
// 这两条是策略，不是实现细节：以前它写在多个模块的 `run_alerts` 里各一份，改一处忘另一处时，
// 某一类提醒就会在某条路径上悄悄不发 webhook。
//
// 三类提醒共用同一个 `PlannedAlert`（ADR-ARCH-532），投递只需要「标题、正文、可选费用」；
// 来源标识 `source_id` 只给调用方对账用，投递本身不读它。

use std::path::Path;

use crate::quota::alerts::AlertNotifier;

/// 一条计划要发的提醒（三类提醒共用，ADR-ARCH-532）。
///
/// 此前 `budget.rs`、`quota/alerts.rs`、`usage_anomaly.rs` 各定义一份：
/// 前两份字段逐字相同（含注释），第三份少一个 `cost` 字段，
/// 而标识字段名各不相同（`rule_id` / `provider_id` / `id`）——
/// 语义都是「这条提醒属于哪个来源」，且 `DeliverableAlert` 根本不读它。
/// 加一个字段要改三处，漏改一处只表现为「某类提醒的 webhook 少了费用」。
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PlannedAlert {
    /// 提醒所属的来源标识：预算规则 id / 额度 provider id / 异常发现 id。
    pub source_id: String,
    pub title: String,
    pub body: String,
    /// 费用文本，只给「显式开启」的 webhook 用；永远不进桌面通知。
    /// 额度提醒没有费用数字，传 `None`。
    pub cost: Option<String>,
}

impl DeliverableAlert for PlannedAlert {
    fn title(&self) -> &str {
        &self.title
    }
    fn body(&self) -> &str {
        &self.body
    }
    fn cost(&self) -> Option<&str> {
        self.cost.as_deref()
    }
}

/// 一条可以投递的提醒：投递只关心这三样。
pub(crate) trait DeliverableAlert {
    fn title(&self) -> &str;
    fn body(&self) -> &str;
    /// 费用文本，只给「显式开启」的 webhook 用；永远不进桌面通知。
    fn cost(&self) -> Option<&str>;
}

/// 把计划好的提醒逐条投递出去。
pub(crate) fn deliver_alerts<A: DeliverableAlert>(
    app_data_dir: &Path,
    kind: crate::alert_webhook::AlertKind,
    notifier: &dyn AlertNotifier,
    log_label: &str,
    alerts: &[A],
) {
    for alert in alerts {
        if let Err(error) = notifier.notify(alert.title(), alert.body()) {
            log::warn!("{log_label} notification failed: {error}");
        }
        crate::alert_webhook::forward(
            app_data_dir,
            kind,
            alert.title(),
            alert.body(),
            alert.cost(),
        );
    }
}
