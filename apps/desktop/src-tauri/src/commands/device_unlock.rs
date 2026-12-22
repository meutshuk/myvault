//! Biometric unlock for the phone. The rules are in `crate::device_unlock`; this is the part
//! that talks to Android. Nothing secret reaches the webview: the device key goes between the
//! Kotlin plugin and Rust, and the page only learns how the attempt ended.

use serde::Serialize;

use crate::device_unlock::Denied;

/// What the unlock screen and the settings switch need to know.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub struct DeviceUnlockStatus {
    /// A strong fingerprint or face is enrolled on this phone.
    pub supported: bool,
    /// Biometric unlock is turned on.
    pub enabled: bool,
    /// Turned on, and allowed right now (not expired, restarted or locked out).
    pub usable: bool,
    /// Why it is turned on but not usable. The master password fixes every one of these.
    pub denied: Option<Denied>,
}

/// How an unlock attempt ended.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UnlockOutcome {
    Unlocked,
    /// The person closed the prompt or chose the master password.
    Cancelled,
    /// A wrong finger or face; they may try again.
    Failed,
    /// Biometric unlock is off now (too many failures, or the phone locked it out).
    PasswordRequired,
    /// The phone's fingerprints or faces changed, so the key is gone.
    Invalidated,
}

/// How turning it on ended.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum EnableOutcome {
    Enabled,
    Cancelled,
}

#[cfg(not(target_os = "android"))]
mod imp {
    use super::*;
    use crate::error::{AppError, Result};

    pub fn boot_count(_app: &tauri::AppHandle) -> Option<i64> {
        None
    }

    #[tauri::command]
    pub fn device_unlock_status() -> Result<DeviceUnlockStatus> {
        Ok(DeviceUnlockStatus {
            supported: false,
            enabled: false,
            usable: false,
            denied: None,
        })
    }

    #[tauri::command]
    pub async fn device_unlock_enable() -> Result<EnableOutcome> {
        Err(AppError::Internal)
    }

    #[tauri::command]
    pub fn device_unlock_disable() -> Result<()> {
        Ok(())
    }

    #[tauri::command]
    pub async fn device_unlock_unlock() -> Result<UnlockOutcome> {
        Err(AppError::Internal)
    }
}

#[cfg(target_os = "android")]
mod imp {
    use super::*;
    use crate::device_unlock::{self, Context, KeystoreBlob};
    use crate::error::{AppError, Result};
    use crate::state::AppState;
    use crate::sync;
    use tauri::{AppHandle, State};
    use tauri_plugin_myvault_android::{MyVaultAndroidExt, Outcome};
    use zeroize::Zeroizing;

    pub fn boot_count(app: &AppHandle) -> Option<i64> {
        app.myvault_android()
            .biometric_status()
            .ok()
            .and_then(|status| status.boot_count)
    }

    /// The account and device this record belongs to.
    fn account(state: &AppState) -> Result<(String, String)> {
        let conn = state.db();
        Ok(sync::load_account(&conn)?
            .map(|account| (account.email, account.device_id))
            .unwrap_or_default())
    }

    pub fn delete_key(app: &AppHandle) {
        let _ = app.myvault_android().biometric_delete_key();
    }

    #[tauri::command]
    pub fn device_unlock_status(
        app: AppHandle,
        state: State<AppState>,
    ) -> Result<DeviceUnlockStatus> {
        let phone = app.myvault_android().biometric_status().ok();
        let supported = phone.map(|status| status.strong_available).unwrap_or(false);
        let record = {
            let conn = state.db();
            device_unlock::load(&conn)?
        };
        let Some(record) = record else {
            // Nothing is stored, so a Keystore key left behind (after a sign-out, say) is
            // only clutter. Remove it.
            delete_key(&app);
            return Ok(DeviceUnlockStatus {
                supported,
                enabled: false,
                usable: false,
                denied: None,
            });
        };
        let boot = phone.and_then(|status| status.boot_count);
        let denied = device_unlock::check(&record, device_unlock::now_secs(), boot).err();
        Ok(DeviceUnlockStatus {
            supported,
            enabled: true,
            usable: supported && denied.is_none(),
            denied,
        })
    }

    #[tauri::command]
    pub async fn device_unlock_enable(
        app: AppHandle,
        state: State<'_, AppState>,
    ) -> Result<EnableOutcome> {
        let phone = app
            .myvault_android()
            .biometric_status()
            .map_err(|_| AppError::Internal)?;
        if !phone.strong_available {
            return Err(AppError::InvalidInput);
        }
        // Copy the Vault Key out for the moment it takes to wrap it; this also proves the
        // vault is unlocked.
        let vault_key = {
            let session = state.vault();
            Zeroizing::new(**session.vault_key()?)
        };
        let device_key = device_unlock::new_device_key()?;
        let encoded = Zeroizing::new(device_unlock::encode(&device_key[..]));

        // The prompt blocks until the person answers, so it runs off the async threads.
        let plugin_app = app.clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            plugin_app.myvault_android().biometric_enroll(&encoded)
        })
        .await
        .map_err(|_| AppError::Internal)?
        .map_err(|_| AppError::Internal)?;

        match result.outcome {
            Outcome::Ok => {}
            Outcome::Cancelled => return Ok(EnableOutcome::Cancelled),
            _ => return Err(AppError::Internal),
        }
        let (Some(iv), Some(ciphertext)) = (result.iv, result.ciphertext) else {
            return Err(AppError::Internal);
        };
        let (email, device_id) = account(&state)?;
        let record = device_unlock::new_record(
            &vault_key,
            &device_key,
            KeystoreBlob { iv, ciphertext },
            &Context {
                email: &email,
                device_id: &device_id,
            },
            device_unlock::now_secs(),
            phone.boot_count,
        )?;
        let conn = state.db();
        device_unlock::save(&conn, &record)?;
        state.touch();
        Ok(EnableOutcome::Enabled)
    }

    #[tauri::command]
    pub fn device_unlock_disable(app: AppHandle, state: State<AppState>) -> Result<()> {
        {
            let conn = state.db();
            device_unlock::clear(&conn)?;
        }
        delete_key(&app);
        Ok(())
    }

    #[tauri::command]
    pub async fn device_unlock_unlock(
        app: AppHandle,
        state: State<'_, AppState>,
    ) -> Result<UnlockOutcome> {
        let record = {
            let conn = state.db();
            device_unlock::load(&conn)?
        };
        let Some(record) = record else {
            return Ok(UnlockOutcome::PasswordRequired);
        };
        let boot = boot_count(&app);
        if device_unlock::check(&record, device_unlock::now_secs(), boot).is_err() {
            return Ok(UnlockOutcome::PasswordRequired);
        }

        let plugin_app = app.clone();
        let (iv, ciphertext) = (
            record.keystore.iv.clone(),
            record.keystore.ciphertext.clone(),
        );
        let result = tauri::async_runtime::spawn_blocking(move || {
            plugin_app
                .myvault_android()
                .biometric_decrypt(&iv, &ciphertext)
        })
        .await
        .map_err(|_| AppError::Internal)?
        .map_err(|_| AppError::Internal)?;

        // Wrong fingers count toward the five, however the prompt ended.
        let exhausted = if result.failures > 0 && result.outcome != Outcome::Ok {
            let conn = state.db();
            device_unlock::add_failures(&conn, result.failures)?
        } else {
            false
        };
        if exhausted {
            delete_key(&app);
            return Ok(UnlockOutcome::PasswordRequired);
        }

        match result.outcome {
            Outcome::Ok => {
                let encoded = Zeroizing::new(result.device_key.ok_or(AppError::Internal)?);
                let device_key = Zeroizing::new(device_unlock::decode(&encoded)?);
                let (email, device_id) = account(&state)?;
                let vault_key = device_unlock::open(
                    &record,
                    &device_key,
                    &Context {
                        email: &email,
                        device_id: &device_id,
                    },
                )?;
                state.vault().unlock_with_key(vault_key);
                {
                    let conn = state.db();
                    device_unlock::reset_failures(&conn)?;
                }
                state.touch();
                Ok(UnlockOutcome::Unlocked)
            }
            Outcome::Cancelled if result.failures > 0 => Ok(UnlockOutcome::Failed),
            Outcome::Cancelled => Ok(UnlockOutcome::Cancelled),
            Outcome::Lockout => {
                // The phone has locked biometrics out; do not wait for it to relent.
                {
                    let conn = state.db();
                    device_unlock::clear(&conn)?;
                }
                delete_key(&app);
                Ok(UnlockOutcome::PasswordRequired)
            }
            Outcome::Invalidated => {
                {
                    let conn = state.db();
                    device_unlock::clear(&conn)?;
                }
                delete_key(&app);
                Ok(UnlockOutcome::Invalidated)
            }
            Outcome::Error => Ok(UnlockOutcome::Failed),
        }
    }
}

pub use imp::*;
