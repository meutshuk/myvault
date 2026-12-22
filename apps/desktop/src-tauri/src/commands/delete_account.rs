//! Deleting the account from the server, and then this device's copy of the vault.
//!
//! The server goes first. If it refuses or cannot be reached, nothing here changes, so a
//! failed attempt never leaves the person with an account but no local vault.

use tauri::{AppHandle, Emitter, State};
use zeroize::Zeroizing;

use crate::error::{AppError, Result};
use crate::state::AppState;
use crate::storage;
use crate::sync::{self, DeleteAccountBody};
use crate::vault;

use super::sync::{authenticated, wipe_device};

#[tauri::command]
pub async fn account_delete(
    state: State<'_, AppState>,
    app: AppHandle,
    password: String,
) -> Result<()> {
    state.touch();
    let password = Zeroizing::new(password);
    delete_account(state.inner(), password.as_bytes()).await?;

    // The record of the fingerprint unlock went with the database; this is its key.
    #[cfg(target_os = "android")]
    super::device_unlock::delete_key(&app);
    let _ = app.emit("vault-logged-out", None::<String>);
    let _ = app.emit("vault-locked", ());
    Ok(())
}

async fn delete_account(state: &AppState, password: &[u8]) -> Result<()> {
    let auth_key = {
        let conn = state.db();
        let session = state.vault();
        let auth_key = vault::current_auth_key(&conn, &session, password)?;
        sync::load_account(&conn)?.ok_or(AppError::InvalidInput)?;
        auth_key
    };

    let auth = authenticated(state).await?;
    let body = DeleteAccountBody {
        current_auth_key: sync::encode_auth_key(&auth_key),
    };
    match auth.client.delete_account(&auth.access_token, &body).await {
        // The token was minted a moment ago, so what the server refused is the password.
        Err(AppError::AuthInvalid) => return Err(AppError::InvalidPassword),
        other => other?,
    }

    // There is no account left to sign back in to, so its email is not remembered either.
    wipe_device(state, None)?;
    storage::delete_meta(&state.db(), "last_email")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::test_support::{new_device, opens_with, save, sign_in, EMAIL, OLD};
    use crate::crypto;
    use crate::sync::fake_server::FakeServer;

    fn delete_requests(server: &FakeServer) -> usize {
        server
            .requests_for("POST")
            .iter()
            .filter(|request| request.path.ends_with("/auth/delete"))
            .count()
    }

    /// The vault still opens, still holds its item and is still signed in.
    fn untouched(device: &AppState, id: &str) {
        assert!(opens_with(device, OLD));
        assert!(storage::get_item(&device.db(), id).unwrap().is_some());
        assert!(sync::load_account(&device.db()).unwrap().is_some());
        assert!(device.vault().is_unlocked());
    }

    #[tokio::test]
    async fn deleting_removes_the_account_and_everything_on_this_device() {
        let server = FakeServer::start();
        let device = new_device();
        save(&device, "GitHub");
        sign_in(&device, &server);
        storage::set_meta(&device.db(), "last_email", EMAIL).unwrap();

        delete_account(&device, OLD).await.unwrap();

        assert!(server.account().is_none());
        assert!(!device.vault().is_unlocked());
        let conn = device.db();
        assert!(!vault::exists(&conn).unwrap());
        assert!(storage::list_items(&conn, true).unwrap().is_empty());
        assert!(sync::load_account(&conn).unwrap().is_none());
        assert!(storage::get_meta(&conn, "last_email").unwrap().is_none());
    }

    #[tokio::test]
    async fn the_wrong_password_never_reaches_the_server() {
        let server = FakeServer::start();
        let device = new_device();
        let id = save(&device, "GitHub");
        sign_in(&device, &server);

        let result = delete_account(&device, b"not the password").await;

        assert!(matches!(result, Err(AppError::InvalidPassword)));
        assert!(server.requests().is_empty());
        assert!(server.account().is_some());
        untouched(&device, &id);
    }

    #[tokio::test]
    async fn a_server_that_disagrees_about_the_password_changes_nothing() {
        let server = FakeServer::start();
        let device = new_device();
        let id = save(&device, "GitHub");
        sign_in(&device, &server);
        let mut elsewhere = server.account().unwrap();
        elsewhere.auth_key = sync::encode_auth_key(&crypto::generate_key().unwrap());
        server.create_account(elsewhere);

        let result = delete_account(&device, OLD).await;

        assert!(matches!(result, Err(AppError::InvalidPassword)));
        assert_eq!(delete_requests(&server), 1);
        assert!(server.account().is_some());
        untouched(&device, &id);
    }

    #[tokio::test]
    async fn an_older_server_says_so_and_nothing_changes() {
        let server = FakeServer::start();
        server.without_deletion();
        let device = new_device();
        let id = save(&device, "GitHub");
        sign_in(&device, &server);

        let result = delete_account(&device, OLD).await;

        assert!(matches!(result, Err(AppError::DeletionUnavailable)));
        untouched(&device, &id);
    }

    #[tokio::test]
    async fn an_unreachable_server_changes_nothing() {
        let device = new_device();
        let id = save(&device, "GitHub");
        {
            let server = FakeServer::start();
            sign_in(&device, &server);
        }

        let result = delete_account(&device, OLD).await;

        assert!(matches!(result, Err(AppError::Network)));
        untouched(&device, &id);
    }

    #[tokio::test]
    async fn a_locked_vault_or_one_with_no_account_is_refused() {
        let server = FakeServer::start();
        let device = new_device();
        let result = delete_account(&device, OLD).await;
        assert!(matches!(result, Err(AppError::InvalidInput)));
        assert!(opens_with(&device, OLD));

        sign_in(&device, &server);
        device.vault().lock();
        let result = delete_account(&device, OLD).await;
        assert!(matches!(result, Err(AppError::Locked)));
        assert!(server.requests().is_empty());
    }
}
