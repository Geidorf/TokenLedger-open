//! 「延迟动作的世代号」：让一次已排期的动作在被打断后失效。
//!
//! 托盘窗口（lib.rs 的 TrayWindowState）与挂件弹层（widget_window.rs 的
//! WidgetPopoverState）此前各写一遍**逐字相同**的三个方法：begin_* 自增并返回、
//! cancel_pending_* 只自增（让待执行的动作失效）、owns_* 比较。
//! 后者还有第二份（show_generation），所以一共五处相同的三行。
//!
//! 世代算术本身与平台无关（lib.rs 那处注释原话），但它是**一条容易写错的规则**：
//! begin 必须返回自增**之后**的值、cancel 必须真的自增（否则待执行的动作不会失效）。
//! 写错的后果是「隐藏动画播完后窗口没消失」或「该隐藏时没隐藏」，
//! 只在快速进出时出现、没有任何单测会红。

use std::sync::atomic::{AtomicU64, Ordering};

/// 一个世代计数器：每次 begin 或 cancel 都让之前排期的动作失效。
#[derive(Debug, Default)]
pub(crate) struct Generation {
    current: AtomicU64,
}

impl Generation {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    /// 排期一个新动作，返回它的世代号。
    pub(crate) fn begin(&self) -> u64 {
        self.current.fetch_add(1, Ordering::AcqRel) + 1
    }

    /// 让所有已排期但未执行的动作失效。
    pub(crate) fn cancel_pending(&self) {
        self.current.fetch_add(1, Ordering::AcqRel);
    }

    /// 世代号 generation 排期的动作是否仍然有效。
    pub(crate) fn owns(&self, generation: u64) -> bool {
        self.current.load(Ordering::Acquire) == generation
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn begin_returns_the_generation_it_owns() {
        let generation = Generation::new();
        let pending = generation.begin();
        assert!(generation.owns(pending));
    }

    #[test]
    fn cancel_makes_an_earlier_generation_stale() {
        let generation = Generation::new();
        let pending = generation.begin();
        generation.cancel_pending();
        assert!(!generation.owns(pending));
    }

    #[test]
    fn a_later_begin_supersedes_an_earlier_one() {
        let generation = Generation::new();
        let first = generation.begin();
        let second = generation.begin();
        assert!(!generation.owns(first));
        assert!(generation.owns(second));
    }
}
