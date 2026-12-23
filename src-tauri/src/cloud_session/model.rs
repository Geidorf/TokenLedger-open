use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct CloudConfig {
    pub supabase_url: String,
    pub supabase_key: String,
    #[serde(default, skip_serializing)]
    pub session: Option<CloudSession>,
}

impl std::fmt::Debug for CloudConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CloudConfig")
            .field("supabase_url", &self.supabase_url)
            .field("supabase_key", &crate::redact::Hidden(&self.supabase_key))
            .field("session", &self.session)
            .finish()
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct CloudSession {
    pub access_token: String,
    pub refresh_token: String,
    pub user_id: String,
    pub email: String,
    pub expires_at: i64,
}

impl std::fmt::Debug for CloudSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CloudSession")
            .field("access_token", &crate::redact::Hidden(&self.access_token))
            .field("refresh_token", &crate::redact::Hidden(&self.refresh_token))
            .field("user_id", &self.user_id)
            .field("email", &crate::redact::Hidden(&self.email))
            .field("expires_at", &self.expires_at)
            .finish()
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub struct AuthRequest {
    pub email: String,
    pub password: String,
}

impl std::fmt::Debug for AuthRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AuthRequest")
            .field("email", &crate::redact::Hidden(&self.email))
            .field("password", &crate::redact::Hidden(&self.password))
            .finish()
    }
}
