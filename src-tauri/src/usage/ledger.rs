use rusqlite::Connection;
use serde_json::Value;

use crate::app_paths::AppContext;
use crate::pricing::load_prices_read_only;
use crate::usage::gateway_overlay;

pub(crate) struct QueryLedger {
    pub(crate) connection: Connection,
    pub(crate) prices: Value,
    pub(crate) freshness: crate::query_snapshot::Freshness,
    pub(super) gateway: bool,
}

pub(crate) struct RecordedNames {
    pub(crate) tools: Vec<String>,
    pub(crate) models: Vec<String>,
}

impl QueryLedger {
    pub(crate) fn open(app: &AppContext) -> Result<Self, String> {
        let (connection, freshness, gateway) =
            gateway_overlay::open_query_connection(&app.existing_db_path())?;
        let prices = load_prices_read_only(app, &connection);
        Ok(Self {
            connection,
            prices,
            freshness,
            gateway,
        })
    }

    /// 账本里出现过的 Agent 与模型，写法与账本里相同，按名称排序。
    pub(crate) fn recorded_names(&self) -> Result<RecordedNames, String> {
        let distinct = |column: &str| {
            self.connection
                .prepare(&format!(
                    "SELECT DISTINCT {column} FROM token_logs ORDER BY 1"
                ))?
                .query_map([], |row| row.get(0))?
                .collect::<rusqlite::Result<Vec<String>>>()
        };
        let read = || {
            Ok(RecordedNames {
                tools: distinct("tool")?,
                models: distinct("model")?,
            })
        };
        read().map_err(|error: rusqlite::Error| error.to_string())
    }
}
