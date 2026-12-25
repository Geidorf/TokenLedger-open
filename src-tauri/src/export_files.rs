//! 导出文件落在哪里、叫什么名字，以及「打开所在文件夹」。
//!
//! - 先写进同目录的临时文件，写完才换成正式名字：半份文件不会顶着正式名字出现；
//! - 重名在后面加序号，绝不覆盖已有文件；
//! - 目录与文件名都由后端决定，「打开所在文件夹」只认本次运行里导出过的文件。

use std::fs::{self, File, OpenOptions};
use std::io::{self, BufWriter, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

use crate::app_paths::AppContext;
use crate::poisoned_lock;

/// 同名文件多到这个数说明哪里不对，停下来报错而不是一直试。
const MAX_SAME_NAME: usize = 9_999;

static EXPORTED: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// 正在写的导出文件。没有 [`Self::publish`] 就丢掉（出错、中止）时临时文件随之删除。
pub(crate) struct PendingExport {
    dir: PathBuf,
    temp: PathBuf,
    file: Option<BufWriter<File>>,
}

impl PendingExport {
    pub(crate) fn create(app: &AppContext) -> Result<Self, String> {
        Self::create_in(app.export_dirs())
    }

    /// 用第一个真能写的目录。
    fn create_in(dirs: Vec<PathBuf>) -> Result<Self, String> {
        let mut nonce = [0_u8; 8];
        getrandom::fill(&mut nonce).map_err(|error| error.to_string())?;
        let name = format!(
            ".tokenledger-export-{:016x}.part",
            u64::from_ne_bytes(nonce)
        );
        let mut failure = "no export folder".to_string();
        for dir in dirs {
            let temp = dir.join(&name);
            match OpenOptions::new().write(true).create_new(true).open(&temp) {
                Ok(file) => {
                    return Ok(Self {
                        dir,
                        temp,
                        file: Some(BufWriter::new(file)),
                    })
                }
                Err(error) => failure = error.to_string(),
            }
        }
        Err(failure)
    }

    /// 写完：换成 `<stem>.csv`，已有同名文件时依次试 `<stem> (2).csv`……
    pub(crate) fn publish(mut self, stem: &str) -> Result<PathBuf, String> {
        let writer = self.file.take().expect("export file is open until publish");
        let file = writer.into_inner().map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
        // Windows 上不能重命名还开着的文件。
        drop(file);
        let target = claim_name(&self.dir, stem)?;
        if let Err(error) = fs::rename(&self.temp, &target) {
            let _ = fs::remove_file(&target);
            return Err(error.to_string());
        }
        poisoned_lock::lock(&EXPORTED).push(target.clone());
        Ok(target)
    }
}

impl Write for PendingExport {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.file
            .as_mut()
            .expect("export file is open until publish")
            .write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.file
            .as_mut()
            .expect("export file is open until publish")
            .flush()
    }
}

impl Drop for PendingExport {
    fn drop(&mut self) {
        // 先关文件再删，Windows 才删得掉；换过名字后这里什么也不剩。
        self.file = None;
        let _ = fs::remove_file(&self.temp);
    }
}

/// 用 `create_new` 占住一个没人用的名字，随后的重命名只会替换这个空占位文件。
fn claim_name(dir: &Path, stem: &str) -> Result<PathBuf, String> {
    for copy in 1..=MAX_SAME_NAME {
        let name = if copy == 1 {
            format!("{stem}.csv")
        } else {
            format!("{stem} ({copy}).csv")
        };
        let target = dir.join(name);
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(_) => return Ok(target),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Err(format!("too many files named {stem}"))
}

fn exported(path: &Path) -> Result<PathBuf, String> {
    poisoned_lock::lock(&EXPORTED)
        .iter()
        .find(|known| known.as_path() == path)
        .cloned()
        .ok_or_else(|| "not an exported file".to_string())
}

/// 在系统文件管理器里打开导出文件所在的文件夹；Windows 与 macOS 会选中该文件。
pub(crate) fn reveal(path: &Path) -> Result<(), String> {
    let path = exported(path)?;
    let mut child = reveal_command(&path)
        .spawn()
        .map_err(|error| error.to_string())?;
    // 有的文件管理器会一直开着，不等它，只负责收尾。
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(target_os = "windows")]
fn reveal_command(path: &Path) -> Command {
    use std::os::windows::process::CommandExt;
    let mut command = Command::new("explorer.exe");
    // explorer 自己解析命令行，路径含空格时引号只能包住路径这一段。
    command.raw_arg(format!("/select,\"{}\"", path.display()));
    command
}

#[cfg(target_os = "macos")]
fn reveal_command(path: &Path) -> Command {
    let mut command = Command::new("open");
    command.arg("-R").arg(path);
    command
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn reveal_command(path: &Path) -> Command {
    let mut command = Command::new("xdg-open");
    command.arg(path.parent().unwrap_or(path));
    command
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("tokenledger-export-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn save(dirs: Vec<PathBuf>, body: &str) -> PathBuf {
        let mut pending = PendingExport::create_in(dirs).unwrap();
        pending.write_all(body.as_bytes()).unwrap();
        pending.publish("records-all").unwrap()
    }

    #[test]
    fn a_taken_name_gets_a_number_and_is_never_overwritten() {
        let dir = temp_dir("names");
        fs::write(dir.join("records-all.csv"), "mine").unwrap();
        let second = save(vec![dir.clone()], "second");
        let third = save(vec![dir.clone()], "third");
        assert_eq!(second, dir.join("records-all (2).csv"));
        assert_eq!(third, dir.join("records-all (3).csv"));
        assert_eq!(
            fs::read_to_string(dir.join("records-all.csv")).unwrap(),
            "mine"
        );
        assert_eq!(fs::read_to_string(second).unwrap(), "second");
        assert_eq!(
            fs::read_dir(&dir).unwrap().count(),
            3,
            "no temp file is left"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn an_unusable_folder_falls_back_to_the_next_one() {
        let dir = temp_dir("fallback");
        let saved = save(vec![dir.join("missing"), dir.clone()], "x");
        assert_eq!(saved, dir.join("records-all.csv"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn an_abandoned_export_leaves_nothing_behind() {
        let dir = temp_dir("abandoned");
        let mut pending = PendingExport::create_in(vec![dir.clone()]).unwrap();
        pending.write_all(b"half").unwrap();
        drop(pending);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn only_files_exported_in_this_run_can_be_revealed() {
        let dir = temp_dir("reveal");
        let saved = save(vec![dir.clone()], "x");
        assert_eq!(exported(&saved).unwrap(), saved);
        assert!(exported(&dir.join("other.csv")).is_err());
        assert!(exported(Path::new("/")).is_err());
        let _ = fs::remove_dir_all(dir);
    }
}
