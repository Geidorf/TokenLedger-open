//! `commands::post_scan_sync_tests` 的测试。
//!
//! 从 `commands/mod.rs` 的内联模块外迁（ADR-ARCH-050/051：测试占比过半即外迁）。
//! 本文件仍是 `commands` 的子模块，`use super::*` 仍可访问该模块的私有项。

use super::*;

#[test]
fn sync_paused_during_a_scan_stops_the_post_scan_upload() {
    let dir = std::env::temp_dir().join(format!(
        "tokenledger-post-scan-sync-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("system clock")
            .as_nanos()
    ));
    let app = AppContext::for_test(dir.clone());
    // 扫描开始时同步还开着（旧实现在这里就定下了要不要上传）……
    assert!(!crate::settings::load_settings(&app).background_sync_paused);
    // ……扫描途中用户在托盘面板关掉同步，扫描结束后不能再启动上传。
    crate::settings::update_background_pause(&app, crate::settings::BackgroundPause::Sync, true)
        .expect("pause sync");
    assert!(!spawn_post_scan_sync(&app));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn sync_paused_while_queued_behind_another_upload_starts_no_new_upload() {
    let dir = std::env::temp_dir().join(format!(
        "tokenledger-queued-sync-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("system clock")
            .as_nanos()
    ));
    let app = AppContext::for_test(dir.clone());
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    rt.block_on(async {
        // 前一次上传占着 singleflight，自动上传排队（此时同步还开着）。
        let held = acquire_cloud_sync_singleflight().await;
        let queued_app = app.clone();
        let queued =
            tokio::spawn(async move { background_sync_to_supabase_impl(&queued_app).await });
        tokio::task::yield_now().await;
        // 排队期间用户暂停同步，然后前一次上传结束、释放锁。
        crate::settings::update_background_pause(
            &app,
            crate::settings::BackgroundPause::Sync,
            true,
        )
        .expect("pause sync");
        drop(held);
        // 排队的自动上传拿到锁后看到暂停，不新启动上传（也不会去读云端会话）。
        assert_eq!(queued.await.expect("join"), Ok(None));
    });
    let _ = std::fs::remove_dir_all(dir);
}
