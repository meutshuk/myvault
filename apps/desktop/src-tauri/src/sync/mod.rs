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

/// The most a downloaded attachment may be: the largest file plus its nonce and tag. The
/// server's own limit may be higher, but this app never attaches more.
const ATTACHMENT_BLOB_LIMIT: usize =
    crate::attachments::MAX_FILE_BYTES + crypto::ATTACHMENT_OVERHEAD;
/// Attachments are far bigger than the JSON calls, so they get longer than the 30 seconds
/// the other requests have.
const ATTACHMENT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(300);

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
pub struct ChangePasswordBody {
    pub current_auth_key: String,
    pub auth_key: String,
    pub kdf_params: serde_json::Value,
    pub wrapped_vault_key: String,
    pub wrapped_nonce: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DeleteAccountBody {
    pub current_auth_key: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SetRecoveryBody {
    pub current_auth_key: String,
    pub recovery_auth_key: String,
    pub recovery_wrapped_vault_key: String,
    pub recovery_wrapped_nonce: String,
}

/// Proves to the server that the person holds the recovery key, to be handed the copy of the
/// Vault Key wrapped under it. Signed out: there is no token to send.
#[derive(Debug, Clone, Serialize)]
pub struct RecoverStartBody {
    pub email: String,
    pub recovery_auth_key: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RecoverStartResponse {
    pub recovery_wrapped_vault_key: String,
    pub recovery_wrapped_nonce: String,
}

/// A new master password, set with the recovery key, and the recovery key that replaces it.
#[derive(Debug, Clone, Serialize)]
pub struct RecoverCompleteBody {
    pub email: String,
    pub recovery_auth_key: String,
    pub auth_key: String,
    pub kdf_params: serde_json::Value,
    pub wrapped_vault_key: String,
    pub wrapped_nonce: String,
    pub new_recovery_auth_key: String,
    pub new_recovery_wrapped_vault_key: String,
    pub new_recovery_wrapped_nonce: String,
    pub device_name: String,
}

/// Whether the account has a recovery key, and when it was made. Nothing secret.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RecoveryStatus {
    pub configured: bool,
    #[serde(default)]
    pub created_at: Option<String>,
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

/// When the server issued an access token, in Unix seconds: its clock as of this sync. Read
/// from the token's own claims, unverified, because it came straight from the server and is
/// only used as a time. `None` if the token does not say.
pub fn token_time(access_token: &str) -> Option<u64> {
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let claims = URL_SAFE_NO_PAD
        .decode(access_token.split('.').nth(1)?)
        .ok()?;
    serde_json::from_slice::<serde_json::Value>(&claims)
        .ok()?
        .get("iat")?
        .as_u64()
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

/// How the server answered an attachment upload.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UploadOutcome {
    /// Stored now.
    Stored,
    /// The server already has this id. Blobs never change, so this is as good as stored.
    AlreadyThere,
    /// Refused for size: the file is over the server's limit or the account's quota is
    /// full. It will not work until something changes, but it is not an error.
    Blocked,
}

pub fn plan_upload_response(status: StatusCode) -> Result<UploadOutcome> {
    match status {
        StatusCode::CREATED | StatusCode::OK => Ok(UploadOutcome::Stored),
        StatusCode::CONFLICT => Ok(UploadOutcome::AlreadyThere),
        StatusCode::PAYLOAD_TOO_LARGE => Ok(UploadOutcome::Blocked),
        StatusCode::UNAUTHORIZED => Err(AppError::AuthInvalid),
        _ => Err(AppError::Server),
    }
}

/// How much of the account's attachment space is used.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
pub struct AttachmentUsage {
    pub used_bytes: u64,
    pub quota_bytes: u64,
}

/// TLS for Android: rustls with the `ring` provider and the bundled Mozilla roots. The sync
/// server and the leak service both have public certificates, so no private CA is needed.
#[cfg(target_os = "android")]
#[allow(deprecated)] // `ring`'s provider lacks post-quantum key exchange; the server does not use it
fn android_tls_config() -> rustls::ClientConfig {
    let roots = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    rustls::ClientConfig::builder_with_provider(std::sync::Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .expect("ring supports the default TLS versions")
    .with_root_certificates(roots)
    .with_no_client_auth()
}

/// An HTTP client with this platform's TLS and a 30 second limit for each request.
pub(crate) fn http_client() -> Result<reqwest::Client> {
    let builder = reqwest::Client::builder().timeout(std::time::Duration::from_secs(30));
    #[cfg(target_os = "android")]
    let builder = builder.use_preconfigured_tls(android_tls_config());
    builder.build().map_err(|_| AppError::Network)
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
        Ok(Self {
            http: http_client()?,
            base,
        })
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

    /// Re-wraps the Vault Key under a new master password. The server checks the current
    /// auth key, signs out every other device and clears the hint.
    pub async fn change_password(
        &self,
        access_token: &str,
        body: &ChangePasswordBody,
    ) -> Result<()> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/password", self.base))
            .bearer_auth(access_token)
            .json(body)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        ensure_success(response).await.map(|_| ())
    }

    /// Deletes the account and everything the server holds for it. The server checks the
    /// current auth key. A server from before this existed answers 404.
    pub async fn delete_account(&self, access_token: &str, body: &DeleteAccountBody) -> Result<()> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/delete", self.base))
            .bearer_auth(access_token)
            .json(body)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        if response.status() == StatusCode::NOT_FOUND {
            return Err(AppError::DeletionUnavailable);
        }
        ensure_success(response).await.map(|_| ())
    }

    /// Sets or replaces the account's recovery key: a copy of the Vault Key wrapped under it,
    /// and what the server needs to check it later. The server checks the current auth key.
    pub async fn set_recovery(&self, access_token: &str, body: &SetRecoveryBody) -> Result<()> {
        let response = self
            .http
            .put(format!("{}/api/v1/auth/recovery", self.base))
            .bearer_auth(access_token)
            .json(body)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        ensure_success(response).await.map(|_| ())
    }

    /// Checks a recovery key and returns the Vault Key wrapped under it. Every way of being
    /// refused is the same `AuthInvalid`: an unknown email, an account with no recovery key
    /// and a wrong key cannot be told apart.
    pub async fn recover_start(&self, body: &RecoverStartBody) -> Result<RecoverStartResponse> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/recover/start", self.base))
            .json(body)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        decode(response).await
    }

    /// Resets the master password and the recovery key. The server signs out every device,
    /// this one included, and answers with a fresh sign-in for it.
    pub async fn recover_complete(&self, body: &RecoverCompleteBody) -> Result<AuthResponse> {
        let response = self
            .http
            .post(format!("{}/api/v1/auth/recover/complete", self.base))
            .json(body)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        decode(response).await
    }

    pub async fn recovery_status(&self, access_token: &str) -> Result<RecoveryStatus> {
        let response = self
            .http
            .get(format!("{}/api/v1/auth/recovery", self.base))
            .bearer_auth(access_token)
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

    pub async fn upload_attachment(
        &self,
        access_token: &str,
        id: &str,
        blob: Vec<u8>,
    ) -> Result<UploadOutcome> {
        let response = self
            .http
            .put(format!("{}/api/v1/attachments/{id}", self.base))
            .bearer_auth(access_token)
            .header(reqwest::header::CONTENT_TYPE, "application/octet-stream")
            .timeout(ATTACHMENT_TIMEOUT)
            .body(blob)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        plan_upload_response(response.status())
    }

    /// The blob, or `None` if the server does not have it. A body bigger than any file
    /// this app can attach is refused without being read to the end.
    pub async fn download_attachment(
        &self,
        access_token: &str,
        id: &str,
    ) -> Result<Option<Vec<u8>>> {
        let mut response = self
            .http
            .get(format!("{}/api/v1/attachments/{id}", self.base))
            .bearer_auth(access_token)
            .timeout(ATTACHMENT_TIMEOUT)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        ensure_success_status(response.status())?;
        if response
            .content_length()
            .is_some_and(|length| length > ATTACHMENT_BLOB_LIMIT as u64)
        {
            return Err(AppError::Server);
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| AppError::Network)? {
            if body.len() + chunk.len() > ATTACHMENT_BLOB_LIMIT {
                return Err(AppError::Server);
            }
            body.extend_from_slice(&chunk);
        }
        Ok(Some(body))
    }

    /// What the account has stored, so a file that cannot fit is not sent at all.
    pub async fn attachment_usage(&self, access_token: &str) -> Result<AttachmentUsage> {
        let response = self
            .http
            .get(format!("{}/api/v1/attachments", self.base))
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|_| AppError::Network)?;
        decode(response).await
    }

    /// Asks the server to delete a blob. It answers the same whether or not it had it.
    pub async fn delete_attachment(&self, access_token: &str, id: &str) -> Result<()> {
        let response = self
            .http
            .delete(format!("{}/api/v1/attachments/{id}", self.base))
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
    ) -> Result<std::result::Result<RemoteItem, RemoteItem>> {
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
            let item: RemoteItem = serde_json::from_value(current).map_err(|_| AppError::Server)?;
            return Ok(Err(item));
        }
        if !status.is_success() {
            return Err(AppError::Server);
        }
        let item: RemoteItem = response.json().await.map_err(|_| AppError::Server)?;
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

fn ensure_success_status(status: StatusCode) -> Result<()> {
    match status_error(status) {
        None => Ok(()),
        Some(error) => Err(error),
    }
}

async fn ensure_success(response: reqwest::Response) -> Result<reqwest::Response> {
    ensure_success_status(response.status())?;
    Ok(response)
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
pub mod fake_server;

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

    // The attachment client against a stand-in server, over a real socket.

    use super::fake_server::{FakeServer, TOKEN};

    fn client(server: &FakeServer) -> SyncClient {
        SyncClient::new(&server.url).unwrap()
    }

    fn blob(size: usize) -> Vec<u8> {
        (0..size).map(|index| (index % 251) as u8).collect()
    }

    #[test]
    fn upload_statuses_are_told_apart() {
        for ok in [StatusCode::CREATED, StatusCode::OK] {
            assert_eq!(plan_upload_response(ok).unwrap(), UploadOutcome::Stored);
        }
        assert_eq!(
            plan_upload_response(StatusCode::CONFLICT).unwrap(),
            UploadOutcome::AlreadyThere
        );
        assert_eq!(
            plan_upload_response(StatusCode::PAYLOAD_TOO_LARGE).unwrap(),
            UploadOutcome::Blocked
        );
        assert!(matches!(
            plan_upload_response(StatusCode::UNAUTHORIZED),
            Err(AppError::AuthInvalid)
        ));
        for bad in [
            StatusCode::BAD_REQUEST,
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            StatusCode::INTERNAL_SERVER_ERROR,
        ] {
            assert!(matches!(plan_upload_response(bad), Err(AppError::Server)));
        }
    }

    #[tokio::test]
    async fn an_upload_goes_out_as_raw_octet_stream_with_the_token() {
        let server = FakeServer::start();
        let data = blob(5000);
        let outcome = client(&server)
            .upload_attachment(TOKEN, "att-1", data.clone())
            .await
            .unwrap();
        assert_eq!(outcome, UploadOutcome::Stored);
        assert_eq!(server.blob("att-1"), Some(data), "stored verbatim");

        let puts = server.requests_for("PUT");
        assert_eq!(puts.len(), 1);
        assert_eq!(puts[0].path, "/api/v1/attachments/att-1");
        assert_eq!(
            puts[0].header("content-type"),
            Some("application/octet-stream")
        );
        assert_eq!(
            puts[0].header("authorization"),
            Some("Bearer test-access-token")
        );
        assert_eq!(puts[0].body_len, 5000);
    }

    #[tokio::test]
    async fn uploading_the_same_blob_again_is_already_there() {
        let server = FakeServer::start();
        let client = client(&server);
        client
            .upload_attachment(TOKEN, "att-1", blob(100))
            .await
            .unwrap();
        let again = client
            .upload_attachment(TOKEN, "att-1", blob(100))
            .await
            .unwrap();
        assert_eq!(again, UploadOutcome::AlreadyThere);
    }

    #[tokio::test]
    async fn an_upload_that_is_too_big_or_over_quota_is_blocked_not_an_error() {
        let server = FakeServer::start();
        server.set_limits(100, 300);
        let client = client(&server);

        let too_big = client
            .upload_attachment(TOKEN, "big", blob(100 + 28 + 1))
            .await
            .unwrap();
        assert_eq!(too_big, UploadOutcome::Blocked);

        for id in ["a", "b"] {
            let stored = client
                .upload_attachment(TOKEN, id, blob(128))
                .await
                .unwrap();
            assert_eq!(stored, UploadOutcome::Stored);
        }
        let full = client
            .upload_attachment(TOKEN, "c", blob(128))
            .await
            .unwrap();
        assert_eq!(full, UploadOutcome::Blocked);
        assert_eq!(server.ids(), vec!["a".to_string(), "b".to_string()]);
    }

    #[tokio::test]
    async fn a_failing_server_and_a_bad_token_are_errors() {
        let server = FakeServer::start();
        server.break_id("broken");
        let client = client(&server);
        assert!(matches!(
            client.upload_attachment(TOKEN, "broken", blob(100)).await,
            Err(AppError::Server)
        ));
        assert!(matches!(
            client.upload_attachment("wrong", "att", blob(100)).await,
            Err(AppError::AuthInvalid)
        ));
        assert!(matches!(
            client.download_attachment("wrong", "att").await,
            Err(AppError::AuthInvalid)
        ));
        assert!(matches!(
            client.delete_attachment("wrong", "att").await,
            Err(AppError::AuthInvalid)
        ));
    }

    #[tokio::test]
    async fn a_download_returns_the_bytes_and_none_when_there_is_no_such_blob() {
        let server = FakeServer::start();
        let data = blob(100_000);
        server.seed("att-1", data.clone());
        let client = client(&server);

        assert_eq!(
            client.download_attachment(TOKEN, "att-1").await.unwrap(),
            Some(data)
        );
        assert_eq!(
            client.download_attachment(TOKEN, "nope").await.unwrap(),
            None
        );
    }

    #[tokio::test]
    async fn a_download_bigger_than_any_file_this_app_attaches_is_refused() {
        let server = FakeServer::start();
        let limit = crate::attachments::MAX_FILE_BYTES + crypto::ATTACHMENT_OVERHEAD;
        server.seed("exact", blob(limit));
        server.seed("over", blob(limit + 1));
        let client = client(&server);

        assert_eq!(
            client
                .download_attachment(TOKEN, "exact")
                .await
                .unwrap()
                .map(|bytes| bytes.len()),
            Some(limit)
        );
        assert!(matches!(
            client.download_attachment(TOKEN, "over").await,
            Err(AppError::Server)
        ));
    }

    #[tokio::test]
    async fn deleting_a_blob_removes_it_and_a_missing_one_is_fine() {
        let server = FakeServer::start();
        server.seed("att-1", blob(100));
        let client = client(&server);

        client.delete_attachment(TOKEN, "att-1").await.unwrap();
        assert!(server.ids().is_empty());
        client.delete_attachment(TOKEN, "att-1").await.unwrap();
    }

    #[tokio::test]
    async fn usage_reports_what_is_stored_and_the_quota() {
        let server = FakeServer::start();
        server.set_limits(1000, 5000);
        server.seed("a", blob(300));
        server.seed("b", blob(200));
        let usage = client(&server).attachment_usage(TOKEN).await.unwrap();
        assert_eq!(
            usage,
            AttachmentUsage {
                used_bytes: 500,
                quota_bytes: 5000
            }
        );
    }

    #[tokio::test]
    async fn an_unreachable_server_is_a_network_error() {
        // Nothing listens on a port that was just released.
        let port = {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            listener.local_addr().unwrap().port()
        };
        let client = SyncClient::new(&format!("http://127.0.0.1:{port}")).unwrap();
        assert!(matches!(
            client.upload_attachment(TOKEN, "a", blob(100)).await,
            Err(AppError::Network)
        ));
        assert!(matches!(
            client.download_attachment(TOKEN, "a").await,
            Err(AppError::Network)
        ));
        assert!(matches!(
            client.delete_attachment(TOKEN, "a").await,
            Err(AppError::Network)
        ));
        assert!(matches!(
            client.attachment_usage(TOKEN).await,
            Err(AppError::Network)
        ));
    }

    /// The attachment client against the real FastAPI server, to catch the stand-in above
    /// drifting from it. Needs a server with e-mail verification off and a throwaway
    /// database. From `apps/server`:
    ///
    ///   DATABASE_URL=sqlite+aiosqlite:///./e2e.db REQUIRE_EMAIL_VERIFICATION=false \
    ///     uv run alembic upgrade head && \
    ///   DATABASE_URL=sqlite+aiosqlite:///./e2e.db REQUIRE_EMAIL_VERIFICATION=false \
    ///     uv run uvicorn app.main:app --port 8793
    ///
    /// then, from `apps/desktop/src-tauri`:
    ///
    ///   MYVAULT_TEST_SERVER=http://127.0.0.1:8793 cargo test real_server -- --ignored
    #[tokio::test]
    #[ignore = "needs a running sync server, see the doc comment"]
    async fn the_attachment_client_works_against_the_real_server() {
        let base = std::env::var("MYVAULT_TEST_SERVER").expect("set MYVAULT_TEST_SERVER");
        let client = SyncClient::new(&base).unwrap();
        let b64 = base64::engine::general_purpose::STANDARD;
        let auth = client
            .register(&RegisterBody {
                email: format!("e2e-{}@example.com", uuid::Uuid::new_v4()),
                auth_key: b64.encode([7u8; 32]),
                kdf_params: serde_json::json!({ "version": 1, "algorithm": "argon2id" }),
                wrapped_vault_key: b64.encode([1u8; 48]),
                wrapped_nonce: b64.encode([2u8; 12]),
                device_name: "e2e".to_string(),
                token: None,
                hint: None,
            })
            .await
            .expect("register");
        let token = auth.access_token.as_str();
        let id = uuid::Uuid::new_v4().to_string();
        let data = blob(5000);

        let empty = client.attachment_usage(token).await.unwrap();
        assert_eq!(empty.used_bytes, 0);
        assert_eq!(empty.quota_bytes, 100 * 1024 * 1024);

        assert_eq!(
            client
                .upload_attachment(token, &id, data.clone())
                .await
                .unwrap(),
            UploadOutcome::Stored
        );
        assert_eq!(
            client
                .upload_attachment(token, &id, data.clone())
                .await
                .unwrap(),
            UploadOutcome::AlreadyThere
        );
        assert_eq!(
            client.attachment_usage(token).await.unwrap().used_bytes,
            5000
        );
        assert_eq!(
            client.download_attachment(token, &id).await.unwrap(),
            Some(data)
        );

        // Over the file limit: refused for size, not an error.
        let too_big = blob(10 * 1024 * 1024 + 28 + 1);
        assert_eq!(
            client
                .upload_attachment(token, &uuid::Uuid::new_v4().to_string(), too_big)
                .await
                .unwrap(),
            UploadOutcome::Blocked
        );
        // Shorter than a nonce and a tag: not something this app made.
        assert!(matches!(
            client
                .upload_attachment(token, &uuid::Uuid::new_v4().to_string(), blob(10))
                .await,
            Err(AppError::Server)
        ));

        client.delete_attachment(token, &id).await.unwrap();
        assert_eq!(client.download_attachment(token, &id).await.unwrap(), None);
        client.delete_attachment(token, &id).await.unwrap();
        assert_eq!(client.attachment_usage(token).await.unwrap().used_bytes, 0);
        assert!(matches!(
            client.download_attachment("bad-token", &id).await,
            Err(AppError::AuthInvalid)
        ));
    }
}
