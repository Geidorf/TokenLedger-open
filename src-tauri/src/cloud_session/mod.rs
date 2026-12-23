//! 云端登录：配置、会话的取用与刷新、登录注册与退出。
//!
//! 需要云端的模块都从 [`acquire_current_cloud_session`] 拿一张「使用凭据」
//! （[`CloudSessionUseLease`]），退出或换账号后旧凭据立即失效。

mod account;
mod auth_http;
mod coordinator;
pub(crate) mod http;
mod model;
mod refresh;
mod store;

pub(crate) use account::*;
pub(crate) use coordinator::*;
pub(crate) use http::*;
pub(crate) use model::*;
pub(crate) use refresh::*;
pub(crate) use store::*;

#[cfg(test)]
#[path = "tests/cloud_config_security_tests.rs"]
mod cloud_config_security_tests;
