//! Desktop self-update. The feed URL and the signature key are fixed in `tauri.conf.json`
//! (`plugins.updater`); the webview can neither pick a URL nor reach the updater plugin
//! directly (no `updater:*` capability is granted). It can only ask "is there a newer
//! version?" and "install it".
//!
//! Android and other non-desktop builds have no updater: the commands exist so the UI can
//! call them everywhere, and answer "nothing to install".

use serde::Serialize;

use crate::error::Result;

/// What the UI shows about a newer version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UpdateInfo {
    pub version: String,
    /// The release notes, if the feed has any.
    pub notes: Option<String>,
}

impl UpdateInfo {
    #[cfg_attr(target_os = "android", allow(dead_code))]
    pub fn new(version: &str, notes: Option<&str>) -> Self {
        let notes = notes
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .map(str::to_owned);
        Self {
            version: version.trim_start_matches('v').to_owned(),
            notes,
        }
    }
}

#[cfg(desktop)]
mod imp {
    use tauri::{AppHandle, State};
    use tauri_plugin_updater::UpdaterExt;

    use super::UpdateInfo;
    use crate::error::{AppError, Result};
    use crate::logging;
    use crate::state::AppState;

    pub async fn check(app: &AppHandle) -> Result<Option<UpdateInfo>> {
        let updater = app.updater().map_err(|_| AppError::UpdateCheck)?;
        let found = updater.check().await.map_err(|_| AppError::UpdateCheck)?;
        Ok(found.map(|update| UpdateInfo::new(&update.version, update.body.as_deref())))
    }

    pub async fn install(app: AppHandle, state: State<'_, AppState>) -> Result<()> {
        // Look it up again: what gets installed is what the signed feed says now, never
        // anything the webview passed in.
        let updater = app.updater().map_err(|_| AppError::UpdateCheck)?;
        let update = updater
            .check()
            .await
            .map_err(|_| AppError::UpdateCheck)?
            .ok_or(AppError::UpdateCheck)?;

        update
            .download_and_install(|_, _| {}, || {})
            .await
            .map_err(|_| AppError::UpdateInstall)?;

        // Fail closed: the new version starts locked, and nothing stays open to a host.
        state.vault().lock();
        state.ssh().disconnect_all();
        logging::event("update-installed");
        app.restart()
    }
}

#[tauri::command]
pub async fn update_check(app: tauri::AppHandle) -> Result<Option<UpdateInfo>> {
    #[cfg(desktop)]
    {
        imp::check(&app).await
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(None)
    }
}

#[tauri::command]
pub async fn update_install(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<()> {
    #[cfg(desktop)]
    {
        imp::install(app, state).await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, state);
        Err(crate::error::AppError::UpdateInstall)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn info_drops_a_leading_v_and_blank_notes() {
        assert_eq!(
            UpdateInfo::new("v1.2.3", Some("  \n")),
            UpdateInfo {
                version: "1.2.3".into(),
                notes: None
            }
        );
        assert_eq!(UpdateInfo::new("1.2.3", None).notes, None);
        assert_eq!(
            UpdateInfo::new("1.2.3", Some(" - Fixed ")).notes.as_deref(),
            Some("- Fixed")
        );
    }

    /// The feed is part of the trust chain, so pin what the shipped config says.
    #[test]
    fn config_points_at_the_https_release_feed_with_a_key() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let updater = &config["plugins"]["updater"];
        let endpoints = updater["endpoints"].as_array().expect("endpoints");
        assert_eq!(endpoints.len(), 1);
        let url = endpoints[0].as_str().unwrap();
        assert!(url.starts_with("https://github.com/meutshuk/myvault/releases/latest/download/"));
        assert!(url.ends_with("/latest.json"));
        assert!(updater["pubkey"].as_str().is_some_and(|k| k.len() > 40));
    }

    /// No webview capability may expose the updater plugin's own commands.
    #[test]
    fn no_capability_grants_updater_commands() {
        for file in [
            include_str!("../../capabilities/default.json"),
            include_str!("../../capabilities/mobile.json"),
        ] {
            assert!(
                !file.contains("updater"),
                "capability grants the updater plugin"
            );
        }
    }
}
