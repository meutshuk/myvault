//! Making the recovery key and saving the recovery kit.
//!
//! The key is made in Rust and shown once. It only becomes the account's recovery key when it
//! is activated, after the person has had the chance to save the kit, so leaving halfway
//! never replaces a working key with one nobody has. See `docs/SECURITY_MODEL.md`.

#[cfg(not(target_os = "android"))]
use std::path::Path;
use std::time::Instant;

use tauri::{AppHandle, State};
use zeroize::Zeroizing;

use crate::error::{AppError, Result};
use crate::recovery::{self, PendingRecovery, RecoveryKey};
use crate::state::AppState;
use crate::sync::{self, RecoveryStatus, SetRecoveryBody};
use crate::vault;

use super::attachments::{choose_save_target, write_target};
use super::sync::{authenticated, b64encode};

const KIT_FILE_NAME: &str = "MyVault Recovery Kit.pdf";

/// Whether the account has a recovery key, and since when. Needs the server.
#[tauri::command]
pub async fn recovery_status(state: State<'_, AppState>) -> Result<RecoveryStatus> {
    state.touch();
    status(state.inner()).await
}

pub(super) async fn status(state: &AppState) -> Result<RecoveryStatus> {
    let auth = authenticated(state).await?;
    auth.client.recovery_status(&auth.access_token).await
}

/// Checks the master password and makes a new recovery key, which waits to be saved and
/// activated. Returns it formatted, to be shown once. The account's current key, if there is
/// one, keeps working until the new one is activated.
#[tauri::command]
pub fn recovery_key_create(state: State<'_, AppState>, current_password: String) -> Result<String> {
    state.touch();
    let password = Zeroizing::new(current_password);
    Ok(create_key(state.inner(), password.as_bytes())?.to_string())
}

pub(super) fn create_key(state: &AppState, password: &[u8]) -> Result<Zeroizing<String>> {
    let conn = state.db();
    let mut session = state.vault();
    session.vault_key()?;
    // The recovery key lives on the account's server, so without an account there is nothing
    // for it to recover.
    sync::load_account(&conn)?.ok_or(AppError::InvalidInput)?;
    let current_auth_key = vault::current_auth_key(&conn, &session, password)?;

    let key = RecoveryKey::generate()?;
    let formatted = key.format();
    session.set_pending_recovery(PendingRecovery {
        key,
        current_auth_key,
        created_on: recovery::today(),
        started: Instant::now(),
        active: false,
    });
    Ok(formatted)
}

/// The kit for the pending key, ready to write to a file.
pub(super) fn build_kit(state: &AppState, now: Instant) -> Result<Zeroizing<Vec<u8>>> {
    let conn = state.db();
    let mut session = state.vault();
    session.vault_key()?;
    let account = sync::load_account(&conn)?.ok_or(AppError::InvalidInput)?;
    let pending = session.pending_recovery(now)?;
    Ok(recovery::recovery_kit_pdf(
        &account.email,
        &recovery::display_host(&account.server_url),
        &pending.key.format(),
        &pending.created_on,
    ))
}

/// Asks where to save the kit and writes the PDF there. Returns `false` if they closed the
/// dialog. The key reaches the file from Rust: the webview never handles the PDF.
#[tauri::command]
pub async fn recovery_kit_save(app: AppHandle, state: State<'_, AppState>) -> Result<bool> {
    state.touch();
    // Anything that would stop the save is reported before the dialog opens.
    let pdf = build_kit(state.inner(), Instant::now())?;

    let Some(target) = choose_save_target(&app, "Save recovery kit", KIT_FILE_NAME).await else {
        return Ok(false);
    };
    let writer = app.clone();
    tauri::async_runtime::spawn_blocking(move || write_target(&writer, target, &pdf, true))
        .await
        .map_err(|_| AppError::Internal)??;
    state.touch();
    Ok(true)
}

/// Writes the kit so that, on a system with file permissions, only its owner can read it.
#[cfg(not(target_os = "android"))]
pub(super) fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;

    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|_| AppError::File)?;
    file.write_all(bytes).map_err(|_| AppError::File)?;
    file.sync_all().map_err(|_| AppError::File)
}

/// Makes the pending key the account's recovery key, replacing any earlier one. Needs the
/// server. If it fails the key stays pending, so it can be tried again.
#[tauri::command]
pub async fn recovery_key_activate(state: State<'_, AppState>) -> Result<()> {
    state.touch();
    activate(state.inner(), Instant::now()).await
}

pub(super) async fn activate(state: &AppState, now: Instant) -> Result<()> {
    let (body, started) = {
        let mut session = state.vault();
        let vault_key = Zeroizing::new(**session.vault_key()?);
        let pending = session.pending_recovery(now)?;
        let started = pending.started;
        if pending.active {
            // The server already has it, as after a reset with the old key. All that is left
            // is for the person to have saved it.
            session.clear_pending_recovery(started);
            return Ok(());
        }
        let wrapped = pending.key.wrap_vault_key(&vault_key)?;
        let body = SetRecoveryBody {
            current_auth_key: sync::encode_auth_key(&pending.current_auth_key),
            recovery_auth_key: sync::encode_auth_key(&pending.key.auth_key()?),
            recovery_wrapped_vault_key: b64encode(&wrapped.ciphertext),
            recovery_wrapped_nonce: b64encode(&wrapped.nonce),
        };
        (body, started)
    };

    let auth = authenticated(state).await?;
    match auth.client.set_recovery(&auth.access_token, &body).await {
        // The token was minted a moment ago, so what the server refused is the master
        // password the key was made under: this device and the server disagree about it.
        Err(AppError::AuthInvalid) => return Err(AppError::InvalidPassword),
        other => other?,
    }
    state.vault().clear_pending_recovery(started);
    Ok(())
}

/// Forgets the pending key, for when the person leaves without finishing.
#[tauri::command]
pub fn recovery_key_discard(state: State<'_, AppState>) -> Result<()> {
    state.touch();
    state.vault().discard_pending_recovery();
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::commands::test_support::{new_device, sign_in, EMAIL, OLD};
    use crate::crypto::{self, Envelope, Key};
    use crate::recovery::{kit_text, PENDING_TTL};
    use crate::sync::fake_server::{Account, FakeServer, RECOVERY_CREATED_AT};

    use super::super::sync::b64decode;

    fn put_requests(server: &FakeServer) -> usize {
        server
            .requests_for("PUT")
            .iter()
            .filter(|request| request.path.ends_with("/auth/recovery"))
            .count()
    }

    fn vault_key(state: &AppState) -> Key {
        Zeroizing::new(**state.vault().vault_key().unwrap())
    }

    /// The recovery material the server holds, as an envelope the recovery key could open.
    fn held_wrap(account: &Account) -> Envelope {
        Envelope {
            nonce: b64decode(&account.recovery_wrapped_nonce).unwrap(),
            ciphertext: b64decode(&account.recovery_wrapped_vault_key).unwrap(),
        }
    }

    fn signed_in() -> (AppState, FakeServer) {
        let server = FakeServer::start();
        let device = new_device();
        sign_in(&device, &server);
        (device, server)
    }

    #[tokio::test]
    async fn a_new_key_does_nothing_to_the_account_until_it_is_activated() {
        let (device, server) = signed_in();
        let before = server.account().unwrap();

        let formatted = create_key(&device, OLD).unwrap();

        assert!(RecoveryKey::parse(&formatted).is_ok());
        assert_eq!(server.account().unwrap(), before);
        assert_eq!(put_requests(&server), 0);
        // It is waiting, though: the kit can be built from it.
        assert!(build_kit(&device, Instant::now()).is_ok());
    }

    #[tokio::test]
    async fn activating_gives_the_server_only_what_the_key_can_open() {
        let (device, server) = signed_in();
        let formatted = create_key(&device, OLD).unwrap();
        let key = RecoveryKey::parse(&formatted).unwrap();

        activate(&device, Instant::now()).await.unwrap();

        let account = server.account().unwrap();
        // The recovery key opens the wrapped Vault Key, and proves itself with its own auth key.
        assert_eq!(
            key.unwrap_vault_key(&held_wrap(&account)).unwrap()[..],
            vault_key(&device)[..]
        );
        assert_eq!(
            account.recovery_auth_key.as_deref(),
            Some(sync::encode_auth_key(&key.auth_key().unwrap()).as_str())
        );
        assert_eq!(
            account.recovery_created_at.as_deref(),
            Some(RECOVERY_CREATED_AT)
        );

        // What it holds says nothing of the key, the Vault Key or the wrap key.
        let held = [
            account.recovery_auth_key.clone().unwrap(),
            account.recovery_wrapped_vault_key.clone(),
            account.recovery_wrapped_nonce.clone(),
        ]
        .concat();
        let symbols: String = formatted.chars().filter(|c| *c != '-').collect();
        assert!(!held.contains(&symbols[3..]));
        assert!(!held.contains(&b64encode(&vault_key(&device)[..])));
        assert!(!held.contains(&b64encode(&key.wrap_key().unwrap()[..])));
        // And the master password's own material is untouched.
        assert_eq!(
            account.auth_key,
            crate::commands::test_support::account_for(&device, OLD).auth_key
        );
        assert_eq!(put_requests(&server), 1);
    }

    #[tokio::test]
    async fn the_status_follows_activation() {
        let (device, server) = signed_in();
        assert_eq!(
            status(&device).await.unwrap(),
            RecoveryStatus {
                configured: false,
                created_at: None
            }
        );

        create_key(&device, OLD).unwrap();
        assert!(!status(&device).await.unwrap().configured);

        activate(&device, Instant::now()).await.unwrap();
        assert_eq!(
            status(&device).await.unwrap(),
            RecoveryStatus {
                configured: true,
                created_at: Some(RECOVERY_CREATED_AT.into())
            }
        );
        drop(server);
    }

    #[tokio::test]
    async fn the_status_without_an_account_or_a_server_is_an_error_not_a_guess() {
        let device = new_device();
        assert!(matches!(status(&device).await, Err(AppError::InvalidInput)));

        let (device, server) = signed_in();
        drop(server);
        assert!(matches!(status(&device).await, Err(AppError::Network)));
    }

    #[test]
    fn the_wrong_password_makes_no_key() {
        let (device, _server) = signed_in();
        let result = create_key(&device, b"not the password");
        assert!(matches!(result, Err(AppError::InvalidPassword)));
        assert!(matches!(
            build_kit(&device, Instant::now()),
            Err(AppError::InvalidInput)
        ));
    }

    #[test]
    fn a_locked_vault_or_a_vault_without_an_account_makes_no_key() {
        let (device, _server) = signed_in();
        device.vault().lock();
        assert!(matches!(create_key(&device, OLD), Err(AppError::Locked)));

        // Recovery lives on the account's server; with no account there is nothing to recover.
        let alone = new_device();
        assert!(matches!(
            create_key(&alone, OLD),
            Err(AppError::InvalidInput)
        ));
        assert!(matches!(
            build_kit(&alone, Instant::now()),
            Err(AppError::InvalidInput)
        ));
    }

    #[tokio::test]
    async fn there_is_nothing_to_activate_without_a_pending_key() {
        let (device, server) = signed_in();
        assert!(matches!(
            activate(&device, Instant::now()).await,
            Err(AppError::InvalidInput)
        ));
        assert_eq!(put_requests(&server), 0);
    }

    #[tokio::test]
    async fn a_key_is_activated_once_and_then_is_no_longer_pending() {
        let (device, server) = signed_in();
        create_key(&device, OLD).unwrap();
        activate(&device, Instant::now()).await.unwrap();

        assert!(matches!(
            activate(&device, Instant::now()).await,
            Err(AppError::InvalidInput)
        ));
        assert!(matches!(
            build_kit(&device, Instant::now()),
            Err(AppError::InvalidInput)
        ));
        assert_eq!(put_requests(&server), 1);
    }

    #[tokio::test]
    async fn locking_throws_the_pending_key_away() {
        let (device, server) = signed_in();
        create_key(&device, OLD).unwrap();

        device.vault().lock();
        vault::unlock(&device.db(), &mut device.vault(), OLD).unwrap();

        assert!(matches!(
            activate(&device, Instant::now()).await,
            Err(AppError::InvalidInput)
        ));
        assert!(matches!(
            build_kit(&device, Instant::now()),
            Err(AppError::InvalidInput)
        ));
        assert_eq!(put_requests(&server), 0);
    }

    #[tokio::test]
    async fn a_key_that_waited_too_long_is_gone() {
        let (device, server) = signed_in();
        create_key(&device, OLD).unwrap();
        let later = Instant::now() + PENDING_TTL + Duration::from_secs(1);

        assert!(matches!(
            build_kit(&device, later),
            Err(AppError::InvalidInput)
        ));
        assert!(matches!(
            activate(&device, later).await,
            Err(AppError::InvalidInput)
        ));
        assert_eq!(put_requests(&server), 0);
        // Gone for good, not only hidden from that moment.
        assert!(matches!(
            activate(&device, Instant::now()).await,
            Err(AppError::InvalidInput)
        ));
    }

    #[tokio::test]
    async fn an_offline_activation_keeps_the_key_so_it_can_be_tried_again() {
        let server = FakeServer::start();
        let device = new_device();
        server.create_account(crate::commands::test_support::account_for(&device, OLD));
        let dead = {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", listener.local_addr().unwrap())
        };
        let store = |url: &str, token: &str| {
            let conn = device.db();
            let session = device.vault();
            sync::store_account(
                &conn,
                session.vault_key().unwrap(),
                url,
                EMAIL,
                "device-1",
                token,
            )
            .unwrap();
        };

        store(&dead, "refresh-token-0000000000000001");
        let formatted = create_key(&device, OLD).unwrap();
        assert!(matches!(
            activate(&device, Instant::now()).await,
            Err(AppError::Network)
        ));
        assert!(build_kit(&device, Instant::now()).is_ok());

        // Back online: the same key goes through.
        store(&server.url, &server.refresh_token());
        activate(&device, Instant::now()).await.unwrap();
        let key = RecoveryKey::parse(&formatted).unwrap();
        assert!(key
            .unwrap_vault_key(&held_wrap(&server.account().unwrap()))
            .is_ok());
    }

    #[tokio::test]
    async fn a_server_that_disagrees_about_the_password_refuses_and_changes_nothing() {
        let (device, server) = signed_in();
        create_key(&device, OLD).unwrap();
        // The password was changed somewhere this device has not heard about.
        let mut elsewhere = server.account().unwrap();
        elsewhere.auth_key = sync::encode_auth_key(&crypto::generate_key().unwrap());
        server.create_account(elsewhere.clone());

        let result = activate(&device, Instant::now()).await;

        assert!(matches!(result, Err(AppError::InvalidPassword)));
        assert_eq!(server.account().unwrap(), elsewhere);
        assert!(build_kit(&device, Instant::now()).is_ok());
    }

    #[tokio::test]
    async fn a_newer_key_replaces_an_older_one_that_was_never_activated() {
        let (device, server) = signed_in();
        let first = RecoveryKey::parse(&create_key(&device, OLD).unwrap()).unwrap();
        let second = RecoveryKey::parse(&create_key(&device, OLD).unwrap()).unwrap();
        assert_ne!(first, second);

        activate(&device, Instant::now()).await.unwrap();

        let held = held_wrap(&server.account().unwrap());
        assert!(second.unwrap_vault_key(&held).is_ok());
        assert!(first.unwrap_vault_key(&held).is_err());
    }

    #[tokio::test]
    async fn activating_a_new_key_retires_the_account_s_old_one() {
        let (device, server) = signed_in();
        let old = RecoveryKey::parse(&create_key(&device, OLD).unwrap()).unwrap();
        activate(&device, Instant::now()).await.unwrap();
        let new = RecoveryKey::parse(&create_key(&device, OLD).unwrap()).unwrap();
        // Until it is activated the old one is still the account's.
        assert!(old
            .unwrap_vault_key(&held_wrap(&server.account().unwrap()))
            .is_ok());

        activate(&device, Instant::now()).await.unwrap();

        let account = server.account().unwrap();
        assert!(new.unwrap_vault_key(&held_wrap(&account)).is_ok());
        assert!(old.unwrap_vault_key(&held_wrap(&account)).is_err());
        assert_eq!(
            account.recovery_auth_key.as_deref(),
            Some(sync::encode_auth_key(&new.auth_key().unwrap()).as_str())
        );
    }

    #[test]
    fn finishing_one_key_does_not_discard_a_newer_one() {
        let (device, _server) = signed_in();
        create_key(&device, OLD).unwrap();
        let first_started = device
            .vault()
            .pending_recovery(Instant::now())
            .unwrap()
            .started;
        std::thread::sleep(Duration::from_millis(2));
        create_key(&device, OLD).unwrap();

        device.vault().clear_pending_recovery(first_started);

        assert!(device.vault().pending_recovery(Instant::now()).is_ok());
    }

    #[tokio::test]
    async fn a_key_the_server_already_holds_only_needs_saving() {
        let (device, server) = signed_in();
        device.vault().set_pending_recovery(PendingRecovery {
            key: RecoveryKey::generate().unwrap(),
            current_auth_key: crypto::derive_auth_key(&[0; 32]).unwrap(),
            created_on: recovery::today(),
            started: Instant::now(),
            active: true,
        });
        // The kit can still be saved...
        assert!(build_kit(&device, Instant::now()).is_ok());

        // ...and finishing sends nothing, only lets it go.
        activate(&device, Instant::now()).await.unwrap();
        assert_eq!(put_requests(&server), 0);
        assert!(matches!(
            build_kit(&device, Instant::now()),
            Err(AppError::InvalidInput)
        ));
    }

    #[test]
    fn discarding_forgets_the_pending_key() {
        let (device, _server) = signed_in();
        create_key(&device, OLD).unwrap();
        device.vault().discard_pending_recovery();
        assert!(matches!(
            build_kit(&device, Instant::now()),
            Err(AppError::InvalidInput)
        ));
    }

    #[test]
    fn the_kit_names_the_account_and_holds_the_pending_key() {
        let (device, server) = signed_in();
        let formatted = create_key(&device, OLD).unwrap();

        let pdf = build_kit(&device, Instant::now()).unwrap();

        assert!(pdf.starts_with(b"%PDF-"));
        let text = kit_text(&pdf);
        let host = recovery::display_host(&server.url);
        for expected in [EMAIL, host.as_str(), &*formatted, &recovery::today()] {
            assert!(text.contains(expected), "missing {expected:?} in {text}");
        }
        // The server URL as stored, with its scheme, is not what a person should read.
        assert!(!text.contains("http://"));
    }

    #[test]
    fn the_kit_is_written_for_its_owner_alone_and_replaces_what_was_there() {
        let dir = std::env::temp_dir().join(format!("myvault-kit-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("kit.pdf");

        std::fs::write(&path, vec![b'x'; 5000]).unwrap();
        write_private(&path, b"%PDF-small").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"%PDF-small");

        let fresh = dir.join("fresh.pdf");
        write_private(&fresh, b"%PDF-new").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&fresh).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }

        // A folder that is not there is a plain file error, not a panic.
        assert!(matches!(
            write_private(&dir.join("missing").join("kit.pdf"), b"x"),
            Err(AppError::File)
        ));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
