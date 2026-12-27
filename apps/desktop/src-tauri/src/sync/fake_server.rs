//! A stand-in for the sync server, for tests: the sign-in routes and the item and
//! attachment routes. It also answers as the leak service (`/range/`). It keeps everything in memory and answers the way `apps/server`
//! does (see its `tests/test_auth.py`, `test_recovery.py`, `test_items.py` and
//! `test_attachments.py`), over a real socket, so the client's requests are tested as they
//! go out on the wire. It holds one account, which is all the tests need.

use std::collections::{BTreeMap, HashSet};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::Duration;

use crate::crypto::ATTACHMENT_OVERHEAD;

pub const TOKEN: &str = "test-access-token";

/// `EPOCH`, which the fake stamps on every item, in Unix seconds.
pub const SERVER_TIME: u64 = 1_767_225_600;

/// An access token that says when it was issued, as the real server's do.
pub fn token_at(issued: u64) -> String {
    use base64::Engine;
    let claims = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(format!(r#"{{"sub":"device-1","iat":{issued}}}"#));
    format!("{TOKEN}.{claims}.signature")
}

/// One request the server saw.
#[derive(Debug, Clone)]
pub struct Recorded {
    pub method: String,
    pub path: String,
    headers: Vec<(String, String)>,
    pub body_len: usize,
}

impl Recorded {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

struct StoredItem {
    item_type: String,
    ciphertext: String,
    nonce: String,
    version: i64,
    deleted: bool,
    updated_at: String,
}

/// What the server keeps for the account. The real server stores a hash of the auth key;
/// this keeps the key itself, which is all a comparison needs.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Account {
    pub email: String,
    pub auth_key: String,
    pub kdf_params: serde_json::Value,
    pub wrapped_vault_key: String,
    pub wrapped_nonce: String,
    pub recovery_auth_key: Option<String>,
    pub recovery_wrapped_vault_key: String,
    pub recovery_wrapped_nonce: String,
    pub recovery_created_at: Option<String>,
}

/// When the fake says a recovery key was made.
pub const RECOVERY_CREATED_AT: &str = "2026-12-16T09:30:00Z";

struct Inner {
    account: Option<Account>,
    refresh_tokens: HashSet<String>,
    next_token: u64,
    items: BTreeMap<String, StoredItem>,
    clock: u64,
    blobs: BTreeMap<String, Vec<u8>>,
    requests: Vec<Recorded>,
    max_file: usize,
    quota: usize,
    broken: HashSet<String>,
    leaked: HashSet<String>,
    no_deletion: bool,
}

pub struct FakeServer {
    pub url: String,
    inner: Arc<Mutex<Inner>>,
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl FakeServer {
    /// 10 MiB a file and 100 MiB an account, like the real defaults.
    pub fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        listener.set_nonblocking(true).expect("nonblocking");
        let url = format!("http://{}", listener.local_addr().expect("addr"));
        let inner = Arc::new(Mutex::new(Inner {
            account: None,
            refresh_tokens: HashSet::new(),
            next_token: 0,
            items: BTreeMap::new(),
            clock: 0,
            blobs: BTreeMap::new(),
            requests: Vec::new(),
            max_file: 10 * 1024 * 1024,
            quota: 100 * 1024 * 1024,
            broken: HashSet::new(),
            leaked: HashSet::new(),
            no_deletion: false,
        }));
        let stop = Arc::new(AtomicBool::new(false));
        let handle = {
            let (inner, stop) = (inner.clone(), stop.clone());
            std::thread::spawn(move || {
                while !stop.load(Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            let inner = inner.clone();
                            // Not joined: a client that stops reading a big reply while
                            // its runtime is blocked must not be able to hang the test.
                            std::thread::spawn(move || serve(stream, &inner));
                        }
                        Err(_) => std::thread::sleep(Duration::from_millis(2)),
                    }
                }
            })
        };
        Self {
            url,
            inner,
            stop,
            handle: Some(handle),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Creates the account, as registering would.
    pub fn create_account(&self, account: Account) {
        self.lock().account = Some(account);
    }

    /// What the server holds for the account now.
    pub fn account(&self) -> Option<Account> {
        self.lock().account.clone()
    }

    /// A refresh token a device can sign in with, as login would have handed it.
    pub fn refresh_token(&self) -> String {
        let mut inner = self.lock();
        issue_refresh_token(&mut inner)
    }

    pub fn set_limits(&self, max_file: usize, quota: usize) {
        let mut inner = self.lock();
        inner.max_file = max_file;
        inner.quota = quota;
    }

    /// The version the server holds of an item.
    pub fn item_version(&self, id: &str) -> Option<i64> {
        self.lock().items.get(id).map(|item| item.version)
    }

    /// Whether the server was told that an item is deleted.
    pub fn item_deleted(&self, id: &str) -> bool {
        self.lock().items.get(id).is_some_and(|item| item.deleted)
    }

    pub fn blob(&self, id: &str) -> Option<Vec<u8>> {
        self.lock().blobs.get(id).cloned()
    }

    pub fn ids(&self) -> Vec<String> {
        self.lock().blobs.keys().cloned().collect()
    }

    /// Puts a blob there without a request, as another device would have.
    pub fn seed(&self, id: &str, bytes: Vec<u8>) {
        self.lock().blobs.insert(id.to_string(), bytes);
    }

    /// Puts a password's hash in the leak service's list.
    pub fn leak(&self, hash: &str) {
        self.lock().leaked.insert(hash.to_string());
    }

    /// Every request for this id fails with a 500.
    pub fn break_id(&self, id: &str) {
        self.lock().broken.insert(id.to_string());
    }

    /// Answers like a server from before accounts could be deleted.
    pub fn without_deletion(&self) {
        self.lock().no_deletion = true;
    }

    pub fn requests(&self) -> Vec<Recorded> {
        self.lock().requests.clone()
    }

    pub fn requests_for(&self, method: &str) -> Vec<Recorded> {
        self.requests()
            .into_iter()
            .filter(|request| request.method == method)
            .collect()
    }
}

impl Drop for FakeServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

fn serve(mut stream: TcpStream, inner: &Mutex<Inner>) {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    let header_end = loop {
        if let Some(position) = find(&buffer, b"\r\n\r\n") {
            break position + 4;
        }
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => return,
            Ok(read) => buffer.extend_from_slice(&chunk[..read]),
        }
    };

    let head = String::from_utf8_lossy(&buffer[..header_end]).to_string();
    let mut lines = head.split("\r\n");
    let mut request_line = lines.next().unwrap_or_default().split(' ');
    let method = request_line.next().unwrap_or_default().to_string();
    let path = request_line.next().unwrap_or_default().to_string();
    let headers: Vec<(String, String)> = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(key, value)| (key.trim().to_string(), value.trim().to_string()))
        .collect();
    let length: usize = headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, value)| value.parse().ok())
        .unwrap_or(0);
    while buffer.len() < header_end + length {
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => return,
            Ok(read) => buffer.extend_from_slice(&chunk[..read]),
        }
    }
    let body = buffer[header_end..header_end + length].to_vec();

    let recorded = Recorded {
        method: method.clone(),
        path: path.clone(),
        headers,
        body_len: body.len(),
    };
    let mut state = inner
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let reply = route(&mut state, &recorded, body);
    state.requests.push(recorded);
    drop(state);

    let (status, reason, content_type, payload) = reply;
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        payload.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(&payload);
    let _ = stream.flush();
}

type Reply = (u16, &'static str, &'static str, Vec<u8>);

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let Ok(value) = u8::from_str_radix(&text[index + 1..index + 3], 16) {
                out.push(value);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn item_json(id: &str, item: &StoredItem) -> serde_json::Value {
    serde_json::json!({
        "id": id,
        "item_type": item.item_type,
        "ciphertext": item.ciphertext,
        "nonce": item.nonce,
        "version": item.version,
        "deleted": item.deleted,
        "updated_at": item.updated_at,
    })
}

const EPOCH: &str = "2026-01-01T00:00:00.000000Z";

fn items_route(
    state: &mut Inner,
    request: &Recorded,
    rest: &str,
    query: &str,
    body: &[u8],
) -> Reply {
    if rest.is_empty() && request.method == "GET" {
        let since = query
            .split('&')
            .find_map(|pair| pair.strip_prefix("since="))
            .map(percent_decode)
            .unwrap_or_default();
        let newer: Vec<(&String, &StoredItem)> = state
            .items
            .iter()
            .filter(|(_, item)| item.updated_at > since)
            .collect();
        let mut sorted = newer;
        sorted.sort_by(|a, b| a.1.updated_at.cmp(&b.1.updated_at));
        let cursor = sorted
            .last()
            .map(|(_, item)| item.updated_at.clone())
            .or_else(|| (!since.is_empty()).then(|| since.clone()))
            .unwrap_or_else(|| EPOCH.to_string());
        return json(
            200,
            "OK",
            serde_json::json!({
                "items": sorted.iter().map(|(id, item)| item_json(id, item)).collect::<Vec<_>>(),
                "cursor": cursor,
            }),
        );
    }

    let id = rest.trim_start_matches('/').to_string();
    if request.method != "PUT" || id.is_empty() {
        return detail(405, "Method Not Allowed", "method not allowed");
    }
    let value: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
    let base = value["base_version"].as_i64().unwrap_or(0);
    let current_version = state.items.get(&id).map_or(0, |item| item.version);
    if base != current_version {
        let current = state
            .items
            .get(&id)
            .map(|item| item_json(&id, item))
            .unwrap_or(serde_json::Value::Null);
        return json(
            409,
            "Conflict",
            serde_json::json!({ "detail": { "reason": "version_conflict", "current": current } }),
        );
    }
    state.clock += 1;
    let item = StoredItem {
        item_type: value["item_type"].as_str().unwrap_or_default().to_string(),
        ciphertext: value["ciphertext"].as_str().unwrap_or_default().to_string(),
        nonce: value["nonce"].as_str().unwrap_or_default().to_string(),
        version: current_version + 1,
        deleted: value["deleted"].as_bool().unwrap_or(false),
        updated_at: format!("2026-01-01T00:00:00.{:06}Z", state.clock),
    };
    let reply = json(200, "OK", item_json(&id, &item));
    state.items.insert(id, item);
    reply
}

fn json(status: u16, reason: &'static str, value: serde_json::Value) -> Reply {
    (
        status,
        reason,
        "application/json",
        value.to_string().into_bytes(),
    )
}

fn detail(status: u16, reason: &'static str, text: &str) -> Reply {
    json(status, reason, serde_json::json!({ "detail": text }))
}

fn issue_refresh_token(state: &mut Inner) -> String {
    state.next_token += 1;
    let token = format!("refresh-token-{:016}", state.next_token);
    state.refresh_tokens.insert(token.clone());
    token
}

fn signed_in(request: &Recorded) -> bool {
    request
        .header("authorization")
        .and_then(|value| value.strip_prefix("Bearer "))
        .is_some_and(|token| token.split('.').next() == Some(TOKEN))
}

/// The answer for an unknown email, an account with no recovery key and a wrong key alike.
fn recovery_refused() -> Reply {
    detail(401, "Unauthorized", "invalid recovery key")
}

fn recovery_matches(account: &Account, email: &str, recovery_auth_key: &str) -> bool {
    account.email == email && account.recovery_auth_key.as_deref() == Some(recovery_auth_key)
}

fn auth_route(state: &mut Inner, request: &Recorded, rest: &str, body: &[u8]) -> Reply {
    let value: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
    let text = |name: &str| value[name].as_str().unwrap_or_default().to_string();
    let wrong = || detail(401, "Unauthorized", "invalid credentials");

    match (request.method.as_str(), rest) {
        ("POST", "prelogin") => {
            let params = state
                .account
                .as_ref()
                .filter(|account| account.email == text("email"))
                .map(|account| account.kdf_params.clone());
            json(200, "OK", serde_json::json!({ "kdf_params": params }))
        }
        ("POST", "login") => {
            let Some(account) = state.account.clone() else {
                return wrong();
            };
            if account.email != text("email") || account.auth_key != text("auth_key") {
                return wrong();
            }
            let refresh = issue_refresh_token(state);
            json(
                200,
                "OK",
                serde_json::json!({
                    "access_token": TOKEN,
                    "refresh_token": refresh,
                    "device_id": format!("device-{}", state.next_token),
                    "kdf_params": account.kdf_params,
                    "wrapped_vault_key": account.wrapped_vault_key,
                    "wrapped_nonce": account.wrapped_nonce,
                }),
            )
        }
        ("POST", "refresh") => {
            if !state.refresh_tokens.remove(&text("refresh_token")) {
                return detail(401, "Unauthorized", "invalid refresh token");
            }
            let refresh = issue_refresh_token(state);
            json(
                200,
                "OK",
                serde_json::json!({
                    "access_token": TOKEN,
                    "refresh_token": refresh,
                    "device_id": "device-1",
                }),
            )
        }
        ("POST", "password") => {
            if !signed_in(request) {
                return detail(401, "Unauthorized", "invalid token");
            }
            let Some(account) = state.account.as_mut() else {
                return wrong();
            };
            if account.auth_key != text("current_auth_key") {
                return wrong();
            }
            account.auth_key = text("auth_key");
            account.kdf_params = value["kdf_params"].clone();
            account.wrapped_vault_key = text("wrapped_vault_key");
            account.wrapped_nonce = text("wrapped_nonce");
            (204, "No Content", "application/json", Vec::new())
        }
        ("POST", "delete") if !state.no_deletion => {
            if !signed_in(request) {
                return detail(401, "Unauthorized", "invalid token");
            }
            match &state.account {
                Some(account) if account.auth_key == text("current_auth_key") => {}
                _ => return wrong(),
            }
            state.account = None;
            state.refresh_tokens.clear();
            state.items.clear();
            state.blobs.clear();
            (204, "No Content", "application/json", Vec::new())
        }
        ("POST", "recover/start") => {
            let Some(account) = state.account.as_ref() else {
                return recovery_refused();
            };
            if !recovery_matches(account, &text("email"), &text("recovery_auth_key")) {
                return recovery_refused();
            }
            json(
                200,
                "OK",
                serde_json::json!({
                    "recovery_wrapped_vault_key": account.recovery_wrapped_vault_key,
                    "recovery_wrapped_nonce": account.recovery_wrapped_nonce,
                }),
            )
        }
        ("POST", "recover/complete") => {
            let Some(account) = state.account.as_mut() else {
                return recovery_refused();
            };
            if !recovery_matches(account, &text("email"), &text("recovery_auth_key")) {
                return recovery_refused();
            }
            account.auth_key = text("auth_key");
            account.kdf_params = value["kdf_params"].clone();
            account.wrapped_vault_key = text("wrapped_vault_key");
            account.wrapped_nonce = text("wrapped_nonce");
            // Using the key up replaces it: the old kit stops working at once.
            account.recovery_auth_key = Some(text("new_recovery_auth_key"));
            account.recovery_wrapped_vault_key = text("new_recovery_wrapped_vault_key");
            account.recovery_wrapped_nonce = text("new_recovery_wrapped_nonce");
            account.recovery_created_at = Some(RECOVERY_CREATED_AT.to_string());
            let account = account.clone();
            // Every device is signed out, and this one gets a new sign-in.
            state.refresh_tokens.clear();
            let refresh = issue_refresh_token(state);
            json(
                200,
                "OK",
                serde_json::json!({
                    "access_token": TOKEN,
                    "refresh_token": refresh,
                    "device_id": format!("device-{}", state.next_token),
                    "kdf_params": account.kdf_params,
                    "wrapped_vault_key": account.wrapped_vault_key,
                    "wrapped_nonce": account.wrapped_nonce,
                }),
            )
        }
        ("GET", "recovery") => {
            if !signed_in(request) {
                return detail(401, "Unauthorized", "invalid token");
            }
            let Some(account) = state.account.as_ref() else {
                return wrong();
            };
            json(
                200,
                "OK",
                serde_json::json!({
                    "configured": account.recovery_auth_key.is_some(),
                    "created_at": account.recovery_created_at,
                }),
            )
        }
        ("PUT", "recovery") => {
            if !signed_in(request) {
                return detail(401, "Unauthorized", "invalid token");
            }
            let Some(account) = state.account.as_mut() else {
                return wrong();
            };
            if account.auth_key != text("current_auth_key") {
                return wrong();
            }
            account.recovery_auth_key = Some(text("recovery_auth_key"));
            account.recovery_wrapped_vault_key = text("recovery_wrapped_vault_key");
            account.recovery_wrapped_nonce = text("recovery_wrapped_nonce");
            account.recovery_created_at = Some(RECOVERY_CREATED_AT.to_string());
            (204, "No Content", "application/json", Vec::new())
        }
        _ => detail(404, "Not Found", "not found"),
    }
}

/// Not the sync server but the leak service: the rest of every leaked hash that starts with
/// `prefix`, among padding that counts zero.
fn range_route(state: &Inner, prefix: &str) -> Reply {
    if state.broken.contains(prefix) {
        return detail(500, "Internal Server Error", "broken");
    }
    let mut lines = vec![format!("{}:0", "0".repeat(35))];
    let leaked = state.leaked.iter();
    lines.extend(leaked.filter_map(|hash| Some(format!("{}:7", hash.strip_prefix(prefix)?))));
    (200, "OK", "text/plain", lines.join("\r\n").into_bytes())
}

fn route(state: &mut Inner, request: &Recorded, body: Vec<u8>) -> Reply {
    let (path, query) = request
        .path
        .split_once('?')
        .unwrap_or((request.path.as_str(), ""));
    if let Some(rest) = path.strip_prefix("/api/v1/auth/") {
        return auth_route(state, request, rest, &body);
    }
    if let Some(prefix) = path.strip_prefix("/range/") {
        return range_route(state, prefix);
    }
    if !signed_in(request) {
        return detail(401, "Unauthorized", "invalid token");
    }
    if let Some(rest) = path.strip_prefix("/api/v1/items") {
        return items_route(state, request, rest, query, &body);
    }
    let Some(rest) = path.strip_prefix("/api/v1/attachments") else {
        return detail(404, "Not Found", "not found");
    };

    if rest.is_empty() {
        let used: usize = state.blobs.values().map(Vec::len).sum();
        return json(
            200,
            "OK",
            serde_json::json!({
                "items": state.blobs.iter().map(|(id, blob)| serde_json::json!({
                    "id": id, "size": blob.len(), "created_at": "2026-01-01T00:00:00Z"
                })).collect::<Vec<_>>(),
                "used_bytes": used,
                "quota_bytes": state.quota,
            }),
        );
    }
    let id = rest.trim_start_matches('/').to_string();
    if state.broken.contains(&id) {
        return detail(500, "Internal Server Error", "broken");
    }

    match request.method.as_str() {
        "PUT" => {
            if request.header("content-type") != Some("application/octet-stream") {
                return detail(
                    415,
                    "Unsupported Media Type",
                    "expected application/octet-stream",
                );
            }
            if state.blobs.contains_key(&id) {
                return detail(409, "Conflict", "attachment_exists");
            }
            if body.len() > state.max_file + ATTACHMENT_OVERHEAD {
                return detail(413, "Payload Too Large", "attachment_too_large");
            }
            if body.len() < ATTACHMENT_OVERHEAD {
                return detail(400, "Bad Request", "invalid attachment");
            }
            let used: usize = state.blobs.values().map(Vec::len).sum();
            if used + body.len() > state.quota {
                return detail(413, "Payload Too Large", "quota_exceeded");
            }
            let size = body.len();
            state.blobs.insert(id.clone(), body);
            json(
                201,
                "Created",
                serde_json::json!({ "id": id, "size": size, "created_at": "2026-01-01T00:00:00Z" }),
            )
        }
        "GET" => match state.blobs.get(&id) {
            Some(blob) => (200, "OK", "application/octet-stream", blob.clone()),
            None => detail(404, "Not Found", "not found"),
        },
        "DELETE" => {
            state.blobs.remove(&id);
            (204, "No Content", "application/octet-stream", Vec::new())
        }
        _ => detail(405, "Method Not Allowed", "method not allowed"),
    }
}
