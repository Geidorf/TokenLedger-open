use super::*;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering as AtomicOrdering};

static COUNTER: AtomicU64 = AtomicU64::new(0);

fn test_dir(label: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!(
        "tokenledger_update_check_{label}_{}_{}",
        std::process::id(),
        COUNTER.fetch_add(1, AtomicOrdering::SeqCst)
    ));
    let _ = std::fs::remove_dir_all(&path);
    std::fs::create_dir_all(&path).unwrap();
    path
}

/// 本机的一次性发布列表：每个请求回同一份应答，记下请求数与最后一次请求头。
fn serve(
    status: &'static str,
    body: String,
    delay: Duration,
) -> (String, Arc<AtomicUsize>, Arc<Mutex<String>>) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/releases", listener.local_addr().unwrap());
    let hits = Arc::new(AtomicUsize::new(0));
    let seen = Arc::new(Mutex::new(String::new()));
    let (counter, last_request) = (hits.clone(), seen.clone());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let mut request = [0_u8; 4096];
            let read = stream.read(&mut request).unwrap_or(0);
            *last_request.lock().unwrap() = String::from_utf8_lossy(&request[..read]).into_owned();
            counter.fetch_add(1, AtomicOrdering::SeqCst);
            std::thread::sleep(delay);
            let _ = stream.write_all(
                format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .as_bytes(),
            );
        }
    });
    (url, hits, seen)
}

fn client(timeout: Duration) -> Result<reqwest::Client, String> {
    Ok(reqwest::Client::builder()
        .no_proxy()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("TokenLedger/", env!("CARGO_PKG_VERSION")))
        .build()
        .unwrap())
}

fn run(dir: &Path, force: bool, url: &str, now: DateTime<Utc>) -> CheckOutcome {
    tauri::async_runtime::block_on(check_from(
        dir,
        force,
        client(Duration::from_secs(5)),
        url,
        now,
    ))
}

fn releases(tags: &[(&str, bool)]) -> String {
    serde_json::to_string(
        &tags
            .iter()
            .map(|(tag, prerelease)| {
                serde_json::json!({
                    "tag_name": tag,
                    "prerelease": prerelease,
                    "draft": false,
                    "html_url": "https://example.com/somewhere-else",
                    "body": "notes",
                })
            })
            .collect::<Vec<_>>(),
    )
    .unwrap()
}

#[test]
fn versions_compare_by_semver_precedence() {
    // semver.org 第 11 条给的次序。
    let ordered = [
        "1.0.0-alpha",
        "1.0.0-alpha.1",
        "1.0.0-alpha.beta",
        "1.0.0-beta",
        "1.0.0-beta.2",
        "1.0.0-beta.11",
        "1.0.0-rc.1",
        "1.0.0",
        "1.0.1",
        "1.1.0",
        "2.0.0-rc.1",
        "2.0.0",
        "10.0.0",
    ];
    for pair in ordered.windows(2) {
        assert!(is_newer(pair[1], pair[0]), "{} > {}", pair[1], pair[0]);
        assert!(!is_newer(pair[0], pair[1]), "{} < {}", pair[0], pair[1]);
    }
    assert!(is_newer("v2.1.0", "2.0.0"), "标签前的 v 不影响比较");
    assert!(!is_newer("2.0.0", "2.0.0"));
    assert!(!is_newer("2.0.0+build.7", "2.0.0"), "构建元数据不算更新");
    assert!(is_newer("2.0.1-rc.1", "2.0.0"), "更高版本的预发布也算新");
    assert!(!is_newer("2.0.0-rc.9", "2.0.0"), "同号的预发布不比正式版新");
}

#[test]
fn malformed_tags_are_never_newer_and_have_no_page() {
    for tag in [
        "",
        "latest",
        "2",
        "2.1",
        "2.1.0.0",
        "v",
        "vv2.1.0",
        "V2.1.0",
        "2.1.x",
        "02.1.0",
        "2.1.0-",
        "2.1.0-rc..1",
        "2.1.0-01",
        "2.1.0+",
        "2.1.0 ",
        " 2.1.0",
        "2.1.0/../../evil",
        "2.1.0?x=1",
        "2.1.0#frag",
        "99999999999999999999999.0.0",
        "９.0.0",
    ] {
        assert!(Version::parse(tag).is_none(), "{tag:?}");
        assert!(!is_newer(tag, "0.0.1"), "{tag:?}");
        assert!(release_page_url(tag).is_none(), "{tag:?}");
    }
    let long = format!("1.0.0-{}", "a".repeat(80));
    assert!(Version::parse(&long).is_none());
    assert!(
        !is_newer("9.9.9", "not-a-version"),
        "本机版本读不懂时不提示"
    );
}

#[test]
fn the_release_page_is_built_under_the_repository_prefix() {
    assert_eq!(
        release_page_url("v2.1.0-rc.1").as_deref(),
        Some("https://github.com/Geidorf/TokenLedger-open/releases/tag/v2.1.0-rc.1")
    );
    assert_eq!(
        release_page_url("2.1.0+build.5").as_deref(),
        Some("https://github.com/Geidorf/TokenLedger-open/releases/tag/2.1.0%2Bbuild.5")
    );
    for tag in ["v2.1.0", "2.1.0-rc.1", "2.1.0+b-1"] {
        assert!(is_allowed_release_url(&release_page_url(tag).unwrap()));
    }
    for url in [
        "https://github.com/Geidorf/TokenLedger-open/",
        "https://github.com/Geidorf/TokenLedger-open",
        "https://github.com/Geidorf/TokenLedger-open-evil/releases/tag/v9.9.9",
        "https://github.com/Geidorf/TokenLedger-open/../../evil/releases",
        "https://github.com/Geidorf/TokenLedger-open/releases?redirect=https://evil.example",
        "https://github.com/Geidorf/TokenLedger-open/releases/tag/v9 --flag",
        "https://github.com.evil.example/Geidorf/TokenLedger-open/releases/tag/v9.9.9",
        "http://github.com/Geidorf/TokenLedger-open/releases/tag/v9.9.9",
        "https://evil.example/Geidorf/TokenLedger-open/releases/tag/v9.9.9",
        "file:///etc/passwd",
        "",
    ] {
        assert!(!is_allowed_release_url(url), "{url}");
    }
}

#[test]
fn the_newest_release_wins_and_prereleases_are_recognised() {
    let body = releases(&[
        ("v2.1.0-rc.2", true),
        ("nightly", false),
        ("v2.0.5", false),
        ("v2.1.0-rc.1", false),
    ]);
    let newest = newest_release(body.as_bytes()).unwrap().unwrap();
    assert_eq!(newest.tag, "v2.1.0-rc.2");
    assert!(newest.prerelease);
    assert_eq!(
        newest.url, "https://github.com/Geidorf/TokenLedger-open/releases/tag/v2.1.0-rc.2",
        "地址由标签拼出，不采用回包里的 html_url"
    );
    // 发布方没勾「预发布」，但版本号带预发布段：照样认作预发布。
    let unflagged = newest_release(releases(&[("v3.0.0-beta.1", false)]).as_bytes())
        .unwrap()
        .unwrap();
    assert!(unflagged.prerelease);
    let stable = newest_release(releases(&[("v3.0.0", false)]).as_bytes())
        .unwrap()
        .unwrap();
    assert!(!stable.prerelease);
    // 草稿不算。
    let drafts = r#"[{"tag_name":"v9.0.0","draft":true},{"tag_name":"v2.0.1"}]"#;
    assert_eq!(
        newest_release(drafts.as_bytes()).unwrap().unwrap().tag,
        "v2.0.1"
    );
    assert_eq!(newest_release(b"[]").unwrap(), None);
    assert_eq!(
        newest_release(br#"[{"tag_name":"nightly"}]"#).unwrap(),
        None
    );
    assert!(newest_release(b"{\"message\":\"rate limited\"}").is_err());
    assert!(newest_release(b"<html>").is_err());
}

#[test]
fn a_newer_release_is_reported_with_its_page_and_the_check_time() {
    let dir = test_dir("newer");
    let (url, hits, seen) = serve(
        "200 OK",
        releases(&[("v99.0.0-rc.1", true), ("v0.0.1", false)]),
        Duration::ZERO,
    );
    let fresh = status(&dir);
    assert!(fresh.enabled, "默认开启");
    assert_eq!(fresh.current_version, env!("CARGO_PKG_VERSION"));
    assert_eq!(
        (
            fresh.latest_version,
            fresh.release_url,
            fresh.last_checked_at
        ),
        (None, None, None)
    );
    assert!(!fresh.update_available);

    let now = Utc::now();
    assert_eq!(run(&dir, false, &url, now), CheckOutcome::Changed);
    assert_eq!(hits.load(AtomicOrdering::SeqCst), 1);
    let found = status(&dir);
    assert!(found.update_available && found.latest_is_prerelease);
    assert_eq!(found.latest_version.as_deref(), Some("99.0.0-rc.1"));
    assert_eq!(
        found.release_url.as_deref(),
        Some("https://github.com/Geidorf/TokenLedger-open/releases/tag/v99.0.0-rc.1")
    );
    assert_eq!(found.last_checked_at, Some(now.to_rfc3339()));
    assert_eq!(found.last_succeeded_at, Some(now.to_rfc3339()));

    // 请求里只有通用头与应用版本号：没有设备标识、账户、Cookie 或查询参数。
    let request = seen.lock().unwrap().to_ascii_lowercase();
    assert!(
        request.starts_with("get /releases http/1.1\r\n"),
        "{request}"
    );
    let mut headers: Vec<&str> = request
        .lines()
        .skip(1)
        .filter(|line| !line.is_empty())
        .map(|line| line.split(':').next().unwrap())
        .collect();
    headers.sort_unstable();
    assert_eq!(headers, ["accept", "host", "user-agent"], "{request}");
    assert!(
        request.contains(&format!(
            "user-agent: tokenledger/{}\r\n",
            env!("CARGO_PKG_VERSION")
        )),
        "{request}"
    );
}

#[test]
fn a_release_that_is_not_newer_is_remembered_but_not_announced() {
    let dir = test_dir("same");
    let current = env!("CARGO_PKG_VERSION");
    let (url, ..) = serve(
        "200 OK",
        releases(&[(&format!("v{current}"), false)]),
        Duration::ZERO,
    );
    assert_eq!(run(&dir, false, &url, Utc::now()), CheckOutcome::Changed);
    let same = status(&dir);
    assert_eq!(same.latest_version.as_deref(), Some(current));
    assert!(!same.update_available);
    assert_eq!(same.release_url, None, "没有新版本就不给地址");
    // 升级之后，以前记下的「新版本」不再比本机新。
    assert!(status_for(&dir, "0.0.1").update_available);
    assert!(!status_for(&dir, "100.0.0").update_available);
}

#[test]
fn nothing_is_requested_while_the_switch_is_off() {
    let dir = test_dir("off");
    let (url, hits, _) = serve("200 OK", releases(&[("v99.0.0", false)]), Duration::ZERO);
    assert!(!set_enabled(&dir, false).unwrap().enabled);
    let now = Utc::now();
    assert_eq!(run(&dir, false, &url, now), CheckOutcome::Skipped);
    assert_eq!(
        run(&dir, true, &url, now),
        CheckOutcome::Skipped,
        "「立即检查」也不绕过开关"
    );
    assert_eq!(hits.load(AtomicOrdering::SeqCst), 0);
    let off = status(&dir);
    assert_eq!((off.last_checked_at, off.latest_version), (None, None));

    assert!(set_enabled(&dir, true).unwrap().enabled);
    assert_eq!(run(&dir, false, &url, now), CheckOutcome::Changed);
    assert_eq!(hits.load(AtomicOrdering::SeqCst), 1);
    // 关掉后保留已经查到的结果，但不再发请求。
    set_enabled(&dir, false).unwrap();
    let later = now + chrono::Duration::days(3);
    assert_eq!(run(&dir, false, &url, later), CheckOutcome::Skipped);
    assert_eq!(hits.load(AtomicOrdering::SeqCst), 1);
    assert!(status(&dir).update_available);
}

#[test]
fn at_most_one_request_is_sent_in_24_hours() {
    let dir = test_dir("interval");
    let (url, hits, _) = serve("200 OK", releases(&[("v99.0.0", false)]), Duration::ZERO);
    let start = Utc::now();
    assert_eq!(run(&dir, false, &url, start), CheckOutcome::Changed);
    for minutes in [1, 60, 23 * 60 + 59] {
        let at = start + chrono::Duration::minutes(minutes);
        assert_eq!(run(&dir, false, &url, at), CheckOutcome::Skipped);
    }
    assert_eq!(hits.load(AtomicOrdering::SeqCst), 1);
    let next_day = start + chrono::Duration::hours(24);
    assert_eq!(run(&dir, false, &url, next_day), CheckOutcome::Unchanged);
    assert_eq!(hits.load(AtomicOrdering::SeqCst), 2);
    // 用户点「立即检查」不等间隔。
    assert_eq!(run(&dir, true, &url, next_day), CheckOutcome::Unchanged);
    assert_eq!(hits.load(AtomicOrdering::SeqCst), 3);
}

#[test]
fn failures_are_quiet_keep_the_last_result_and_still_count_as_a_check() {
    let dir = test_dir("failures");
    let start = Utc::now();
    let (ok, ..) = serve("200 OK", releases(&[("v99.0.0", false)]), Duration::ZERO);
    assert_eq!(run(&dir, false, &ok, start), CheckOutcome::Changed);
    let known = status(&dir);

    let mut at = start;
    let mut next = || {
        at += chrono::Duration::hours(25);
        at
    };
    // 还没有发布：不是故障。
    let (missing, missing_hits, _) = serve("404 Not Found", "{}".to_string(), Duration::ZERO);
    let checked = next();
    assert_eq!(run(&dir, false, &missing, checked), CheckOutcome::Unchanged);
    assert_eq!(missing_hits.load(AtomicOrdering::SeqCst), 1);
    // 读到了「没有发布」，也是读到了。
    let succeeded = Some(checked.to_rfc3339());
    assert_eq!(status(&dir).last_succeeded_at, succeeded);
    // 一小时后的下一次定时不再请求：失败也算查过。
    let soon = checked + chrono::Duration::hours(1);
    assert_eq!(run(&dir, false, &missing, soon), CheckOutcome::Skipped);
    assert_eq!(missing_hits.load(AtomicOrdering::SeqCst), 1);

    for (status_line, body) in [
        ("403 Forbidden", r#"{"message":"API rate limit exceeded"}"#),
        ("500 Internal Server Error", "oops"),
        ("200 OK", "not json"),
        ("302 Found", "[]"),
    ] {
        let (url, hits, _) = serve(status_line, body.to_string(), Duration::ZERO);
        let checked = next();
        assert_eq!(
            run(&dir, false, &url, checked),
            CheckOutcome::Failed,
            "{status_line}"
        );
        assert_eq!(hits.load(AtomicOrdering::SeqCst), 1, "{status_line}");
        let after = status(&dir);
        assert_eq!(after.last_checked_at, Some(checked.to_rfc3339()));
        // 失败只算「试过」，不算查到：读到发布列表的时间停在上一次成功。
        assert_eq!(after.last_succeeded_at, succeeded, "{status_line}");
        assert_ne!(
            after.last_succeeded_at, after.last_checked_at,
            "{status_line}"
        );
        assert_eq!(
            (after.latest_version, after.release_url),
            (known.latest_version.clone(), known.release_url.clone()),
            "{status_line}"
        );
    }

    // 超时。
    let (slow, slow_hits, _) = serve("200 OK", "[]".to_string(), Duration::from_millis(1500));
    let outcome = tauri::async_runtime::block_on(check_from(
        &dir,
        false,
        client(Duration::from_millis(200)),
        &slow,
        next(),
    ));
    assert_eq!(outcome, CheckOutcome::Failed);
    assert_eq!(slow_hits.load(AtomicOrdering::SeqCst), 1);
    // 连不上。
    let closed = {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        format!("http://{}/releases", listener.local_addr().unwrap())
    };
    assert_eq!(run(&dir, false, &closed, next()), CheckOutcome::Failed);
    // 客户端建不起来。
    let outcome = tauri::async_runtime::block_on(check_from(
        &dir,
        false,
        Err("no client".to_string()),
        &ok,
        next(),
    ));
    assert_eq!(outcome, CheckOutcome::Failed);
    assert!(status(&dir).update_available, "之前查到的结果一直保留");
}

#[test]
fn an_oversized_response_is_refused() {
    let dir = test_dir("oversized");
    let filler = "x".repeat(MAX_RESPONSE_BYTES);
    let body = format!(r#"[{{"tag_name":"v99.0.0","body":"{filler}"}}]"#);
    let (url, ..) = serve("200 OK", body, Duration::ZERO);
    assert_eq!(run(&dir, false, &url, Utc::now()), CheckOutcome::Failed);
    assert_eq!(status(&dir).latest_version, None);
}

#[test]
fn a_tampered_state_file_cannot_point_the_app_elsewhere() {
    let dir = test_dir("tampered");
    for (tag, url) in [
        ("v99.0.0", "https://evil.example/releases/tag/v99.0.0"),
        (
            "v99.0.0",
            "https://github.com/Geidorf/TokenLedger-open/releases/tag/v99.0.0?next=//evil.example",
        ),
        (
            "not a version",
            "https://github.com/Geidorf/TokenLedger-open/releases/tag/v99.0.0",
        ),
    ] {
        let state = serde_json::json!({
            "enabled": true,
            "last_checked_at": "2026-12-01T00:00:00Z",
            "latest": { "tag": tag, "url": url, "prerelease": false },
        });
        std::fs::write(dir.join(STATE_FILE), state.to_string()).unwrap();
        let read = status(&dir);
        assert!(!read.update_available, "{url}");
        assert_eq!((read.latest_version, read.release_url), (None, None));
    }
    // 文件坏了：回到默认（开启、没查过）。
    std::fs::write(dir.join(STATE_FILE), b"{not json").unwrap();
    let broken = status(&dir);
    assert!(broken.enabled);
    assert_eq!(broken.last_checked_at, None);
}

#[test]
fn the_production_client_only_talks_https_to_the_fixed_endpoint() {
    assert!(RELEASES_API_URL.starts_with("https://api.github.com/repos/Geidorf/TokenLedger-open/"));
    // 生产客户端拒绝明文地址，所以本机测试服务器收不到它的请求。
    let dir = test_dir("https_only");
    let (url, hits, _) = serve("200 OK", releases(&[("v99.0.0", false)]), Duration::ZERO);
    let outcome =
        tauri::async_runtime::block_on(check_from(&dir, false, release_client(), &url, Utc::now()));
    assert_eq!(outcome, CheckOutcome::Failed);
    assert_eq!(hits.load(AtomicOrdering::SeqCst), 0);
}

#[test]
fn every_real_attempt_notifies_the_interface_and_a_skip_does_not() {
    // 结果没变或没查成，界面读到的检查时间与说明也变了；只有没发请求的那种不用通知。
    assert!(CheckOutcome::Changed.attempted());
    assert!(CheckOutcome::Unchanged.attempted());
    assert!(CheckOutcome::Failed.attempted());
    assert!(!CheckOutcome::Skipped.attempted());
}
