use rusqlite::{params, Connection, OptionalExtension, Result, Transaction};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

mod upgrade_snapshot;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanCheckpoint {
    pub source_kind: String,
    pub source_path: String,
    pub source_identity: String,
    pub size_bytes: i64,
    pub modified_ns: i64,
    pub processed_offset: i64,
}

/// Durable keyset cursor for provider databases. Unlike file checkpoints,
/// these cursors describe a logical row position and remain valid while a
/// WAL-backed SQLite file grows or is checkpointed in place.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanSourceCursor {
    pub source_kind: String,
    pub source_path: String,
    pub source_identity: String,
    pub cursor_primary: String,
    pub cursor_secondary: String,
    pub size_bytes: i64,
    pub modified_ns: i64,
    pub parser_version: i64,
}

/// Source identities that can be rebuilt from a complete Codex rollout
/// inventory. Legacy rows use the rollout file stem as `session_id`; rebuilt
/// rows use the root thread UUID. Keeping both sets makes a retry idempotent
/// without deleting unrelated or no-longer-reconstructable Codex history.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CodexRebuildPlan {
    pub legacy_session_ids: Vec<String>,
    pub root_session_ids: Vec<String>,
}

const CODEX_CHECKPOINT_SOURCE_PREFIX: &str = "codex-rollout-jsonl-";

/// Local schema version that adds the opt-in project index (T10.165; number
/// assigned by root on 2026-09-24 after v12 was found taken by T10.88).
pub(crate) const PROJECT_INDEX_SCHEMA_VERSION: i64 = 13;

/// v14 (T10.305): local-only revision fencing for delayed upload receipts.
const SYNC_REVISION_SCHEMA_VERSION: i64 = 14;
const SYNC_REVISION_TRIGGER_V14_SQL: &str = "
    CREATE TRIGGER token_logs_sync_revision
    AFTER UPDATE OF tool, model, input_tokens, output_tokens, cached_tokens,
        cache_write_tokens, timestamp, session_id, unique_key, cost_usd,
        machine_id, sync_status, cloud_user_id, synced_at ON token_logs
    WHEN NEW.sync_revision = OLD.sync_revision AND (NEW.sync_status = 0
        OR NEW.tool IS NOT OLD.tool OR NEW.model IS NOT OLD.model
        OR NEW.input_tokens IS NOT OLD.input_tokens
        OR NEW.output_tokens IS NOT OLD.output_tokens
        OR NEW.cached_tokens IS NOT OLD.cached_tokens
        OR NEW.cache_write_tokens IS NOT OLD.cache_write_tokens
        OR NEW.timestamp IS NOT OLD.timestamp
        OR NEW.session_id IS NOT OLD.session_id
        OR NEW.unique_key IS NOT OLD.unique_key
        OR NEW.cost_usd IS NOT OLD.cost_usd
        OR NEW.machine_id IS NOT OLD.machine_id)
    BEGIN
        UPDATE token_logs SET sync_revision = OLD.sync_revision + 1, sync_status = 0
        WHERE id = NEW.id;
    END;
";

/// v15 (T10.306c): cumulative reset generations and durable scan identities.
const DATA_CONSISTENCY_SCHEMA_VERSION: i64 = 15;

// v16 (T10.307): only Antigravity supplies explicit usage/cache provenance.
const ANTIGRAVITY_PROVENANCE_SCHEMA_VERSION: i64 = 16;

/// The version `run_schema_upgrades` ends at. A ledger below it is copied to
/// `<name>.v<old>.bak` before anything is changed (see `upgrade_snapshot`);
/// a new upgrade step must move this along with its own version constant.
const LATEST_SCHEMA_VERSION: i64 = ANTIGRAVITY_PROVENANCE_SCHEMA_VERSION;
const SCAN_CLOUD_IDENTITIES_V15_SQL: &str = "
    CREATE TABLE IF NOT EXISTS scan_cloud_sent_identities (
        user_id TEXT NOT NULL, source_key TEXT NOT NULL,
        tool TEXT NOT NULL, model TEXT NOT NULL,
        hour_bucket TEXT NOT NULL, machine_id TEXT NOT NULL,
        PRIMARY KEY (user_id, source_key, tool, model, hour_bucket, machine_id)
    );
    CREATE TABLE IF NOT EXISTS scan_cloud_dirty_buckets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL, tool TEXT NOT NULL, model TEXT NOT NULL,
        hour_bucket TEXT NOT NULL, machine_id TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS scan_cloud_dirty_owner ON scan_cloud_dirty_buckets(user_id);
    CREATE INDEX IF NOT EXISTS scan_cloud_sent_source ON scan_cloud_sent_identities(source_key);
    CREATE TRIGGER IF NOT EXISTS token_logs_dirty_old_bucket_update
    AFTER UPDATE OF tool, model, timestamp, machine_id, unique_key ON token_logs
    WHEN NEW.tool IS NOT OLD.tool OR NEW.model IS NOT OLD.model
        OR substr(NEW.timestamp, 1, 13) IS NOT substr(OLD.timestamp, 1, 13)
        OR NEW.machine_id IS NOT OLD.machine_id OR NEW.unique_key IS NOT OLD.unique_key
    BEGIN
        INSERT INTO scan_cloud_dirty_buckets(user_id, tool, model, hour_bucket, machine_id)
        SELECT user_id, tool, model, hour_bucket, machine_id
        FROM scan_cloud_sent_identities WHERE source_key = OLD.unique_key;
        INSERT INTO scan_cloud_dirty_buckets(user_id, tool, model, hour_bucket, machine_id)
        SELECT OLD.cloud_user_id, OLD.tool, OLD.model,
               substr(OLD.timestamp, 1, 13) || ':00:00', coalesce(OLD.machine_id, '')
        WHERE OLD.cloud_user_id IS NOT NULL;
    END;
    CREATE TRIGGER IF NOT EXISTS token_logs_dirty_old_bucket_delete AFTER DELETE ON token_logs
    BEGIN
        INSERT INTO scan_cloud_dirty_buckets(user_id, tool, model, hour_bucket, machine_id)
        SELECT user_id, tool, model, hour_bucket, machine_id
        FROM scan_cloud_sent_identities WHERE source_key = OLD.unique_key;
        INSERT INTO scan_cloud_dirty_buckets(user_id, tool, model, hour_bucket, machine_id)
        SELECT OLD.cloud_user_id, OLD.tool, OLD.model,
               substr(OLD.timestamp, 1, 13) || ':00:00', coalesce(OLD.machine_id, '')
        WHERE OLD.cloud_user_id IS NOT NULL;
    END;
";

/// Frozen DDL of schema v13. Later changes need a new version, never an edit
/// here. Both tables are local-only: no sync SQL, export or diagnostic reads
/// them, and the migration creates them empty (nothing is read or written
/// until the user enables the project dimension). Constraints keep paths out
/// structurally: a label can never contain a path separator, and the failure
/// field only holds a lowercase reason code.
const PROJECT_INDEX_V13_SQL: &str = "
    CREATE TABLE IF NOT EXISTS local_session_projects (
        tool TEXT NOT NULL,
        session_id TEXT NOT NULL,
        source_family TEXT NOT NULL,
        project_kind TEXT NOT NULL
            CHECK (project_kind IN ('named','home','root','temp','managed','unresolved')),
        project_key TEXT NOT NULL,
        project_label TEXT,
        resolution TEXT NOT NULL
            CHECK (resolution IN ('git_root','git_worktree','git_submodule','source_git_root',
                                  'worktree_heuristic','folder','bucket',
                                  'unsupported_source','source_missing','source_unreadable',
                                  'field_missing','invalid_path','budget_exceeded')),
        generation INTEGER NOT NULL,
        resolver_version INTEGER NOT NULL,
        resolved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (tool, session_id),
        CHECK ((project_kind = 'named') = (project_label IS NOT NULL)),
        CHECK ((project_kind = 'named') = (project_key GLOB 'n:?*')),
        CHECK (project_label IS NULL OR (
            length(project_label) BETWEEN 1 AND 256
            AND instr(project_label, '/') = 0
            AND instr(project_label, char(92)) = 0))
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS local_session_projects_key_idx
        ON local_session_projects (project_key);
    CREATE TABLE IF NOT EXISTS local_project_index_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
        consent_version INTEGER NOT NULL DEFAULT 0,
        generation INTEGER NOT NULL DEFAULT 0,
        backfill_status TEXT NOT NULL DEFAULT 'idle'
            CHECK (backfill_status IN ('idle','running','done','cancelled','failed')),
        backfill_total INTEGER NOT NULL DEFAULT 0,
        backfill_done INTEGER NOT NULL DEFAULT 0,
        indexed_through_id INTEGER NOT NULL DEFAULT 0,
        resolver_version INTEGER NOT NULL DEFAULT 0,
        last_failure TEXT
            CHECK (last_failure IS NULL OR (
                length(last_failure) BETWEEN 1 AND 32
                AND last_failure NOT GLOB '*[^a-z_]*')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
";

/// Establish a connection to the database.
pub fn get_connection(db_path: &Path) -> Result<Connection> {
    let conn = Connection::open(db_path)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    // WAL 模式下 NORMAL 已足够安全；此前只有 init 连接设置了它，扫描持久化、
    // 计价重算、同步标记等业务连接全部回落到 FULL（每次 commit 全量 fsync）。
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    Ok(conn)
}

/// Initialize the database, create tables, and perform migrations if necessary.
pub fn init_db(db_path: &Path) -> Result<()> {
    // Unit tests must never inspect developer-machine legacy paths. Production
    // builds retain the one-time migration behaviour.
    init_db_with_legacy_migration(db_path, !cfg!(test))
}

#[cfg(test)]
pub(crate) fn init_test_db(db_path: &Path) -> Result<()> {
    init_db_with_legacy_migration(db_path, false)
}

/// A new database with the current schema and no legacy import, for the
/// repair path that copies a damaged database's rows into it.
pub(crate) fn init_fresh_db(db_path: &Path) -> Result<()> {
    init_db_with_legacy_migration(db_path, false)
}

fn init_db_with_legacy_migration(db_path: &Path, migrate_legacy: bool) -> Result<()> {
    let conn = get_connection(db_path)?;

    // The single upgrade entry point: every schema step below, including the
    // historical row-deleting ones, runs only after the old ledger is copied.
    // A failed copy stops here, before any table is touched.
    upgrade_snapshot::snapshot_before_upgrade(&conn, db_path, LATEST_SCHEMA_VERSION)?;

    let journal_mode: String = conn.query_row("PRAGMA journal_mode", [], |row| row.get(0))?;
    if !journal_mode.eq_ignore_ascii_case("wal") {
        let _: String = conn.query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))?;
    }
    conn.pragma_update(None, "synchronous", "NORMAL")?;

    // Create token_logs table with the new schema (including machine_id and sync_status)
    conn.execute(
        "CREATE TABLE IF NOT EXISTS token_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tool TEXT NOT NULL,
            model TEXT NOT NULL,
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            cached_tokens INTEGER DEFAULT 0,
            cache_write_tokens INTEGER NOT NULL DEFAULT 0,
            timestamp TEXT NOT NULL,
            session_id TEXT NOT NULL,
            unique_key TEXT UNIQUE NOT NULL,
            cost_usd REAL,
            machine_id TEXT NOT NULL DEFAULT '',
            sync_status INTEGER NOT NULL DEFAULT 0,
            cloud_user_id TEXT,
            synced_at TEXT
        )",
        [],
    )?;

    // Retrieve column information to perform online migrations for legacy databases
    let mut stmt = conn.prepare("PRAGMA table_info(token_logs)")?;
    let mut rows = stmt.query([])?;
    let mut has_cost_usd = false;
    let mut has_machine_id = false;
    let mut has_sync_status = false;
    let mut has_cloud_user_id = false;
    let mut has_synced_at = false;
    let mut has_cache_write = false;

    while let Some(row) = rows.next()? {
        let name: String = row.get(1)?;
        match name.as_str() {
            "cost_usd" => has_cost_usd = true,
            "machine_id" => has_machine_id = true,
            "sync_status" => has_sync_status = true,
            "cloud_user_id" => has_cloud_user_id = true,
            "synced_at" => has_synced_at = true,
            "cache_write_tokens" => has_cache_write = true,
            _ => {}
        }
    }

    // Explicit drops to release database locks before running migrations
    drop(rows);
    drop(stmt);

    if !has_cost_usd {
        conn.execute("ALTER TABLE token_logs ADD COLUMN cost_usd REAL", [])?;
    }
    if !has_machine_id {
        conn.execute(
            "ALTER TABLE token_logs ADD COLUMN machine_id TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    if !has_sync_status {
        conn.execute(
            "ALTER TABLE token_logs ADD COLUMN sync_status INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    if !has_cloud_user_id {
        conn.execute("ALTER TABLE token_logs ADD COLUMN cloud_user_id TEXT", [])?;
    }
    if !has_synced_at {
        conn.execute("ALTER TABLE token_logs ADD COLUMN synced_at TEXT", [])?;
    }
    if !has_cache_write {
        // cached_tokens keeps the historical meaning of read+write combined;
        // cache_write_tokens carries the write share so cost estimation can
        // price reads (0.1x) and writes (1.25x) separately. Legacy rows stay
        // at 0 and are priced as pure reads, matching the old behaviour.
        conn.execute(
            "ALTER TABLE token_logs ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }

    init_indexes(&conn)?;
    init_discovered_models(&conn)?;

    run_schema_upgrades(&conn)?;
    // The upgrade is done: its snapshot must not be taken for a later
    // upgrade's "before" copy if a ledger of the same old version shows up.
    upgrade_snapshot::finish_upgrade(&conn, db_path, LATEST_SCHEMA_VERSION);

    // Import legacy rows after the target schema reaches the current version:
    // older upgrades (for example v12) delete historical rows by tool, and
    // running them after the import would drop freshly migrated records.
    // 测试默认跳过迁移，避免读取开发机上真实的旧账本。
    if migrate_legacy && migrate_legacy_db(db_path).is_err() {
        log::warn!("旧账本迁移失败，继续启动");
    }

    // After the upgrades: they queue cloud purges under the hostname the
    // rows were uploaded with, and this moves those rows to the device id.
    let device_id = crate::device_identity::for_db(db_path)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(error.into()))?;
    crate::device_identity::migrate_local(
        &conn,
        &crate::device_identity::legacy_machine_id(),
        &device_id,
    )?;

    init_local_cache(&conn)?;
    init_scan_checkpoints(&conn)?;
    init_scan_source_cursors(&conn)?;
    init_scan_cumulative_state(&conn)?;

    Ok(())
}

fn init_scan_source_cursors(conn: &Connection) -> Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS scan_source_cursors (
            source_kind TEXT NOT NULL,
            source_path TEXT NOT NULL,
            source_identity TEXT NOT NULL,
            cursor_primary TEXT NOT NULL,
            cursor_secondary TEXT NOT NULL DEFAULT '',
            size_bytes INTEGER NOT NULL DEFAULT 0 CHECK(size_bytes >= 0),
            modified_ns INTEGER NOT NULL DEFAULT 0,
            parser_version INTEGER NOT NULL,
            updated_at TEXT NOT NULL DEFAULT
                (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
            PRIMARY KEY (source_kind, source_path)
        )",
        [],
    )?;
    Ok(())
}

fn init_scan_cumulative_state(conn: &Connection) -> Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS scan_cumulative_state (
            unique_key TEXT PRIMARY KEY,
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            cached_tokens INTEGER NOT NULL,
            cache_write_tokens INTEGER NOT NULL,
            cost_usd REAL,
            updated_at TEXT NOT NULL DEFAULT
                (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        )",
        [],
    )?;
    Ok(())
}

fn init_scan_checkpoints(conn: &Connection) -> Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS scan_checkpoints (
            source_kind TEXT NOT NULL,
            source_path TEXT NOT NULL,
            source_identity TEXT NOT NULL,
            size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0),
            modified_ns INTEGER NOT NULL,
            processed_offset INTEGER NOT NULL
                CHECK(processed_offset >= 0 AND processed_offset <= size_bytes),
            updated_at TEXT NOT NULL DEFAULT
                (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
            PRIMARY KEY (source_kind, source_path)
        )",
        [],
    )?;
    Ok(())
}

pub fn load_scan_checkpoints(
    conn: &Connection,
    source_kind: &str,
) -> Result<HashMap<String, ScanCheckpoint>> {
    let mut stmt = conn.prepare(
        "SELECT source_kind, source_path, source_identity,
                size_bytes, modified_ns, processed_offset
         FROM scan_checkpoints
         WHERE source_kind = ?1",
    )?;
    let rows = stmt.query_map([source_kind], |row| {
        let checkpoint = ScanCheckpoint {
            source_kind: row.get(0)?,
            source_path: row.get(1)?,
            source_identity: row.get(2)?,
            size_bytes: row.get(3)?,
            modified_ns: row.get(4)?,
            processed_offset: row.get(5)?,
        };
        Ok((checkpoint.source_path.clone(), checkpoint))
    })?;
    rows.collect()
}

pub fn upsert_scan_checkpoints(tx: &Transaction<'_>, checkpoints: &[ScanCheckpoint]) -> Result<()> {
    let mut stmt = tx.prepare(
        "INSERT INTO scan_checkpoints (
             source_kind, source_path, source_identity,
             size_bytes, modified_ns, processed_offset, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6,
                   strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         ON CONFLICT(source_kind, source_path) DO UPDATE SET
             source_identity = excluded.source_identity,
             size_bytes = excluded.size_bytes,
             modified_ns = excluded.modified_ns,
             processed_offset = excluded.processed_offset,
             updated_at = excluded.updated_at",
    )?;
    for checkpoint in checkpoints {
        stmt.execute(params![
            checkpoint.source_kind,
            checkpoint.source_path,
            checkpoint.source_identity,
            checkpoint.size_bytes,
            checkpoint.modified_ns,
            checkpoint.processed_offset,
        ])?;
    }
    Ok(())
}

pub fn load_scan_source_cursors(
    conn: &Connection,
) -> Result<HashMap<(String, String), ScanSourceCursor>> {
    let mut stmt = conn.prepare(
        "SELECT source_kind, source_path, source_identity,
                cursor_primary, cursor_secondary, size_bytes, modified_ns,
                parser_version
         FROM scan_source_cursors",
    )?;
    let rows = stmt.query_map([], |row| {
        let cursor = ScanSourceCursor {
            source_kind: row.get(0)?,
            source_path: row.get(1)?,
            source_identity: row.get(2)?,
            cursor_primary: row.get(3)?,
            cursor_secondary: row.get(4)?,
            size_bytes: row.get(5)?,
            modified_ns: row.get(6)?,
            parser_version: row.get(7)?,
        };
        Ok((
            (cursor.source_kind.clone(), cursor.source_path.clone()),
            cursor,
        ))
    })?;
    rows.collect()
}

pub fn upsert_scan_source_cursors(
    tx: &Transaction<'_>,
    cursors: &[ScanSourceCursor],
) -> Result<()> {
    let mut stmt = tx.prepare(
        "INSERT INTO scan_source_cursors (
             source_kind, source_path, source_identity,
             cursor_primary, cursor_secondary, size_bytes, modified_ns,
             parser_version, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                   strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         ON CONFLICT(source_kind, source_path) DO UPDATE SET
             source_identity = excluded.source_identity,
             cursor_primary = excluded.cursor_primary,
             cursor_secondary = excluded.cursor_secondary,
             size_bytes = excluded.size_bytes,
             modified_ns = excluded.modified_ns,
             parser_version = excluded.parser_version,
             updated_at = excluded.updated_at",
    )?;
    for cursor in cursors {
        stmt.execute(params![
            cursor.source_kind,
            cursor.source_path,
            cursor.source_identity,
            cursor.cursor_primary,
            cursor.cursor_secondary,
            cursor.size_bytes,
            cursor.modified_ns,
            cursor.parser_version,
        ])?;
    }
    Ok(())
}

/// SQLite 文件占用快照：页大小、总页数与空闲页数。空闲页是删除后尚未归还给
/// 操作系统的空间，只有 `VACUUM` 能回收。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StorageFootprint {
    pub page_size: u64,
    pub page_count: u64,
    pub freelist_pages: u64,
}

impl StorageFootprint {
    pub fn total_bytes(&self) -> u64 {
        self.page_size.saturating_mul(self.page_count)
    }

    pub fn reclaimable_bytes(&self) -> u64 {
        self.page_size.saturating_mul(self.freelist_pages)
    }

    /// 空闲页占比 0.0–1.0；空库为 0。
    pub fn free_ratio(&self) -> f64 {
        if self.page_count == 0 {
            0.0
        } else {
            self.freelist_pages as f64 / self.page_count as f64
        }
    }
}

pub fn storage_footprint(conn: &Connection) -> Result<StorageFootprint> {
    let page_size: u64 = conn.query_row("PRAGMA page_size", [], |row| row.get(0))?;
    let page_count: u64 = conn.query_row("PRAGMA page_count", [], |row| row.get(0))?;
    let freelist_pages: u64 = conn.query_row("PRAGMA freelist_count", [], |row| row.get(0))?;
    Ok(StorageFootprint {
        page_size,
        page_count,
        freelist_pages,
    })
}

/// 一次 `VACUUM` 的前后对比（字节按页面计算，不含 WAL 文件）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReclaimedSpace {
    pub before_bytes: u64,
    pub after_bytes: u64,
}

impl ReclaimedSpace {
    pub fn freed_bytes(&self) -> u64 {
        self.before_bytes.saturating_sub(self.after_bytes)
    }
}

/// 重建数据库文件以归还空闲页。`VACUUM` 需要短暂的独占锁，扫描或同步正在写入
/// 时会在 busy timeout 后失败，由调用方把错误原样交给用户重试；数据本身不变，
/// 因此不需要让统计缓存失效。结束后截断 WAL，避免回收的空间转移到 `-wal` 文件。
pub fn reclaim_space(db_path: &Path) -> Result<ReclaimedSpace> {
    let conn = get_connection(db_path)?;
    let before = storage_footprint(&conn)?;
    conn.execute_batch("VACUUM")?;
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)");
    let after = storage_footprint(&conn)?;
    Ok(ReclaimedSpace {
        before_bytes: before.total_bytes(),
        after_bytes: after.total_bytes(),
    })
}

/// 只有空闲页占比达到 `min_free_ratio` 时才回收，避免每次小清理都重写整个文件。
pub fn reclaim_space_if_fragmented(
    db_path: &Path,
    min_free_ratio: f64,
) -> Result<Option<ReclaimedSpace>> {
    let footprint = {
        let conn = get_connection(db_path)?;
        storage_footprint(&conn)?
    };
    if footprint.freelist_pages == 0 || footprint.free_ratio() < min_free_ratio {
        return Ok(None);
    }
    reclaim_space(db_path).map(Some)
}

/// Query indexes for the stats aggregation paths. token_logs previously only
/// had the implicit unique index on unique_key, so every dashboard query was
/// a full table scan + sort.
fn init_indexes(conn: &Connection) -> Result<()> {
    // T10.105c：`(timestamp)` 与 `(tool, timestamp)` 两个早期索引被下面带 `id`
    // 的同前缀索引完全覆盖（SQLite 可以双向扫描同一索引），却在真实账本里各占
    // 12–15 MB 并拖慢每次写入；这里幂等地删除，老库升级后即可回收。
    conn.execute("DROP INDEX IF EXISTS token_logs_timestamp_idx", [])?;
    conn.execute("DROP INDEX IF EXISTS token_logs_tool_timestamp_idx", [])?;
    // Stable keyset order for detail pages. SQLite can scan an index in
    // either direction; spelling DESC documents and covers the dominant path.
    conn.execute(
        "CREATE INDEX IF NOT EXISTS token_logs_timestamp_id_idx
            ON token_logs (timestamp DESC, id DESC)",
        [],
    )?;
    conn.execute(
        "CREATE INDEX IF NOT EXISTS token_logs_tool_timestamp_id_idx
            ON token_logs (tool, timestamp DESC, id DESC)",
        [],
    )?;
    conn.execute(
        "CREATE INDEX IF NOT EXISTS token_logs_model_timestamp_id_idx
            ON token_logs (model, timestamp DESC, id DESC)",
        [],
    )?;
    conn.execute(
        "CREATE INDEX IF NOT EXISTS token_logs_machine_timestamp_id_idx
            ON token_logs (machine_id, timestamp DESC, id DESC)",
        [],
    )?;
    // Entity drill-down commonly combines tool + model and may optionally
    // narrow to one machine. Equality columns lead; the range/order columns
    // remain last so the same index supports cursor pagination.
    conn.execute(
        "CREATE INDEX IF NOT EXISTS token_logs_tool_model_machine_timestamp_id_idx
            ON token_logs (tool, model, machine_id, timestamp DESC, id DESC)",
        [],
    )?;
    conn.execute(
        "CREATE INDEX IF NOT EXISTS token_logs_sync_status_user_idx
            ON token_logs (sync_status, cloud_user_id)",
        [],
    )?;
    conn.execute(
        "CREATE INDEX IF NOT EXISTS token_logs_cloud_user_sync_idx
            ON token_logs (cloud_user_id, sync_status)",
        [],
    )?;
    conn.execute(
        "CREATE INDEX IF NOT EXISTS token_logs_missing_cost_idx
            ON token_logs (id) WHERE cost_usd IS NULL",
        [],
    )?;
    Ok(())
}

/// Models observed in local logs are kept separately from user price
/// overrides. The effective price table can therefore surface an editable
/// placeholder without rewriting bundled prices or racing with a user's
/// unsaved price edits.
fn init_discovered_models(conn: &Connection) -> Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS discovered_models (
            tool TEXT NOT NULL,
            model_key TEXT NOT NULL,
            model TEXT NOT NULL,
            first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
            last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (tool, model_key)
        )",
        [],
    )?;
    conn.execute(
        "CREATE INDEX IF NOT EXISTS discovered_models_model_key_idx
            ON discovered_models (model_key)",
        [],
    )?;
    Ok(())
}

/// Versioned one-time upgrades tracked via PRAGMA user_version.
///
/// v2 (app 1.2.0): the Claude scanner used to record one row per JSONL entry,
/// but Claude Code writes one entry per content block, all repeating the same
/// API usage — historical rows are inflated ~1.8-2.8x. The scanner now
/// dedupes by (message.id, requestId), which uses a new unique_key scheme, so
/// the old rows must be dropped to avoid double counting. The JSONL files are
/// rescanned on the next scheduler tick and history within log retention is
/// rebuilt with correct numbers. Cloud-side aggregates for this machine are
/// queued for deletion in pending_cloud_purges and processed by the next sync.
fn run_schema_upgrades(conn: &Connection) -> Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS pending_cloud_purges (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tool TEXT NOT NULL,
            machine_id TEXT NOT NULL,
            ready INTEGER NOT NULL DEFAULT 1 CHECK(ready IN (0, 1)),
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(tool, machine_id)
        )",
        [],
    )?;

    // Existing databases created the purge queue before staged rebuilds were
    // introduced. Old/manual purge rows are immediately actionable, so the
    // additive column defaults to ready=1.
    let has_purge_ready = {
        let mut stmt = conn.prepare("PRAGMA table_info(pending_cloud_purges)")?;
        let mut rows = stmt.query([])?;
        let mut found = false;
        while let Some(row) = rows.next()? {
            if row.get::<_, String>(1)? == "ready" {
                found = true;
                break;
            }
        }
        found
    };
    if !has_purge_ready {
        conn.execute(
            "ALTER TABLE pending_cloud_purges
             ADD COLUMN ready INTEGER NOT NULL DEFAULT 1 CHECK(ready IN (0, 1))",
            [],
        )?;
    }

    let mut user_version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if user_version < 2 {
        let machine_id = hostname::get()
            .map(|h| h.to_string_lossy().to_string())
            .unwrap_or_else(|_| "unknown_machine".to_string());

        let deleted = conn.execute("DELETE FROM token_logs WHERE tool = 'claude'", [])?;
        if deleted > 0 {
            log::info!(
                "schema upgrade v2: dropped {deleted} duplicate-inflated claude rows; rescan will rebuild them"
            );
        }
        conn.execute(
            "INSERT OR IGNORE INTO pending_cloud_purges (tool, machine_id) VALUES ('claude', ?1)",
            params![machine_id],
        )?;
        conn.execute_batch("PRAGMA user_version = 2")?;
        user_version = 2;
    }
    if user_version < 3 {
        let machine_id = hostname::get()
            .map(|h| h.to_string_lossy().to_string())
            .unwrap_or_else(|_| "unknown_machine".to_string());

        let mut stmt = conn.prepare("SELECT DISTINCT tool FROM token_logs")?;
        let mut rows = stmt.query([])?;
        let mut tools = Vec::new();
        while let Some(row) = rows.next()? {
            let tool: String = row.get(0)?;
            tools.push(tool);
        }

        for tool in tools {
            conn.execute(
                "INSERT OR IGNORE INTO pending_cloud_purges (tool, machine_id) VALUES (?1, ?2)",
                params![tool, machine_id],
            )?;
        }

        conn.execute(
            "UPDATE token_logs SET sync_status = 0, cloud_user_id = NULL, synced_at = NULL",
            [],
        )?;

        conn.execute_batch("PRAGMA user_version = 3")?;
        log::info!(
            "schema upgrade v3: queued cloud purges and reset sync status for all tools on machine {}",
            machine_id
        );
    }
    if user_version < 4 {
        // These scanners never receive a provider-reported cost; every
        // non-NULL value was estimated locally. Reprice them after the
        // GPT-5.6/model-catalog and inclusive-cache fixes while preserving
        // provider-reported costs from OpenCode, Hermes, ReasoniX, etc.
        let affected = conn.execute(
            "UPDATE token_logs
             SET cost_usd = NULL,
                 sync_status = 0
             WHERE tool IN ('claude', 'codex', 'trae', 'zcode')",
            [],
        )?;
        // The cache table may not exist yet on a fresh install.
        let _ = conn.execute("DELETE FROM local_stats_cache", []);
        conn.execute_batch("PRAGMA user_version = 4")?;
        log::info!(
            "schema upgrade v4: cleared {} derived costs for repricing and resync",
            affected
        );
        user_version = 4;
    }
    if user_version < 5 {
        // Existing installations should surface models already present in
        // token_logs even when their source log files are no longer retained.
        let backfilled = conn.execute(
            "INSERT OR IGNORE INTO discovered_models
                (tool, model_key, model, first_seen_at, last_seen_at)
             SELECT lower(trim(tool)), lower(trim(model)), trim(model),
                    MIN(timestamp), MAX(timestamp)
             FROM token_logs
             WHERE trim(model) <> ''
             GROUP BY lower(trim(tool)), lower(trim(model))",
            [],
        )?;
        conn.execute_batch("PRAGMA user_version = 5")?;
        log::info!(
            "schema upgrade v5: indexed {} existing local model types for price discovery",
            backfilled
        );
        user_version = 5;
    }
    if user_version < 6 {
        // v6 used to delete every Codex row here and rely on a later scan to
        // restore it. A parse/read failure could therefore destroy the only
        // retained history and let idle sync purge the cloud first. v9 owns a
        // staged, atomic rebuild; advancing this legacy marker without data
        // mutation is required for databases upgrading through v5/v6/v7/v8.
        conn.execute_batch("PRAGMA user_version = 6")?;
        log::info!("schema upgrade v6: deferred destructive Codex rebuild to staged schema v9");
        user_version = 6;
    }
    if user_version < 7 {
        // Strip custom provider/proxy prefixes (e.g. "minimax-cn-anthropic/MiniMax-M3" -> "MiniMax-M3")
        // from historical token_logs and discovered_models.
        let mut stmt =
            conn.prepare("SELECT DISTINCT id, model FROM token_logs WHERE model LIKE '%/%'")?;
        let rows = stmt
            .query_map([], |row| {
                let id: i64 = row.get(0)?;
                let raw_model: String = row.get(1)?;
                Ok((id, raw_model))
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut cleaned_count = 0;
        for (id, raw_model) in rows {
            let cleaned = crate::ledger_identity::clean_model_name(&raw_model);
            if cleaned != raw_model {
                conn.execute(
                    "UPDATE token_logs SET model = ?1, sync_status = 0 WHERE id = ?2",
                    params![cleaned, id],
                )?;
                cleaned_count += 1;
            }
        }

        let mut stmt_dm = conn
            .prepare("SELECT DISTINCT tool, model FROM discovered_models WHERE model LIKE '%/%'")?;
        let rows_dm = stmt_dm
            .query_map([], |row| {
                let tool: String = row.get(0)?;
                let raw_model: String = row.get(1)?;
                Ok((tool, raw_model))
            })?
            .collect::<Result<Vec<_>, _>>()?;

        for (tool, raw_model) in rows_dm {
            let cleaned = crate::ledger_identity::clean_model_name(&raw_model);
            let cleaned_key = cleaned.to_ascii_lowercase();
            conn.execute(
                "DELETE FROM discovered_models WHERE tool = ?1 AND (model = ?2 OR model_key = ?3)",
                params![tool, raw_model, cleaned_key],
            )?;
            conn.execute(
                "INSERT OR IGNORE INTO discovered_models (tool, model_key, model, first_seen_at, last_seen_at)
                 SELECT lower(trim(tool)), lower(trim(model)), trim(model), MIN(timestamp), MAX(timestamp)
                 FROM token_logs WHERE lower(trim(tool)) = lower(trim(?1)) AND lower(trim(model)) = ?2",
                params![tool, cleaned_key],
            )?;
        }

        let _ = conn.execute("DELETE FROM local_stats_cache", []);
        conn.execute_batch("PRAGMA user_version = 7")?;
        log::info!(
            "schema upgrade v7: cleaned {} proxy/provider prefixed model names in token_logs",
            cleaned_count
        );
        user_version = 7;
    }
    if user_version < 8 {
        // ReasoniX crash-recovery forks used to keep their own cumulative
        // baseline even though their telemetry re-reports the parent's
        // counters. The scanner now keys the whole family by its root session
        // id; fold the existing per-fork baselines onto that key at the
        // family's high-water mark so the first scan after this upgrade does
        // not re-insert tokens the fork rows already recorded.
        //
        // token_logs is deliberately left alone: those rows are real evidence
        // of what the ledger reported, and the source files for most of the
        // affected sessions are already gone, so a purge-and-rescan would
        // delete history that cannot be rebuilt.
        let folded = fold_reasonix_recovery_state(conn)?;
        let _ = conn.execute("DELETE FROM local_stats_cache", []);
        conn.execute_batch("PRAGMA user_version = 8")?;
        log::info!(
            "schema upgrade v8: folded {folded} reasonix recovery-fork cumulative baselines into their root sessions"
        );
        user_version = 8;
    }
    if user_version < 9 {
        // Merely stage the rebuild during init. The existing rows, checkpoints
        // and caches remain the last-known-good view until the scanner proves
        // that a complete source inventory parsed successfully. This is one
        // transaction so a crash cannot leave an actionable purge without the
        // corresponding version marker (or vice versa).
        let tx = conn.unchecked_transaction()?;
        let has_any_codex_rows: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM token_logs WHERE tool = 'codex' LIMIT 1)",
            [],
            |row| row.get(0),
        )?;
        let has_any_codex_purge: bool = tx.query_row(
            "SELECT EXISTS(
                 SELECT 1 FROM pending_cloud_purges WHERE tool = 'codex' LIMIT 1
             )",
            [],
            |row| row.get(0),
        )?;
        let checkpoint_table_exists: bool = tx.query_row(
            "SELECT EXISTS(
                 SELECT 1 FROM sqlite_master
                 WHERE type = 'table' AND name = 'scan_checkpoints'
             )",
            [],
            |row| row.get(0),
        )?;
        let has_codex_checkpoints = if checkpoint_table_exists {
            tx.query_row(
                "SELECT EXISTS(
                     SELECT 1 FROM scan_checkpoints
                     WHERE source_kind LIKE ?1 || '%' LIMIT 1
                 )",
                [CODEX_CHECKPOINT_SOURCE_PREFIX],
                |row| row.get::<_, bool>(0),
            )?
        } else {
            false
        };

        if has_any_codex_rows || has_codex_checkpoints || has_any_codex_purge {
            let machine_id = hostname::get()
                .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?
                .to_string_lossy()
                .trim()
                .to_string();
            if machine_id.is_empty() || machine_id == "unknown_machine" {
                return Err(rusqlite::Error::InvalidParameterName(
                    "cannot stage Codex rebuild without a trustworthy machine id".to_string(),
                ));
            }
            let has_current_codex_rows: bool = tx.query_row(
                "SELECT EXISTS(
                     SELECT 1 FROM token_logs
                     WHERE tool = 'codex' AND (machine_id = ?1 OR machine_id = '')
                     LIMIT 1
                 )",
                [&machine_id],
                |row| row.get(0),
            )?;
            let has_current_codex_purge: bool = tx.query_row(
                "SELECT EXISTS(
                     SELECT 1 FROM pending_cloud_purges
                     WHERE tool = 'codex' AND machine_id = ?1
                     LIMIT 1
                 )",
                [&machine_id],
                |row| row.get(0),
            )?;
            if has_current_codex_rows || has_codex_checkpoints || has_current_codex_purge {
                tx.execute(
                    "INSERT INTO pending_cloud_purges (tool, machine_id, ready)
                     VALUES ('codex', ?1, 0)
                     ON CONFLICT(tool, machine_id) DO UPDATE SET
                         ready = 0,
                         created_at = datetime('now')",
                    params![machine_id],
                )?;
                log::info!(
                    "schema upgrade v9: staged safe Codex rebuild for machine {machine_id}; old rows remain active until an atomic scan swap"
                );
            }
        }
        tx.pragma_update(None, "user_version", 9)?;
        tx.commit()?;
    }
    if user_version < 10 {
        // Zcode rows were stored with the provider's inclusive input field,
        // which counts cache reads into input_tokens and inflated effective
        // tokens (locally ~58x). Drop them; scan_zcode is a checkpoint-free
        // full rescan, so the next pass rebuilds the rows with net input. The
        // cloud purge makes the next sync re-upload corrected rows (the
        // deleted local rows may already have been synced in inclusive form).
        let machine_id = hostname::get()
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?
            .to_string_lossy()
            .trim()
            .to_string();
        let deleted = conn.execute("DELETE FROM token_logs WHERE tool = 'zcode'", [])?;
        if deleted > 0 {
            log::info!(
                "schema upgrade v10: dropped {deleted} inclusive-input zcode rows; rescan will rebuild them with net input"
            );
        }
        conn.execute(
            "INSERT OR IGNORE INTO pending_cloud_purges (tool, machine_id) VALUES ('zcode', ?1)",
            params![machine_id],
        )?;
        let _ = conn.execute("DELETE FROM local_stats_cache", []);
        conn.execute_batch("PRAGMA user_version = 10")?;
        user_version = 10;
    }
    if user_version < 11 {
        // MiniMax Code 从 2026-08-24 起不再写 `model` 列。旧扫描器在这种情况下
        // 回退到 `mavis-{agent_name}`，于是账本里出现了 `mavis-mavis`、
        // `mavis-explore`、`mavis-worker` 这些**供应商从未返回过的模型名**；又因
        // 为它们不以 "minimax" 开头，同一个 App 的消耗还被从 `minimax` 改判成
        // `marvis`，看板上 `minimax` 直接拉平。
        //
        // 与 v10 的 zcode 情况不同：这里 token 数值本身是对的，错的只有 tool 和
        // model 两个标签，所以就地改写即可，不需要删行重扫。`unique_key` 是
        // `mavis_{session}_{id}`，不含 tool/model，改写不影响去重；云端 upsert 键
        // 是 (user_id, unique_key)，把 sync_status 归零就能让下一次同步覆盖掉云端
        // 的错误标签，因此也不需要 pending_cloud_purges。
        let relabelled = conn.execute(
            "UPDATE token_logs
                SET tool = 'minimax',
                    model = 'minimax-unknown',
                    sync_status = 0,
                    cloud_user_id = NULL,
                    synced_at = NULL
              WHERE tool = 'marvis' AND model LIKE 'mavis-%'",
            [],
        )?;
        if relabelled > 0 {
            log::info!(
                "schema upgrade v11: relabelled {relabelled} fabricated MiniMax model rows to minimax/minimax-unknown and queued them for re-sync"
            );
            let _ = conn.execute("DELETE FROM local_stats_cache", []);
        }
        conn.execute_batch("PRAGMA user_version = 11")?;
    }
    if user_version < 12 {
        // Gemini CLI usage was initially interpreted as already-net input and
        // omitted thinking tokens. The current writer stores the official API
        // prompt (inclusive of cache), candidates, thoughts and total fields;
        // drop the old rows and checkpoints so the v2 scanner can rebuild them
        // from source evidence instead of leaving mixed semantics in one
        // ledger. Cloud rows are purged before the corrected rows are synced.
        let machine_id = hostname::get()
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?
            .to_string_lossy()
            .trim()
            .to_string();
        let deleted = conn.execute("DELETE FROM token_logs WHERE tool = 'gemini'", [])?;
        let checkpoint_table_exists: bool = conn.query_row(
            "SELECT EXISTS(
                 SELECT 1 FROM sqlite_master
                 WHERE type = 'table' AND name = 'scan_checkpoints'
             )",
            [],
            |row| row.get(0),
        )?;
        if checkpoint_table_exists {
            conn.execute(
                "DELETE FROM scan_checkpoints WHERE source_kind LIKE 'gemini-cli-chats-%'",
                [],
            )?;
        }
        if deleted > 0 {
            conn.execute(
                "INSERT OR IGNORE INTO pending_cloud_purges (tool, machine_id) VALUES ('gemini', ?1)",
                params![machine_id],
            )?;
            log::info!(
                "schema upgrade v12: dropped {deleted} legacy Gemini rows; v2 scanner will rebuild official prompt/thoughts semantics"
            );
        }
        let _ = conn.execute("DELETE FROM local_stats_cache", []);
        conn.execute_batch("PRAGMA user_version = 12")?;
    }
    if user_version < PROJECT_INDEX_SCHEMA_VERSION {
        // v13 (T10.165, user decision D5②): the opt-in, local-only project
        // index. Only creates the two empty tables; `token_logs`, unique keys,
        // checkpoints, cursors and the sync path are untouched. One transaction
        // so the tables and the version marker land together.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(PROJECT_INDEX_V13_SQL)?;
        tx.pragma_update(None, "user_version", PROJECT_INDEX_SCHEMA_VERSION)?;
        tx.commit()?;
    }
    if user_version < SYNC_REVISION_SCHEMA_VERSION {
        // Keep the column, trigger and marker atomic; existing rows and cloud
        // keys remain unchanged. Older writers are fenced by the trigger too.
        let tx = conn.unchecked_transaction()?;
        let has_revision: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('token_logs') WHERE name = 'sync_revision')",
            [], |row| row.get(0),
        )?;
        if !has_revision {
            tx.execute_batch(
                "ALTER TABLE token_logs ADD COLUMN sync_revision INTEGER NOT NULL DEFAULT 0",
            )?;
        }
        let previous_trigger: Option<String> = tx.query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'token_logs_sync_revision'",
            [], |row| row.get(0),
        ).optional()?;
        if let Some(sql) = previous_trigger {
            // A later database with a restored old marker may already have the
            // exact migration. Never silently accept an unrelated trigger.
            if sql.trim().trim_end_matches(';')
                != SYNC_REVISION_TRIGGER_V14_SQL.trim().trim_end_matches(';')
            {
                return Err(rusqlite::Error::InvalidQuery);
            }
        } else {
            tx.execute_batch(SYNC_REVISION_TRIGGER_V14_SQL)?;
        }
        tx.pragma_update(None, "user_version", SYNC_REVISION_SCHEMA_VERSION)?;
        tx.commit()?;
    }
    if user_version < DATA_CONSISTENCY_SCHEMA_VERSION {
        let tx = conn.unchecked_transaction()?;
        // Fresh databases have not initialized the cumulative table yet.
        init_scan_cumulative_state(&tx)?;
        let has_generation: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('scan_cumulative_state') WHERE name = 'generation')",
            [], |row| row.get(0),
        )?;
        if !has_generation {
            tx.execute_batch("ALTER TABLE scan_cumulative_state ADD COLUMN generation INTEGER NOT NULL DEFAULT 0 CHECK(generation >= 0)")?;
        }
        tx.execute_batch(SCAN_CLOUD_IDENTITIES_V15_SQL)?;
        tx.pragma_update(None, "user_version", DATA_CONSISTENCY_SCHEMA_VERSION)?;
        tx.commit()?;
    }
    if user_version < ANTIGRAVITY_PROVENANCE_SCHEMA_VERSION {
        migrate_antigravity_provenance(conn)?;
    }
    Ok(())
}

fn migrate_antigravity_provenance(conn: &Connection) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    for (column, ddl) in [
        ("usage_provenance", "ALTER TABLE token_logs ADD COLUMN usage_provenance TEXT CHECK(usage_provenance IN ('reported', 'estimated'))"),
        ("cache_write_known", "ALTER TABLE token_logs ADD COLUMN cache_write_known INTEGER CHECK(cache_write_known IN (0, 1))"),
    ] {
        let exists: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('token_logs') WHERE name = ?1)",
            [column], |row| row.get(0),
        )?;
        if !exists {
            tx.execute_batch(ddl)?;
        }
    }
    // Earlier Antigravity rows were character estimates, never confirmed zero
    // cache writes. Preserve their values/keys and re-queue just those rows.
    tx.execute(
        "UPDATE token_logs SET usage_provenance = 'estimated', cache_write_known = 0, sync_status = 0
         WHERE tool = 'antigravity' AND usage_provenance IS NULL", [],
    )?;
    // init_db initializes this cache after schema upgrades. A fresh/older
    // database may not have it yet; existing cache deletion errors must abort.
    let cache_exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'local_stats_cache')",
        [], |row| row.get(0),
    )?;
    if cache_exists {
        tx.execute("DELETE FROM local_stats_cache", [])?;
    }
    tx.pragma_update(None, "user_version", ANTIGRAVITY_PROVENANCE_SCHEMA_VERSION)?;
    tx.commit()
}

/// True while schema v9 is retaining the old Codex rows and waiting for a
/// complete replacement scan. Sync must exclude those rows and must not run
/// the paired cloud purge until `complete_codex_rebuild_swap` marks it ready.
pub fn codex_rebuild_pending(conn: &Connection, machine_id: &str) -> Result<bool> {
    conn.query_row(
        "SELECT EXISTS(
             SELECT 1 FROM pending_cloud_purges
             WHERE tool = 'codex' AND machine_id = ?1 AND ready = 0
             LIMIT 1
         )",
        [machine_id],
        |row| row.get(0),
    )
}

/// Starts the destructive half of a Codex rebuild inside the scanner's write
/// transaction. Only sessions proven present in the parsed inventory are
/// replaced; orphan history whose rollout is gone is deliberately retained, and
/// so are rows before `cleaned_before` (ledger time): the scan does not write
/// those again, so any that exist were restored from a backup on purpose.
/// New rows and checkpoints must be persisted in this same transaction before
/// calling `complete_codex_rebuild_swap`.
pub fn prepare_codex_rebuild_swap(
    tx: &Transaction<'_>,
    machine_id: &str,
    plan: &CodexRebuildPlan,
    cleaned_before: Option<&str>,
) -> Result<usize> {
    if !codex_rebuild_pending(tx, machine_id)? {
        return Err(rusqlite::Error::InvalidParameterName(
            "Codex rebuild swap requires a staged ready=0 purge".to_string(),
        ));
    }

    tx.execute_batch(
        "CREATE TEMP TABLE IF NOT EXISTS codex_rebuild_session_ids (
             session_id TEXT PRIMARY KEY
         ) WITHOUT ROWID;
         DELETE FROM temp.codex_rebuild_session_ids;",
    )?;
    {
        let mut stmt = tx.prepare(
            "INSERT OR IGNORE INTO temp.codex_rebuild_session_ids (session_id) VALUES (?1)",
        )?;
        let mut inserted_ids = 0usize;
        for session_id in plan
            .legacy_session_ids
            .iter()
            .chain(plan.root_session_ids.iter())
            .map(|value| value.trim())
            .filter(|value| !value.is_empty())
        {
            inserted_ids += stmt.execute([session_id])?;
        }
        if inserted_ids == 0 {
            return Err(rusqlite::Error::InvalidParameterName(
                "Codex rebuild inventory contains no session identities".to_string(),
            ));
        }
    }

    let deleted = tx.execute(
        "DELETE FROM token_logs
         WHERE tool = 'codex'
           AND (machine_id = ?1 OR machine_id = '')
           AND session_id IN (SELECT session_id FROM temp.codex_rebuild_session_ids)
           AND timestamp >= ?2",
        params![machine_id, cleaned_before.unwrap_or("")],
    )?;

    // A whole-machine cloud purge will remove both rebuilt sessions and any
    // retained orphan hours. Requeue every surviving local Codex row so the
    // orphan history is restored after the purge instead of disappearing.
    tx.execute(
        "UPDATE token_logs
         SET sync_status = 0, cloud_user_id = NULL, synced_at = NULL
         WHERE tool = 'codex' AND (machine_id = ?1 OR machine_id = '')",
        [machine_id],
    )?;
    tx.execute(
        "DELETE FROM scan_checkpoints WHERE source_kind LIKE ?1 || '%'",
        [CODEX_CHECKPOINT_SOURCE_PREFIX],
    )?;
    tx.execute("DELETE FROM local_stats_cache", [])?;
    Ok(deleted)
}

/// Makes the paired cloud purge actionable only after corrected rows and their
/// checkpoints have been written successfully in the same transaction.
pub fn complete_codex_rebuild_swap(tx: &Transaction<'_>, machine_id: &str) -> Result<()> {
    let updated = tx.execute(
        "UPDATE pending_cloud_purges
         SET ready = 1
         WHERE tool = 'codex' AND machine_id = ?1 AND ready = 0",
        [machine_id],
    )?;
    if updated != 1 {
        return Err(rusqlite::Error::InvalidParameterName(
            "Codex rebuild completion lost its staged purge".to_string(),
        ));
    }
    Ok(())
}

/// Collapses `scan_cumulative_state` rows belonging to ReasoniX recovery forks
/// onto their root session key, keeping the per-field maximum. Returns how
/// many fork rows were removed.
fn fold_reasonix_recovery_state(conn: &Connection) -> Result<usize> {
    // Upgrades run before the cumulative-state table is created, so a fresh
    // install has nothing to fold.
    let table_exists: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master
         WHERE type = 'table' AND name = 'scan_cumulative_state'",
        [],
        |row| row.get(0),
    )?;
    if table_exists == 0 {
        return Ok(0);
    }

    let mut stmt = conn.prepare(
        "SELECT unique_key, input_tokens, output_tokens, cached_tokens,
                cache_write_tokens, cost_usd
         FROM scan_cumulative_state
         WHERE unique_key LIKE 'reasonix\\_%' ESCAPE '\\'",
    )?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, Option<f64>>(5)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    let mut families: BTreeMap<String, (i64, i64, i64, i64, Option<f64>)> = BTreeMap::new();
    let mut fork_keys = Vec::new();
    for (unique_key, input, output, cached, cache_write, cost) in rows {
        let Some(session_id) = unique_key.strip_prefix("reasonix_") else {
            continue;
        };
        let root_key = format!(
            "reasonix_{}",
            crate::ledger_identity::reasonix_root_session_id(session_id)
        );
        if root_key != unique_key {
            fork_keys.push(unique_key);
        }
        let slot = families.entry(root_key).or_insert((0, 0, 0, 0, None));
        slot.0 = slot.0.max(input);
        slot.1 = slot.1.max(output);
        slot.2 = slot.2.max(cached);
        slot.3 = slot.3.max(cache_write);
        slot.4 = match (slot.4, cost) {
            (Some(a), Some(b)) => Some(a.max(b)),
            (a, b) => a.or(b),
        };
    }

    if fork_keys.is_empty() {
        return Ok(0);
    }

    for (root_key, (input, output, cached, cache_write, cost)) in families {
        conn.execute(
            "INSERT INTO scan_cumulative_state (
                 unique_key, input_tokens, output_tokens, cached_tokens,
                 cache_write_tokens, cost_usd, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6,
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
             ON CONFLICT(unique_key) DO UPDATE SET
                 input_tokens = excluded.input_tokens,
                 output_tokens = excluded.output_tokens,
                 cached_tokens = excluded.cached_tokens,
                 cache_write_tokens = excluded.cache_write_tokens,
                 cost_usd = excluded.cost_usd,
                 updated_at = excluded.updated_at",
            params![root_key, input, output, cached, cache_write, cost],
        )?;
    }
    for fork_key in &fork_keys {
        conn.execute(
            "DELETE FROM scan_cumulative_state WHERE unique_key = ?1",
            params![fork_key],
        )?;
    }
    Ok(fork_keys.len())
}

/// Initialize the local stats cache table used by commands::get_cached_stats.
/// Kept as a separate function so unit tests can build the schema without
/// running the full migration.
pub fn init_local_cache(conn: &Connection) -> Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS local_stats_cache (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            scope TEXT NOT NULL,
            range_key TEXT NOT NULL,
            device_filter TEXT NOT NULL,
            data_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            UNIQUE(scope, range_key, device_filter)
        )",
        [],
    )?;
    conn.execute(
        "CREATE INDEX IF NOT EXISTS local_stats_cache_lookup_idx
            ON local_stats_cache (scope, range_key, device_filter)",
        [],
    )?;
    Ok(())
}

fn legacy_db_path(macos_home: Option<&Path>) -> Option<PathBuf> {
    macos_home
        .filter(|home| home.is_absolute())
        .map(|home| home.join("Desktop/tokenboard/tokenboard.db"))
}

fn migrate_legacy_db(new_db_path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    // 只有 macOS 的历史固定位置支持自动迁移。
    #[cfg(target_os = "macos")]
    let macos_home = std::env::var_os("HOME").map(PathBuf::from);
    #[cfg(not(target_os = "macos"))]
    let macos_home: Option<PathBuf> = None;

    migrate_legacy_db_for_home(new_db_path, macos_home.as_deref())
}

fn migrate_legacy_db_for_home(
    new_db_path: &Path,
    macos_home: Option<&Path>,
) -> Result<(), Box<dyn std::error::Error>> {
    if let Some(old_db_path) = legacy_db_path(macos_home) {
        migrate_legacy_db_from(new_db_path, &old_db_path)?;
    }
    Ok(())
}

/// A non-empty WAL may still contain uncheckpointed frames. An empty WAL or a
/// non-hot rollback journal left behind by a clean close does not carry a
/// pending transaction and must not block the retry forever.
fn has_pending_sqlite_log(old_db_path: &Path) -> Result<bool, Box<dyn std::error::Error>> {
    let sidecar = |suffix: &str| {
        let mut path = old_db_path.as_os_str().to_os_string();
        path.push(suffix);
        PathBuf::from(path)
    };
    match fs::symlink_metadata(sidecar("-wal")) {
        Ok(metadata) if metadata.is_file() && metadata.len() == 0 => {}
        Ok(_) => return Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    let journal = sidecar("-journal");
    match fs::symlink_metadata(&journal) {
        Ok(metadata) if metadata.is_file() => {
            if metadata.len() == 0 {
                return Ok(false);
            }
            let mut header = [0u8; 8];
            let mut file = fs::File::open(&journal)?;
            if file.read_exact(&mut header).is_err() {
                return Ok(false);
            }
            const HOT_JOURNAL_MAGIC: [u8; 8] = [0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7];
            Ok(header == HOT_JOURNAL_MAGIC)
        }
        Ok(_) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

fn migrate_legacy_db_from(
    new_db_path: &Path,
    old_db_path: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let source_metadata = match fs::symlink_metadata(old_db_path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            log::debug!("未找到旧账本，跳过迁移");
            return Ok(());
        }
        Err(error) => return Err(error.into()),
    };
    if !source_metadata.is_file() {
        log::warn!("已跳过旧账本迁移：来源不是普通文件");
        return Ok(());
    }
    let old_db_path = fs::canonicalize(old_db_path)?;
    let target_path = fs::canonicalize(new_db_path)?;
    if old_db_path == target_path {
        return Ok(());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let target_metadata = fs::metadata(&target_path)?;
        if source_metadata.dev() == target_metadata.dev()
            && source_metadata.ino() == target_metadata.ino()
        {
            return Ok(());
        }
    }

    // Immutable SQLite reads do not lock, recover journals, or write sidecars.
    // Retry after the old application has closed and checkpointed its ledger.
    if has_pending_sqlite_log(&old_db_path)? {
        return Err(msg!(
            "旧账本有未清理的 SQLite 日志",
            "The old ledger has a SQLite journal that was not cleaned up"
        )
        .into());
    }
    let source_url = reqwest::Url::from_file_path(&old_db_path).map_err(|()| {
        pick!(
            "旧账本路径无法编码",
            "The old ledger’s path cannot be encoded"
        )
    })?;
    let source_uri = if source_url.has_host() {
        // SQLite expects a UNC path in the URI path, with an empty authority.
        format!("file://{}?mode=ro&immutable=1", &source_url.as_str()[5..])
    } else {
        format!("{source_url}?mode=ro&immutable=1")
    };

    let machine_id = crate::device_identity::for_db_or_unknown(new_db_path);
    // This runs at every start: rows the user cleaned up must not come back.
    let cleaned_before = crate::ledger_retention::load(new_db_path)?
        .map(|retention| retention.local_cutoff())
        .unwrap_or_default();
    let mut new_conn = Connection::open(new_db_path)?;
    new_conn.execute("ATTACH DATABASE ? AS old_db", [source_uri])?;
    let transaction = new_conn.transaction()?;

    let table_exists = transaction
        .query_row(
            "SELECT 1 FROM old_db.sqlite_master WHERE type='table' AND name='token_logs'",
            [],
            |row| row.get::<_, i64>(0),
        )
        .optional()?;
    if table_exists.is_none() {
        return Ok(());
    }

    let mut check_stmt = transaction.prepare("PRAGMA old_db.table_info(token_logs)")?;
    let mut check_rows = check_stmt.query([])?;
    let mut old_has_cost = false;
    let mut old_has_machine_id = false;
    while let Some(row) = check_rows.next()? {
        let name: String = row.get(1)?;
        match name.as_str() {
            "cost_usd" => old_has_cost = true,
            "machine_id" => old_has_machine_id = true,
            _ => {}
        }
    }
    drop(check_rows);
    drop(check_stmt);

    let cost_expr = if old_has_cost { "cost_usd" } else { "NULL" };
    let machine_expr = if old_has_machine_id {
        "COALESCE(NULLIF(machine_id, ''), ?1)"
    } else {
        "?1"
    };
    // Claude and Codex legacy rows predate their corrected dedup/cache
    // normalization. Their JSONL sources of truth are rescanned instead.
    let insert_sql = format!(
        "INSERT OR IGNORE INTO token_logs
             (tool, model, input_tokens, output_tokens, cached_tokens, timestamp, session_id, unique_key, cost_usd, machine_id, sync_status)
             SELECT tool, model, input_tokens, output_tokens, cached_tokens, timestamp, session_id, unique_key, {cost_expr}, {machine_expr}, 0
             FROM old_db.token_logs
             WHERE tool NOT IN ('claude', 'codex') AND timestamp >= ?2"
    );

    transaction.execute(&insert_sql, params![machine_id, cleaned_before])?;
    transaction.commit()?;
    Ok(())
}
#[cfg(test)]
mod tests;
