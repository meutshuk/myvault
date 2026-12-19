//! MyVault's Android-only native hooks. Rust calls them; the webview never does.

use serde::Deserialize;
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

pub struct MyVaultAndroid<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> MyVaultAndroid<R> {
    pub fn autofill_status(&self) -> Result<AutofillStatus, Error> {
        self.0
            .run_mobile_plugin("autofillStatus", ())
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
