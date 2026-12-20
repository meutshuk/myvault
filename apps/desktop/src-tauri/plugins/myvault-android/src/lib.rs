//! MyVault's Android-only native hooks. Rust calls them; the webview never does.

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, Runtime};

const PLUGIN_IDENTIFIER: &str = "com.myvault.plugin";

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("native call failed")]
    Native,
}

/// Whether the phone offers autofill, and whether MyVault is the service the person chose.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
pub struct AutofillStatus {
    pub supported: bool,
    pub enabled: bool,
}

/// What the phone can do for biometric unlock.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BiometricStatus {
    /// A strong (Class 3) fingerprint or face is enrolled. A device PIN does not count.
    pub strong_available: bool,
    /// How many times the phone has started. Changes when it restarts.
    #[serde(default)]
    pub boot_count: Option<i64>,
}

/// How a biometric prompt ended.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    /// The person authenticated.
    Ok,
    /// They closed the prompt or chose the master password.
    Cancelled,
    /// The phone locked biometrics out after too many attempts.
    Lockout,
    /// The Keystore key is gone or was invalidated, for example by a new fingerprint.
    Invalidated,
    /// Anything else: no strong biometric, a hardware error.
    Error,
}

/// Who asked for a fill or a save, as the autofill service read it off the screen.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingRequest {
    pub caller_package: String,
    #[serde(default)]
    pub web_domain: Option<String>,
    #[serde(default)]
    pub web_scheme: Option<String>,
    #[serde(default)]
    pub cross_origin_frame: bool,
}

/// What autofill is waiting for. `kind` is `fill`, `save` or `none`.
#[derive(Debug, Clone, Deserialize)]
pub struct PendingAutofill {
    pub kind: String,
    #[serde(default)]
    pub request: Option<PendingRequest>,
}

/// A login typed in another app, handed over once.
#[derive(Debug, Clone, Deserialize)]
pub struct TakenSave {
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
}

/// Whether the app is in view, for locking the vault when it is not.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LifecycleState {
    /// `screen_off` or `background` when the plugin already knows a lock is due.
    #[serde(default)]
    pub must_lock: Option<String>,
    /// Milliseconds the app has been out of sight; 0 while it is in view.
    #[serde(default)]
    pub backgrounded_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LifecycleArgs {
    limit_ms: i64,
    unlocked: bool,
}

#[derive(Serialize)]
struct DeliverArgs<'a> {
    username: &'a str,
    password: &'a str,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnrollResult {
    pub outcome: Outcome,
    /// The device key, encrypted by the Keystore (base64). Only with `Ok`.
    #[serde(default)]
    pub iv: Option<String>,
    #[serde(default)]
    pub ciphertext: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecryptResult {
    pub outcome: Outcome,
    /// The device key (base64). Only with `Ok`. It goes to Rust and nowhere else.
    #[serde(default)]
    pub device_key: Option<String>,
    /// Attempts the person got wrong while the prompt was open.
    #[serde(default)]
    pub failures: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EnrollArgs<'a> {
    device_key: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DecryptArgs<'a> {
    iv: &'a str,
    ciphertext: &'a str,
}

pub struct MyVaultAndroid<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> MyVaultAndroid<R> {
    pub fn autofill_status(&self) -> Result<AutofillStatus, Error> {
        self.0
            .run_mobile_plugin("autofillStatus", ())
            .map_err(|_| Error::Native)
    }

    pub fn biometric_status(&self) -> Result<BiometricStatus, Error> {
        self.0
            .run_mobile_plugin("biometricStatus", ())
            .map_err(|_| Error::Native)
    }

    /// Makes a new Keystore key (replacing any old one), asks for a strong biometric, and
    /// returns `device_key` encrypted by that key. Blocks until the person answers.
    pub fn biometric_enroll(&self, device_key: &str) -> Result<EnrollResult, Error> {
        self.0
            .run_mobile_plugin("biometricEnroll", EnrollArgs { device_key })
            .map_err(|_| Error::Native)
    }

    /// Asks for a strong biometric and decrypts what `biometric_enroll` returned.
    pub fn biometric_decrypt(&self, iv: &str, ciphertext: &str) -> Result<DecryptResult, Error> {
        self.0
            .run_mobile_plugin("biometricDecrypt", DecryptArgs { iv, ciphertext })
            .map_err(|_| Error::Native)
    }

    /// Deletes the Keystore key. Safe to call when there is none.
    pub fn biometric_delete_key(&self) -> Result<(), Error> {
        self.0
            .run_mobile_plugin("biometricDeleteKey", ())
            .map_err(|_| Error::Native)
    }

    /// Reports whether the app is in view. `limit_ms` is how long it may be away before the
    /// vault locks (negative = never) and `unlocked` is whether it is open now: the plugin
    /// keeps the screen covered on return only when a lock is due and the vault is open.
    pub fn lifecycle_state(&self, limit_ms: i64, unlocked: bool) -> Result<LifecycleState, Error> {
        self.0
            .run_mobile_plugin("lifecycleState", LifecycleArgs { limit_ms, unlocked })
            .map_err(|_| Error::Native)
    }

    /// The vault is locked; take the cover off the screen.
    pub fn lifecycle_locked(&self) -> Result<(), Error> {
        self.0
            .run_mobile_plugin("lifecycleLocked", ())
            .map_err(|_| Error::Native)
    }

    pub fn autofill_pending(&self) -> Result<PendingAutofill, Error> {
        self.0
            .run_mobile_plugin("autofillPending", ())
            .map_err(|_| Error::Native)
    }

    /// Takes the login typed in another app. The plugin forgets it.
    pub fn autofill_take_save(&self) -> Result<TakenSave, Error> {
        self.0
            .run_mobile_plugin("autofillTakeSave", ())
            .map_err(|_| Error::Native)
    }

    /// The person gave up. Clears what is waiting and steps back to the other app.
    pub fn autofill_cancel(&self) -> Result<(), Error> {
        self.0
            .run_mobile_plugin("autofillCancel", ())
            .map_err(|_| Error::Native)
    }

    /// Gives the plugin a login to put in the fill that is waiting. It is kept in the plugin
    /// for one use, for a minute at most, and never goes to the webview.
    pub fn autofill_deliver(&self, username: &str, password: &str) -> Result<(), Error> {
        self.0
            .run_mobile_plugin("autofillDeliver", DeliverArgs { username, password })
            .map_err(|_| Error::Native)
    }

    /// Opens Android's "choose autofill service" screen for MyVault. The system asks the
    /// person to confirm; nothing changes until they do.
    pub fn open_autofill_settings(&self) -> Result<(), Error> {
        self.0
            .run_mobile_plugin("openAutofillSettings", ())
            .map_err(|_| Error::Native)
    }
}

/// Reaches the plugin from an `AppHandle`.
pub trait MyVaultAndroidExt<R: Runtime> {
    fn myvault_android(&self) -> &MyVaultAndroid<R>;
}

impl<R: Runtime, T: Manager<R>> MyVaultAndroidExt<R> for T {
    fn myvault_android(&self) -> &MyVaultAndroid<R> {
        self.state::<MyVaultAndroid<R>>().inner()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("myvault-android")
        .setup(|app, api| {
            let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "MyVaultPlugin")?;
            app.manage(MyVaultAndroid(handle));
            Ok(())
        })
        .build()
}
