//! 私有状态文件的读写语义：**读不出来就用默认值，写不进去只记一条警告**。
//!
//! 三套告警（预算、用量异常、额度）各自维护一份状态文件，写法逐字相同：
//!
//! ```ignore
//! fn load_state(dir: &Path) -> AlertState {
//!     read_private_app_data_file(dir, STATE_FILE, MAX_STATE_BYTES)
//!         .ok().flatten()
//!         .and_then(|bytes| serde_json::from_slice(&bytes).ok())
//!         .unwrap_or_default()
//! }
//! ```
//!
//! 这段语义本身是有意的：状态文件只用来「别重复提醒」，读不出来就当没提醒过，绝不因此
//! 让告警流程失败。但它是**一条策略**，不该有三份实现——其中一处哪天改成「读失败就报错」，
//! 用户就会在状态文件损坏后再也收不到任何告警，而另外两套行为依旧，排查时极难看出差异。
//!
//! 底层复用 `crate::private_app_data` 的文件原语（尺寸上限、权限、原子写）；这里只补上
//! 「JSON + 默认值 + 警告」这层语义。

use std::path::Path;

use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::private_app_data::{read_private_app_data_file, write_private_app_data_file};

/// 读取一份私有 JSON 状态。文件缺失、超限、损坏都退回 `T::default()`。
pub(crate) fn load_json<T: DeserializeOwned + Default>(
    app_data_dir: &Path,
    file_name: &str,
    max_bytes: usize,
) -> T {
    read_private_app_data_file(app_data_dir, file_name, max_bytes)
        .ok()
        .flatten()
        .and_then(|bytes| serde_json::from_slice::<T>(&bytes).ok())
        .unwrap_or_default()
}

/// 写入一份私有 JSON 状态。序列化或落盘失败只记警告，不打断调用方。
///
/// `label` 只出现在日志里（例如 `budget alert state`），保持各告警的日志可区分。
pub(crate) fn save_json<T: Serialize>(
    app_data_dir: &Path,
    file_name: &str,
    state: &T,
    label: &str,
) {
    match serde_json::to_vec(state) {
        Ok(bytes) => {
            if let Err(error) = write_private_app_data_file(app_data_dir, file_name, &bytes) {
                log::warn!("{label} not saved: {error}");
            }
        }
        Err(error) => log::warn!("{label} not serialized: {error}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    #[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
    struct Sample {
        fired: Vec<String>,
        count: u32,
    }

    fn temp_dir() -> PathBuf {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "tokenledger_private_state_{}_{}_{}",
            std::process::id(),
            nanos,
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn missing_file_reads_as_default() {
        let dir = temp_dir();
        let state: Sample = load_json(&dir, "missing.json", 1024);
        assert_eq!(state, Sample::default());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn round_trips_through_disk() {
        let dir = temp_dir();
        let state = Sample {
            fired: vec!["a".into()],
            count: 2,
        };
        save_json(&dir, "state.json", &state, "sample state");
        let loaded: Sample = load_json(&dir, "state.json", 1024);
        assert_eq!(loaded, state);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn corrupt_or_oversized_file_reads_as_default() {
        let dir = temp_dir();
        fs::write(dir.join("corrupt.json"), b"{not json").unwrap();
        let corrupt: Sample = load_json(&dir, "corrupt.json", 1024);
        assert_eq!(corrupt, Sample::default());

        // 超过上限的文件按「读不到」处理，而不是截断后解析出半个状态。
        let big = format!("{{\"fired\":[\"{}\"]}}", "x".repeat(2048));
        fs::write(dir.join("big.json"), big.as_bytes()).unwrap();
        let oversized: Sample = load_json(&dir, "big.json", 1024);
        assert_eq!(oversized, Sample::default());
        fs::remove_dir_all(dir).ok();
    }
}
