//! 后台线程让出前台：扫描与索引不与界面抢 CPU。

#[cfg(target_os = "windows")]
pub(crate) fn lower_priority() {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentThread() -> *mut std::ffi::c_void;
        fn SetThreadPriority(thread: *mut std::ffi::c_void, priority: i32) -> i32;
    }
    const THREAD_PRIORITY_BELOW_NORMAL: i32 = -1;
    let succeeded = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL) };
    if succeeded == 0 {
        log::warn!(
            "failed to lower background scheduler priority: {}",
            std::io::Error::last_os_error()
        );
    }
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn lower_priority() {}
