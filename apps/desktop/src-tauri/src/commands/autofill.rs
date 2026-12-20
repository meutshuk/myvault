//! The phone's autofill switch. Nothing secret passes through here: it only reports whether
//! MyVault is the chosen service and opens Android's own screen to choose it.

use serde::Serialize;
use tauri::State;

use crate::autofill::{self, Candidates, Credential, Request};
use crate::error::{AppError, Result};
use crate::state::AppState;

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

/// Logins for the app or page that asked, plus the result of the search box. Names and
/// usernames only; no password leaves Rust here.
#[tauri::command]
pub fn autofill_candidates(
    state: State<AppState>,
    request: Request,
    query: Option<String>,
) -> Result<Candidates> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    autofill::candidates(&conn, &session, &request, query.as_deref())
}

/// Hands one login's username and password to the Android plugin, which puts them in the
/// fill. The webview gets nothing back. A plain-http page or a cross-origin frame needs
/// `confirmed`.
#[tauri::command]
pub fn autofill_fill(
    app: tauri::AppHandle,
    state: State<AppState>,
    request: Request,
    id: String,
    confirmed: bool,
) -> Result<()> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    fill_with(&conn, &session, &request, &id, confirmed, |credential| {
        deliver(&app, credential)
    })
}

/// The part of filling that does not depend on Android: check, decrypt, hand over, wipe.
fn fill_with(
    conn: &rusqlite::Connection,
    session: &crate::vault::VaultSession,
    request: &Request,
    id: &str,
    confirmed: bool,
    deliver: impl FnOnce(&Credential) -> Result<()>,
) -> Result<()> {
    let credential = autofill::credential(conn, session, request, id, confirmed)?;
    deliver(&credential)
}

#[cfg(target_os = "android")]
fn deliver(app: &tauri::AppHandle, credential: &Credential) -> Result<()> {
    use tauri_plugin_myvault_android::MyVaultAndroidExt;

    app.myvault_android()
        .autofill_deliver(&credential.username, &credential.password)
        .map_err(|_| AppError::Internal)
}

#[cfg(not(target_os = "android"))]
fn deliver(_app: &tauri::AppHandle, _credential: &Credential) -> Result<()> {
    Err(AppError::Internal)
}

/// What autofill is waiting for, for the screen to show.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Pending {
    None,
    /// An app or page asked to be filled: show the picker.
    Fill {
        request: Request,
    },
    /// A login was typed in another app: show the save screen.
    Save {
        offer: autofill::SaveOffer,
    },
}

/// Asks the phone what autofill is waiting for. A login typed in another app moves from
/// the plugin into the vault session on the first call after unlock; the answer carries the
/// site and username, never the password.
#[tauri::command]
pub fn autofill_pending(app: tauri::AppHandle, state: State<AppState>) -> Result<Pending> {
    let conn = state.db();
    let mut session = state.vault();
    if !session.is_unlocked() {
        return Err(AppError::Locked);
    }
    if let Some(offer) = autofill::offer(&conn, &session)? {
        return Ok(Pending::Save { offer });
    }
    let Some(waiting) = waiting(&app) else {
        return Ok(Pending::None);
    };
    match waiting {
        Waiting::Fill(request) => Ok(Pending::Fill { request }),
        Waiting::Save(request) => {
            let Some((username, password)) = take_save(&app) else {
                return Ok(Pending::None);
            };
            session.set_pending_save(autofill::Capture {
                request,
                username,
                password: zeroize::Zeroizing::new(password),
            });
            Ok(match autofill::offer(&conn, &session)? {
                Some(offer) => Pending::Save { offer },
                None => Pending::None,
            })
        }
    }
}

/// Saves the login captured from another app, as a new login or as an update.
#[tauri::command]
pub fn autofill_save_confirm(
    state: State<AppState>,
    name: String,
    update_id: Option<String>,
) -> Result<()> {
    state.touch();
    let conn = state.db();
    let mut session = state.vault();
    autofill::confirm_save(&conn, &mut session, &name, update_id.as_deref())?;
    Ok(())
}

/// The person closed the picker or the save screen.
#[tauri::command]
pub fn autofill_cancel(app: tauri::AppHandle, state: State<AppState>) -> Result<()> {
    drop(state.vault().take_pending_save());
    cancel_native(&app)
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
enum Waiting {
    Fill(Request),
    Save(Request),
}

#[cfg(target_os = "android")]
fn waiting(app: &tauri::AppHandle) -> Option<Waiting> {
    use tauri_plugin_myvault_android::MyVaultAndroidExt;

    let pending = app.myvault_android().autofill_pending().ok()?;
    let native = pending.request?;
    let request = Request {
        caller_package: native.caller_package,
        web_domain: native.web_domain,
        web_scheme: native.web_scheme,
        cross_origin_frame: native.cross_origin_frame,
    };
    match pending.kind.as_str() {
        "fill" => Some(Waiting::Fill(request)),
        "save" => Some(Waiting::Save(request)),
        _ => None,
    }
}

#[cfg(target_os = "android")]
fn take_save(app: &tauri::AppHandle) -> Option<(String, String)> {
    use tauri_plugin_myvault_android::MyVaultAndroidExt;

    let taken = app.myvault_android().autofill_take_save().ok()?;
    Some((taken.username.unwrap_or_default(), taken.password?))
}

#[cfg(target_os = "android")]
fn cancel_native(app: &tauri::AppHandle) -> Result<()> {
    use tauri_plugin_myvault_android::MyVaultAndroidExt;

    app.myvault_android()
        .autofill_cancel()
        .map_err(|_| AppError::Internal)
}

#[cfg(not(target_os = "android"))]
fn waiting(_app: &tauri::AppHandle) -> Option<Waiting> {
    None
}

#[cfg(not(target_os = "android"))]
fn take_save(_app: &tauri::AppHandle) -> Option<(String, String)> {
    None
}

#[cfg(not(target_os = "android"))]
fn cancel_native(_app: &tauri::AppHandle) -> Result<()> {
    Ok(())
}

/// Adds `androidapp://<package>` to a login, for the app named in the request.
#[tauri::command]
pub fn autofill_remember_app(state: State<AppState>, request: Request, id: String) -> Result<()> {
    state.touch();
    let conn = state.db();
    let session = state.vault();
    autofill::remember_app(&conn, &session, &request, &id)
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

    use crate::commands::test_support::{login_item, new_device};
    use crate::storage;
    use crate::vault::{self, ItemPayload};

    fn web(domain: &str, scheme: &str) -> Request {
        Request {
            caller_package: "com.android.chrome".into(),
            web_domain: Some(domain.into()),
            web_scheme: Some(scheme.into()),
            cross_origin_frame: false,
        }
    }

    fn saved_login(state: &AppState, name: &str, urls: &[&str]) -> String {
        let ItemPayload::Login {
            schema_version,
            name,
            username,
            password,
            notes,
            totp,
            meta,
            ..
        } = login_item(name)
        else {
            unreachable!()
        };
        let payload = ItemPayload::Login {
            schema_version,
            name,
            username,
            password,
            urls: urls.iter().map(|u| u.to_string()).collect(),
            notes,
            totp,
            meta,
        };
        vault::save_item(&state.db(), &state.vault(), None, &payload).unwrap()
    }

    #[test]
    fn candidates_carry_names_and_never_the_password() {
        let state = new_device();
        saved_login(&state, "Example", &["example.com"]);
        saved_login(&state, "Other", &["other.org"]);
        let found = autofill::candidates(
            &state.db(),
            &state.vault(),
            &web("www.example.com", "https"),
            None,
        )
        .unwrap();
        assert_eq!(found.matches.len(), 1);
        assert_eq!(found.matches[0].name, "Example");
        assert!(found.results.is_empty());
        // The serialised answer, which is what React gets, holds no secret.
        let json = serde_json::to_string(&found).unwrap();
        assert!(!json.contains("pw"), "{json}");
        assert!(json.contains("\"label\":\"www.example.com\""));
    }

    #[test]
    fn a_locked_vault_gives_nothing() {
        let state = new_device();
        let id = saved_login(&state, "Example", &["example.com"]);
        state.vault().lock();
        let request = web("example.com", "https");
        assert!(autofill::candidates(&state.db(), &state.vault(), &request, None).is_err());
        let out = fill_with(&state.db(), &state.vault(), &request, &id, true, |_| {
            panic!("delivered while locked")
        });
        assert!(out.is_err());
    }

    #[test]
    fn fill_hands_the_credential_to_the_deliverer_only() {
        let state = new_device();
        let id = saved_login(&state, "Example", &["example.com"]);
        let mut seen = None;
        fill_with(
            &state.db(),
            &state.vault(),
            &web("example.com", "https"),
            &id,
            false,
            |credential| {
                seen = Some((credential.username.clone(), credential.password.to_string()));
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(seen, Some(("user".to_string(), "pw".to_string())));
    }

    #[test]
    fn a_delivery_failure_is_an_error() {
        let state = new_device();
        let id = saved_login(&state, "Example", &["example.com"]);
        let out = fill_with(
            &state.db(),
            &state.vault(),
            &web("example.com", "https"),
            &id,
            false,
            |_| Err(AppError::Internal),
        );
        assert!(matches!(out, Err(AppError::Internal)));
    }

    #[test]
    fn http_pages_and_cross_origin_frames_need_a_yes_first() {
        let state = new_device();
        let id = saved_login(&state, "Example", &["example.com"]);
        let frame = Request {
            cross_origin_frame: true,
            ..web("example.com", "https")
        };
        for request in [web("example.com", "http"), frame] {
            let out = fill_with(&state.db(), &state.vault(), &request, &id, false, |_| {
                panic!("filled without a yes")
            });
            assert!(matches!(out, Err(AppError::InvalidInput)));
            let mut called = false;
            fill_with(&state.db(), &state.vault(), &request, &id, true, |_| {
                called = true;
                Ok(())
            })
            .unwrap();
            assert!(called);
        }
    }

    #[test]
    fn only_logins_can_be_filled() {
        let state = new_device();
        let missing = fill_with(
            &state.db(),
            &state.vault(),
            &web("example.com", "https"),
            "nope",
            true,
            |_| Ok(()),
        );
        assert!(matches!(missing, Err(AppError::ItemNotFound)));
        let note = vault::save_item(
            &state.db(),
            &state.vault(),
            None,
            &ItemPayload::Note {
                schema_version: crate::crypto::SCHEMA_VERSION,
                name: "n".into(),
                content: "secret".into(),
                meta: Default::default(),
            },
        )
        .unwrap();
        let out = fill_with(
            &state.db(),
            &state.vault(),
            &web("example.com", "https"),
            &note,
            true,
            |_| Ok(()),
        );
        assert!(out.is_err());
    }

    #[test]
    fn remembering_an_app_makes_it_match_next_time_and_is_idempotent() {
        let state = new_device();
        let id = saved_login(&state, "Bank", &["bank.com"]);
        let request = Request {
            caller_package: "com.bank.app".into(),
            web_domain: None,
            web_scheme: None,
            cross_origin_frame: false,
        };
        let before = autofill::candidates(&state.db(), &state.vault(), &request, None).unwrap();
        assert!(before.matches.is_empty());

        autofill::remember_app(&state.db(), &state.vault(), &request, &id).unwrap();
        autofill::remember_app(&state.db(), &state.vault(), &request, &id).unwrap();
        let after = autofill::candidates(&state.db(), &state.vault(), &request, None).unwrap();
        assert_eq!(after.matches.len(), 1);
        let ItemPayload::Login { urls, .. } =
            vault::get_item(&state.db(), &state.vault(), &id).unwrap()
        else {
            unreachable!()
        };
        assert_eq!(urls, ["bank.com", "androidapp://com.bank.app"]);
        // The save went through the normal path, so it syncs like any edit.
        assert!(storage::get_item(&state.db(), &id).unwrap().unwrap().dirty);
    }

    #[test]
    fn a_web_page_cannot_be_remembered_as_an_app() {
        let state = new_device();
        let id = saved_login(&state, "Bank", &["bank.com"]);
        let out =
            autofill::remember_app(&state.db(), &state.vault(), &web("bank.com", "https"), &id);
        assert!(matches!(out, Err(AppError::InvalidInput)));
        let bad = Request {
            caller_package: "not a package".into(),
            web_domain: None,
            web_scheme: None,
            cross_origin_frame: false,
        };
        assert!(autofill::remember_app(&state.db(), &state.vault(), &bad, &id).is_err());
    }

    #[test]
    fn a_captured_login_becomes_a_new_login_that_matches_the_asker() {
        let state = new_device();
        let request = web("www.shop.example", "https");
        state.vault().set_pending_save(autofill::Capture {
            request: request.clone(),
            username: "me@mail.test".into(),
            password: zeroize::Zeroizing::new("hunter2".into()),
        });
        let offer = autofill::offer(&state.db(), &state.vault())
            .unwrap()
            .unwrap();
        assert_eq!(offer.suggested_name, "shop.example");
        assert!(offer.existing.is_empty());
        assert!(!serde_json::to_string(&offer).unwrap().contains("hunter2"));

        let id = autofill::confirm_save(&state.db(), &mut state.vault(), "Shop", None).unwrap();
        let ItemPayload::Login {
            username,
            password,
            urls,
            name,
            ..
        } = vault::get_item(&state.db(), &state.vault(), &id).unwrap()
        else {
            unreachable!()
        };
        assert_eq!(
            (username.as_str(), password.as_str(), name.as_str()),
            ("me@mail.test", "hunter2", "Shop")
        );
        assert_eq!(urls, ["https://www.shop.example"]);
        let found = autofill::candidates(&state.db(), &state.vault(), &request, None).unwrap();
        assert_eq!(found.matches.len(), 1);
        // Used up.
        assert!(autofill::offer(&state.db(), &state.vault())
            .unwrap()
            .is_none());
    }

    #[test]
    fn a_capture_for_an_existing_username_offers_an_update_that_keeps_the_rest() {
        let state = new_device();
        let id = saved_login(&state, "Example", &["example.com"]);
        state.vault().set_pending_save(autofill::Capture {
            request: web("example.com", "https"),
            username: "USER".into(),
            password: zeroize::Zeroizing::new("newpass".into()),
        });
        let offer = autofill::offer(&state.db(), &state.vault())
            .unwrap()
            .unwrap();
        assert_eq!(offer.existing.len(), 1);
        assert_eq!(offer.existing[0].id, id);

        autofill::confirm_save(&state.db(), &mut state.vault(), "", Some(&id)).unwrap();
        let ItemPayload::Login {
            username,
            password,
            urls,
            name,
            ..
        } = vault::get_item(&state.db(), &state.vault(), &id).unwrap()
        else {
            unreachable!()
        };
        assert_eq!(
            (username.as_str(), password.as_str(), name.as_str()),
            ("user", "newpass", "Example")
        );
        assert_eq!(urls, ["example.com"]);
    }

    #[test]
    fn a_captured_app_login_is_saved_with_the_package() {
        let state = new_device();
        let request = Request {
            caller_package: "com.bank.app".into(),
            web_domain: None,
            web_scheme: None,
            cross_origin_frame: false,
        };
        state.vault().set_pending_save(autofill::Capture {
            request: request.clone(),
            username: "u".into(),
            password: zeroize::Zeroizing::new("p".into()),
        });
        let offer = autofill::offer(&state.db(), &state.vault())
            .unwrap()
            .unwrap();
        assert_eq!(offer.suggested_name, "app");
        let id = autofill::confirm_save(&state.db(), &mut state.vault(), "Bank", None).unwrap();
        let ItemPayload::Login { urls, .. } =
            vault::get_item(&state.db(), &state.vault(), &id).unwrap()
        else {
            unreachable!()
        };
        assert_eq!(urls, ["androidapp://com.bank.app"]);
    }

    #[test]
    fn locking_wipes_a_captured_login_and_a_blank_name_keeps_it() {
        let state = new_device();
        let capture = || autofill::Capture {
            request: web("example.com", "https"),
            username: "u".into(),
            password: zeroize::Zeroizing::new("p".into()),
        };
        state.vault().set_pending_save(capture());
        let blank = autofill::confirm_save(&state.db(), &mut state.vault(), "  ", None);
        assert!(matches!(blank, Err(AppError::InvalidInput)));
        // The failed save did not lose the capture.
        assert!(state.vault().pending_save().is_some());

        state.vault().lock();
        assert!(state.vault().pending_save().is_none());
        assert!(autofill::confirm_save(&state.db(), &mut state.vault(), "x", None).is_err());
    }
}
