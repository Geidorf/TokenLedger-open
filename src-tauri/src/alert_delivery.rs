// 提醒的投递：桌面通知 + webhook 转发。
//
// 预算提醒与用量异常提醒各自算完 `PlannedAlert` 之后要做同一件事：
//
// 1. 逐条发桌面通知——**发失败只记日志**，不能因为通知发不出去就让整轮提醒失败；
// 2. 无论通知成功与否，都按各自的 `AlertKind` 转发 webhook（用户可能只开了 webhook）。
//
// 这两条是策略，不是实现细节：以前它写在两个模块的 `run_alerts` 里各一份，改一处忘另一处时，
// 某一类提醒就会在某条路径上悄悄不发 webhook。
//
// 两类 `PlannedAlert` 的字段不同（预算用 `rule_id`，异常用 `id`），所以这里只要它们能回答
// 「标题、正文、可选费用」——这正是投递需要的全部。

use std::path::Path;

use crate::quota::alerts::AlertNotifier;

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
