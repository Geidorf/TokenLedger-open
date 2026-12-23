use std::fs;
use std::path::Path;

pub(crate) const fn lockscreen_wallpaper_supported() -> bool {
    cfg!(target_os = "windows")
}

pub(super) fn restore_lockscreen_after_failed_attempt(
    current_path: &Path,
    attempted_history_path: &Path,
    previous_current: Option<&[u8]>,
) -> Result<(), String> {
    let mut failures = Vec::new();
    if let Err(error) = fs::remove_file(attempted_history_path) {
        if error.kind() != std::io::ErrorKind::NotFound {
            failures.push(format!("history cleanup failed: {error}"));
        }
    }

    match previous_current {
        Some(previous) => {
            if let Err(error) = fs::write(current_path, previous) {
                failures.push(format!("current restore failed: {error}"));
                let _ = fs::remove_file(current_path);
            }
        }
        None => {
            if let Err(error) = fs::remove_file(current_path) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    failures.push(format!("current cleanup failed: {error}"));
                }
            }
        }
    }

    if failures.is_empty() {
        Ok(())
    } else {
        Err(failures.join("; "))
    }
}

fn lockscreen_attempt_error(
    current_path: &Path,
    attempted_path: &Path,
    previous_current: Option<&[u8]>,
    cause: String,
) -> String {
    match restore_lockscreen_after_failed_attempt(current_path, attempted_path, previous_current) {
        Ok(()) => cause,
        Err(restore_error) => format!("{cause}; rollback failed: {restore_error}"),
    }
}

pub(super) fn apply_lockscreen_setter<F>(
    current_path: &Path,
    attempted_path: &Path,
    previous_current: Option<&[u8]>,
    setter: F,
) -> Result<String, String>
where
    F: FnOnce(&Path) -> Result<(bool, String), String>,
{
    if current_path == attempted_path {
        return Err(lockscreen_attempt_error(
            current_path,
            attempted_path,
            previous_current,
            "Lock-screen setter requires a fresh file identity".to_string(),
        ));
    }

    if let Err(error) = fs::copy(current_path, attempted_path) {
        return Err(lockscreen_attempt_error(
            current_path,
            attempted_path,
            previous_current,
            format!("Failed to prepare lock-screen setter image: {error}"),
        ));
    }
    if let Ok(file) = fs::File::open(attempted_path) {
        let _ = file.sync_all();
    }

    match setter(attempted_path) {
        Ok((true, message)) => Ok(message),
        Ok((false, message)) => Err(lockscreen_attempt_error(
            current_path,
            attempted_path,
            previous_current,
            format!("Lock-screen update was not applied: {message}"),
        )),
        Err(error) => Err(lockscreen_attempt_error(
            current_path,
            attempted_path,
            previous_current,
            format!("Lock-screen update failed: {error}"),
        )),
    }
}
