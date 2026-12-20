//!  poisoned 锁的取值：拿不到锁时用里面的数据继续，而不是 panic。
//!
//! 这段三行写法（`lock().unwrap_or_else(|poisoned| poisoned.into_inner())`）在全仓出现
//! **103 处**，散在 30 多个文件——而 `gateway::lock` 的注释写着「这段实现曾在三处各写一份，
//! 所以归到模块根」。注释与实际不符：收拢只做了一处。
//!
//! 为什么统一：解毒的语义是「锁住的数据仍然可读」，它不该在某些地方 panic、在另一些地方继续。
//! 一处改成 `expect` 就可能让某个后台任务在锁中毒时整体崩掉，而中毒本身往往只是
//! 「上一次 panic 留下的数据」——那数据通常还是可用的。

use std::sync::{Mutex, MutexGuard, RwLock, RwLockReadGuard, RwLockWriteGuard};

/// `Mutex` 解毒取值。
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// `RwLock` 读锁解毒取值。
pub fn read<T>(lock: &RwLock<T>) -> RwLockReadGuard<'_, T> {
    lock.read().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// `RwLock` 写锁解毒取值。
pub fn write<T>(lock: &RwLock<T>) -> RwLockWriteGuard<'_, T> {
    lock.write()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}
