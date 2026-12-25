use serde_json::{json, Map, Value};

use crate::app_paths::AppContext;
use crate::cloud_session::{
    acquire_current_cloud_session, is_custom_range_rejected_by_schema, is_missing_rpc_signature,
    rpc_request, CloudConfig, CloudSession, CloudSessionUseLease,
};
use crate::stats_query::{
    ascii_trim, EntityKind, EntitySelectorInput, NormalizedEntitySelector, MAX_CURSOR_BYTES,
};
use crate::usage::{
    entity_json, LocalStatsQuery, NormalizedEntityRequest, NormalizedStatsQuery, UsageDetailsQuery,
    CUSTOM_RANGE_CLOUD_UNSUPPORTED,
};

pub(crate) const RPC_DASHBOARD_STATS_V2: &str = "get_dashboard_stats_v2";

pub(super) const RPC_USAGE_COMPARISON_V2: &str = "get_usage_comparison_v2";

pub(crate) const RPC_USAGE_DETAILS_V2: &str = "get_usage_details_v2";

pub(crate) const RPC_ENTITY_DASHBOARD_V2: &str = "get_usage_entity_dashboard_v2";

pub(super) const RPC_DASHBOARD_STATS: &str = "get_dashboard_stats";

pub(super) const RPC_USAGE_COMPARISON: &str = "get_usage_comparison_v1";

pub(super) const RPC_USAGE_DETAILS: &str = "get_usage_details_v1";

pub(super) const RPC_ENTITY_DASHBOARD: &str = "get_usage_entity_dashboard_v1";

pub(crate) struct CloudRpcContext {
    pub(crate) app: AppContext,
    pub(crate) config: CloudConfig,
    pub(crate) session: CloudSession,
    pub(crate) client: reqwest::Client,
    pub(crate) session_lease: CloudSessionUseLease,
}

impl CloudRpcContext {
    pub(crate) async fn for_app(app: &AppContext) -> Result<Self, String> {
        let (config, session_lease) = acquire_current_cloud_session(app).await?;
        let session = config
            .session
            .clone()
            .ok_or_else(|| "Please sign in to Supabase first.".to_string())?;
        let client = crate::cloud_session::cloud_client_builder(std::time::Duration::from_secs(10))
            .build()
            .map_err(|error| format!("Cloud client unavailable: {error}"))?;
        Ok(Self {
            app: app.clone(),
            config,
            session,
            client,
            session_lease,
        })
    }

    pub(crate) async fn call(
        &self,
        function_name: &'static str,
        payload: &Value,
    ) -> Result<Value, CloudRpcFailure> {
        self.session_lease
            .ensure_current(&self.app)
            .map_err(|_| CloudRpcFailure::new(function_name, CloudRpcFailureKind::Superseded))?;
        let response = rpc_request(
            &self.client,
            &self.config.supabase_url,
            &self.config.supabase_key,
            &self.session.access_token,
            function_name,
            payload,
        )
        .send()
        .await
        .map_err(|_| CloudRpcFailure::new(function_name, CloudRpcFailureKind::Transport))?;
        self.session_lease
            .ensure_current(&self.app)
            .map_err(|_| CloudRpcFailure::new(function_name, CloudRpcFailureKind::Superseded))?;
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        self.session_lease
            .ensure_current(&self.app)
            .map_err(|_| CloudRpcFailure::new(function_name, CloudRpcFailureKind::Superseded))?;
        if !status.is_success() {
            return Err(CloudRpcFailure::new(
                function_name,
                classify_cloud_rpc_failure(status, &body, function_name),
            ));
        }
        serde_json::from_str(&body)
            .map_err(|_| CloudRpcFailure::new(function_name, CloudRpcFailureKind::InvalidResponse))
    }
}

/// T10.185 review P2-1/FI-3a: the non-2xx classification chain used by
/// `CloudRpcContext::call`, pulled out as a pure function so a regression
/// (e.g. losing the `is_custom_range_rejected_by_schema` branch, which would
/// make an unmigrated server's 400/`22023` fall through to a generic
/// `Http(400)` instead of the honest `RangeUnsupported`/"云端范围受限") is
/// caught by a direct unit test instead of requiring a live cloud round-trip.
/// Order matters: a missing signature is checked first because an
/// entirely-absent v2 RPC and a present-but-schema-rejecting v2 RPC are
/// different old-server shapes (see the doc comment on
/// `is_custom_range_rejected_by_schema`).
pub(crate) fn classify_cloud_rpc_failure(
    status: reqwest::StatusCode,
    body: &str,
    function_name: &str,
) -> CloudRpcFailureKind {
    if is_missing_rpc_signature(status, body, function_name) {
        CloudRpcFailureKind::MissingSignature
    } else if is_custom_range_rejected_by_schema(status, body) {
        CloudRpcFailureKind::RangeUnsupported
    } else if matches!(status.as_u16(), 401 | 403) {
        CloudRpcFailureKind::AuthRequired
    } else {
        CloudRpcFailureKind::Http(status.as_u16())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CloudRpcFailureKind {
    MissingSignature,
    /// T10.185: the RPC signature exists but this database has not run the
    /// custom-date-range migration yet; see `is_custom_range_rejected_by_schema`.
    RangeUnsupported,
    AuthRequired,
    Http(u16),
    Transport,
    Superseded,
    InvalidResponse,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct CloudRpcFailure {
    function_name: &'static str,
    kind: CloudRpcFailureKind,
}

impl CloudRpcFailure {
    pub(crate) fn new(function_name: &'static str, kind: CloudRpcFailureKind) -> Self {
        Self {
            function_name,
            kind,
        }
    }

    pub(crate) fn is_missing_signature(self) -> bool {
        self.kind == CloudRpcFailureKind::MissingSignature
    }

    pub(crate) fn safe_message(self) -> String {
        match self.kind {
            CloudRpcFailureKind::MissingSignature => {
                format!("Cloud capability '{}' is unavailable.", self.function_name)
            }
            // Same wording as the old client-side rejection so
            // `classifyCloudFailure` keeps classifying it as `range-unsupported`
            // ("云端范围受限") and never as the generic "云端服务暂不可用" (T10.180).
            CloudRpcFailureKind::RangeUnsupported => CUSTOM_RANGE_CLOUD_UNSUPPORTED.to_string(),
            CloudRpcFailureKind::AuthRequired => {
                "Cloud session is not authorized. Please sign in again.".to_string()
            }
            CloudRpcFailureKind::Http(status) => {
                format!("Cloud RPC request failed (HTTP {status}).")
            }
            CloudRpcFailureKind::Transport => {
                "Cloud RPC request could not be completed.".to_string()
            }
            CloudRpcFailureKind::Superseded => {
                "Cloud RPC request was superseded by a newer session state.".to_string()
            }
            CloudRpcFailureKind::InvalidResponse => {
                "Cloud RPC returned an invalid response.".to_string()
            }
        }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct CloudDetailsRequest {
    pub(crate) query: NormalizedStatsQuery,
    pub(crate) cursor: Option<String>,
    pub(crate) limit: usize,
}

pub(super) fn normalize_details_request(
    query: &UsageDetailsQuery,
) -> Result<CloudDetailsRequest, String> {
    if query
        .providers
        .as_ref()
        .is_some_and(|values| !values.is_empty())
    {
        return Err("providers filter is only available for local usage details".to_string());
    }
    let normalized = NormalizedStatsQuery::from_query(LocalStatsQuery {
        range: query.range.clone(),
        start: query.start.clone(),
        end: query.end.clone(),
        // 云端按日历日存取，不认这个字段。
        by_day_start: false,
        timezone: query.timezone.clone(),
        machines: query.machines.clone(),
        machine: query.machine.clone(),
        tools: query.tools.clone(),
        tool: query.tool.clone(),
        models: query.models.clone(),
        model: query.model.clone(),
        search: query.search.clone(),
        token_mode: query
            .token_mode
            .clone()
            .or_else(|| Some("effective".to_string())),
    })?;
    let cursor = query
        .cursor
        .as_deref()
        .map(ascii_trim)
        .and_then(|cursor| (!cursor.is_empty()).then(|| cursor.to_string()));
    if let Some(cursor) = cursor.as_deref() {
        if cursor.len() > MAX_CURSOR_BYTES {
            return Err("detail cursor is too long".to_string());
        }
    }
    Ok(CloudDetailsRequest {
        query: normalized,
        cursor,
        limit: query.limit.unwrap_or(50).clamp(1, 100),
    })
}

pub(super) fn query_context_json(query: &NormalizedStatsQuery) -> Value {
    query.echo_json()
}

pub(super) fn validate_cloud_v2_echo(
    response: &Value,
    query: &NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
) -> Result<(), String> {
    let echoed_query = response
        .pointer("/meta/query")
        .cloned()
        .ok_or_else(|| "Cloud Stats v2 response is missing its query echo.".to_string())?;
    let echoed_query = serde_json::from_value::<LocalStatsQuery>(echoed_query)
        .map_err(|_| "Cloud Stats v2 response has a malformed query echo.".to_string())?;
    let echoed_query = NormalizedStatsQuery::from_query(echoed_query)
        .map_err(|_| "Cloud Stats v2 response has a malformed query echo.".to_string())?;
    if echoed_query.request_json() != query.request_json() {
        return Err("Cloud Stats v2 response query echo does not match the request.".to_string());
    }

    match entity {
        Some(expected) => {
            let echoed_entity = response
                .pointer("/meta/entity")
                .cloned()
                .ok_or_else(|| "Cloud Stats v2 response is missing its entity echo.".to_string())?;
            let echoed_entity = serde_json::from_value::<EntitySelectorInput>(echoed_entity)
                .map_err(|_| "Cloud Stats v2 response has a malformed entity echo.".to_string())?;
            let echoed_entity = NormalizedEntitySelector::from_input(echoed_entity)
                .map_err(|_| "Cloud Stats v2 response has a malformed entity echo.".to_string())?;
            if &echoed_entity != expected {
                return Err(
                    "Cloud Stats v2 response entity echo does not match the request.".to_string(),
                );
            }
        }
        None if response
            .pointer("/meta/entity")
            .is_some_and(|value| !value.is_null()) =>
        {
            return Err(
                "Cloud Stats v2 response unexpectedly contains an entity echo.".to_string(),
            );
        }
        None => {}
    }
    Ok(())
}

pub(super) fn validate_cloud_v2_echoes(
    response: &Value,
    query: &NormalizedStatsQuery,
    entity: Option<&NormalizedEntitySelector>,
    child_fields: &[&str],
) -> Result<(), String> {
    validate_cloud_v2_echo(response, query, entity)?;
    for field in child_fields {
        if let Some(child) = response.get(*field).filter(|value| !value.is_null()) {
            validate_cloud_v2_echo(child, query, entity)?;
        }
    }
    Ok(())
}

pub(crate) fn query_v2_rpc_payload(user_id: &str, query: &NormalizedStatsQuery) -> Value {
    json!({ "p_user": user_id, "p_query": query.request_json() })
}

pub(crate) fn dashboard_legacy_rpc_payload(
    user_id: &str,
    query: &NormalizedStatsQuery,
    timezone: bool,
) -> Value {
    let mut payload = Map::new();
    payload.insert("p_user".to_string(), json!(user_id));
    payload.insert("p_range".to_string(), json!(query.range.as_str()));
    payload.insert("p_machine".to_string(), json!(query.single_machine()));
    if timezone {
        payload.insert("p_timezone".to_string(), json!(query.timezone));
    }
    Value::Object(payload)
}

pub(crate) fn comparison_legacy_rpc_payload(user_id: &str, query: &NormalizedStatsQuery) -> Value {
    json!({
        "p_user": user_id,
        "p_range": query.range.as_str(),
        "p_machine": query.single_machine(),
        "p_tool": query.single_tool(),
        "p_model": query.single_model(),
        "p_timezone": query.timezone
    })
}

pub(crate) fn details_v2_rpc_payload(user_id: &str, request: &CloudDetailsRequest) -> Value {
    json!({
        "p_user": user_id,
        "p_query": request.query.request_json(),
        "p_cursor": request.cursor,
        "p_limit": request.limit
    })
}

pub(crate) fn details_legacy_rpc_payload(user_id: &str, request: &CloudDetailsRequest) -> Value {
    json!({
        "p_user": user_id,
        "p_range": request.query.range.as_str(),
        "p_machine": request.query.single_machine(),
        "p_tool": request.query.single_tool(),
        "p_model": request.query.single_model(),
        "p_timezone": request.query.timezone,
        "p_cursor": request.cursor,
        "p_limit": request.limit
    })
}

pub(crate) fn entity_v2_rpc_payload(user_id: &str, request: &NormalizedEntityRequest) -> Value {
    json!({
        "p_user": user_id,
        "p_query": request.query.request_json(),
        "p_entity": entity_json(&request.entity),
        "p_cursor": Value::Null,
        "p_limit": 20
    })
}

pub(crate) fn entity_legacy_rpc_payload(user_id: &str, request: &NormalizedEntityRequest) -> Value {
    let (tool, model) = match request.entity.kind {
        EntityKind::Tool => (Some(request.entity.id.as_str()), None),
        EntityKind::Model => (
            request.query.single_tool(),
            Some(request.entity.id.as_str()),
        ),
    };
    json!({
        "p_user": user_id,
        "p_range": request.query.range.as_str(),
        "p_machine": request.query.single_machine(),
        "p_tool": tool,
        "p_model": model,
        "p_timezone": request.query.timezone
    })
}
