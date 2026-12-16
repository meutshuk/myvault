//! Changing the master password.
//!
//! The Vault Key does not change, only the wrap around it, so no item is re-encrypted. The
//! server is asked first and the device is only changed once the server agrees: a password
//! that works here but not on the server would lock the person out of every other device.

use tauri::State;
use zeroize::Zeroizing;

use crate::error::{AppError, Result};
use crate::state::AppState;
use crate::sync::{self, ChangePasswordBody};
use crate::vault;

use super::sync::{authenticated, b64encode};

#[tauri::command]
pub async fn account_change_password(
    state: State<'_, AppState>,
    current_password: String,
    new_password: String,
) -> Result<()> {
    state.touch();
    let current = Zeroizing::new(current_password);
    let new = Zeroizing::new(new_password);
    change_password(state.inner(), current.as_bytes(), new.as_bytes()).await
}

pub(super) async fn change_password(state: &AppState, current: &[u8], new: &[u8]) -> Result<()> {
    let (change, has_account) = {
        let conn = state.db();
        let session = state.vault();
        (
            vault::prepare_password_change(&conn, &session, current, new)?,
            sync::load_account(&conn)?.is_some(),
        )
    };

    if has_account {
        let auth = authenticated(state).await?;
        let body = ChangePasswordBody {
            current_auth_key: sync::encode_auth_key(&change.current_auth_key),
            auth_key: sync::encode_auth_key(&change.new_auth_key),
            kdf_params: serde_json::to_value(&change.params)?,
            wrapped_vault_key: b64encode(&change.wrapped.ciphertext),
            wrapped_nonce: b64encode(&change.wrapped.nonce),
        };
        match auth.client.change_password(&auth.access_token, &body).await {
            // The token was minted a moment ago, so what the server refused is the current
            // password: this device and the server disagree about it.
            Err(AppError::AuthInvalid) => return Err(AppError::InvalidPassword),
            other => other?,
        }
    }

    // The server has the new wrap now. If writing it here failed, this device would still open
    // with the old password, and signing in again with the new one repairs that.
    let conn = state.db();
    vault::apply_password_change(&conn, &change)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::sync::{b64decode, guard_local_vault, login_account};
    use crate::crypto::{self, Envelope, KdfParams};
    use crate::storage;
    use crate::sync::fake_server::{Account, FakeServer};
    use crate::sync::SyncClient;
    use crate::vault::{ItemMeta, ItemPayload};

    const EMAIL: &str = "owner@example.com";
    const OLD: &[u8] = b"correct horse battery staple";
    const NEW: &[u8] = b"a brand new passphrase";

    fn login_item(name: &str) -> ItemPayload {
        ItemPayload::Login {
            schema_version: crypto::SCHEMA_VERSION,
            name: name.to_string(),
            username: "user".to_string(),
            password: "pw".to_string(),
            urls: Vec::new(),
            notes: String::new(),
            totp: String::new(),
            meta: ItemMeta::default(),
        }
    }

    /// What the server holds for a vault under a password.
    fn account_for(state: &AppState, password: &[u8]) -> Account {
        let conn = state.db();
        let params = vault::read_kdf_params(&conn).unwrap();
        let wrapped = vault::read_wrapped_vault_key(&conn).unwrap();
        let master = crypto::derive_master_key(password, &params).unwrap();
        Account {
            email: EMAIL.to_string(),
            auth_key: sync::encode_auth_key(&crypto::derive_auth_key(&master).unwrap()),
            kdf_params: serde_json::to_value(&params).unwrap(),
            wrapped_vault_key: b64encode(&wrapped.ciphertext),
            wrapped_nonce: b64encode(&wrapped.nonce),
        }
    }

    /// Makes this device's vault the account's, the way registering does, and signs it in.
    fn sign_in(state: &AppState, server: &FakeServer) {
        server.create_account(account_for(state, OLD));
        let conn = state.db();
        let session = state.vault();
        sync::store_account(
            &conn,
            session.vault_key().unwrap(),
            &server.url,
            EMAIL,
            "device-1",
            &server.refresh_token(),
        )
        .unwrap();
    }

    fn new_device() -> AppState {
        let conn = storage::open_in_memory().unwrap();
        vault::create(&conn, OLD).unwrap();
        let state = AppState::new(conn).unwrap();
        vault::unlock(&state.db(), &mut state.vault(), OLD).unwrap();
        state
    }

    /// A second device with the same vault, as signing in on it would have made.
    fn second_device(first: &AppState) -> AppState {
        let conn = storage::open_in_memory().unwrap();
        {
            let source = first.db();
            vault::write_vault_material(
                &conn,
                &vault::read_kdf_params(&source).unwrap(),
                &vault::read_wrapped_vault_key(&source).unwrap(),
            )
            .unwrap();
            for record in storage::list_items(&source, true).unwrap() {
                storage::upsert_item(&conn, &record).unwrap();
            }
        }
        let state = AppState::new(conn).unwrap();
        vault::unlock(&state.db(), &mut state.vault(), OLD).unwrap();
        state
    }

    fn save(state: &AppState, name: &str) -> String {
        vault::save_item(&state.db(), &state.vault(), None, &login_item(name)).unwrap()
    }

    fn opens_with(state: &AppState, password: &[u8]) -> bool {
        vault::unlock(&state.db(), &mut vault::VaultSession::default(), password).is_ok()
    }

    fn password_requests(server: &FakeServer) -> usize {
        server
            .requests_for("POST")
            .iter()
            .filter(|request| request.path.ends_with("/auth/password"))
            .count()
    }

    #[tokio::test]
    async fn a_changed_password_reaches_the_server_and_this_device() {
        let server = FakeServer::start();
        let device = new_device();
        let id = save(&device, "GitHub");
        sign_in(&device, &server);
        let before = server.account().unwrap();
        let key_before = **device.vault().vault_key().unwrap();

        change_password(&device, OLD, NEW).await.unwrap();

        // The server now has material that the new password opens, to the same Vault Key.
        let after = server.account().unwrap();
        assert_ne!(after.auth_key, before.auth_key);
        assert_ne!(after.kdf_params, before.kdf_params);
        let params: KdfParams = serde_json::from_value(after.kdf_params.clone()).unwrap();
        let master = crypto::derive_master_key(NEW, &params).unwrap();
        assert_eq!(
            after.auth_key,
            sync::encode_auth_key(&crypto::derive_auth_key(&master).unwrap())
        );
        let wrapped = Envelope {
            nonce: b64decode(&after.wrapped_nonce).unwrap(),
            ciphertext: b64decode(&after.wrapped_vault_key).unwrap(),
        };
        let unwrapped = crypto::unwrap_vault_key(&master, &wrapped, params.version).unwrap();
        assert_eq!(*unwrapped, key_before);

        // And so does this device, with its items untouched.
        assert!(opens_with(&device, NEW));
        assert!(!opens_with(&device, OLD));
        assert_eq!(
            vault::get_item(&device.db(), &device.vault(), &id)
                .unwrap()
                .name(),
            "GitHub"
        );
        assert_eq!(password_requests(&server), 1);
    }

    #[tokio::test]
    async fn the_wrong_current_password_never_reaches_the_server() {
        let server = FakeServer::start();
        let device = new_device();
        sign_in(&device, &server);
        let before = server.account().unwrap();

        let result = change_password(&device, b"not the password", NEW).await;

        assert!(matches!(result, Err(AppError::InvalidPassword)));
        assert_eq!(password_requests(&server), 0);
        assert_eq!(server.account().unwrap(), before);
        assert!(opens_with(&device, OLD));
    }

    #[tokio::test]
    async fn a_server_that_disagrees_about_the_current_password_leaves_this_device_alone() {
        let server = FakeServer::start();
        let device = new_device();
        sign_in(&device, &server);
        // The account's password was changed somewhere this device has not heard about.
        let mut elsewhere = server.account().unwrap();
        elsewhere.auth_key = sync::encode_auth_key(&crypto::generate_key().unwrap());
        server.create_account(elsewhere.clone());
        let wrap_before = vault::read_wrapped_vault_key(&device.db()).unwrap();

        let result = change_password(&device, OLD, NEW).await;

        assert!(matches!(result, Err(AppError::InvalidPassword)));
        assert_eq!(password_requests(&server), 1);
        assert_eq!(server.account().unwrap(), elsewhere);
        assert_eq!(
            vault::read_wrapped_vault_key(&device.db()).unwrap(),
            wrap_before
        );
        assert!(opens_with(&device, OLD));
    }

    #[tokio::test]
    async fn an_unreachable_server_changes_nothing() {
        let device = new_device();
        let dead = {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", listener.local_addr().unwrap())
        };
        {
            let conn = device.db();
            let session = device.vault();
            sync::store_account(
                &conn,
                session.vault_key().unwrap(),
                &dead,
                EMAIL,
                "device-1",
                "refresh-token-0000000000000001",
            )
            .unwrap();
        }
        let params_before = vault::read_kdf_params(&device.db()).unwrap();

        let result = change_password(&device, OLD, NEW).await;

        assert!(matches!(result, Err(AppError::Network)));
        assert_eq!(vault::read_kdf_params(&device.db()).unwrap(), params_before);
        assert!(opens_with(&device, OLD));
        assert!(!opens_with(&device, NEW));
    }

    #[tokio::test]
    async fn a_vault_with_no_account_changes_on_this_device_only() {
        let server = FakeServer::start();
        let device = new_device();

        change_password(&device, OLD, NEW).await.unwrap();

        assert!(server.requests().is_empty());
        assert!(opens_with(&device, NEW));
        assert!(!opens_with(&device, OLD));
    }

    #[tokio::test]
    async fn a_locked_vault_or_an_unusable_new_password_never_gets_as_far_as_the_server() {
        let server = FakeServer::start();
        let device = new_device();
        sign_in(&device, &server);

        for new in [&b"short"[..], b"", OLD] {
            let result = change_password(&device, OLD, new).await;
            assert!(matches!(result, Err(AppError::InvalidInput)), "{new:?}");
        }

        device.vault().lock();
        let result = change_password(&device, OLD, NEW).await;
        assert!(matches!(result, Err(AppError::Locked)));
        assert!(server.requests().is_empty());
    }

    // --- signing in again after the password changed elsewhere ----------------------------

    #[tokio::test]
    async fn signing_in_again_after_a_change_on_another_device_keeps_the_local_items() {
        let server = FakeServer::start();
        let a = new_device();
        let id = save(&a, "GitHub");
        sign_in(&a, &server);
        let b = second_device(&a);
        assert!(opens_with(&b, OLD));

        // A changes the password; B still has the wrap made under the old one.
        change_password(&a, OLD, NEW).await.unwrap();
        assert!(opens_with(&b, OLD));
        assert!(!opens_with(&b, NEW));

        let client = SyncClient::new(&server.url).unwrap();
        login_account(&b, &client, &server.url, EMAIL, NEW, None)
            .await
            .unwrap();

        // B's wrap is the account's now, and its items were never lost.
        assert!(opens_with(&b, NEW));
        assert!(!opens_with(&b, OLD));
        assert!(b.vault().is_unlocked());
        assert_eq!(
            vault::get_item(&b.db(), &b.vault(), &id).unwrap().name(),
            "GitHub"
        );
        let account = server.account().unwrap();
        assert_eq!(
            vault::read_kdf_params(&b.db()).unwrap(),
            serde_json::from_value::<KdfParams>(account.kdf_params).unwrap()
        );
    }

    #[tokio::test]
    async fn signing_in_to_a_different_account_vault_is_still_refused() {
        let server = FakeServer::start();
        let account_device = new_device();
        sign_in(&account_device, &server);

        // Another vault on this machine, with its own items and its own Vault Key.
        let stranger = new_device();
        save(&stranger, "Something that must not be stranded");
        let params = vault::read_kdf_params(&stranger.db()).unwrap();
        let wrapped = vault::read_wrapped_vault_key(&stranger.db()).unwrap();

        let client = SyncClient::new(&server.url).unwrap();
        let result = login_account(&stranger, &client, &server.url, EMAIL, OLD, None).await;

        assert!(matches!(result, Err(AppError::VaultMismatch)));
        assert_eq!(vault::read_kdf_params(&stranger.db()).unwrap(), params);
        assert_eq!(
            vault::read_wrapped_vault_key(&stranger.db()).unwrap(),
            wrapped
        );
        assert_eq!(storage::list_items(&stranger.db(), false).unwrap().len(), 1);
    }

    #[tokio::test]
    async fn an_empty_local_vault_is_replaced_by_the_accounts() {
        let server = FakeServer::start();
        let account_device = new_device();
        let id = save(&account_device, "GitHub");
        sign_in(&account_device, &server);

        let empty = new_device();
        let client = SyncClient::new(&server.url).unwrap();
        login_account(&empty, &client, &server.url, EMAIL, OLD, None)
            .await
            .unwrap();

        assert_eq!(
            **empty.vault().vault_key().unwrap(),
            **account_device.vault().vault_key().unwrap()
        );
        // Its items arrive with the next sync; here, the vault just has to be the account's.
        assert!(storage::get_item(&empty.db(), &id).unwrap().is_none());
    }

    #[test]
    fn the_guard_goes_by_whether_the_accounts_key_opens_any_local_item() {
        let device = new_device();
        let good = save(&device, "Good");
        let key = crypto::Key::new(**device.vault().vault_key().unwrap());
        assert!(guard_local_vault(&device.db(), &key).is_ok());

        // One record that cannot be read does not make the vault a stranger.
        let mut damaged = storage::get_item(&device.db(), &good).unwrap().unwrap();
        damaged.id = "damaged".to_string();
        damaged.ciphertext[0] ^= 0xff;
        storage::upsert_item(&device.db(), &damaged).unwrap();
        assert!(guard_local_vault(&device.db(), &key).is_ok());

        // But a key that opens none of them does.
        let other = crypto::generate_key().unwrap();
        assert!(matches!(
            guard_local_vault(&device.db(), &other),
            Err(AppError::VaultMismatch)
        ));
    }

    #[test]
    fn the_guard_lets_through_a_device_with_nothing_to_lose() {
        let other = crypto::generate_key().unwrap();

        let no_vault = storage::open_in_memory().unwrap();
        assert!(guard_local_vault(&no_vault, &other).is_ok());

        let empty = new_device();
        assert!(guard_local_vault(&empty.db(), &other).is_ok());
    }
}
