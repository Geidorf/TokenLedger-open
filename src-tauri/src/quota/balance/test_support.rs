//! 余额与套餐两条测试共用的夹具。
//!
//! `balance/mod.rs` 与 `balance/experimental.rs` 的测试模块此前各自写了一份 `temporary_dir`、
//! `record`、`write_gateway`、`serve_once`（前三个逐字相同，最后一个只差临时目录前缀）。
//! 夹具描述的是「一份合法的 ProviderRecord / 网关文件 / 单次 HTTP 响应长什么样」，
//! 两处各写一份意味着两条测试可能在不同形状的夹具上通过——它们本该测同一件事。

use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::gateway::ProviderRecord;

use super::gateway_dir;

/// 每个用例独占的临时目录：`tokenledger-{scope}-{name}-{pid}-{nanos}`。
pub(super) fn temporary_dir(scope: &str, name: &str) -> PathBuf {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "tokenledger-{scope}-{name}-{}-{nonce}",
        std::process::id()
    ));
    fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// 一条最小的供应商记录：id、显示名、基础地址与 chat 协议。
pub(super) fn record(id: &str, base_url: &str) -> ProviderRecord {
    serde_json::from_value(serde_json::json!({
        "id": id,
        "name": format!("{id} 名称"),
        "baseUrl": base_url,
        "wire": "chat",
    }))
    .expect("provider record")
}

/// 写一份网关供应商表（`providers-v1.json`），供读取路径在测试里使用。
pub(super) fn write_gateway(dir: &Path, records: &[ProviderRecord]) {
    let body = serde_json::json!({"schemaVersion": 1, "providers": records});
    let gateway = gateway_dir(dir);
    fs::create_dir_all(&gateway).unwrap();
    fs::write(gateway.join("providers-v1.json"), body.to_string()).unwrap();
}

/// 起一个只应答一次的 HTTP 服务，返回基础地址与「收到请求行」的线程句柄。
/// 一份 200 + JSON 的应答体：两个分支的测试此前各写一份逐字相同的 `ok_json`。
pub(super) fn ok_json(body: &str) -> String {
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
}

pub(super) fn serve_once(response: String) -> (String, thread::JoinHandle<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let address = listener.local_addr().unwrap();
    let handle = thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let mut buffer = vec![0_u8; 8 * 1024];
        let read = stream.read(&mut buffer).unwrap_or(0);
        let _ = stream.write_all(response.as_bytes());
        String::from_utf8_lossy(&buffer[..read]).to_string()
    });
    (format!("http://{address}"), handle)
}
