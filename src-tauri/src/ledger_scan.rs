//! 一次完整的本机扫描：打开账本、扫各工具、更新缓存与项目索引、找出新出现的模型价格。
//!
//! 手动刷新、命令行与后台调度走同一条流程；之后要不要同步云端、通知谁，由调用方决定。

use std::fmt;

use serde_json::{json, Value};

use crate::app_paths::AppContext;
use crate::pricing::auto_discovered_price_keys;
use crate::scanner::ScanOutcome;
use crate::{cache, db, project_index, scanner, settings};

pub(crate) struct LedgerScan {
    pub outcome: ScanOutcome,
    /// 搭上了另一处正在跑的扫描：入库、清缓存与后续动作都由那一处负责。
    pub joined_existing: bool,
    /// 扫描前后自动估价的条目有增有减，看板上的费用需要重算。
    pub prices_changed: bool,
    /// 这次扫描后价格表里多出来的估价条目（按名称排序）。
    pub discovered_price_models: Vec<String>,
}

pub(crate) enum LedgerScanError {
    /// 账本打不开，本轮什么都没做。
    Ledger(String),
    /// 账本可用，扫描本身失败。
    Scan(String),
}

impl fmt::Display for LedgerScanError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Ledger(error) | Self::Scan(error) => f.write_str(error),
        }
    }
}

pub(crate) fn scan(app: &AppContext) -> Result<LedgerScan, LedgerScanError> {
    let db_path = app.db_path();
    db::init_db(&db_path).map_err(|error| LedgerScanError::Ledger(error.to_string()))?;
    let prices_before = auto_discovered_price_keys(app);

    let options = scanner::ScanOptions::from_settings(&settings::load_settings(app));
    let scan = scanner::run_scan_singleflight(&db_path, &options)
        .map_err(|error| LedgerScanError::Scan(error.to_string()))?;
    if scan.joined_existing {
        return Ok(LedgerScan {
            outcome: scan.outcome,
            joined_existing: true,
            prices_changed: false,
            discovered_price_models: Vec::new(),
        });
    }

    // 项目索引默认关闭；开着时也在自己的线程里解析，不占扫描。
    project_index::notify_scan_persisted(&db_path, scan.outcome.inserted > 0);
    if scan.outcome.inserted > 0 {
        cache::invalidate_all(&db_path);
    }
    let prices_after = auto_discovered_price_keys(app);
    let mut discovered_price_models: Vec<String> =
        prices_after.difference(&prices_before).cloned().collect();
    discovered_price_models.sort();
    Ok(LedgerScan {
        outcome: scan.outcome,
        joined_existing: false,
        prices_changed: prices_after != prices_before,
        discovered_price_models,
    })
}

impl LedgerScan {
    /// `refresh_scan` 命令与命令行 `refresh --json` 的返回值。
    pub(crate) fn to_json(&self) -> Value {
        json!({
            "success": true,
            "message": self.message(),
            "inserted": self.outcome.inserted,
            "codexRebuildDeferred": self.outcome.codex_rebuild_deferred,
            "codexRebuildFailedFiles": self.outcome.codex_rebuild_failed_files,
            "observedModels": self.outcome.discovered_models,
            "discoveredPriceModels": self.discovered_price_models,
            "shared": self.joined_existing
        })
    }

    fn message(&self) -> String {
        let prices = if self.discovered_price_models.is_empty() {
            String::new()
        } else {
            format!(
                " Discovered price entries: {} (fallback estimates; please verify).",
                self.discovered_price_models.len()
            )
        };
        if self.outcome.codex_rebuild_deferred {
            msg!(
                "Codex 历史重建已安全延期（{} 个源文件待处理）；旧账本已保留，稍后会自动重试。{prices}",
                "Rebuilding the Codex history was safely postponed ({} source files waiting). The old ledger was kept; it will be retried automatically.{prices}",
                self.outcome.codex_rebuild_failed_files
            )
        } else if self.joined_existing {
            format!(
                "Scan completed by an existing refresh. New records: {}",
                self.outcome.inserted
            )
        } else {
            format!(
                "Scan completed. New records: {}{prices}",
                self.outcome.inserted
            )
        }
    }
}
