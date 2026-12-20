use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use base64::Engine;
use russh::client::{Config, Handle};
use russh::{ChannelMsg, Disconnect};
use serde::Serialize;
use ssh_key::PublicKey;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, oneshot};
use zeroize::Zeroizing;

use crate::error::{AppError, Result};
use crate::logging;
use crate::ssh::fingerprint::{decide, fingerprint_of, HostKeyDecision};
use crate::ssh::keys;
use crate::state::AppState;
use crate::vault::SshHostKey;

pub const TERMINAL_TYPE: &str = "xterm-256color";
pub const DEFAULT_COLS: u32 = 80;
pub const DEFAULT_ROWS: u32 = 24;

const HOST_KEY_TIMEOUT: Duration = Duration::from_secs(120);

/// An open session is checked soon after the shell starts, then every few seconds. A server that
/// stays silent for `LATENCY_TIMEOUT` is skipped for that round.
const LATENCY_FIRST_CHECK: Duration = Duration::from_millis(1500);
const LATENCY_EVERY: Duration = Duration::from_secs(5);
const LATENCY_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug)]
pub enum SessionInput {
    Write(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    Disconnect,
}

pub enum AuthMaterial {
    Key {
        private_key: Zeroizing<String>,
        passphrase: Zeroizing<String>,
    },
    Password {
        password: Zeroizing<String>,
    },
}

pub struct SessionParams {
    pub host_item_id: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub known_keys: Vec<SshHostKey>,
    pub auth: AuthMaterial,
    pub cols: u32,
    pub rows: u32,
}

pub struct HostKeyAnswer {
    pub host_item_id: String,
    pub key_type: String,
    pub fingerprint: String,
}

#[derive(Clone, Serialize)]
struct SshOutputPayload {
    session_id: String,
    data: String,
}

#[derive(Clone, Serialize)]
struct SshConnectedPayload {
    session_id: String,
}

#[derive(Clone, Serialize)]
struct SshClosedPayload {
    session_id: String,
    reason: String,
}

#[derive(Clone, Serialize)]
struct SshLatencyPayload {
    session_id: String,
    millis: u32,
}

#[derive(Clone, Serialize)]
struct SshHostKeyPrompt {
    session_id: String,
    host: String,
    port: u16,
    key_type: String,
    fingerprint: String,
}

struct PendingHostKey {
    answer: oneshot::Sender<bool>,
    host_item_id: String,
    key_type: String,
    fingerprint: String,
}

#[derive(Default)]
pub struct SshService {
    sessions: Mutex<HashMap<String, mpsc::UnboundedSender<SessionInput>>>,
    pending_keys: Mutex<HashMap<String, PendingHostKey>>,
}

impl SshService {
    fn sessions(&self) -> MutexGuard<'_, HashMap<String, mpsc::UnboundedSender<SessionInput>>> {
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn pending_keys(&self) -> MutexGuard<'_, HashMap<String, PendingHostKey>> {
        self.pending_keys
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn register_session(&self, id: String, input: mpsc::UnboundedSender<SessionInput>) {
        self.sessions().insert(id, input);
    }

    pub fn remove_session(&self, id: &str) {
        self.sessions().remove(id);
    }

    pub fn send_input(&self, id: &str, input: SessionInput) -> Result<()> {
        let sessions = self.sessions();
        let sender = sessions.get(id).ok_or(AppError::Ssh)?;
        sender.send(input).map_err(|_| AppError::Ssh)
    }

    pub fn disconnect_all(&self) {
        for (_, sender) in self.sessions().drain() {
            let _ = sender.send(SessionInput::Disconnect);
        }
        self.pending_keys().clear();
    }

    fn register_pending(&self, id: String, pending: PendingHostKey) {
        self.pending_keys().insert(id, pending);
    }

    fn take_pending(&self, id: &str) -> Option<PendingHostKey> {
        self.pending_keys().remove(id)
    }

    pub fn answer_host_key(&self, id: &str, accept: bool) -> Result<HostKeyAnswer> {
        let PendingHostKey {
            answer,
            host_item_id,
            key_type,
            fingerprint,
        } = self.take_pending(id).ok_or(AppError::ItemNotFound)?;
        let _ = answer.send(accept);
        Ok(HostKeyAnswer {
            host_item_id,
            key_type,
            fingerprint,
        })
    }
}

struct ClientHandler {
    app: AppHandle,
    session_id: String,
    host: String,
    port: u16,
    host_item_id: String,
    known_keys: Vec<SshHostKey>,
}

impl russh::client::Handler for ClientHandler {
    type Error = AppError;

    async fn check_server_key(
        &mut self,
        server_public_key: &russh::keys::PublicKeyOrCertificate,
    ) -> std::result::Result<bool, Self::Error> {
        let public_key = match server_public_key {
            russh::keys::PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            russh::keys::PublicKeyOrCertificate::Certificate(certificate) => {
                PublicKey::from(certificate.public_key().clone())
            }
        };
        let key_type = keys::key_type_name(&public_key);
        let fingerprint = fingerprint_of(&public_key);

        match decide(&self.known_keys, &key_type, &fingerprint) {
            HostKeyDecision::Trusted => Ok(true),
            HostKeyDecision::Mismatch => {
                logging::event("ssh-hostkey-mismatch");
                let _ = self.app.emit(
                    "ssh-hostkey-mismatch",
                    SshHostKeyPrompt {
                        session_id: self.session_id.clone(),
                        host: self.host.clone(),
                        port: self.port,
                        key_type,
                        fingerprint,
                    },
                );
                Ok(false)
            }
            HostKeyDecision::Unknown => {
                let (answer, receiver) = oneshot::channel();
                self.app.state::<AppState>().ssh().register_pending(
                    self.session_id.clone(),
                    PendingHostKey {
                        answer,
                        host_item_id: self.host_item_id.clone(),
                        key_type: key_type.clone(),
                        fingerprint: fingerprint.clone(),
                    },
                );
                logging::event("ssh-hostkey-unknown");
                let _ = self.app.emit(
                    "ssh-hostkey-unknown",
                    SshHostKeyPrompt {
                        session_id: self.session_id.clone(),
                        host: self.host.clone(),
                        port: self.port,
                        key_type,
                        fingerprint,
                    },
                );
                match tokio::time::timeout(HOST_KEY_TIMEOUT, receiver).await {
                    Ok(Ok(true)) => Ok(true),
                    _ => {
                        self.app
                            .state::<AppState>()
                            .ssh()
                            .take_pending(&self.session_id);
                        Ok(false)
                    }
                }
            }
        }
    }
}

/// A round trip in whole milliseconds, never less than 1 so a fast link does not read "0ms".
fn whole_millis(elapsed: Duration) -> u32 {
    (elapsed.as_secs_f64() * 1000.0)
        .round()
        .clamp(1.0, f64::from(u32::MAX)) as u32
}

/// How long the server takes to answer one SSH keepalive, or `None` if it stays silent for
/// `LATENCY_TIMEOUT` or the connection is gone.
async fn measure_latency<H: russh::client::Handler>(handle: &Handle<H>) -> Option<u32> {
    let started = Instant::now();
    match tokio::time::timeout(LATENCY_TIMEOUT, handle.send_ping()).await {
        Ok(Ok(())) => Some(whole_millis(started.elapsed())),
        _ => None,
    }
}

/// Tells the UI the round trip to the server every few seconds while a session is open. It
/// stops when dropped, so no exit from the session can leave it running.
struct LatencyReporter(tauri::async_runtime::JoinHandle<()>);

impl LatencyReporter {
    fn start(app: AppHandle, session_id: String, handle: Arc<Handle<ClientHandler>>) -> Self {
        Self(tauri::async_runtime::spawn(async move {
            tokio::time::sleep(LATENCY_FIRST_CHECK).await;
            loop {
                if let Some(millis) = measure_latency(&*handle).await {
                    let _ = app.emit(
                        "ssh-latency",
                        SshLatencyPayload {
                            session_id: session_id.clone(),
                            millis,
                        },
                    );
                }
                tokio::time::sleep(LATENCY_EVERY).await;
            }
        }))
    }
}

impl Drop for LatencyReporter {
    fn drop(&mut self) {
        self.0.abort();
    }
}

pub fn spawn_session(
    app: AppHandle,
    session_id: String,
    params: SessionParams,
    input: mpsc::UnboundedReceiver<SessionInput>,
) {
    tauri::async_runtime::spawn(async move {
        let reason = match run_session(&app, &session_id, params, input).await {
            Ok(reason) => reason.to_string(),
            Err(AppError::SshAuth) => "authentication failed".to_string(),
            Err(AppError::Ssh) => "connection error".to_string(),
            Err(_) => "connection failed".to_string(),
        };
        if let Some(state) = app.try_state::<AppState>() {
            state.ssh().remove_session(&session_id);
            state.ssh().take_pending(&session_id);
        }
        logging::event("ssh-closed");
        let _ = app.emit("ssh-closed", SshClosedPayload { session_id, reason });
    });
}

async fn run_session(
    app: &AppHandle,
    session_id: &str,
    params: SessionParams,
    mut input: mpsc::UnboundedReceiver<SessionInput>,
) -> Result<&'static str> {
    let SessionParams {
        host_item_id,
        hostname,
        port,
        username,
        known_keys,
        auth,
        cols,
        rows,
    } = params;

    let handler = ClientHandler {
        app: app.clone(),
        session_id: session_id.to_string(),
        host: format!("{hostname}:{port}"),
        port,
        host_item_id,
        known_keys,
    };
    let config = Arc::new(Config::default());
    let mut handle: Handle<ClientHandler> =
        russh::client::connect(config, (hostname.as_str(), port), handler).await?;

    let authenticated = match &auth {
        AuthMaterial::Key {
            private_key,
            passphrase,
        } => {
            let parsed = keys::parse_for_auth(private_key, passphrase)?;
            handle
                .authenticate_publickey(username.clone(), keys::to_auth_key(&parsed))
                .await?
                .success()
        }
        AuthMaterial::Password { password } => handle
            .authenticate_password(username.clone(), password.to_string())
            .await?
            .success(),
    };
    drop(auth);

    if !authenticated {
        let _ = handle
            .disconnect(Disconnect::AuthCancelledByUser, "", "")
            .await;
        return Err(AppError::SshAuth);
    }

    // Shared with the task that checks the round trip; the connection closes when both let go.
    let handle = Arc::new(handle);
    let mut channel = handle.channel_open_session().await?;
    channel
        .request_pty(true, TERMINAL_TYPE, cols, rows, 0, 0, &[])
        .await?;
    channel.request_shell(true).await?;
    let _ = app.emit(
        "ssh-connected",
        SshConnectedPayload {
            session_id: session_id.to_string(),
        },
    );
    let _latency = LatencyReporter::start(app.clone(), session_id.to_string(), Arc::clone(&handle));

    loop {
        tokio::select! {
            message = channel.wait() => {
                match message {
                    Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                        let encoded = base64::engine::general_purpose::STANDARD.encode(&data[..]);
                        let _ = app.emit(
                            "ssh-output",
                            SshOutputPayload {
                                session_id: session_id.to_string(),
                                data: encoded,
                            },
                        );
                    }
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                    _ => {}
                }
            }
            next = input.recv() => {
                match next {
                    Some(SessionInput::Write(bytes)) => {
                        channel.data_bytes(bytes).await?;
                    }
                    Some(SessionInput::Resize { cols, rows }) => {
                        channel.window_change(cols, rows, 0, 0).await?;
                    }
                    Some(SessionInput::Disconnect) | None => {
                        let _ = channel.eof().await;
                        break;
                    }
                }
            }
        }
    }

    let _ = handle.disconnect(Disconnect::ByApplication, "", "").await;
    Ok("disconnected")
}

#[cfg(test)]
mod tests {
    use std::net::SocketAddr;

    use russh::server::{Auth, Handler as ServerHandler, Msg, Server, Session as ServerSession};
    use russh::{Channel, ChannelId, Pty};
    use tokio::net::TcpListener;

    use super::*;
    use crate::ssh::fingerprint::fingerprint_of;
    use crate::ssh::keys::{self, GeneratedKey, KEY_TYPE_ED25519};

    struct LoopServer {
        authorized: PublicKey,
        resizes: Arc<Mutex<Vec<(u32, u32)>>>,
    }

    struct LoopHandler {
        authorized: PublicKey,
        resizes: Arc<Mutex<Vec<(u32, u32)>>>,
    }

    impl Server for LoopServer {
        type Handler = LoopHandler;

        fn new_client(&mut self, _peer: Option<SocketAddr>) -> LoopHandler {
            LoopHandler {
                authorized: self.authorized.clone(),
                resizes: self.resizes.clone(),
            }
        }
    }

    impl ServerHandler for LoopHandler {
        type Error = russh::Error;

        async fn auth_none(&mut self, _user: &str) -> std::result::Result<Auth, Self::Error> {
            Ok(Auth::reject())
        }

        async fn auth_publickey(
            &mut self,
            _user: &str,
            public_key: &PublicKey,
        ) -> std::result::Result<Auth, Self::Error> {
            Ok(if public_key == &self.authorized {
                Auth::Accept
            } else {
                Auth::reject()
            })
        }

        async fn channel_open_session(
            &mut self,
            _channel: Channel<Msg>,
            reply: russh::server::ChannelOpenHandle,
            _session: &mut ServerSession,
        ) -> std::result::Result<(), Self::Error> {
            reply.accept().await;
            Ok(())
        }

        async fn pty_request(
            &mut self,
            channel: ChannelId,
            _term: &str,
            _col_width: u32,
            _row_height: u32,
            _pix_width: u32,
            _pix_height: u32,
            _modes: &[(Pty, u32)],
            session: &mut ServerSession,
        ) -> std::result::Result<(), Self::Error> {
            let _ = session.channel_success(channel);
            Ok(())
        }

        async fn shell_request(
            &mut self,
            channel: ChannelId,
            session: &mut ServerSession,
        ) -> std::result::Result<(), Self::Error> {
            let _ = session.channel_success(channel);
            Ok(())
        }

        async fn data(
            &mut self,
            channel: ChannelId,
            data: &[u8],
            session: &mut ServerSession,
        ) -> std::result::Result<(), Self::Error> {
            let _ = session.data(channel, data.to_vec());
            Ok(())
        }

        async fn window_change_request(
            &mut self,
            _channel: ChannelId,
            col_width: u32,
            row_height: u32,
            _pix_width: u32,
            _pix_height: u32,
            _session: &mut ServerSession,
        ) -> std::result::Result<(), Self::Error> {
            self.resizes.lock().unwrap().push((col_width, row_height));
            Ok(())
        }
    }

    struct TrustClient {
        expected: Option<String>,
        seen: Arc<Mutex<Option<String>>>,
    }

    impl russh::client::Handler for TrustClient {
        type Error = russh::Error;

        async fn check_server_key(
            &mut self,
            server_key: &russh::keys::PublicKeyOrCertificate,
        ) -> std::result::Result<bool, Self::Error> {
            let public_key = match server_key {
                russh::keys::PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
                russh::keys::PublicKeyOrCertificate::Certificate(certificate) => {
                    PublicKey::from(certificate.public_key().clone())
                }
            };
            let fingerprint = fingerprint_of(&public_key);
            *self.seen.lock().unwrap() = Some(fingerprint.clone());
            Ok(self
                .expected
                .as_deref()
                .is_none_or(|expected| expected == fingerprint))
        }
    }

    async fn start_server() -> (
        SocketAddr,
        GeneratedKey,
        String,
        Arc<Mutex<Vec<(u32, u32)>>>,
    ) {
        let client = keys::generate(KEY_TYPE_ED25519).unwrap();
        let authorized = PublicKey::from_openssh(&client.public_key).unwrap();

        let host = keys::generate(KEY_TYPE_ED25519).unwrap();
        let host_private = keys::parse_for_auth(&host.private_key, "").unwrap();
        let host_public = PublicKey::from_openssh(&host.public_key).unwrap();
        let host_fingerprint = fingerprint_of(&host_public);

        let resizes = Arc::new(Mutex::new(Vec::new()));
        let mut server = LoopServer {
            authorized,
            resizes: resizes.clone(),
        };

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let config = Arc::new(russh::server::Config {
            keys: vec![host_private],
            ..Default::default()
        });
        tokio::spawn(async move {
            let _ = server.run_on_socket(config, &listener).await;
        });

        (addr, client, host_fingerprint, resizes)
    }

    #[tokio::test]
    async fn connects_authenticates_and_echoes() {
        let (addr, client, host_fingerprint, resizes) = start_server().await;
        let seen = Arc::new(Mutex::new(None));
        let handler = TrustClient {
            expected: None,
            seen: seen.clone(),
        };
        let mut handle =
            russh::client::connect(Arc::new(russh::client::Config::default()), addr, handler)
                .await
                .unwrap();

        assert_eq!(
            seen.lock().unwrap().as_deref(),
            Some(host_fingerprint.as_str())
        );

        let key = keys::parse_for_auth(&client.private_key, "").unwrap();
        let auth = handle
            .authenticate_publickey("tester".to_string(), keys::to_auth_key(&key))
            .await
            .unwrap();
        assert!(auth.success());

        let mut channel = handle.channel_open_session().await.unwrap();
        channel
            .request_pty(true, "xterm-256color", 80, 24, 0, 0, &[])
            .await
            .unwrap();
        channel.request_shell(true).await.unwrap();

        channel.data_bytes(b"hello world\n".to_vec()).await.unwrap();
        let mut received = Vec::new();
        while let Some(message) = channel.wait().await {
            match message {
                ChannelMsg::Data { data } => {
                    received.extend_from_slice(&data);
                    if received.windows(12).any(|slice| slice == b"hello world\n") {
                        break;
                    }
                }
                ChannelMsg::Close | ChannelMsg::Eof => break,
                _ => {}
            }
        }
        assert!(received.windows(12).any(|slice| slice == b"hello world\n"));

        channel.window_change(132, 43, 0, 0).await.unwrap();
        for _ in 0..100 {
            if !resizes.lock().unwrap().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(*resizes.lock().unwrap(), vec![(132, 43)]);

        handle
            .disconnect(Disconnect::ByApplication, "", "")
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn measures_how_long_the_server_takes_to_answer() {
        let (addr, client, _fingerprint, _resizes) = start_server().await;
        let handler = TrustClient {
            expected: None,
            seen: Arc::new(Mutex::new(None)),
        };
        let mut handle =
            russh::client::connect(Arc::new(russh::client::Config::default()), addr, handler)
                .await
                .unwrap();
        let key = keys::parse_for_auth(&client.private_key, "").unwrap();
        let auth = handle
            .authenticate_publickey("tester".to_string(), keys::to_auth_key(&key))
            .await
            .unwrap();
        assert!(auth.success());

        let millis = measure_latency(&handle)
            .await
            .expect("a live server answers a keepalive");
        assert!((1..LATENCY_TIMEOUT.as_millis() as u32).contains(&millis));

        // It can be asked again and again on the same connection.
        assert!(measure_latency(&handle).await.is_some());
        handle
            .disconnect(Disconnect::ByApplication, "", "")
            .await
            .unwrap();
    }

    #[test]
    fn a_round_trip_is_reported_in_whole_milliseconds_and_never_as_zero() {
        assert_eq!(whole_millis(Duration::from_micros(200)), 1);
        assert_eq!(whole_millis(Duration::ZERO), 1);
        assert_eq!(whole_millis(Duration::from_micros(14_400)), 14);
        assert_eq!(whole_millis(Duration::from_micros(14_600)), 15);
        assert_eq!(whole_millis(Duration::from_secs(3)), 3000);
    }

    #[tokio::test]
    async fn rejects_a_mismatched_host_key() {
        let (addr, _client, _fingerprint, _resizes) = start_server().await;
        let handler = TrustClient {
            expected: Some("SHA256:not-the-real-host-key".to_string()),
            seen: Arc::new(Mutex::new(None)),
        };
        let result =
            russh::client::connect(Arc::new(russh::client::Config::default()), addr, handler).await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn rejects_a_client_key_the_server_does_not_authorize() {
        let (addr, _client, _fingerprint, _resizes) = start_server().await;
        let unauthorized = keys::generate(KEY_TYPE_ED25519).unwrap();
        let handler = TrustClient {
            expected: None,
            seen: Arc::new(Mutex::new(None)),
        };
        let mut handle =
            russh::client::connect(Arc::new(russh::client::Config::default()), addr, handler)
                .await
                .unwrap();

        let key = keys::parse_for_auth(&unauthorized.private_key, "").unwrap();
        let auth = handle
            .authenticate_publickey("tester".to_string(), keys::to_auth_key(&key))
            .await
            .unwrap();
        assert!(!auth.success());
    }

    #[test]
    fn disconnect_all_signals_every_session() {
        let service = SshService::default();
        let (sender, mut receiver) = mpsc::unbounded_channel();
        service.register_session("session-1".to_string(), sender);

        service.disconnect_all();

        assert!(matches!(receiver.try_recv(), Ok(SessionInput::Disconnect)));
        assert!(service
            .send_input("session-1", SessionInput::Write(Vec::new()))
            .is_err());
    }

    #[test]
    fn answering_an_unknown_session_fails() {
        let service = SshService::default();
        assert!(service.answer_host_key("missing", true).is_err());
    }
}
