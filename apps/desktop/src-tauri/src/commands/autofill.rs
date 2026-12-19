//! The phone's autofill switch. Nothing secret passes through here: it only reports whether
//! MyVault is the chosen service and opens Android's own screen to choose it.

use serde::Serialize;

use crate::error::Result;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub struct AutofillStatus {
    /// The phone offers autofill (false on the desktop).
    pub supported: bool,
    /// MyVault is the autofill service the person picked.
    pub enabled: bool,
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn autofill_status(app: tauri::AppHandle) -> Result<AutofillStatus> {
    use tauri_plugin_myvault_android::MyVaultAndroidExt;

    let status = app
        .myvault_android()
        .autofill_status()
        .map_err(|_| crate::error::AppError::Internal)?;
    Ok(AutofillStatus {
        supported: status.supported,
        enabled: status.enabled,
    })
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn autofill_status() -> Result<AutofillStatus> {
    Ok(AutofillStatus {
        supported: false,
        enabled: false,
    })
}

/// Opens Android's "choose autofill service" screen. The person confirms there.
#[cfg(target_os = "android")]
#[tauri::command]
pub fn autofill_open_settings(app: tauri::AppHandle) -> Result<()> {
    use tauri_plugin_myvault_android::MyVaultAndroidExt;

    app.myvault_android()
        .open_autofill_settings()
        .map_err(|_| crate::error::AppError::Internal)
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn autofill_open_settings() -> Result<()> {
    Err(crate::error::AppError::Internal)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(not(target_os = "android"))]
    #[test]
    fn the_desktop_reports_no_autofill() {
        assert_eq!(
            autofill_status().unwrap(),
            AutofillStatus {
                supported: false,
                enabled: false
            }
        );
        assert!(autofill_open_settings().is_err());
    }
}
