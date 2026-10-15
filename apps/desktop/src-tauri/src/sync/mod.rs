use base64::Engine;
use reqwest::StatusCode;
use rusqlite::Connection;
use serde::{de::DeserializeOwned, Deserialize, Serialize};

use crate::crypto::{self, Envelope, Key};
use crate::error::{AppError, Result};
use crate::storage;

pub const META_SERVER_URL: &str = "sync_server_url";
pub const META_EMAIL: &str = "sync_email";
pub const META_DEVICE_ID: &str = "sync_device_id";
pub const META_REFRESH_TOKEN: &str = "sync_refresh_token";
pub const META_CURSOR: &str = "sync_cursor";

pub const DEFAULT_SERVER_URL: &str = "http://127.0.0.1:8000";

pub fn server_url() -> &'static str {
    match option_env!("MYVAULT_SYNC_URL") {
        Some(url) if !url.trim().is_empty() => url,
        _ => DEFAULT_SERVER_URL,
    }
}

const JSON_LIMIT: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthResponse {
    pub access_token: String,
    pub refresh_token: String,
    pub device_id: String,
    #[serde(default)]
    pub kdf_params: Option<serde_json::Value>,
    #[serde(default)]
    pub wrapped_vault_key: Option<String>,
    #[serde(default)]
    pub wrapped_nonce: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RegisterBody {
    pub email: String,
    pub auth_key: String,
    pub kdf_params: serde_json::Value,
    pub wrapped_vault_key: String,
    pub wrapped_nonce: String,
    pub device_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoginBody {
    pub email: String,
    pub auth_key: String,
    pub device_name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PreloginBody {
    pub email: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PreloginResponse {
    #[serde(default)]
    pub kdf_params: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub ip_address: Option<String>,
    pub created_at: String,
    pub last_seen_at: String,
    pub revoked: bool,
}

pub fn detect_device_name() -> String {
    let raw_name = get_raw_device_name();
    let os_label = match std::env::consts::OS {
        "macos" => "macOS",
        "windows" => "Windows",
        "linux" => "Linux",
        other => other,
    };
    if let Some(name) = raw_name {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            return format!("{trimmed} ({os_label})");
        }
    }
    format!("MyVault Desktop ({os_label})")
}

fn get_raw_device_name() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        if let Ok(output) = std::process::Command::new("scutil")
            .arg("--get")
            .arg("ComputerName")
            .output()
        {
            if output.status.success() {
                let s = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if !s.is_empty() {
                    return Some(s);
                }
            }
        }
    }

    if let Ok(output) = std::process::Command::new("hostname").output() {
        if output.status.success() {
            let s = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !s.is_empty() {
                return Some(s);
            }
        }
    }

    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteItem {
    pub id: String,
    pub item_type: String,
    pub ciphertext: String,
    pub nonce: String,
    pub version: i64,
    pub deleted: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PullResponse {
    pub items: Vec<RemoteItem>,
    pub cursor: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PushRequest {
    pub item_type: String,
    pub ciphertext: String,
    pub nonce: String,
    pub base_version: i64,
    pub deleted: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PushResponse {
    pub id: String,
    pub item_type: String,
    pub ciphertext: String,
    pub nonce: String,
    pub version: i64,
    pub updated_at: String,
    pub deleted: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LocalSummary {
    pub version: i64,
    pub dirty: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PullAction {
    ApplyRemote,
    KeepLocalConflict,
    Skip,
}

pub fn plan_pull(local: Option<LocalSummary>, remote: &RemoteItem) -> PullAction {
    match local {
        None => PullAction::ApplyRemote,
        Some(summary) => {
            if remote.version <= summary.version {
                PullAction::Skip
            } else if summary.dirty {
                PullAction::KeepLocalConflict
            } else {
                PullAction::ApplyRemote
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConnectAction {
    Login,
    Register,
}

// Prelogin returns KDF params only for an existing account, so that alone
// decides whether connecting should sign in or create the account.
pub fn plan_connect(kdf_params: Option<&serde_json::Value>) -> ConnectAction {
    if kdf_params.is_some() {
        ConnectAction::Login
    } else {
        ConnectAction::Register
    }
}

pub fn register_error(status: StatusCode) -> Option<AppError> {
    match status {
        StatusCode::CONFLICT => Some(AppError::EmailTaken),
        StatusCode::FORBIDDEN => Some(AppError::VerificationRequired),
        StatusCode::BAD_REQUEST => Some(AppError::VerificationInvalid),
        StatusCode::SERVICE_UNAVAILABLE => Some(AppError::EmailNotConfigured),
        _ => None,
    }
}

pub struct SyncClient {
    http: reqwest::Client,
    base: String,
}

impl SyncClient {
    pub fn new(base_url: &str) -> Result<Self> {
        let base = base_url.trim().trim_end_matches('/').to_string();
        if !(base.starts_with("http://") || base.starts_with("https://")) {
            return Err(AppError::InvalidInput);
        }
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .map_err(|_| AppError::Network)?;
        Ok(Self { http, base })
    }

    pub async fn register(&self, body: &RegisterBody) -> Result<AuthResponse> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/register", self.base))
            .json(body)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        if let Some(error) = register_error(response.status()) {
            return Err(error);
        }
        decode(response).await
    }

    pub async fn register_start(&self, email: &str) -> Result<()> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/register/start", self.base))
            .json(&PreloginBody {
                email: email.to_string(),
            })
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        if response.status() == StatusCode::SERVICE_UNAVAILABLE {
            return Err(AppError::EmailNotConfigured);
        }
        ensure_success(response).await.map(|_| ())
    }

    pub async fn verify_otp(&self, email: &str, token: &str) -> Result<()> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/register/verify-otp", self.base))
            .json(&serde_json::json!({
                "email": email,
                "token": token,
            }))
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        if response.status() == StatusCode::BAD_REQUEST {
            return Err(AppError::VerificationInvalid);
        }
        ensure_success(response).await.map(|_| ())
    }

    pub async fn request_hint(&self, email: &str) -> Result<()> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/hint", self.base))
            .json(&serde_json::json!({
                "email": email,
            }))
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        if response.status() == StatusCode::SERVICE_UNAVAILABLE {
            return Err(AppError::EmailNotConfigured);
        }
        ensure_success(response).await.map(|_| ())
    }

    pub async fn prelogin(&self, email: &str) -> Result<PreloginResponse> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/prelogin", self.base))
            .json(&PreloginBody {
                email: email.to_string(),
            })
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        decode(response).await
    }

    pub async fn login(&self, body: &LoginBody) -> Result<AuthResponse> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/login", self.base))
            .json(body)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        decode(response).await
    }

    pub async fn refresh(&self, refresh_token: &str) -> Result<AuthResponse> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/refresh", self.base))
            .json(&serde_json::json!({ "refresh_token": refresh_token }))
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        decode(response).await
    }

    pub async fn logout(&self, access_token: &str) -> Result<()> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/logout", self.base))
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        ensure_success(response).await.map(|_| ())
    }

    pub async fn devices(&self, access_token: &str) -> Result<Vec<DeviceInfo>> {
        let response = self
            .http
            .get(format!("{}/api/v1/devices", self.base))
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        decode(response).await
    }

    pub async fn revoke_device(&self, access_token: &str, device_id: &str) -> Result<()> {
        let response = self
            .http
            .delete(format!("{}/api/v1/devices/{device_id}", self.base))
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        ensure_success(response).await.map(|_| ())
    }

    pub async fn pull(&self, access_token: &str, cursor: Option<&str>) -> Result<PullResponse> {
        let mut request = self
            .http
            .get(format!("{}/api/v1/items", self.base))
            .bearer_auth(access_token);
        if let Some(cursor) = cursor {
            request = request.query(&[("since", cursor)]);
        }
        let response = request.send().await.map_err(|_| AppError::Network)?;
        decode(response).await
    }

    pub async fn push(
        &self,
        access_token: &str,
        item_id: &str,
        body: &PushRequest,
    ) -> Result<std::result::Result<PushResponse, PushResponse>> {
        let response = self
            .http
            .put(format!("{}/api/v1/items/{item_id}", self.base))
            .bearer_auth(access_token)
            .json(body)
            .send()
            .await
            .map_err(|_| AppError::Network)?;

        let status = response.status();
        if status == StatusCode::CONFLICT {
            let text = response.text().await.map_err(|_| AppError::Network)?;
            let value: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
            let current = value
                .get("detail")
                .and_then(|detail| detail.get("current"))
                .cloned()
                .unwrap_or(serde_json::Value::Null);
            if current.is_null() {
                return Err(AppError::Server);
            }
            let item: PushResponse =
                serde_json::from_value(current).map_err(|_| AppError::Server)?;
            return Ok(Err(item));
        }
        if !status.is_success() {
            return Err(AppError::Server);
        }
        let item: PushResponse = response.json().await.map_err(|_| AppError::Server)?;
        Ok(Ok(item))
    }
}

fn status_error(status: StatusCode) -> Option<AppError> {
    if status.is_success() {
        None
    } else if status == StatusCode::UNAUTHORIZED {
        Some(AppError::AuthInvalid)
    } else {
        Some(AppError::Server)
    }
}

async fn ensure_success(response: reqwest::Response) -> Result<reqwest::Response> {
    match status_error(response.status()) {
        None => Ok(response),
        Some(error) => Err(error),
    }
}

async fn decode<T: DeserializeOwned>(response: reqwest::Response) -> Result<T> {
    let response = ensure_success(response).await?;
    let bytes = response.bytes().await.map_err(|_| AppError::Network)?;
    if bytes.len() > JSON_LIMIT {
        return Err(AppError::Server);
    }
    serde_json::from_slice(&bytes).map_err(|_| AppError::Server)
}

pub fn encode_auth_key(auth_key: &crypto::AuthKey) -> String {
    base64::engine::general_purpose::STANDARD.encode(&auth_key[..])
}

pub fn store_account(
    conn: &Connection,
    vault_key: &Key,
    server_url: &str,
    email: &str,
    device_id: &str,
    refresh_token: &str,
) -> Result<()> {
    let wrapped = crypto::wrap_refresh_token(vault_key, refresh_token)?;
    storage::set_meta(conn, META_SERVER_URL, server_url)?;
    storage::set_meta(conn, META_EMAIL, email)?;
    storage::set_meta(conn, META_DEVICE_ID, device_id)?;
    storage::set_meta(conn, META_REFRESH_TOKEN, &serde_json::to_string(&wrapped)?)?;
    Ok(())
}

pub fn clear_account(conn: &Connection) -> Result<()> {
    for key in [
        META_SERVER_URL,
        META_EMAIL,
        META_DEVICE_ID,
        META_REFRESH_TOKEN,
        META_CURSOR,
    ] {
        conn.execute("DELETE FROM meta WHERE key = ?1", rusqlite::params![key])?;
    }
    Ok(())
}

#[derive(Debug, Clone)]
pub struct AccountMeta {
    pub server_url: String,
    pub email: String,
    pub device_id: String,
}

pub fn load_account(conn: &Connection) -> Result<Option<AccountMeta>> {
    let (Some(server_url), Some(email), Some(device_id)) = (
        storage::get_meta(conn, META_SERVER_URL)?,
        storage::get_meta(conn, META_EMAIL)?,
        storage::get_meta(conn, META_DEVICE_ID)?,
    ) else {
        return Ok(None);
    };
    Ok(Some(AccountMeta {
        server_url,
        email,
        device_id,
    }))
}

pub fn load_refresh_token(conn: &Connection, vault_key: &Key) -> Result<Option<String>> {
    let Some(json) = storage::get_meta(conn, META_REFRESH_TOKEN)? else {
        return Ok(None);
    };
    let envelope: Envelope = serde_json::from_str(&json)?;
    Ok(Some(crypto::unwrap_refresh_token(vault_key, &envelope)?))
}

pub fn load_cursor(conn: &Connection) -> Result<Option<String>> {
    storage::get_meta(conn, META_CURSOR)
}

pub fn store_cursor(conn: &Connection, cursor: &str) -> Result<()> {
    storage::set_meta(conn, META_CURSOR, cursor)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn remote(version: i64) -> RemoteItem {
        RemoteItem {
            id: "item-1".to_string(),
            item_type: "login".to_string(),
            ciphertext: "AAAA".to_string(),
            nonce: "AAAAAAAAAAAAAAAA".to_string(),
            version,
            deleted: false,
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn unknown_local_item_is_applied() {
        assert_eq!(plan_pull(None, &remote(1)), PullAction::ApplyRemote);
    }

    #[test]
    fn remote_newer_and_local_clean_is_applied() {
        let local = LocalSummary {
            version: 1,
            dirty: false,
        };
        assert_eq!(plan_pull(Some(local), &remote(2)), PullAction::ApplyRemote);
    }

    #[test]
    fn remote_newer_and_local_dirty_creates_a_conflict() {
        let local = LocalSummary {
            version: 1,
            dirty: true,
        };
        assert_eq!(
            plan_pull(Some(local), &remote(2)),
            PullAction::KeepLocalConflict
        );
    }

    #[test]
    fn remote_not_newer_is_skipped() {
        let local = LocalSummary {
            version: 3,
            dirty: false,
        };
        assert_eq!(plan_pull(Some(local), &remote(3)), PullAction::Skip);
        assert_eq!(plan_pull(Some(local), &remote(2)), PullAction::Skip);
    }

    #[test]
    fn account_roundtrip_and_refresh_token_wrapping() {
        let conn = storage::open_in_memory().unwrap();
        let vault_key = crypto::generate_key().unwrap();

        assert!(load_account(&conn).unwrap().is_none());

        store_account(
            &conn,
            &vault_key,
            "https://vault.example.com",
            "user@example.com",
            "device-1",
            "refresh-secret",
        )
        .unwrap();

        let account = load_account(&conn).unwrap().unwrap();
        assert_eq!(account.server_url, "https://vault.example.com");
        assert_eq!(account.email, "user@example.com");
        assert_eq!(account.device_id, "device-1");

        let token = load_refresh_token(&conn, &vault_key).unwrap().unwrap();
        assert_eq!(token, "refresh-secret");

        let other_key = crypto::generate_key().unwrap();
        assert!(load_refresh_token(&conn, &other_key).is_err());

        clear_account(&conn).unwrap();
        assert!(load_account(&conn).unwrap().is_none());
    }

    #[test]
    fn cursor_roundtrip() {
        let conn = storage::open_in_memory().unwrap();
        assert!(load_cursor(&conn).unwrap().is_none());
        store_cursor(&conn, "2026-01-01T00:00:00Z").unwrap();
        assert_eq!(
            load_cursor(&conn).unwrap().as_deref(),
            Some("2026-01-01T00:00:00Z")
        );
    }

    #[test]
    fn connect_signs_in_when_the_user_exists() {
        let params = serde_json::json!({ "version": 1 });
        assert_eq!(plan_connect(Some(&params)), ConnectAction::Login);
    }

    #[test]
    fn connect_creates_an_account_when_the_user_is_unknown() {
        assert_eq!(plan_connect(None), ConnectAction::Register);
    }

    #[test]
    fn server_url_is_never_empty() {
        assert!(!server_url().trim().is_empty());
    }

    #[test]
    fn register_errors_map_to_specific_causes() {
        assert!(matches!(
            register_error(StatusCode::CONFLICT),
            Some(AppError::EmailTaken)
        ));
        assert!(matches!(
            register_error(StatusCode::FORBIDDEN),
            Some(AppError::VerificationRequired)
        ));
        assert!(matches!(
            register_error(StatusCode::BAD_REQUEST),
            Some(AppError::VerificationInvalid)
        ));
        assert!(matches!(
            register_error(StatusCode::SERVICE_UNAVAILABLE),
            Some(AppError::EmailNotConfigured)
        ));
        assert!(register_error(StatusCode::OK).is_none());
    }

    #[test]
    fn unauthorized_sync_calls_report_bad_credentials() {
        assert!(matches!(
            status_error(StatusCode::UNAUTHORIZED),
            Some(AppError::AuthInvalid)
        ));
        assert!(matches!(
            status_error(StatusCode::INTERNAL_SERVER_ERROR),
            Some(AppError::Server)
        ));
        assert!(status_error(StatusCode::OK).is_none());
    }

    #[test]
    fn detect_device_name_produces_non_empty_string_with_os() {
        let name = detect_device_name();
        assert!(!name.trim().is_empty());
        assert!(name.contains('(') && name.contains(')'));
    }
}
