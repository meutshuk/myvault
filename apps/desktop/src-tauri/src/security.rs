//! The password check on this device: it hands the vault's logins to `myvault_core::audit`,
//! together with what the leak check (`leaks.rs`) found, and remembers which warnings the
//! person ignores. The page gets item ids and problems, never a password.

use rusqlite::Connection;
use serde::Serialize;
use zeroize::Zeroizing;

use myvault_core::audit::{self, Login, Report};
use myvault_core::item::ITEM_TYPE_LOGIN;

use crate::error::{AppError, Result};
use crate::leaks::{self, LeakStatus};
use crate::state::AppState;
use crate::vault::{self, ItemPayload, VaultSession};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SecurityCheck {
    #[serde(flatten)]
    pub report: Report,
    /// `None` while the leak check is off.
    pub leak_check: Option<LeakStatus>,
}

/// Every login in use, as the check wants it.
pub fn logins(conn: &Connection, session: &VaultSession) -> Result<Vec<Login>> {
    let mut logins = Vec::new();
    let login = |kind: &str| kind == ITEM_TYPE_LOGIN;
    vault::for_each_item(conn, session, login, |record, payload| {
        if vault::in_trash(&payload) {
            return Ok(());
        }
        if let ItemPayload::Login {
            name,
            username,
            password,
            urls,
            totp,
            meta,
            ..
        } = payload
        {
            logins.push(Login {
                id: record.id.clone(),
                name,
                username,
                password: Zeroizing::new(password),
                urls,
                has_totp: !totp.trim().is_empty(),
                ignored: meta.ignored_problems,
            });
        }
        Ok(())
    })?;
    Ok(logins)
}

/// Checks the vault. The vault is only held while the logins are read, not while the
/// passwords are judged, which takes longer.
pub fn check(state: &AppState, now: u64) -> Result<SecurityCheck> {
    let (logins, answers) = {
        let conn = state.db();
        let session = state.vault();
        (logins(&conn, &session)?, leaks::load(&conn, &session)?)
    };
    let report = audit::check(&logins, |password| {
        answers
            .as_ref()
            .is_some_and(|answers| answers.is_leaked(password))
    });
    Ok(SecurityCheck {
        report,
        leak_check: answers.map(|answers| answers.status(&logins, now)),
    })
}

/// Leaves one kind of warning out for an item, or brings it back.
pub fn set_ignored(
    conn: &Connection,
    session: &VaultSession,
    id: &str,
    problem: &str,
    ignored: bool,
) -> Result<()> {
    if !audit::PROBLEMS.contains(&problem) {
        return Err(AppError::InvalidInput);
    }
    vault::update_meta(conn, session, id, |meta| {
        meta.ignored_problems.retain(|name| name != problem);
        if ignored {
            meta.ignored_problems.push(problem.to_string());
        }
    })
}

/// Brings back every ignored warning.
pub fn show_all(conn: &Connection, session: &VaultSession) -> Result<()> {
    let transaction = conn.unchecked_transaction()?;
    for login in logins(conn, session)? {
        if !login.ignored.is_empty() {
            vault::update_meta(conn, session, &login.id, |meta| {
                meta.ignored_problems.clear();
            })?;
        }
    }
    transaction.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::test_support::{login_item, new_device, OLD};
    use crate::trash;

    const NOW: u64 = 1_800_000_000;

    fn save(state: &AppState, name: &str, password: &str) -> String {
        let mut item = login_item(name);
        if let ItemPayload::Login { password: own, .. } = &mut item {
            *own = password.into();
        }
        vault::save_item(&state.db(), &state.vault(), None, &item).unwrap()
    }

    fn names(state: &AppState, id: &str) -> Vec<&'static str> {
        let check = check(state, NOW).unwrap();
        let problems = check.report.problems.get(id).cloned().unwrap_or_default();
        problems.iter().map(|problem| problem.name()).collect()
    }

    #[test]
    fn the_check_covers_logins_in_use_and_shows_no_password() {
        let state = new_device();
        let a = save(&state, "Streamly", "sunny-Harbor-42-quilt");
        let b = save(&state, "Parcel Shop", "sunny-Harbor-42-quilt");
        assert_eq!(names(&state, &a), ["reused"]);

        trash::put(&state.db(), &state.vault(), &b, NOW).unwrap();
        let checked = check(&state, NOW).unwrap();
        assert_eq!(checked.report.checked, 1);
        assert!(checked.report.problems.is_empty());
        assert_eq!(checked.leak_check, None);

        let weak = save(&state, "Printer", "print22");
        let json = serde_json::to_string(&check(&state, NOW).unwrap()).unwrap();
        assert!(json.contains(&weak) && json.contains(r#""kind":"weak","why":"short","length":7"#));
        assert!(!json.contains("print22") && !json.contains("Harbor"));
    }

    #[test]
    fn a_locked_vault_is_not_checked() {
        let state = new_device();
        save(&state, "Streamly", "print22");
        state.vault().lock();
        assert!(matches!(check(&state, NOW), Err(AppError::Locked)));
    }

    #[test]
    fn a_warning_can_be_ignored_and_brought_back() {
        let state = new_device();
        let id = save(&state, "Printer", "print22");
        let ignore =
            |problem: &str, on: bool| set_ignored(&state.db(), &state.vault(), &id, problem, on);
        ignore("weak", true).unwrap();
        ignore("weak", true).unwrap();
        assert!(names(&state, &id).is_empty());
        assert_eq!(check(&state, NOW).unwrap().report.ignored, 1);

        ignore("weak", false).unwrap();
        assert_eq!(names(&state, &id), ["weak"]);

        ignore("weak", true).unwrap();
        show_all(&state.db(), &state.vault()).unwrap();
        assert_eq!(names(&state, &id), ["weak"]);
        assert!(matches!(
            ignore("anything", true),
            Err(AppError::InvalidInput)
        ));
    }

    #[test]
    fn an_edit_keeps_ignored_warnings_until_the_password_changes() {
        let state = new_device();
        let id = save(&state, "Printer", "print22");
        set_ignored(&state.db(), &state.vault(), &id, "weak", true).unwrap();
        let edit = |password: &str| {
            let mut item = login_item("Printer upstairs");
            if let ItemPayload::Login { password: own, .. } = &mut item {
                *own = password.into();
            }
            vault::save_edited_item(&state.db(), &state.vault(), Some(id.clone()), &item).unwrap();
        };
        // The editor's item says nothing about ignored warnings; the stored ones count.
        edit("print22");
        assert!(names(&state, &id).is_empty());
        edit("print23");
        assert_eq!(names(&state, &id), ["weak"]);
    }

    #[test]
    fn the_result_is_gone_after_signing_out() {
        let state = new_device();
        leaks::turn_on(&state.db(), &state.vault()).unwrap();
        assert!(check(&state, NOW).unwrap().leak_check.is_some());
        crate::commands::sync::wipe_device(&state, None).unwrap();
        vault::create(&state.db(), OLD).unwrap();
        vault::unlock(&state.db(), &mut state.vault(), OLD).unwrap();
        assert_eq!(check(&state, NOW).unwrap().leak_check, None);
    }
}
