use std::fs::{File, OpenOptions, TryLockError};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant};

/// 升级后首次启动可能长时间占着账本写锁。第二次启动先等这把锁，
/// 等主实例过了单实例门再继续，避免直接报「数据库被占用」。
pub(crate) const STARTUP_LOCK_WAIT: Duration = Duration::from_secs(120);

const STARTUP_LOCK_POLL: Duration = Duration::from_millis(50);

pub(crate) const STARTUP_BUSY_HINT: crate::language::Text = crate::language::Text::new(
    "如果刚安装或升级，另一个 TokenLedger 可能仍在启动并迁移数据，请等一两分钟再试。",
    "If you just installed or upgraded, another TokenLedger may still be starting and moving data. Wait a minute or two and try again."
);

pub(crate) fn startup_lock_path(db_path: &Path) -> PathBuf {
    db_path.with_extension("startup.lock")
}

pub(crate) fn database_busy_message(error: &str, db_path: &Path) -> String {
    msg!(
        "{STARTUP_BUSY_HINT}\n数据库初始化失败: {error}\n路径: {}\n\n请确认该文件未被其他程序（如旧版 server.js）占用。",
        "{STARTUP_BUSY_HINT}\nDatabase initialization failed: {error}\nPath: {}\n\nMake sure no other program (such as the old server.js) is using this file.",
        db_path.display()
    )
}

/// 打开账本前取得启动串行锁。锁文件打不开、加锁出错或等到上限仍被占用时返回
/// `None`，调用方按原来的启动路径继续，不把锁本身变成新的致命错误。
pub(crate) fn acquire_startup_lock(db_path: &Path, wait: Duration) -> Option<File> {
    let lock_path = startup_lock_path(db_path);
    let file = match OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&lock_path)
    {
        Ok(file) => file,
        Err(error) => {
            log::warn!("startup lock unavailable, continuing without it: {error}");
            return None;
        }
    };

    let deadline = Instant::now() + wait;
    loop {
        match file.try_lock() {
            Ok(()) => return Some(file),
            Err(TryLockError::WouldBlock) => {
                if Instant::now() >= deadline {
                    log::warn!("startup lock still held after wait, continuing without it");
                    return None;
                }
                thread::sleep(STARTUP_LOCK_POLL);
            }
            Err(TryLockError::Error(error)) => {
                log::warn!("startup lock failed, continuing without it: {error}");
                return None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_db(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tokenledger_startup_lock_{name}_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join("tokenboard.db")
    }

    #[test]
    fn idle_lock_is_acquired_immediately() {
        let db_path = temp_db("idle");
        let held =
            acquire_startup_lock(&db_path, Duration::from_millis(200)).expect("idle startup lock");
        let other = OpenOptions::new()
            .write(true)
            .open(startup_lock_path(&db_path))
            .unwrap();
        assert!(other.try_lock().is_err());
        drop(held);
        let _ = fs::remove_dir_all(db_path.parent().unwrap());
    }

    #[test]
    fn held_lock_returns_none_when_wait_expires() {
        let db_path = temp_db("held");
        let held = acquire_startup_lock(&db_path, Duration::from_millis(200))
            .expect("first holder gets the lock");
        let started = Instant::now();
        assert!(acquire_startup_lock(&db_path, Duration::from_millis(120)).is_none());
        assert!(started.elapsed() >= Duration::from_millis(120));
        drop(held);
        let _ = fs::remove_dir_all(db_path.parent().unwrap());
    }

    #[test]
    fn released_lock_is_acquired_within_the_wait() {
        let db_path = temp_db("release");
        let held = acquire_startup_lock(&db_path, Duration::from_millis(200))
            .expect("first holder gets the lock");
        let releaser = thread::spawn(move || {
            thread::sleep(Duration::from_millis(80));
            drop(held);
        });
        let acquired = acquire_startup_lock(&db_path, Duration::from_secs(2));
        releaser.join().unwrap();
        assert!(acquired.is_some());
        let _ = fs::remove_dir_all(db_path.parent().unwrap());
    }

    #[test]
    fn missing_lock_directory_continues_without_the_lock() {
        let db_path = std::env::temp_dir()
            .join(format!(
                "tokenledger_startup_lock_missing_{}",
                std::process::id()
            ))
            .join("no-such-dir")
            .join("tokenboard.db");
        assert!(acquire_startup_lock(&db_path, Duration::from_millis(50)).is_none());
    }

    #[test]
    fn busy_message_keeps_the_original_failure_and_adds_the_upgrade_hint() {
        let message = database_busy_message("database is locked", Path::new("tokenboard.db"));
        assert!(message.starts_with(STARTUP_BUSY_HINT.get()));
        assert!(message.contains("数据库初始化失败: database is locked"));
        assert!(message.contains("路径: tokenboard.db"));
        assert!(message.contains("请确认该文件未被其他程序（如旧版 server.js）占用。"));
    }
}
