//! 云端登录：配置、会话的取用与刷新、登录注册与退出。
//!
//! 需要云端的模块都从 [`acquire_current_cloud_session`] 拿一张「使用凭据」
//! （[`CloudSessionUseLease`]），退出或换账号后旧凭据立即失效。

mod account;
mod auth_http;
mod coordinator;
mod gate;
mod http;
mod model;
mod refresh;
mod session_keyring;
mod store;

pub(crate) use account::{
    best_effort_remote_logout, get_cloud_config_impl, get_cloud_status_impl,
    merge_supabase_sign_out_result, save_cloud_config_impl, supabase_sign_in_impl,
    supabase_sign_up_impl,
};
pub(crate) use coordinator::{cloud_session_coordinator, CloudSessionUseLease};
pub(crate) use http::{
    authorized, cloud_client_builder, is_custom_range_rejected_by_schema, is_function_not_found,
    is_missing_rpc_signature, rpc_request, send_with_lease, supabase_api_error,
};
pub(crate) use model::{AuthRequest, CloudConfig, CloudSession};
pub(crate) use refresh::acquire_current_cloud_session;
#[cfg(test)]
pub(crate) use store::CLOUD_CONFIG_FILE;
pub(crate) use store::{
    is_forbidden_supabase_service_role_key, load_cloud_config_file,
    load_cloud_config_file_for_sign_out,
};

#[cfg(test)]
#[path = "tests/cloud_config_security_tests.rs"]
mod cloud_config_security_tests;
