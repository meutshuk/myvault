//! Resetting a forgotten master password with the recovery key.
//!
//! This is the last resort, and it runs with the vault locked, so it is in two steps. The
//! first checks the key with the server and opens the server's copy of the Vault Key with it,
//! and keeps the result in memory only. The second takes the new master password, wraps the
//! same Vault Key under it, and asks the server to swap everything over, which signs out every
//! device and retires the recovery key that was just used. A new key comes back from it, to be
//! saved before the vault opens. See `docs/SECURITY_MODEL.md`.

use std::time::Instant;

use tauri::{AppHandle, State};
use zeroize::Zeroizing;

use crate::crypto::{self, Envelope, KdfParams};
use crate::error::{AppError, Result};
use crate::recovery::{self, PendingRecovery, RecoveryKey, RecoverySession};
use crate::state::AppState;
use crate::sync::{self, RecoverCompleteBody, RecoverStartBody, SyncClient};
use crate::vault;

use super::sync::{b64decode, b64encode, emit_sync, guard_local_vault, run};

/// Checks the recovery key against the account. Nothing else happens until a new master
/// password is chosen, and a key that was wrong or malformed is reported the same way.
#[tauri::command]
pub async fn recovery_check(
    state: State<'_, AppState>,
    email: String,
    recovery_key: String,
) -> Result<()> {
    state.touch();
    let recovery_key = Zeroizing::new(recovery_key);
    check(
        state.inner(),
        sync::server_url(),
        &email,
        &recovery_key,
        Instant::now(),
    )
    .await
}

pub(super) async fn check(
    state: &AppState,
    server_url: &str,
    email: &str,
    recovery_key: &str,
    now: Instant,
) -> Result<()> {
    let email = email.trim();
    if email.is_empty() {
        return Err(AppError::InvalidInput);
    }
    // A key that cannot be read as one is refused the way a wrong key is, before any request.
    let key = RecoveryKey::parse(recovery_key)?;

    let client = SyncClient::new(server_url)?;
    let response = match client
        .recover_start(&RecoverStartBody {
            email: email.to_string(),
            recovery_auth_key: sync::encode_auth_key(&key.auth_key()?),
        })
        .await
    {
        Err(AppError::AuthInvalid) => return Err(AppError::InvalidRecoveryKey),
        other => other?,
    };
    let wrapped = Envelope {
        nonce: b64decode(&response.recovery_wrapped_nonce)?,
        ciphertext: b64decode(&response.recovery_wrapped_vault_key)?,
    };
    let vault_key = key.unwrap_vault_key(&wrapped)?;

    // A different vault already on this device would be stranded by the reset, so that is
    // found out now, before the person picks a password for it.
    guard_local_vault(&state.db(), &vault_key)?;

    *state.recovery_session() = Some(RecoverySession {
        email: email.to_string(),
        server_url: server_url.to_string(),
        key,
        vault_key,
        started: now,
    });
    Ok(())
}

/// Sets the new master password and opens the vault. Returns the new recovery key, formatted,
/// to be shown once: the old one no longer works, and the vault is not left until this one
/// has been saved.
#[tauri::command]
pub async fn recovery_complete(
    state: State<'_, AppState>,
    app: AppHandle,
    new_password: String,
) -> Result<String> {
    state.touch();
    let new_password = Zeroizing::new(new_password);
    let key = complete(state.inner(), new_password.as_bytes(), Instant::now()).await?;
    // On a device that has no items yet, this is what brings them in.
    if let Ok(report) = run(state.inner()).await {
        emit_sync(&app, &report);
    }
    Ok(key.to_string())
}

pub(super) async fn complete(
    state: &AppState,
    new_password: &[u8],
    now: Instant,
) -> Result<Zeroizing<String>> {
    if new_password.len() < vault::MIN_PASSWORD_LEN {
        return Err(AppError::InvalidInput);
    }
    let (email, server_url, recovery_auth_key, vault_key) = {
        let mut slot = state.recovery_session();
        if slot.as_ref().is_some_and(|held| held.is_expired(now)) {
            *slot = None;
        }
        let held = slot.as_ref().ok_or(AppError::InvalidInput)?;
        (
            held.email.clone(),
            held.server_url.clone(),
            held.key.auth_key()?,
            held.vault_key.clone(),
        )
    };
    // The vault here may have changed since the key was checked, and once the server has
    // reset the account there is no going back.
    guard_local_vault(&state.db(), &vault_key)?;

    let params = KdfParams::recommended()?;
    let master_key = crypto::derive_master_key(new_password, &params)?;
    let wrapped = crypto::wrap_vault_key(&master_key, &vault_key, params.version)?;
    let auth_key = crypto::derive_auth_key(&master_key)?;

    // Using the key up replaces it, so the next one is made now and goes in the same request:
    // there is no moment at which the account has no recovery key.
    let next_key = RecoveryKey::generate()?;
    let next_wrapped = next_key.wrap_vault_key(&vault_key)?;

    let body = RecoverCompleteBody {
        email: email.clone(),
        recovery_auth_key: sync::encode_auth_key(&recovery_auth_key),
        auth_key: sync::encode_auth_key(&auth_key),
        kdf_params: serde_json::to_value(&params)?,
        wrapped_vault_key: b64encode(&wrapped.ciphertext),
        wrapped_nonce: b64encode(&wrapped.nonce),
        new_recovery_auth_key: sync::encode_auth_key(&next_key.auth_key()?),
        new_recovery_wrapped_vault_key: b64encode(&next_wrapped.ciphertext),
        new_recovery_wrapped_nonce: b64encode(&next_wrapped.nonce),
        device_name: sync::detect_device_name(),
    };
    let client = SyncClient::new(&server_url)?;
    // Until this succeeds nothing has changed, here or on the server, and the checked key is
    // still held, so a dropped connection can simply be tried again.
    let auth = match client.recover_complete(&body).await {
        Err(AppError::AuthInvalid) => {
            *state.recovery_session() = None;
            return Err(AppError::InvalidRecoveryKey);
        }
        other => other?,
    };
    *state.recovery_session() = None;

    // The server has the new password now. If writing it here fails, signing in with the new
    // password repairs this device.
    let conn = state.db();
    let mut session = state.vault();
    vault::write_vault_material(&conn, &params, &wrapped)?;
    vault::unlock(&conn, &mut session, new_password)?;
    sync::store_account(
        &conn,
        &vault_key,
        &server_url,
        &email,
        &auth.device_id,
        &auth.refresh_token,
    )?;

    let formatted = next_key.format();
    // The server already holds this key, so activating it only has to wait for it to be saved.
    session.set_pending_recovery(PendingRecovery {
        key: next_key,
        current_auth_key: auth_key,
        created_on: recovery::today(),
        started: now,
        active: true,
    });
    Ok(formatted)
}

/// Forgets the checked key, for when the person backs out.
#[tauri::command]
pub fn recovery_cancel(state: State<'_, AppState>) -> Result<()> {
    state.touch();
    *state.recovery_session() = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::recovery::{activate, create_key};
    use crate::commands::test_support::{
        new_device, opens_with, save, second_device, sign_in, EMAIL, NEW, OLD,
    };
    use crate::recovery::RECOVERY_SESSION_TTL;
    use crate::storage;
    use crate::sync::fake_server::FakeServer;

    /// A signed-in device with an item, whose account has a recovery key, and that key as the
    /// person would have it on paper. The device is locked, as when the password is forgotten.
    async fn forgotten() -> (AppState, FakeServer, String, String) {
        let server = FakeServer::start();
        let device = new_device();
        let id = save(&device, "GitHub");
        sign_in(&device, &server);
        let key = create_key(&device, OLD).unwrap().to_string();
        activate(&device, Instant::now()).await.unwrap();
        device.vault().lock();
        (device, server, id, key)
    }

    fn complete_requests(server: &FakeServer) -> usize {
        server
            .requests_for("POST")
            .iter()
            .filter(|request| request.path.ends_with("/recover/complete"))
            .count()
    }

    async fn check_now(state: &AppState, server: &FakeServer, key: &str) -> Result<()> {
        check(state, &server.url, EMAIL, key, Instant::now()).await
    }

    #[tokio::test]
    async fn the_right_key_is_held_and_a_wrong_one_is_refused() {
        let (device, server, _, key) = forgotten().await;

        let wrong = RecoveryKey::generate().unwrap().format().to_string();
        assert!(matches!(
            check_now(&device, &server, &wrong).await,
            Err(AppError::InvalidRecoveryKey)
        ));
        assert!(device.recovery_session().is_none());

        check_now(&device, &server, &key).await.unwrap();
        assert!(device.recovery_session().is_some());
        // Checking changes nothing: the vault is still locked and still opens with the old
        // password.
        assert!(!device.vault().is_unlocked());
        assert!(opens_with(&device, OLD));
    }

    #[tokio::test]
    async fn a_key_that_is_not_a_key_is_refused_without_asking_the_server() {
        let (device, server, _, _) = forgotten().await;
        let before = server.requests().len();

        for garbage in [
            "",
            "hello",
            "MV1-0000",
            "MV1-UUUU-UUUU-UUUU-UUUU-UUUU-UUUU-UUUU-UUUU",
        ] {
            assert!(matches!(
                check_now(&device, &server, garbage).await,
                Err(AppError::InvalidRecoveryKey)
            ));
        }
        assert_eq!(server.requests().len(), before);
        assert!(device.recovery_session().is_none());
    }

    #[tokio::test]
    async fn an_unknown_email_looks_like_a_wrong_key() {
        let (device, server, _, key) = forgotten().await;
        let outcome = check(
            &device,
            &server.url,
            "stranger@example.com",
            &key,
            Instant::now(),
        )
        .await;
        assert!(matches!(outcome, Err(AppError::InvalidRecoveryKey)));
        assert!(device.recovery_session().is_none());
    }

    #[tokio::test]
    async fn the_key_may_be_typed_loosely() {
        let (device, server, _, key) = forgotten().await;
        let loose = key.replace('-', " ").to_lowercase();
        check_now(&device, &server, &loose).await.unwrap();
    }

    #[tokio::test]
    async fn resetting_on_this_device_keeps_the_items_and_replaces_the_password() {
        let (device, server, id, key) = forgotten().await;
        let held_key = {
            let conn = device.db();
            let mut session = vault::VaultSession::default();
            vault::unlock(&conn, &mut session, OLD).unwrap();
            Zeroizing::new(**session.vault_key().unwrap())
        };
        let before = server.account().unwrap();

        check_now(&device, &server, &key).await.unwrap();
        let next = complete(&device, NEW, Instant::now()).await.unwrap();

        // The vault is open, under the new password only, with the same items and key.
        assert!(device.vault().is_unlocked());
        assert!(opens_with(&device, NEW));
        assert!(!opens_with(&device, OLD));
        assert_eq!(**device.vault().vault_key().unwrap(), *held_key);
        assert_eq!(
            vault::get_item(&device.db(), &device.vault(), &id)
                .unwrap()
                .name(),
            "GitHub"
        );

        // The server holds the new password's material, and the new recovery key.
        let after = server.account().unwrap();
        assert_ne!(after.auth_key, before.auth_key);
        assert_ne!(after.recovery_auth_key, before.recovery_auth_key);
        assert_eq!(complete_requests(&server), 1);

        // The key that was used is spent, and the one that came back works.
        assert_ne!(*next, key);
        assert!(matches!(
            check_now(&device, &server, &key).await,
            Err(AppError::InvalidRecoveryKey)
        ));
        check_now(&device, &server, &next).await.unwrap();
    }

    #[tokio::test]
    async fn the_server_copy_opens_with_the_new_password_to_the_same_vault_key() {
        let (device, server, _, key) = forgotten().await;
        check_now(&device, &server, &key).await.unwrap();
        complete(&device, NEW, Instant::now()).await.unwrap();

        let account = server.account().unwrap();
        let params: KdfParams = serde_json::from_value(account.kdf_params.clone()).unwrap();
        let master = crypto::derive_master_key(NEW, &params).unwrap();
        assert_eq!(
            account.auth_key,
            sync::encode_auth_key(&crypto::derive_auth_key(&master).unwrap())
        );
        let wrapped = Envelope {
            nonce: b64decode(&account.wrapped_nonce).unwrap(),
            ciphertext: b64decode(&account.wrapped_vault_key).unwrap(),
        };
        let unwrapped = crypto::unwrap_vault_key(&master, &wrapped, params.version).unwrap();
        assert_eq!(*unwrapped, **device.vault().vault_key().unwrap());
    }

    #[tokio::test]
    async fn the_new_key_waits_to_be_saved_and_needs_no_second_request() {
        let (device, server, _, key) = forgotten().await;
        check_now(&device, &server, &key).await.unwrap();
        let next = complete(&device, NEW, Instant::now()).await.unwrap();

        // It is the pending key, already known to the server.
        {
            let mut session = device.vault();
            let pending = session.pending_recovery(Instant::now()).unwrap();
            assert!(pending.active);
            assert_eq!(*pending.key.format(), *next);
        }
        let puts = server.requests_for("PUT").len();
        activate(&device, Instant::now()).await.unwrap();
        assert_eq!(server.requests_for("PUT").len(), puts);
        assert!(device.vault().pending_recovery(Instant::now()).is_err());
    }

    #[tokio::test]
    async fn the_new_key_is_thrown_away_with_the_session_like_any_pending_key() {
        let (device, server, _, key) = forgotten().await;
        check_now(&device, &server, &key).await.unwrap();
        complete(&device, NEW, Instant::now()).await.unwrap();

        device.vault().lock();
        assert!(device.vault().pending_recovery(Instant::now()).is_err());
    }

    #[tokio::test]
    async fn the_device_signs_in_afresh_and_the_others_are_signed_out() {
        let (device, server, _, key) = forgotten().await;
        let elsewhere = server.refresh_token();

        check_now(&device, &server, &key).await.unwrap();
        complete(&device, NEW, Instant::now()).await.unwrap();

        let client = SyncClient::new(&server.url).unwrap();
        assert!(matches!(
            client.refresh(&elsewhere).await,
            Err(AppError::AuthInvalid)
        ));
        // This device holds a working sign-in for the account.
        let auth = super::super::sync::authenticated(&device).await.unwrap();
        assert!(!auth.access_token.is_empty());
    }

    #[tokio::test]
    async fn a_new_device_gets_the_vault_from_the_recovery_key_alone() {
        let (first, server, _, key) = forgotten().await;
        let held_key = {
            let conn = first.db();
            let mut session = vault::VaultSession::default();
            vault::unlock(&conn, &mut session, OLD).unwrap();
            Zeroizing::new(**session.vault_key().unwrap())
        };

        // Nothing here yet: no vault, no account.
        let conn = storage::open_in_memory().unwrap();
        let fresh = AppState::new(conn).unwrap();
        assert!(!vault::exists(&fresh.db()).unwrap());

        check_now(&fresh, &server, &key).await.unwrap();
        complete(&fresh, NEW, Instant::now()).await.unwrap();

        assert!(fresh.vault().is_unlocked());
        assert!(opens_with(&fresh, NEW));
        assert_eq!(**fresh.vault().vault_key().unwrap(), *held_key);
        let account = sync::load_account(&fresh.db()).unwrap().unwrap();
        assert_eq!(account.email, EMAIL);
        assert_eq!(account.server_url, server.url);
    }

    #[tokio::test]
    async fn a_different_vault_on_this_device_is_never_replaced() {
        let (_, server, _, key) = forgotten().await;

        // This device has items of its own, from a vault the account knows nothing about.
        let other = new_device();
        save(&other, "Somebody else's");
        other.vault().lock();
        let before = server.account().unwrap();

        let outcome = check_now(&other, &server, &key).await;
        assert!(matches!(outcome, Err(AppError::VaultMismatch)));
        assert!(other.recovery_session().is_none());
        assert_eq!(complete_requests(&server), 0);
        assert_eq!(server.account().unwrap(), before);
        assert!(opens_with(&other, OLD));
    }

    #[tokio::test]
    async fn completing_without_a_checked_key_does_nothing() {
        let (device, server, _, _) = forgotten().await;
        assert!(matches!(
            complete(&device, NEW, Instant::now()).await,
            Err(AppError::InvalidInput)
        ));
        assert_eq!(complete_requests(&server), 0);
        assert!(opens_with(&device, OLD));
    }

    #[tokio::test]
    async fn a_checked_key_runs_out() {
        let (device, server, _, key) = forgotten().await;
        let started = Instant::now();
        check(&device, &server.url, EMAIL, &key, started)
            .await
            .unwrap();

        let late = started + RECOVERY_SESSION_TTL;
        assert!(matches!(
            complete(&device, NEW, late).await,
            Err(AppError::InvalidInput)
        ));
        assert!(device.recovery_session().is_none());
        assert_eq!(complete_requests(&server), 0);
    }

    #[tokio::test]
    async fn a_weak_password_is_refused_and_the_checked_key_is_kept() {
        let (device, server, _, key) = forgotten().await;
        check_now(&device, &server, &key).await.unwrap();

        assert!(matches!(
            complete(&device, b"short", Instant::now()).await,
            Err(AppError::InvalidInput)
        ));
        assert!(device.recovery_session().is_some());
        assert_eq!(complete_requests(&server), 0);

        complete(&device, NEW, Instant::now()).await.unwrap();
    }

    #[tokio::test]
    async fn cancelling_forgets_the_key() {
        let (device, server, _, key) = forgotten().await;
        check_now(&device, &server, &key).await.unwrap();

        *device.recovery_session() = None;
        assert!(matches!(
            complete(&device, NEW, Instant::now()).await,
            Err(AppError::InvalidInput)
        ));
    }

    #[tokio::test]
    async fn a_dropped_connection_changes_nothing_and_can_be_retried() {
        let (device, server, _, key) = forgotten().await;
        check_now(&device, &server, &key).await.unwrap();
        let before = {
            let conn = device.db();
            (
                vault::read_kdf_params(&conn).unwrap(),
                vault::read_wrapped_vault_key(&conn).unwrap(),
            )
        };

        // The server goes away between the check and the reset.
        let url = server.url.clone();
        drop(server);
        assert!(matches!(
            complete(&device, NEW, Instant::now()).await,
            Err(AppError::Network)
        ));

        // This device is as it was, and the checked key is still held.
        assert!(opens_with(&device, OLD));
        assert!(!opens_with(&device, NEW));
        let conn = device.db();
        assert_eq!(vault::read_kdf_params(&conn).unwrap(), before.0);
        assert_eq!(
            vault::read_wrapped_vault_key(&conn).unwrap().nonce,
            before.1.nonce
        );
        drop(conn);
        assert!(device.recovery_session().is_some());
        assert_eq!(device.recovery_session().as_ref().unwrap().server_url, url);
    }

    #[tokio::test]
    async fn a_key_the_server_turns_down_at_the_last_step_is_dropped() {
        let (device, server, _, key) = forgotten().await;
        check_now(&device, &server, &key).await.unwrap();

        // Someone else used the key between the two steps.
        let other = second_device(&device);
        other.vault().lock();
        check_now(&other, &server, &key).await.unwrap();
        complete(&other, NEW, Instant::now()).await.unwrap();

        assert!(matches!(
            complete(&device, b"another passphrase", Instant::now()).await,
            Err(AppError::InvalidRecoveryKey)
        ));
        assert!(device.recovery_session().is_none());
        assert!(opens_with(&device, OLD));
    }

    #[tokio::test]
    async fn a_device_that_missed_the_reset_signs_in_with_the_new_password() {
        let (device, server, _, key) = forgotten().await;
        // Another device of the same account, still holding the wrap under the old password.
        let other = second_device(&device);
        other.vault().lock();

        check_now(&device, &server, &key).await.unwrap();
        complete(&device, NEW, Instant::now()).await.unwrap();
        assert!(opens_with(&other, OLD));

        let client = SyncClient::new(&server.url).unwrap();
        super::super::sync::login_account(&other, &client, &server.url, EMAIL, NEW, None)
            .await
            .unwrap();
        assert!(opens_with(&other, NEW));
        assert!(!opens_with(&other, OLD));
    }
}
