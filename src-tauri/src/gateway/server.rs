use crate::bounded_http::{read_body, retry_after_seconds, BodyError};
use crate::poisoned_lock;
use std::convert::Infallible;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::{Duration, Instant};

use bytes::Bytes;
use futures_util::StreamExt;
use http_body_util::combinators::UnsyncBoxBody;
use http_body_util::{BodyExt, Full, Limited, StreamBody};
use hyper::body::{Body as _, Frame, Incoming};
use hyper::header::{
    HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE, HOST, RETRY_AFTER, USER_AGENT,
};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, Semaphore, SemaphorePermit};

use super::agents;
use super::anthropic;
use super::content_capture::{sanitize_body, ContentCapture};
use super::content_sampling::{ContentSampling, SampleTicket, CONTENT_BUDGET};
use super::context_size::{self, ContextSize};
use super::convert::{chat_to_response, responses_to_chat, ChatStream, StreamConverter};
use super::gemini::{self, GeminiPath, GeminiStream};
use super::health::{
    CLIENT_GONE, CONNECT_FAILED, GATEWAY_STOPPED, HEADERS_TIMEOUT, UPSTREAM_REPLY,
};
use super::ledger::LedgerRecord;
use super::policy;
use super::protocol::{
    self, carries_output, is_reply, stream_terminal, upstream_stream_error, usage_of, Endpoint,
    Usage,
};
use super::request_log;
use super::routing::{
    body_session, build_trace, Features, Pause, Plan, RouteAttempt, RouteDecision, RoutingGroup,
    GROUP_PREFIX,
};
use super::sse::{looks_like_sse, sse_data, SseLines};
use super::store::{provider_account, validate_auth_mode, AuthMode, ProviderRecord, WireApi};
use super::upstream::{self, redact_key, KeyError};
use super::Shared;

type Body = UnsyncBoxBody<Bytes, std::io::Error>;

const MAX_REQUEST_BYTES: usize = 32 * 1024 * 1024;
const MAX_ERROR_BYTES: usize = 64 * 1024;
// Unit tests exercise identical timeout paths with short real HTTP delays.
const fn deadline(seconds: u64, test_millis: u64) -> Duration {
    if cfg!(test) {
        Duration::from_millis(test_millis)
    } else {
        Duration::from_secs(seconds)
    }
}
const REQUEST_READ_TIMEOUT: Duration = deadline(30, 300);
const UPSTREAM_HEADERS_TIMEOUT: Duration = deadline(60, 400);
const SAMPLING_TICKET_TIMEOUT: Duration = Duration::from_millis(100);
const WHOLE_RESPONSE_TIMEOUT: Duration = deadline(300, 800);
// Test value leaves the stream case's 150 ms gaps a wide margin on loaded CI runners.
const STREAM_IDLE_TIMEOUT: Duration = deadline(120, 1000);
const CLIENT_SEND_TIMEOUT: Duration = deadline(30, 300);
const MAX_RESPONSE_BYTES: usize = 32 * 1024 * 1024;
const MAX_STREAM_BYTES: usize = 64 * 1024 * 1024;
const MAX_CONVERSION_BYTES: usize = 8 * 1024 * 1024;
const MAX_CONVERTED_EVENT_BYTES: usize = 8 * 1024 * 1024;
/// 上游没标 `text/event-stream` 时，最多看这么多开头来判断是不是事件流。
const MAX_STREAM_SNIFF_BYTES: usize = 1024;
const MAX_CONNECTIONS: usize = 32;
const MAX_ACTIVE_REQUESTS: usize = 8;
const STREAM_QUEUE: usize = 2;
static REQUEST_SLOTS: Semaphore = Semaphore::const_new(MAX_ACTIVE_REQUESTS);
/// 满槽时的 503 带这个 `Retry-After`（秒）。契约规定满槽不排队，所以等待放在客户端：
/// 主流 SDK 见到它会自己退避重试。
const BUSY_RETRY_AFTER_SECONDS: &str = "1";

/// 正在占槽的请求数与上限，供状态接口显示「当前并发 / 上限」。响应体（含 SSE）读完或
/// 取消前都算占槽。
pub(super) fn active_request_slots() -> (usize, usize) {
    (
        MAX_ACTIVE_REQUESTS.saturating_sub(REQUEST_SLOTS.available_permits()),
        MAX_ACTIVE_REQUESTS,
    )
}

/// Keep a slot until the response is consumed or dropped, including SSE.
struct GuardedBody {
    body: Body,
    permit: Option<SemaphorePermit<'static>>,
}
impl hyper::body::Body for GuardedBody {
    type Data = Bytes;
    type Error = std::io::Error;
    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Self::Error>>> {
        let result = Pin::new(&mut self.body).poll_frame(cx);
        if matches!(result, Poll::Ready(None)) {
            self.permit.take();
        }
        result
    }
    fn is_end_stream(&self) -> bool {
        self.body.is_end_stream()
    }
    fn size_hint(&self) -> hyper::body::SizeHint {
        self.body.size_hint()
    }
}

struct SampledBody {
    body: Body,
    sampling: Arc<ContentSampling>,
    ticket: Option<SampleTicket>,
    capture: Option<ContentCapture>,
    status: u16,
}

impl SampledBody {
    fn finish(&mut self, incomplete: bool) {
        let (Some(ticket), Some(capture)) = (self.ticket.take(), self.capture.take()) else {
            return;
        };
        let sampling = Arc::clone(&self.sampling);
        let status = self.status;
        let response = capture.finish();
        // 磁盘和钥匙串工作在阻塞池执行；票据限制含排队任务在内的内存用量。
        std::mem::drop(tauri::async_runtime::spawn_blocking(move || {
            let _ = sampling.finish(ticket, response, status, incomplete);
        }));
    }
}

impl hyper::body::Body for SampledBody {
    type Data = Bytes;
    type Error = std::io::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Self::Error>>> {
        let result = Pin::new(&mut self.body).poll_frame(cx);
        match &result {
            Poll::Ready(Some(Ok(frame))) => {
                if let (Some(bytes), Some(capture)) = (frame.data_ref(), self.capture.as_mut()) {
                    capture.push(bytes);
                }
                if self.body.is_end_stream() {
                    self.finish(false);
                }
            }
            Poll::Ready(Some(Err(_))) => self.finish(true),
            Poll::Ready(None) => self.finish(false),
            Poll::Pending => {}
        }
        result
    }

    fn is_end_stream(&self) -> bool {
        self.body.is_end_stream()
    }

    fn size_hint(&self) -> hyper::body::SizeHint {
        self.body.size_hint()
    }
}

impl Drop for SampledBody {
    fn drop(&mut self) {
        self.finish(!self.body.is_end_stream());
    }
}

enum ListenerSocket {
    Pending(std::net::TcpListener),
    Ready(TcpListener),
}

/// The synchronous owner can close the socket before a restart binds again.
/// No lock is held across an await: accept borrows the socket for one poll.
pub(super) struct ListenerOwner {
    socket: std::sync::Mutex<Option<ListenerSocket>>,
}
impl ListenerOwner {
    pub(super) fn from_std(socket: std::net::TcpListener) -> Self {
        Self {
            socket: std::sync::Mutex::new(Some(ListenerSocket::Pending(socket))),
        }
    }
    pub(super) fn close(&self) {
        self.socket.lock().unwrap_or_else(|p| p.into_inner()).take();
    }
    async fn accept(&self) -> std::io::Result<(tokio::net::TcpStream, std::net::SocketAddr)> {
        futures_util::future::poll_fn(|cx| {
            let mut socket = self.socket.lock().unwrap_or_else(|p| p.into_inner());
            if matches!(socket.as_ref(), Some(ListenerSocket::Pending(_))) {
                let Some(ListenerSocket::Pending(pending)) = socket.take() else {
                    unreachable!()
                };
                *socket = Some(ListenerSocket::Ready(TcpListener::from_std(pending)?));
            }
            match socket.as_ref() {
                Some(ListenerSocket::Ready(listener)) => listener.poll_accept(cx),
                _ => Poll::Ready(Err(std::io::Error::new(
                    std::io::ErrorKind::NotConnected,
                    "gateway stopped",
                ))),
            }
        })
        .await
    }
}

#[cfg(test)]
async fn serve(listener: TcpListener, shared: Arc<Shared>, token: Arc<str>, gate: Arc<AtomicBool>) {
    let listener = Arc::new(ListenerOwner {
        socket: std::sync::Mutex::new(Some(ListenerSocket::Ready(listener))),
    });
    serve_owned(listener, shared, token, gate).await;
}

pub(super) async fn serve_owned(
    listener: Arc<ListenerOwner>,
    shared: Arc<Shared>,
    token: Arc<str>,
    gate: Arc<AtomicBool>,
) {
    let mut tasks = tokio::task::JoinSet::new();
    let connections = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            if !gate.load(Ordering::SeqCst) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
            continue;
        };
        let Ok(connection_permit) = connections.clone().try_acquire_owned() else {
            // No waiting queue: drop excess connections immediately.
            continue;
        };
        let shared = shared.clone();
        let token = token.clone();
        let gate = gate.clone();
        while tasks.try_join_next().is_some() {}
        tasks.spawn(async move {
            let _connection_permit = connection_permit;
            let service = service_fn(move |mut request: Request<Incoming>| {
                request.extensions_mut().insert(gate.clone());
                let shared = shared.clone();
                let token = token.clone();
                async move { Ok::<_, Infallible>(handle(request, shared, token).await) }
            });
            let _ = http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(REQUEST_READ_TIMEOUT)
                .max_buf_size(64 * 1024)
                .serve_connection(TokioIo::new(stream), service)
                .await;
        });
    }
}

fn full(bytes: impl Into<Bytes>) -> Body {
    Full::new(bytes.into())
        .map_err(|never| match never {})
        .boxed_unsync()
}

fn json_response(status: StatusCode, value: &Value) -> Response<Body> {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "application/json")
        .body(full(value.to_string()))
        .expect("static response parts are valid")
}

fn error_response(status: StatusCode, message: &str) -> Response<Body> {
    json_response(
        status,
        // Top-level `type` makes the same body a valid Anthropic error too.
        &json!({"type": "error", "error": {"message": message, "type": "tokenledger_gateway_error"}}),
    )
}

fn host_allowed(headers: &HeaderMap) -> bool {
    let Some(host) = headers.get(HOST).and_then(|value| value.to_str().ok()) else {
        return false;
    };
    let name = if let Some(rest) = host.strip_prefix('[') {
        rest.split(']').next().unwrap_or_default()
    } else {
        host.rsplit_once(':').map(|(name, _)| name).unwrap_or(host)
    };
    policy::is_loopback_host(name)
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.iter()
        .zip(right)
        .fold(0u8, |acc, (a, b)| acc | (a ^ b))
        == 0
}

/// Bearer, `x-api-key`, Gemini's `x-goog-api-key`, or Gemini's `?key=`
/// (request URIs are never logged).
fn authorized(headers: &HeaderMap, query: Option<&str>, token: &str) -> bool {
    let presented = headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .or_else(|| {
            headers
                .get("x-api-key")
                .and_then(|value| value.to_str().ok())
        })
        .or_else(|| {
            headers
                .get("x-goog-api-key")
                .and_then(|value| value.to_str().ok())
        })
        .map(str::to_string)
        .or_else(|| gemini::query_param(query, "key"));
    presented.is_some_and(|value| constant_time_eq(value.trim().as_bytes(), token.as_bytes()))
}

fn header_text(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.chars().take(128).collect())
}

fn random_id() -> String {
    let mut raw = [0u8; 8];
    match getrandom::fill(&mut raw) {
        Ok(()) => crate::stable_hash::hex(&raw),
        Err(_) => sequential_id(),
    }
}

/// 系统随机源不可用时的 ID。它只需要不重复：记账按 ID 去重，固定值会让后面的用量全部丢掉。
fn sequential_id() -> String {
    static SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_nanos());
    let sequence = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let seed = format!("{nanos}-{}-{sequence}", std::process::id());
    crate::stable_hash::sha256_hex_prefix(seed.as_bytes(), 8)
}

async fn handle(
    request: Request<Incoming>,
    shared: Arc<Shared>,
    token: Arc<str>,
) -> Response<Body> {
    if request
        .extensions()
        .get::<Arc<AtomicBool>>()
        .is_some_and(|gate| !gate.load(Ordering::SeqCst))
    {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            pick!(
                "网关已停止，请重新连接。",
                "The gateway has stopped. Connect again."
            ),
        );
    }
    let permit = match REQUEST_SLOTS.try_acquire() {
        Ok(permit) => permit,
        Err(_) => {
            let mut response = error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                pick!(
                    "网关同时最多处理 8 个请求，请稍后重试。",
                    "The gateway handles up to 8 requests at a time. Try again later."
                ),
            );
            response.headers_mut().insert(
                RETRY_AFTER,
                HeaderValue::from_static(BUSY_RETRY_AFTER_SECONDS),
            );
            return response;
        }
    };
    handle_inner(request, shared, token).await.map(|body| {
        GuardedBody {
            body,
            permit: Some(permit),
        }
        .boxed_unsync()
    })
}

async fn handle_inner(
    request: Request<Incoming>,
    shared: Arc<Shared>,
    token: Arc<str>,
) -> Response<Body> {
    if !host_allowed(request.headers()) {
        return error_response(
            StatusCode::FORBIDDEN,
            pick!(
                "只接受发往 127.0.0.1 或 localhost 的请求。",
                "Only requests to 127.0.0.1 or localhost are accepted."
            ),
        );
    }
    let path = request.uri().path().trim_end_matches('/').to_string();
    if request.method() == Method::GET && path == "/health" {
        return json_response(
            StatusCode::OK,
            &json!({"ok": true, "service": "tokenledger-gateway"}),
        );
    }
    let gemini_path = gemini::parse_path(&path);
    if !authorized(request.headers(), request.uri().query(), &token) {
        let message = pick!(
            "缺少或错误的本地网关 token。",
            "The local gateway token is missing or wrong."
        );
        return match gemini_path {
            Some(_) => gemini_error(StatusCode::UNAUTHORIZED, message),
            None => error_response(StatusCode::UNAUTHORIZED, message),
        };
    }
    if let Some(route) = gemini_path {
        return gemini_entry(request, shared, route).await;
    }
    match (request.method().clone(), path.as_str()) {
        (Method::GET, "/v1/models") => list_models(&shared),
        (Method::POST, "/v1/responses") => proxy(request, shared, Endpoint::Responses).await,
        (Method::POST, "/v1/chat/completions") => proxy(request, shared, Endpoint::Chat).await,
        (Method::POST, "/v1/messages") => proxy(request, shared, Endpoint::Messages).await,
        (Method::POST, "/v1/messages/count_tokens") => count_tokens(request).await,
        _ => error_response(
            StatusCode::NOT_FOUND,
            pick!("网关没有这个接口。", "The gateway has no such endpoint."),
        ),
    }
}

async fn count_tokens(request: Request<Incoming>) -> Response<Body> {
    match read_json(request).await {
        Ok(payload) => json_response(
            StatusCode::OK,
            &json!({"input_tokens": anthropic::estimate_input_tokens(&payload)}),
        ),
        Err(response) => response,
    }
}

/// `(model name, owner)` for every enabled provider model and routing group.
fn model_ids(shared: &Shared) -> Vec<(String, String)> {
    let providers = poisoned_lock::read(&shared.providers);
    let mut ids: Vec<(String, String)> = providers
        .iter()
        .filter(|provider| provider.enabled)
        .flat_map(|provider| {
            provider
                .models
                .iter()
                .map(move |model| (format!("{}/{model}", provider.id), provider.id.clone()))
        })
        .collect();
    drop(providers);
    ids.extend(
        shared
            .router
            .groups()
            .into_iter()
            .filter(|group| group.enabled)
            .map(|group| (group.model_name(), "tokenledger-group".to_string())),
    );
    ids
}

fn list_models(shared: &Shared) -> Response<Body> {
    let data: Vec<Value> = model_ids(shared)
        .into_iter()
        .map(|(id, owner)| json!({"id": id, "object": "model", "owned_by": owner}))
        .collect();
    json_response(StatusCode::OK, &json!({"object": "list", "data": data}))
}

fn gemini_error(status: StatusCode, message: &str) -> Response<Body> {
    json_response(status, &gemini::error_body(status.as_u16(), message))
}

/// Model identity is explicit on every outbound Gemini call. Auxiliary
/// calls with built-in names cannot inherit another client's provider/model.
fn resolve_gemini_model(model: &str) -> Result<String, String> {
    if model
        .split_once('/')
        .is_some_and(|(provider, name)| !provider.is_empty() && !name.is_empty())
    {
        Ok(model.to_string())
    } else {
        Err(msg!(
            "模型名「{model}」需要写成 供应商ID/模型；请在 Gemini CLI 里选择网关返回的完整模型名。",
            "The model name “{model}” must be written as provider-id/model. In Gemini CLI, choose the full model name the gateway lists."
        ))
    }
}

async fn gemini_entry(
    request: Request<Incoming>,
    shared: Arc<Shared>,
    route_path: GeminiPath,
) -> Response<Body> {
    let method = request.method().clone();
    let (model, call) = match (route_path, method) {
        (GeminiPath::List, Method::GET) => {
            let models: Vec<Value> = model_ids(&shared)
                .iter()
                .map(|(id, _)| gemini::model_entry(id))
                .collect();
            return json_response(StatusCode::OK, &json!({"models": models}));
        }
        (GeminiPath::Model(model), Method::GET) => {
            return match model_ids(&shared).iter().find(|(id, _)| *id == model) {
                Some((id, _)) => json_response(StatusCode::OK, &gemini::model_entry(id)),
                None => gemini_error(
                    StatusCode::NOT_FOUND,
                    &msg!(
                        "网关没有模型「{model}」。",
                        "The gateway has no model “{model}”."
                    ),
                ),
            };
        }
        (GeminiPath::Call { model, method }, Method::POST) => (model, method),
        (GeminiPath::Unsupported(name), _) => {
            return gemini_error(
                StatusCode::NOT_FOUND,
                &msg!(
                    "网关的 Gemini 接口不支持 {name}。",
                    "The gateway’s Gemini API does not support {name}."
                ),
            );
        }
        _ => {
            return gemini_error(
                StatusCode::METHOD_NOT_ALLOWED,
                pick!("请求方法不受支持。", "The request method is not supported."),
            )
        }
    };
    let gate = request.extensions().get::<Arc<AtomicBool>>().cloned();
    let headers = request.headers().clone();
    let body = match read_json(request).await {
        Ok(body) => body,
        Err(response) => return gemini_rewrap(response).await,
    };
    if call == gemini::Method::CountTokens {
        return json_response(StatusCode::OK, &gemini::count_tokens(&body));
    }
    let model = match resolve_gemini_model(&model) {
        Ok(model) => model,
        Err(message) => return gemini_error(StatusCode::BAD_REQUEST, &message),
    };
    let stream = call == gemini::Method::Stream;
    let payload = match gemini::gemini_to_chat(&body, &model, stream) {
        Ok(payload) => payload,
        Err(message) => return gemini_error(StatusCode::BAD_REQUEST, &message),
    };
    let mut ctx = request_ctx(&headers, Endpoint::Gemini, model, stream);
    ctx.gate = gate;
    ctx.context = context_size::measure(Endpoint::Gemini, &body);
    route_with_sample_body(ctx, &shared, &payload, &body).await
}

/// Gateway and upstream errors in Gemini's `{error:{code,message,status}}`.
async fn gemini_rewrap(response: Response<Body>) -> Response<Body> {
    let status = response.status();
    if status.is_success() {
        return response;
    }
    let retry_after = response.headers().get(RETRY_AFTER).cloned();
    let bytes = response
        .into_body()
        .collect()
        .await
        .map(|collected| collected.to_bytes())
        .unwrap_or_default();
    let mut response = gemini_error(status, &gemini::error_message(&bytes));
    if let Some(wait) = retry_after {
        response.headers_mut().insert(RETRY_AFTER, wait);
    }
    response
}

struct Call {
    shared: Arc<Shared>,
    started: Instant,
    health_ticket: super::routing_health::ObservationTicket,
    request_id: String,
    logical_request_id: String,
    agent: Option<String>,
    session: Option<String>,
    endpoint: Endpoint,
    provider: String,
    requested_model: String,
    upstream_model: String,
    wire: WireApi,
    stream: bool,
    group: Option<String>,
    context: Option<ContextSize>,
    first_token_ms: Option<u64>,
    /// 发给上游的密钥，只用来从上游的错误文字里抹掉它。
    key: String,
}

impl Call {
    /// 流里上报的错误，已抹掉密钥：它会进账本、请求日志和返回给客户端的错误事件。
    fn stream_error(&self, event: &Value) -> Option<String> {
        upstream_stream_error(event).map(|message| redact_key(&message, &self.key))
    }

    /// Notes the first upstream event that carries output for this attempt.
    fn saw_event(&mut self, wire: WireApi, event: &Value) {
        if self.first_token_ms.is_none() && carries_output(wire, event) {
            self.first_token_ms = Some(self.started.elapsed().as_millis() as u64);
        }
    }

    fn record(&self, status: u16, usage: Option<Usage>, error: Option<String>) {
        let usage = usage.unwrap_or_default();
        let now = chrono::Utc::now();
        let record = LedgerRecord {
            ts: now.to_rfc3339(),
            request_id: self.request_id.clone(),
            logical_request_id: Some(self.logical_request_id.clone()),
            agent: self.agent.clone(),
            session: self.session.clone(),
            endpoint: self.endpoint.as_str().to_string(),
            provider: self.provider.clone(),
            requested_model: self.requested_model.clone(),
            upstream_model: self.upstream_model.clone(),
            wire: self.wire.as_str().to_string(),
            stream: self.stream,
            status,
            ok: (200..300).contains(&status) && error.is_none(),
            input: usage.input,
            output: usage.output,
            cache_read: usage.cache_read,
            cache_write: usage.cache_write,
            latency_ms: self.started.elapsed().as_millis() as u64,
            error: error.map(|text| text.chars().take(300).collect()),
            group: self.group.clone(),
            member: self
                .group
                .as_ref()
                .map(|_| format!("{}/{}", self.provider, self.upstream_model)),
            context: self.context,
            first_token_ms: self.first_token_ms,
        };
        self.shared
            .routing_health
            .observe(self.health_ticket, &record, now);
        if let Err(error) = self.shared.ledger.append(&record) {
            log::warn!("gateway ledger: {error}");
        }
    }
}

fn find_provider(shared: &Shared, model: &str) -> Result<(ProviderRecord, String), String> {
    let providers = poisoned_lock::read(&shared.providers);
    super::resolve_enabled_provider(&providers, model)
}

struct RequestCtx {
    #[cfg(test)]
    sampling_ticket_timeout: Duration,
    #[cfg(test)]
    upstream_headers_timeout: Duration,
    gate: Option<Arc<AtomicBool>>,
    request_id: String,
    agent: Option<String>,
    session: Option<String>,
    endpoint: Endpoint,
    requested_model: String,
    stream: bool,
    group: Option<String>,
    /// Client headers an Anthropic-protocol provider should also see.
    anthropic_headers: Vec<(&'static str, String)>,
    /// Prompt composition of the client request, measured before conversion.
    context: Option<ContextSize>,
}

/// One upstream try. `Next` means this member could not serve the request and
/// another group member may: it was unusable, the connection failed, upstream
/// sent 5xx/429/401/402/403/404, or its 2xx was not a model result. Errors
/// about the request itself (400, 413, 422…) are `Done`: every member would
/// refuse it the same way. Nothing has reached the client before `Next`; once
/// a real reply starts it is committed and never switched.
enum Attempt {
    Done {
        response: Response<Body>,
        status: u16,
    },
    Next(Failure),
}

struct Failure {
    /// 直接指定单个供应商时原样返回给客户端的响应。
    response: Response<Body>,
    outcome: &'static str,
    status: Option<u16>,
    /// 记进决策日志的原文。
    error: String,
    /// 整组失败时说给客户端听的一句话原因。
    reason: String,
    pause: Pause,
    retry_after: Option<u64>,
}

impl Failure {
    fn new(
        response: Response<Body>,
        outcome: &'static str,
        status: Option<u16>,
        error: String,
    ) -> Self {
        Self {
            response,
            outcome,
            status,
            reason: error.clone(),
            error,
            pause: Pause::Backoff,
            retry_after: None,
        }
    }
}

fn skip(call: &Call, status: StatusCode, message: String) -> Attempt {
    call.record(status.as_u16(), None, Some(message.clone()));
    Attempt::Next(Failure::new(
        error_response(status, &message),
        "skipped",
        Some(status.as_u16()),
        message,
    ))
}

/// 2xx 但内容不是模型结果。只在路由组里判断：还没向客户端写出任何字节，可以换下一个成员。
fn not_a_reply(call: &Call, body: &[u8]) -> Attempt {
    let start = String::from_utf8_lossy(&body[..body.len().min(MAX_STREAM_SNIFF_BYTES)]);
    let message = if start.trim_start().starts_with('<') {
        msg!(
            "上游返回的是网页，不是模型结果；接口地址可能填错了，常见的是少了 /v1。",
            "Upstream returned a web page, not a model result. The API address may be wrong; a missing /v1 is common."
        )
    } else if start.trim().is_empty() {
        msg!("上游没有返回内容。", "The upstream reply was empty.")
    } else {
        match serde_json::from_slice::<Value>(body)
            .ok()
            .filter(|value| value.get("error").is_some())
        {
            Some(_) => msg!(
                "上游返回的是错误：{}",
                "Upstream returned an error: {}",
                clip(&redact_key(&gemini::error_message(body), &call.key))
            ),
            None => msg!(
                "上游返回的不是模型结果。",
                "Upstream returned something that is not a model result."
            ),
        }
    };
    call.record(502, None, Some(message.clone()));
    let mut failure = Failure::new(
        error_response(StatusCode::BAD_GATEWAY, &message),
        "failed",
        Some(502),
        message,
    );
    failure.pause = Pause::NeedsAttention;
    Attempt::Next(failure)
}

/// 上游的错误状态怎么处理：换成员时附上原因、要歇多久、上游要求的等待。
fn refused(response: Response<Body>, text: &str, error: String, wait: Option<u64>) -> Attempt {
    let status = response.status();
    let (label, pause) = match status.as_u16() {
        401 | 403 => (
            pick!("Key 无效或没有权限", "key invalid or not allowed"),
            Pause::NeedsAttention,
        ),
        402 => (
            pick!("余额或额度不足", "out of balance or quota"),
            Pause::NeedsAttention,
        ),
        404 => (
            pick!("找不到模型或接口", "model or endpoint not found"),
            Pause::NeedsAttention,
        ),
        429 => (
            pick!("限流", "rate limited"),
            wait.map_or(Pause::Backoff, Pause::AtLeast),
        ),
        500.. => (
            pick!("上游出错", "upstream error"),
            wait.map_or(Pause::Backoff, Pause::AtLeast),
        ),
        _ => {
            return Attempt::Done {
                response,
                status: status.as_u16(),
            }
        }
    };
    let detail = clip(&gemini::error_message(text.as_bytes()));
    let mut failure = Failure::new(response, "failed", Some(status.as_u16()), error);
    failure.reason = msg!(
        "返回 {}（{label}）",
        "returned {} ({label})",
        status.as_u16()
    );
    if !detail.trim().is_empty() && !detail.trim_start().starts_with('<') {
        failure.reason = msg!("{}：{}", "{}: {}", failure.reason, detail.trim());
    }
    failure.pause = pause;
    failure.retry_after = wait;
    Attempt::Next(failure)
}

fn clip(text: &str) -> String {
    text.chars().take(120).collect()
}

/// 路由组里没有一个成员能完成请求：逐个说明原因。有成员过一会儿可能恢复时用它的状态码
/// （客户端会自己重试），否则用最后一个真正试过的成员的。
fn all_failed(group: &RoutingGroup, plan: &Plan, failures: &[(String, Failure)]) -> Response<Body> {
    let tried = || {
        let any_tried = failures.iter().any(|(_, item)| item.outcome == "failed");
        failures
            .iter()
            .map(|(_, item)| item)
            .filter(move |item| !any_tried || item.outcome == "failed")
    };
    let status = |item: &Failure| item.response.status();
    let Some(last) = tried().next_back().map(status) else {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            pick!(
                "路由组没有可用成员。",
                "The routing group has no available member."
            ),
        );
    };
    let chosen = tried()
        .map(status)
        .find(|status| *status == StatusCode::TOO_MANY_REQUESTS)
        .or_else(|| tried().map(status).rfind(StatusCode::is_server_error))
        .unwrap_or(last);
    let reasons: Vec<String> = failures
        .iter()
        .map(|(member, item)| {
            msg!(
                "{member}：{}",
                "{member}: {}",
                item.reason.trim_end_matches(['。', '.'])
            )
        })
        .chain(
            plan.excluded
                .iter()
                .filter(|item| item.reason == "unhealthy")
                .map(|item| {
                    msg!(
                        "{}：最近连续失败，这次没有尝试",
                        "{}: failed several times in a row, not tried this time",
                        item.member
                    )
                }),
        )
        .collect();
    let mut response = error_response(
        chosen,
        &msg!(
            "路由组「{}」没有成员能完成这次请求。{}。",
            "No member of routing group “{}” could answer this request. {}.",
            group.name,
            reasons.join(pick!("；", "; "))
        ),
    );
    let retryable = matches!(
        chosen,
        StatusCode::TOO_MANY_REQUESTS | StatusCode::SERVICE_UNAVAILABLE
    );
    if let Some(wait) = tried()
        .filter_map(|item| item.retry_after)
        .min()
        .filter(|_| retryable)
    {
        response
            .headers_mut()
            .insert(RETRY_AFTER, HeaderValue::from(wait));
    }
    response
}

fn local_minutes() -> u32 {
    use chrono::Timelike;
    let now = chrono::Local::now();
    now.hour() * 60 + now.minute()
}

async fn read_json(request: Request<Incoming>) -> Result<Value, Response<Body>> {
    if request
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok())
        .is_some_and(|len| len > MAX_REQUEST_BYTES as u64)
    {
        return Err(error_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            pick!(
                "请求体超过 32MB。",
                "The request body is larger than 32 MB."
            ),
        ));
    }
    let collected = tokio::time::timeout(
        REQUEST_READ_TIMEOUT,
        Limited::new(request.into_body(), MAX_REQUEST_BYTES).collect(),
    )
    .await;
    let body = match collected {
        Ok(Ok(collected)) => collected.to_bytes(),
        Ok(Err(_)) => {
            return Err(error_response(
                StatusCode::PAYLOAD_TOO_LARGE,
                pick!(
                    "请求体超过 32MB 或读取失败。",
                    "The request body is larger than 32 MB or could not be read."
                ),
            ))
        }
        Err(_) => {
            return Err(error_response(
                StatusCode::REQUEST_TIMEOUT,
                pick!(
                    "读取请求体超过 30 秒。",
                    "Reading the request body took more than 30 seconds."
                ),
            ))
        }
    };
    serde_json::from_slice::<Value>(&body).map_err(|_| {
        error_response(
            StatusCode::BAD_REQUEST,
            pick!(
                "请求体不是有效的 JSON。",
                "The request body is not valid JSON."
            ),
        )
    })
}

fn request_ctx(
    headers: &HeaderMap,
    endpoint: Endpoint,
    requested_model: String,
    stream: bool,
) -> RequestCtx {
    RequestCtx {
        #[cfg(test)]
        sampling_ticket_timeout: SAMPLING_TICKET_TIMEOUT,
        #[cfg(test)]
        upstream_headers_timeout: UPSTREAM_HEADERS_TIMEOUT,
        gate: None,
        request_id: random_id(),
        agent: headers
            .get(USER_AGENT)
            .and_then(|value| value.to_str().ok())
            .and_then(agents::from_user_agent),
        session: header_text(headers, "session_id")
            .or_else(|| header_text(headers, "x-session-id"))
            .or_else(|| header_text(headers, "conversation_id"))
            .or_else(|| header_text(headers, "x-claude-code-session-id")),
        endpoint,
        stream,
        requested_model,
        group: None,
        anthropic_headers: anthropic::FORWARDED_HEADERS
            .into_iter()
            .filter_map(|name| {
                let value = headers.get(name)?.to_str().ok()?;
                Some((name, value.to_string()))
            })
            .collect(),
        context: None,
    }
}

async fn proxy(
    request: Request<Incoming>,
    shared: Arc<Shared>,
    endpoint: Endpoint,
) -> Response<Body> {
    let gate = request.extensions().get::<Arc<AtomicBool>>().cloned();
    let headers = request.headers().clone();
    let payload = match read_json(request).await {
        Ok(payload) => payload,
        Err(response) => return response,
    };
    let requested_model = payload
        .get("model")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let stream = payload
        .get("stream")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let mut ctx = request_ctx(&headers, endpoint, requested_model, stream);
    ctx.gate = gate;
    ctx.context = context_size::measure(endpoint, &payload);
    route(ctx, &shared, &payload).await
}

/// Structural errors are client errors, independent of a routing member's
/// protocol capabilities, and must never trigger outbound traffic.
fn validate_structure(endpoint: Endpoint, payload: &Value) -> Result<(), String> {
    if !payload.is_object() {
        return Err(msg!(
            "请求体必须是 JSON 对象。",
            "The request body must be a JSON object."
        ));
    }
    if payload
        .get("stream")
        .is_some_and(|value| !value.is_boolean())
    {
        return Err(msg!("stream 必须是布尔值。", "stream must be a boolean."));
    }
    if let Some(tools) = payload.get("tools") {
        let tools = tools
            .as_array()
            .ok_or(pick!("tools 必须是数组。", "tools must be an array."))?;
        for tool in tools {
            if !tool.is_object() {
                return Err(msg!("工具项必须是对象。", "A tool must be an object."));
            }
            if endpoint == Endpoint::Responses && !tool.get("type").is_some_and(Value::is_string) {
                return Err(msg!(
                    "Responses 工具缺少 type。",
                    "A Responses tool has no type."
                ));
            }
        }
    }
    let items = if endpoint == Endpoint::Responses {
        match payload.get("input") {
            Some(Value::String(_)) => return Ok(()),
            Some(Value::Array(items)) => items,
            _ => {
                return Err(msg!(
                    "Responses input 必须是字符串或数组。",
                    "Responses input must be a string or an array."
                ))
            }
        }
    } else {
        payload
            .get("messages")
            .and_then(Value::as_array)
            .ok_or(pick!(
                "请求缺少 messages 数组。",
                "The request has no messages array."
            ))?
    };
    for item in items {
        if !item.is_object() {
            return Err(msg!("消息项必须是对象。", "A message must be an object."));
        }
        if endpoint == Endpoint::Responses && item.get("type").is_some_and(|v| v != "message") {
            if !item.get("type").is_some_and(Value::is_string) {
                return Err(msg!(
                    "输入 type 必须是字符串。",
                    "The input type must be a string."
                ));
            }
            continue;
        }
        let role = item
            .get("role")
            .and_then(Value::as_str)
            .ok_or(pick!("消息缺少 role。", "A message has no role."))?;
        let allowed = if endpoint == Endpoint::Messages {
            &["user", "assistant"][..]
        } else {
            &[
                "user",
                "assistant",
                "system",
                "developer",
                "tool",
                "function",
            ][..]
        };
        if !allowed.contains(&role) {
            return Err(msg!(
                "消息 role 不受支持。",
                "The message role is not supported."
            ));
        }
        match item.get("content") {
            Some(Value::String(_)) => {}
            Some(Value::Array(blocks)) => {
                for block in blocks {
                    let kind = block
                        .get("type")
                        .and_then(Value::as_str)
                        .ok_or(pick!("内容块缺少 type。", "A content block has no type."))?;
                    if matches!(kind, "text" | "input_text" | "output_text")
                        && !block.get("text").is_some_and(Value::is_string)
                    {
                        return Err(msg!(
                            "文本块缺少 text 字符串。",
                            "A text block has no text string."
                        ));
                    }
                    if kind == "input_image"
                        && !block.get("image_url").is_some_and(Value::is_string)
                    {
                        return Err(msg!(
                            "图片块缺少 image_url 字符串。",
                            "An image block has no image_url string."
                        ));
                    }
                    if kind == "image" && endpoint == Endpoint::Messages {
                        let source = block.get("source").ok_or(pick!(
                            "图片块缺少 source。",
                            "An image block has no source."
                        ))?;
                        let valid = match source.get("type").and_then(Value::as_str) {
                            Some("url") => source.get("url").is_some_and(Value::is_string),
                            Some("base64") => {
                                source.get("media_type").is_some_and(Value::is_string)
                                    && source.get("data").is_some_and(Value::is_string)
                            }
                            _ => false,
                        };
                        if !valid {
                            return Err(msg!(
                                "图片 source 结构无效。",
                                "The image source is malformed."
                            ));
                        }
                    }
                }
            }
            Some(Value::Null)
                if role == "assistant" && item.get("tool_calls").is_some_and(Value::is_array) => {}
            _ => {
                return Err(msg!(
                    "消息 content 必须是字符串或数组。",
                    "Message content must be a string or an array."
                ))
            }
        }
    }
    Ok(())
}

/// One model or each `group/<id>` member in plan order.
async fn route(ctx: RequestCtx, shared: &Arc<Shared>, payload: &Value) -> Response<Body> {
    route_with_sample_body(ctx, shared, payload, payload).await
}

async fn route_with_sample_body(
    ctx: RequestCtx,
    shared: &Arc<Shared>,
    payload: &Value,
    sample_body: &Value,
) -> Response<Body> {
    let group = ctx.requested_model.strip_prefix(GROUP_PREFIX);
    let valid_target = group.map_or_else(
        || find_provider(shared, &ctx.requested_model).is_ok(),
        |group| shared.router.enabled_group(group).is_some(),
    );
    let ticket = if valid_target
        && validate_structure(ctx.endpoint, payload).is_ok()
        && shared.sampling.eligible(ctx.agent.as_deref(), group)
    {
        if let Some(slot) = shared.sampling.reserve() {
            let request = sanitize_body(sample_body, CONTENT_BUDGET);
            let sampling = Arc::clone(&shared.sampling);
            let id = ctx.request_id.clone();
            let agent = ctx.agent.clone();
            let group = group.map(str::to_owned);
            let stream = ctx.stream;
            let mut task = tokio::task::spawn_blocking(move || {
                sampling.begin_reserved(
                    slot,
                    &id,
                    agent.as_deref(),
                    group.as_deref(),
                    stream,
                    request,
                )
            });
            #[cfg(not(test))]
            let ticket_timeout = SAMPLING_TICKET_TIMEOUT;
            #[cfg(test)]
            let ticket_timeout = ctx.sampling_ticket_timeout;
            match tokio::time::timeout(ticket_timeout, &mut task).await {
                Ok(Ok(ticket)) => ticket,
                _ => {
                    task.abort();
                    shared.sampling.mark_skipped();
                    None
                }
            }
        } else {
            None
        }
    } else {
        None
    };
    let stream = ctx.stream;
    let gemini = ctx.endpoint == Endpoint::Gemini;
    let response = route_inner(ctx, shared, payload).await;
    let response = if gemini {
        gemini_rewrap(response).await
    } else {
        response
    };
    let Some(ticket) = ticket else {
        return response;
    };
    let status = response.status().as_u16();
    let stream = stream
        && response.headers().get(CONTENT_TYPE).is_some_and(|value| {
            value
                .to_str()
                .is_ok_and(|value| value.starts_with("text/event-stream"))
        });
    response.map(|body| {
        SampledBody {
            body,
            sampling: Arc::clone(&shared.sampling),
            ticket: Some(ticket),
            capture: Some(ContentCapture::new(stream, CONTENT_BUDGET)),
            status,
        }
        .boxed_unsync()
    })
}

async fn route_inner(mut ctx: RequestCtx, shared: &Arc<Shared>, payload: &Value) -> Response<Body> {
    if let Err(message) = validate_structure(ctx.endpoint, payload) {
        return error_response(StatusCode::BAD_REQUEST, &message);
    }
    let Some(group_id) = ctx.requested_model.strip_prefix(GROUP_PREFIX) else {
        let member = ctx.requested_model.clone();
        return match attempt(&ctx, shared, &member, payload).await {
            Attempt::Done { response, .. } | Attempt::Next(Failure { response, .. }) => response,
        };
    };
    let Some(group) = shared.router.enabled_group(group_id) else {
        return error_response(
            StatusCode::NOT_FOUND,
            &msg!(
                "没有启用的路由组「{group_id}」。",
                "There is no enabled routing group “{group_id}”."
            ),
        );
    };
    ctx.group = Some(group.id.clone());
    let features = Features::extract(payload, ctx.agent.as_deref(), local_minutes());
    // Header sessions are recorded; a body-derived key only pins routing.
    let affinity_key = ctx.session.clone().or_else(|| body_session(payload));
    let health = shared
        .routing_health
        .snapshot(&shared.prober.results(), chrono::Utc::now());
    let plan = shared
        .router
        .plan_with_health(&group, &features, affinity_key.as_deref(), &health);
    let mut attempts = Vec::new();
    let mut chosen = None;
    let mut reply = None;
    let mut failures = Vec::new();
    for member in &plan.candidates {
        match attempt(&ctx, shared, member, payload).await {
            Attempt::Done { response, status } => {
                let ok = (200..300).contains(&status);
                attempts.push(RouteAttempt {
                    member: member.clone(),
                    outcome: if ok { "ok" } else { "rejected" },
                    status: Some(status),
                    error: None,
                });
                if ok {
                    shared.router.recover(member);
                    chosen = Some(member.clone());
                    if !plan.is_rule() {
                        shared
                            .router
                            .remember(&group, affinity_key.as_deref(), member);
                    }
                }
                reply = Some(response);
                break;
            }
            Attempt::Next(failure) => {
                if failure.outcome == "failed" {
                    shared.router.cool(member, failure.pause);
                }
                attempts.push(RouteAttempt {
                    member: member.clone(),
                    outcome: failure.outcome,
                    status: failure.status,
                    error: Some(failure.error.chars().take(200).collect()),
                });
                failures.push((member.clone(), failure));
            }
        }
    }
    let trace = build_trace(&group, &plan, &attempts);
    let response = reply.unwrap_or_else(|| all_failed(&group, &plan, &failures));
    let decision = RouteDecision {
        ts: chrono::Utc::now().to_rfc3339(),
        request_id: ctx.request_id.clone(),
        group: group.id.clone(),
        session: ctx.session.clone(),
        reason: plan.reason,
        detail: plan.detail,
        chosen,
        attempts,
        trace,
    };
    if let Some(dir) = shared.ledger.dir() {
        if let Err(error) = request_log::append_decision(dir, &decision) {
            log::warn!("gateway decision log: {error}");
        }
    }
    shared.router.record(decision);
    response
}

async fn attempt(
    ctx: &RequestCtx,
    shared: &Arc<Shared>,
    member: &str,
    original: &Value,
) -> Attempt {
    // 在读取供应商前取票据，配置更新可使在途旧请求的观测失效。
    let health_ticket = shared.routing_health.begin();
    let (provider, upstream_model) = match find_provider(shared, member) {
        Ok(found) => found,
        Err(message) => {
            return Attempt::Next(Failure::new(
                error_response(StatusCode::NOT_FOUND, &message),
                "skipped",
                None,
                message,
            ))
        }
    };
    let mut call = Call {
        shared: shared.clone(),
        started: Instant::now(),
        health_ticket,
        request_id: random_id(),
        logical_request_id: ctx.request_id.clone(),
        agent: ctx.agent.clone(),
        session: ctx.session.clone(),
        endpoint: ctx.endpoint,
        provider: provider.id.clone(),
        requested_model: ctx.requested_model.clone(),
        upstream_model: upstream_model.clone(),
        wire: provider.wire,
        stream: ctx.stream,
        group: ctx.group.clone(),
        context: ctx.context,
        first_token_ms: None,
        key: String::new(),
    };

    let mut payload = original.clone();
    let conversion = match (ctx.endpoint, provider.wire) {
        (Endpoint::Responses, WireApi::Responses)
        | (Endpoint::Chat, WireApi::Chat)
        | (Endpoint::Messages, WireApi::Anthropic) => {
            payload["model"] = json!(upstream_model);
            Conversion::None
        }
        (Endpoint::Responses, WireApi::Chat) => {
            match responses_to_chat(&payload, &upstream_model, ctx.stream) {
                Ok(converted) => {
                    payload = converted.body;
                    Conversion::ResponsesViaChat(converted.custom_tools)
                }
                Err(message) => return skip(&call, StatusCode::BAD_REQUEST, message),
            }
        }
        (Endpoint::Messages, WireApi::Chat) => {
            match anthropic::messages_to_chat(&payload, &upstream_model, ctx.stream) {
                Ok(converted) => {
                    payload = converted;
                    Conversion::MessagesViaChat
                }
                Err(message) => return skip(&call, StatusCode::BAD_REQUEST, message),
            }
        }
        (Endpoint::Chat, WireApi::Responses) => {
            return skip(
                &call,
                StatusCode::BAD_REQUEST,
                msg!(
                    "这个供应商只提供 Responses 接口，请改用 /v1/responses。",
                    "This provider only offers the Responses API. Use /v1/responses."
                ),
            );
        }
        (Endpoint::Messages, WireApi::Responses) => {
            return skip(
                &call,
                StatusCode::BAD_REQUEST,
                msg!(
                    "这个供应商只提供 Responses 接口，不能服务 Anthropic Messages 请求，请换用 Chat 或 Anthropic 协议的供应商。",
                    "This provider only offers the Responses API and cannot serve Anthropic Messages requests. Use a provider with the Chat or Anthropic protocol."
                ),
            );
        }
        (Endpoint::Responses | Endpoint::Chat, WireApi::Anthropic) => {
            return skip(
                &call,
                StatusCode::BAD_REQUEST,
                msg!(
                    "这个供应商只提供 Anthropic Messages 接口，请改用 /v1/messages（如 Claude Code），或换用 Chat 协议的供应商。",
                    "This provider only offers the Anthropic Messages API. Use /v1/messages (as Claude Code does), or a provider with the Chat protocol."
                ),
            );
        }
        (Endpoint::Gemini, WireApi::Chat) => {
            payload["model"] = json!(upstream_model);
            Conversion::GeminiViaChat
        }
        (Endpoint::Gemini, WireApi::Responses | WireApi::Anthropic) => {
            let message = msg!(
                "Gemini 接口只能转发到 Chat 协议的供应商，「{}」不是 Chat 协议。",
                "The Gemini API can only forward to providers with the Chat protocol, and “{}” is not one.",
                provider.name
            );
            return skip(&call, StatusCode::BAD_REQUEST, message);
        }
    };

    if let Err(message) = validate_auth_mode(&provider) {
        return skip(&call, StatusCode::BAD_REQUEST, message);
    }
    let key = if provider.auth_mode == AuthMode::None {
        Ok(Some(String::new()))
    } else {
        upstream::read_key(shared.secrets.clone(), provider_account(&provider.id)).await
    };
    let key = match key {
        Ok(Some(key)) => key,
        Ok(None) => {
            let message = msg!(
                "供应商「{}」还没有设置 API key。",
                "Provider “{}” has no API key yet.",
                provider.name
            );
            return skip(&call, StatusCode::UNAUTHORIZED, message);
        }
        Err(KeyError::Busy) => {
            return skip(
                &call,
                StatusCode::SERVICE_UNAVAILABLE,
                msg!(
                    "凭据读取繁忙，请稍后重试。",
                    "Reading credentials is busy. Try again later."
                ),
            )
        }
        Err(KeyError::Failed(message)) => {
            return skip(&call, StatusCode::INTERNAL_SERVER_ERROR, message)
        }
    };

    #[cfg(not(test))]
    let headers_timeout = UPSTREAM_HEADERS_TIMEOUT;
    #[cfg(test)]
    let headers_timeout = ctx.upstream_headers_timeout;
    call.key = key;
    let sent = tokio::time::timeout(headers_timeout, async {
        let url = protocol::request_url(&provider)?;
        let client = upstream::client(&url).await?;
        if ctx
            .gate
            .as_ref()
            .is_some_and(|gate| !gate.load(Ordering::SeqCst))
        {
            return Err(msg!(
                "网关已停止，{GATEWAY_STOPPED}。",
                "The gateway has stopped; {GATEWAY_STOPPED}."
            ));
        }
        protocol::authorize(
            client.post(url),
            &provider,
            &call.key,
            &ctx.anthropic_headers,
        )
        .header(CONTENT_TYPE, "application/json")
        .body(payload.to_string())
        .send()
        .await
        .map_err(|error| {
            msg!(
                "{CONNECT_FAILED}：{}",
                "{CONNECT_FAILED}: {}",
                error.without_url()
            )
        })
    })
    .await
    .unwrap_or_else(|_| {
        Err(msg!(
            "{HEADERS_TIMEOUT}超过 60 秒。",
            "{HEADERS_TIMEOUT} took more than 60 seconds."
        ))
    });
    let mut upstream = match sent {
        Ok(response) => response,
        Err(message) => {
            call.record(502, None, Some(message.clone()));
            return Attempt::Next(Failure::new(
                error_response(StatusCode::BAD_GATEWAY, &message),
                "failed",
                None,
                message,
            ));
        }
    };

    let status = upstream.status();
    if !status.is_success() {
        let wait = retry_after_seconds(
            upstream
                .headers()
                .get(RETRY_AFTER)
                .and_then(|value| value.to_str().ok()),
            chrono::Utc::now(),
        );
        let text = redact_key(&read_limited(upstream).await, &call.key);
        let message = msg!(
            "{UPSTREAM_REPLY} {status}：{}",
            "{UPSTREAM_REPLY} {status}: {}",
            text.chars().take(200).collect::<String>()
        );
        let usage = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|value| usage_of(call.wire, &value, None));
        call.record(status.as_u16(), usage, Some(message.clone()));
        let code = StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        let response = Response::builder()
            .status(code)
            .header(CONTENT_TYPE, "application/json")
            .body(full(text.clone()))
            .expect("static response parts are valid");
        return refused(response, &text, message, wait);
    }

    let response = if ctx.stream {
        let head = match stream_head(&call, &mut upstream).await {
            Ok(head) => head,
            Err(body) => return not_a_reply(&call, &body),
        };
        let chunks = futures_util::stream::iter((!head.is_empty()).then(|| Ok(Bytes::from(head))))
            .chain(upstream.bytes_stream());
        match conversion {
            Conversion::None => passthrough_stream(call, chunks),
            conversion => {
                let converter = chat_stream(&call, conversion);
                convert_stream(call, chunks, converter)
            }
        }
    } else {
        match read_upstream_body(upstream, MAX_RESPONSE_BYTES, call.started).await {
            Ok(bytes) => {
                let parsed = serde_json::from_slice::<Value>(&bytes).ok();
                if call.group.is_some()
                    && !parsed
                        .as_ref()
                        .is_some_and(|value| is_reply(call.wire, value))
                {
                    return not_a_reply(&call, &bytes);
                }
                match conversion {
                    Conversion::None => passthrough_whole(&call, bytes, parsed),
                    conversion => convert_whole(&call, parsed, conversion),
                }
            }
            Err(error) => {
                let message = msg!(
                    "读取上游响应失败：{error}",
                    "Could not read the upstream response: {error}"
                );
                call.record(502, None, Some(message.clone()));
                error_response(StatusCode::BAD_GATEWAY, &message)
            }
        }
    };
    let status = response.status().as_u16();
    Attempt::Done { response, status }
}

/// 路由组里，开始向客户端写之前先确认上游真的在发事件流。标了 `text/event-stream` 的直接
/// 放行，不多等一个字节；没标的看开头几个字节（有上限）。`Ok` 是为此已经读出来、还要转发的
/// 开头，`Err` 是不像事件流的内容。
async fn stream_head(call: &Call, upstream: &mut reqwest::Response) -> Result<Vec<u8>, Vec<u8>> {
    let declared = upstream
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.to_ascii_lowercase().starts_with("text/event-stream"));
    if declared || call.group.is_none() {
        return Ok(Vec::new());
    }
    let head = crate::bounded_http::read_head(
        upstream,
        MAX_STREAM_SNIFF_BYTES,
        UPSTREAM_HEADERS_TIMEOUT,
        |head| looks_like_sse(head).is_some(),
    )
    .await;
    if looks_like_sse(&head) == Some(true) {
        Ok(head)
    } else {
        Err(head)
    }
}

async fn read_upstream_body(
    response: reqwest::Response,
    max_bytes: usize,
    started: Instant,
) -> Result<Bytes, String> {
    let deadline = tokio::time::Instant::from_std(started + WHOLE_RESPONSE_TIMEOUT);
    tokio::time::timeout_at(deadline, async move {
        read_body(response, max_bytes)
            .await
            .map(Bytes::from)
            .map_err(|error| match error {
                BodyError::Transport(error) => error.without_url().to_string(),
                BodyError::TooLarge => msg!(
                    "上游响应超过 {max_bytes} 字节限制。",
                    "The upstream response is over the limit of {max_bytes} bytes."
                ),
            })
    })
    .await
    .unwrap_or_else(|_| {
        Err(msg!(
            "上游非流式请求超过 300 秒总时限。",
            "The upstream request without streaming took more than 300 seconds."
        ))
    })
}

async fn read_limited(response: reqwest::Response) -> String {
    match tokio::time::timeout(
        REQUEST_READ_TIMEOUT,
        read_upstream_body(response, MAX_ERROR_BYTES, Instant::now()),
    )
    .await
    {
        Ok(Ok(bytes)) => String::from_utf8_lossy(&bytes).into_owned(),
        Ok(Err(message)) => json!({"error":{"message": message}}).to_string(),
        Err(_) => json!({"error":{"message":pick!(
            "读取上游错误响应超过 30 秒。",
            "Reading the upstream error response took more than 30 seconds."
        )}})
        .to_string(),
    }
}

fn passthrough_whole(call: &Call, bytes: Bytes, parsed: Option<Value>) -> Response<Body> {
    let usage = parsed.and_then(|value| usage_of(call.wire, &value, None));
    call.record(200, usage, None);
    Response::builder()
        .header(CONTENT_TYPE, "application/json")
        .body(full(bytes))
        .expect("static response parts are valid")
}

/// How the client's protocol differs from the provider's.
enum Conversion {
    None,
    ResponsesViaChat(std::collections::HashSet<String>),
    MessagesViaChat,
    GeminiViaChat,
}

fn convert_whole(call: &Call, parsed: Option<Value>, conversion: Conversion) -> Response<Body> {
    let Some(chat) = parsed else {
        let message = msg!(
            "上游返回的不是有效 JSON。",
            "Upstream returned invalid JSON."
        );
        call.record(502, None, Some(message.clone()));
        return error_response(StatusCode::BAD_GATEWAY, &message);
    };
    let response = match &conversion {
        Conversion::MessagesViaChat => anthropic::chat_to_message(
            &chat,
            &format!("msg_{}", call.request_id),
            &call.requested_model,
        ),
        Conversion::ResponsesViaChat(custom_tools) => chat_to_response(
            &chat,
            &format!("resp_{}", call.request_id),
            &call.requested_model,
            chrono::Utc::now().timestamp(),
            custom_tools,
        ),
        Conversion::GeminiViaChat => gemini::chat_to_gemini(
            &chat,
            &call.requested_model,
            &format!("resp_{}", call.request_id),
        ),
        Conversion::None => unreachable!("passthrough replies are not converted"),
    };
    call.record(200, chat.get("usage").and_then(Usage::from_chat), None);
    json_response(StatusCode::OK, &response)
}

fn sse_response(receiver: mpsc::Receiver<Bytes>) -> Response<Body> {
    let stream = futures_util::stream::unfold(receiver, |mut receiver| async move {
        receiver
            .recv()
            .await
            .map(|chunk| (Ok::<_, std::io::Error>(Frame::data(chunk)), receiver))
    });
    Response::builder()
        .header(CONTENT_TYPE, "text/event-stream")
        .header("cache-control", "no-cache")
        .body(StreamBody::new(stream).boxed_unsync())
        .expect("static response parts are valid")
}

async fn next_chunk<S>(
    stream: &mut S,
    sender: &mpsc::Sender<Bytes>,
) -> Result<Option<Bytes>, String>
where
    S: futures_util::Stream<Item = Result<Bytes, reqwest::Error>> + Unpin,
{
    let next = tokio::time::timeout(STREAM_IDLE_TIMEOUT, stream.next());
    let closed = sender.closed();
    futures_util::pin_mut!(next, closed);
    match futures_util::future::select(next, closed).await {
        futures_util::future::Either::Right(_) => Err(msg!(
            "{CLIENT_GONE}提前断开。",
            "{CLIENT_GONE} disconnected early."
        )),
        futures_util::future::Either::Left((Err(_), _)) => Err(msg!(
            "上游 SSE 连续 120 秒没有数据。",
            "The upstream SSE stream sent no data for 120 seconds."
        )),
        futures_util::future::Either::Left((Ok(Some(Err(error))), _)) => Err(msg!(
            "上游流中断：{}",
            "The upstream stream was cut off: {}",
            error.without_url()
        )),
        futures_util::future::Either::Left((Ok(Some(Ok(bytes))), _)) => Ok(Some(bytes)),
        futures_util::future::Either::Left((Ok(None), _)) => Ok(None),
    }
}

async fn send_chunk(sender: &mpsc::Sender<Bytes>, bytes: Bytes) -> Result<(), String> {
    match tokio::time::timeout(CLIENT_SEND_TIMEOUT, sender.send(bytes)).await {
        Ok(Ok(())) => Ok(()),
        Ok(Err(_)) => Err(msg!(
            "{CLIENT_GONE}提前断开。",
            "{CLIENT_GONE} disconnected early."
        )),
        Err(_) => Err(msg!(
            "{CLIENT_GONE}连续 30 秒未读取响应。",
            "{CLIENT_GONE} did not read the response for 30 seconds."
        )),
    }
}

fn stream_error(endpoint: Endpoint, message: &str) -> String {
    match endpoint {
        Endpoint::Messages => anthropic::error_event(message),
        Endpoint::Responses => format!(
            "event: response.failed\ndata: {}\n\n",
            json!({"type":"response.failed", "response":{"status":"failed","error":{"message":message}}})
        ),
        _ => format!(
            "data: {}\n\n",
            json!({"error":{"message":message,"type":"tokenledger_gateway_error"}})
        ),
    }
}

fn passthrough_stream<S>(mut call: Call, mut stream: S) -> Response<Body>
where
    S: futures_util::Stream<Item = Result<Bytes, reqwest::Error>> + Send + Unpin + 'static,
{
    let (sender, receiver) = mpsc::channel::<Bytes>(STREAM_QUEUE);
    tokio::spawn(async move {
        let mut lines = SseLines::default();
        let mut usage = None;
        let mut error = None;
        let mut terminal = false;
        let mut total = 0usize;
        loop {
            let chunk = match next_chunk(&mut stream, &sender).await {
                Ok(Some(chunk)) => chunk,
                Ok(None) => break,
                Err(message) => {
                    error = Some(message);
                    break;
                }
            };
            if chunk.len() > MAX_STREAM_BYTES.saturating_sub(total) {
                error = Some(msg!(
                    "上游 SSE 总响应超过 64MiB。",
                    "The upstream SSE response is larger than 64 MiB."
                ));
                break;
            }
            total += chunk.len();
            let complete = match lines.push(&chunk) {
                Ok(lines) => lines,
                Err(message) => {
                    error = Some(message);
                    break;
                }
            };
            for line in complete {
                if let Some(data) = sse_data(&line) {
                    terminal |= stream_terminal(call.wire, data);
                    if let Ok(value) = serde_json::from_str::<Value>(data) {
                        call.saw_event(call.wire, &value);
                        usage = usage_of(call.wire, &value, usage);
                        if let Some(message) = call.stream_error(&value) {
                            error = Some(message);
                        }
                    }
                }
            }
            if let Err(message) = send_chunk(&sender, chunk).await {
                error = Some(message);
                break;
            }
            if terminal || error.is_some() {
                break;
            }
        }
        if error.is_none() {
            if let Some(line) = lines.finish() {
                if let Some(data) = sse_data(&line) {
                    terminal |= stream_terminal(call.wire, data);
                    if let Ok(value) = serde_json::from_str::<Value>(data) {
                        usage = usage_of(call.wire, &value, usage);
                        error = call.stream_error(&value);
                    }
                }
            }
            if !terminal && error.is_none() {
                error = Some(msg!(
                    "上游 SSE 在结束事件前中断。",
                    "The upstream SSE stream was cut off before its end event."
                ));
            }
        }
        if let Some(message) = &error {
            let _ = send_chunk(&sender, Bytes::from(stream_error(call.endpoint, message))).await;
        }
        call.record(200, usage, error);
    });
    sse_response(receiver)
}

fn chat_stream(call: &Call, conversion: Conversion) -> Box<dyn ChatStream> {
    match conversion {
        Conversion::MessagesViaChat => Box::new(anthropic::MessageStream::new(
            &format!("msg_{}", call.request_id),
            &call.requested_model,
        )),
        Conversion::ResponsesViaChat(custom_tools) => Box::new(StreamConverter::new(
            &format!("resp_{}", call.request_id),
            &call.requested_model,
            chrono::Utc::now().timestamp(),
            custom_tools,
        )),
        Conversion::GeminiViaChat => Box::new(GeminiStream::new(
            &call.requested_model,
            &format!("resp_{}", call.request_id),
        )),
        Conversion::None => unreachable!("passthrough streams are not converted"),
    }
}

async fn send_events(
    sender: &mpsc::Sender<Bytes>,
    events: Vec<String>,
    emitted: &mut usize,
) -> Result<(), String> {
    for event in events {
        if event.len() > MAX_CONVERTED_EVENT_BYTES
            || event.len() > MAX_STREAM_BYTES.saturating_sub(*emitted)
        {
            return Err(msg!(
                "转换后的 SSE 事件超过 8MiB 或总响应超过 64MiB。",
                "A converted SSE event is larger than 8 MiB, or the whole response is larger than 64 MiB."
            ));
        }
        *emitted += event.len();
        send_chunk(sender, Bytes::from(event)).await?;
    }
    Ok(())
}

fn convert_stream<S>(
    mut call: Call,
    mut stream: S,
    mut converter: Box<dyn ChatStream>,
) -> Response<Body>
where
    S: futures_util::Stream<Item = Result<Bytes, reqwest::Error>> + Send + Unpin + 'static,
{
    let (sender, receiver) = mpsc::channel::<Bytes>(STREAM_QUEUE);
    tokio::spawn(async move {
        let mut lines = SseLines::default();
        let mut emitted = 0usize;
        // Bound the aggregate input into converter state before allocating it.
        // Decoded text/tool arguments cannot exceed the JSON wire bytes.
        let mut converted = 0usize;
        let mut terminal = false;
        let mut observed_usage = None;
        let mut error = send_events(&sender, converter.start(), &mut emitted)
            .await
            .err();
        while error.is_none() && !terminal {
            let chunk = match next_chunk(&mut stream, &sender).await {
                Ok(Some(chunk)) => chunk,
                Ok(None) => break,
                Err(message) => {
                    error = Some(message);
                    break;
                }
            };
            if chunk.len() > MAX_CONVERSION_BYTES.saturating_sub(converted) {
                error = Some(msg!(
                    "SSE 转换累计输入超过 8MiB。",
                    "The SSE conversion took in more than 8 MiB."
                ));
                break;
            }
            converted += chunk.len();
            let complete = match lines.push(&chunk) {
                Ok(lines) => lines,
                Err(message) => {
                    error = Some(message);
                    break;
                }
            };
            for line in complete {
                let Some(data) = sse_data(&line) else {
                    continue;
                };
                if data == "[DONE]" {
                    terminal = true;
                    break;
                }
                let value = match serde_json::from_str::<Value>(data) {
                    Ok(value) => value,
                    Err(_) => {
                        error = Some(msg!(
                            "上游 SSE 数据不是有效 JSON。",
                            "The upstream SSE data is not valid JSON."
                        ));
                        break;
                    }
                };
                call.saw_event(WireApi::Chat, &value);
                observed_usage = usage_of(WireApi::Chat, &value, observed_usage);
                if let Some(message) = call.stream_error(&value) {
                    error = Some(message);
                    break;
                }
                let events = converter.push_chunk(&value);
                if let Err(message) = send_events(&sender, events, &mut emitted).await {
                    error = Some(message);
                    break;
                }
            }
        }
        if error.is_none() && !terminal {
            if let Some(line) = lines.finish() {
                if let Some(data) = sse_data(&line) {
                    if data == "[DONE]" {
                        terminal = true;
                    } else if let Ok(value) = serde_json::from_str::<Value>(data) {
                        observed_usage = usage_of(WireApi::Chat, &value, observed_usage);
                        if let Some(message) = call.stream_error(&value) {
                            error = Some(message);
                        } else {
                            let events = converter.push_chunk(&value);
                            error = send_events(&sender, events, &mut emitted).await.err();
                        }
                    }
                }
            }
            if !terminal && error.is_none() {
                error = Some(msg!(
                    "上游 SSE 在结束事件前中断。",
                    "The upstream SSE stream was cut off before its end event."
                ));
            }
        }
        if error.is_none() {
            let events = converter.finish();
            error = send_events(&sender, events, &mut emitted).await.err();
        }
        if let Some(message) = &error {
            let events = converter.fail(message);
            let _ = send_events(&sender, events, &mut emitted).await;
        }
        call.record(200, observed_usage.or_else(|| converter.usage()), error);
    });
    sse_response(receiver)
}

#[cfg(test)]
#[path = "server_tests.rs"]
mod tests;
