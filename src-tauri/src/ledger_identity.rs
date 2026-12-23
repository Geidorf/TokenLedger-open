//! 写进账本的身份怎么归一：模型名与会话族。
//!
//! 扫描写入与历史迁移必须用同一套规则：规则一旦分成两份，旧行与新行会各算各的，
//! 同一条用量就会重复入账。因此它独立于扫描器与数据库，两边都只依赖这里。

/// Normalizes a raw model identifier by trimming whitespace and stripping provider or proxy
/// prefixes (e.g., "minimax-cn-anthropic/MiniMax-M3" -> "MiniMax-M3",
/// "BC_CLAUD/deepseek-v4-flash" -> "deepseek-v4-flash", "models/gemini-1.5-pro" -> "gemini-1.5-pro").
pub(crate) fn clean_model_name(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return trimmed.to_string();
    }
    trimmed
        .rsplit('/')
        .map(str::trim)
        .find(|s| !s.is_empty())
        .unwrap_or(trimmed)
        .to_string()
}

/// Collapses a ReasoniX crash-recovery fork id back to the session it forked
/// from.
///
/// A recovered session is written as a brand-new file whose telemetry
/// *inherits the parent's cumulative counters*, and whose id appends
/// `[-<hex>]…-recovery-<hex>` to the parent id (each further recovery appends
/// another segment, so a family forms a chain). Keying those files by their
/// own id made every ancestor's tokens land in the ledger again — measured at
/// roughly +50% on a real Windows profile, with three byte-identical rows for
/// one 2026-06-16 session. Every member therefore reports under the root id
/// and `scan_reasonix_from` keeps only the family's high-water mark.
pub(crate) fn reasonix_root_session_id(session_id: &str) -> String {
    const MARKER: &str = "-recovery-";
    let Some(marker_at) = session_id.find(MARKER) else {
        return session_id.to_string();
    };
    let mut root = &session_id[..marker_at];
    // Strip the per-fork hashes ReasoniX splices in ahead of the marker.
    while let Some(dash_at) = root.rfind('-') {
        let segment = &root[dash_at + 1..];
        if segment.len() == 12 && segment.chars().all(|c| c.is_ascii_hexdigit()) {
            root = &root[..dash_at];
        } else {
            break;
        }
    }
    root.to_string()
}
