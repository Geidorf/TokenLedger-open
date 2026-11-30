// 三类提醒共用的「去重状态 + 一轮评估」骨架。
//
// 额度、预算、用量异常三种提醒各自算「这一轮要发什么」，但**持久化的去重状态与执行顺序
// 完全一样**：
//
// 1. 拿本模块的评估锁（**三把锁是分开的**：预算与异常本可以并发评估，合并锁等于让它们互相排队）；
// 2. 载入状态、留一份副本；
// 3. 跑 plan；
// 4. **只有状态变了才写盘**——每轮都写会让磁盘在空闲时也持续被写，也会丢掉「没有变化」这个信号；
// 5. 返回本轮计划。
//
// 第 4 条是这一层存在的理由：状态文件里有「已经发过的时段」，多写一次不打紧，但**少写一次就会
// 重复提醒**。把它留在三份实现里，任何一份漏掉 `if state != before` 都不会有测试变红。
//
// 注意：`fired` / `sent` 的**元素类型**由各模块决定（预算记规则快照、异常只记 id+时间、
// 额度记 provider+窗口），这里只提供「装它们的盒子」与「一轮评估的形状」。

use std::path::Path;
use std::sync::Mutex;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

/// 一轮评估的去重状态：已经发过的条目（`fired`）与最近发送时刻（`sent`）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
// 显式写死 serde 的界：`#[serde(default)]` 会让派生逻辑把「元素类型要实现 Default」也算进来，
// 而这里缺省的是**空集合**，与元素类型无关。
#[serde(bound(
    serialize = "F: Serialize, S: Serialize",
    deserialize = "F: Deserialize<'de>, S: Deserialize<'de>"
))]
pub(crate) struct AlertState<F, S> {
    #[serde(default)]
    pub(crate) fired: Vec<F>,
    #[serde(default)]
    pub(crate) sent: Vec<S>,
}

// 手写而不是派生：派生的 `Default` 会要求 `F: Default`，而两个字段都是空集合时与元素类型无关。
impl<F, S> Default for AlertState<F, S> {
    fn default() -> Self {
        Self {
            fired: Vec::new(),
            sent: Vec::new(),
        }
    }
}

/// 载入状态；读不到或解析失败一律回到默认（空状态），不让提醒因为一个坏文件整体停摆。
pub(crate) fn load<F, S>(app_data_dir: &Path, file_name: &str, max_bytes: usize) -> AlertState<F, S>
where
    AlertState<F, S>: DeserializeOwned + Default,
{
    crate::private_state::load_json(app_data_dir, file_name, max_bytes)
}

/// 写回状态。写失败只记日志：下一轮会重算，不能因为落盘失败让用户收不到提醒。
fn save<F, S>(app_data_dir: &Path, file_name: &str, state: &AlertState<F, S>, label: &str)
where
    AlertState<F, S>: Serialize,
{
    crate::private_state::save_json(app_data_dir, file_name, state, label);
}

/// 跑一轮评估：锁 → 载入 → plan → 有变化才保存。
#[allow(clippy::too_many_arguments)]
pub(crate) fn run_round<F, S, A>(
    lock: &Mutex<()>,
    app_data_dir: &Path,
    file_name: &str,
    max_bytes: usize,
    label: &str,
    plan: impl FnOnce(&mut AlertState<F, S>) -> Vec<A>,
) -> Vec<A>
where
    AlertState<F, S>: Clone + PartialEq + Serialize + DeserializeOwned + Default,
{
    let _guard = lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut state: AlertState<F, S> = load(app_data_dir, file_name, max_bytes);
    let before = state.clone();
    let planned = plan(&mut state);
    if state != before {
        save(app_data_dir, file_name, &state, label);
    }
    planned
}
