use chrono::{DateTime, Local};
use rusqlite::Connection;
use serde_json::Value;

use crate::app_paths::AppContext;
use crate::pricing::load_prices_read_only;
use crate::usage::{
    gateway_overlay, get_local_stats_v2_snapshot_with_entity_at_mode, LocalStatsQuery,
    NormalizedStatsQuery,
};

pub(crate) struct QueryLedger {
    pub(crate) connection: Connection,
    pub(crate) prices: Value,
    pub(crate) freshness: crate::query_snapshot::Freshness,
    pub(super) gateway: bool,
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

    pub(crate) fn stats(
        &self,
        app: &AppContext,
        query: LocalStatsQuery,
        now: DateTime<Local>,
    ) -> Result<Value, String> {
        let query = NormalizedStatsQuery::from_query(query)?;
        Ok(
            get_local_stats_v2_snapshot_with_entity_at_mode(app, query, None, now, Some(self))?
                .stats,
        )
    }
}
