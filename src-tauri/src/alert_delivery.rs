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
use std::sync::OnceLock;

static NOTIFIER: OnceLock<Box<dyn AlertNotifier>> = OnceLock::new();

/// Delivery seam: production uses the Tauri notification plugin, tests record.
pub(crate) trait AlertNotifier: Send + Sync {
    fn notify(&self, title: &str, body: &str) -> Result<(), String>;
}

pub(crate) struct TauriNotifier(pub tauri::AppHandle);

/// 测试替身：告警通知的两种固定行为。
///
/// 三套告警（预算、周期报告、额度）的测试各自写了一份「记录通知」的实现，逐字相同。
/// 通知器的语义只有一条——「拿到标题与正文」——所以替身也只该有一份：改断言方式时
/// 三处测试一起跟上，而不是各自演化。
#[cfg(test)]
pub(crate) mod test_support {
    use super::AlertNotifier;
    use std::sync::Mutex;

    /// 记录每次通知的标题与正文；`notified()` 取一份快照用于断言。
    #[derive(Default)]
    pub(crate) struct RecordingNotifier(Mutex<Vec<(String, String)>>);

    impl RecordingNotifier {
        pub(crate) fn notified(&self) -> Vec<(String, String)> {
            self.0.lock().unwrap().clone()
        }
    }

    impl AlertNotifier for RecordingNotifier {
        fn notify(&self, title: &str, body: &str) -> Result<(), String> {
            self.0
                .lock()
                .unwrap()
                .push((title.to_string(), body.to_string()));
            Ok(())
        }
    }

    /// 永远失败的通知器：用来验证「发送失败不会推进去重状态」。
    pub(crate) struct FailingNotifier;

    impl AlertNotifier for FailingNotifier {
        fn notify(&self, _title: &str, _body: &str) -> Result<(), String> {
            Err("notification failed".to_string())
        }
    }
}

impl AlertNotifier for TauriNotifier {
    fn notify(&self, title: &str, body: &str) -> Result<(), String> {
        use tauri_plugin_notification::NotificationExt;
        // No sound: alerts stay silent and defer to the system's Do Not Disturb.
        self.0
            .notification()
            .builder()
            .title(title)
            .body(body)
            .show()
            .map_err(|error| error.to_string())
    }
}

pub(crate) fn install_notifier(notifier: Box<dyn AlertNotifier>) {
    let _ = NOTIFIER.set(notifier);
}

/// The installed notifier; `None` until the running app installs one, so tests of other
/// modules stay silent.
pub(crate) fn notifier() -> Option<&'static dyn AlertNotifier> {
    NOTIFIER.get().map(|notifier| notifier.as_ref())
}

/// 一条计划要发的提醒（三类提醒共用，ADR-ARCH-532）。
///
/// 此前 `budget.rs`、`quota/alerts.rs`、`usage_anomaly.rs` 各定义一份：
/// 前两份字段逐字相同（含注释），第三份少一个 `cost` 字段，
/// 而标识字段名各不相同（`rule_id` / `provider_id` / `id`）——
/// 语义都是「这条提醒属于哪个来源」，投递并不读它。
/// 加一个字段要改三处，漏改一处只表现为「某类提醒的 webhook 少了费用」。
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PlannedAlert {
    /// 提醒所属的来源标识：预算规则 id / 额度 provider id / 异常发现 id。
    pub source_id: String,
    pub title: String,
    /// 发到 webhook 的标题，只在与通知标题不同时给：webhook 可能是群聊，不带账号名。
    pub webhook_title: Option<String>,
    pub body: String,
    /// 费用文本，只给「显式开启」的 webhook 用；永远不进桌面通知。
    /// 额度提醒没有费用数字，传 `None`。
    pub cost: Option<String>,
}

/// 把计划好的提醒逐条投递出去。
pub(crate) fn deliver_alerts(
    app_data_dir: &Path,
    kind: crate::alert_webhook::AlertKind,
    notifier: &dyn AlertNotifier,
    log_label: &str,
    alerts: &[PlannedAlert],
) {
    for alert in alerts {
        if let Err(error) = notifier.notify(&alert.title, &alert.body) {
            log::warn!("{log_label} notification failed: {error}");
        }
        crate::alert_webhook::forward(
            app_data_dir,
            kind,
            alert.webhook_title.as_deref().unwrap_or(&alert.title),
            &alert.body,
            alert.cost.as_deref(),
        );
    }
}
