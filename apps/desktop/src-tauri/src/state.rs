use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::error::Result;
use crate::recovery::RecoverySession;
use crate::ssh::session::SshService;
use crate::storage;
use crate::vault::VaultSession;

const META_SETTINGS: &str = "settings";
const MIN_AUTO_LOCK_SECS: u64 = 30;
const MAX_AUTO_LOCK_SECS: u64 = 86_400;
const MAX_BACKGROUND_LOCK_SECS: u64 = 3_600;
const MIN_CLIPBOARD_SECS: u64 = 5;
const MAX_CLIPBOARD_SECS: u64 = 300;
const MIN_AUTO_SYNC_SECS: u64 = 15;
const MAX_AUTO_SYNC_SECS: u64 = 3600;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Settings {
    pub auto_lock_secs: u64,
    pub clipboard_clear_secs: u64,
    #[serde(default = "default_auto_sync_secs")]
    pub auto_sync_secs: u64,
    /// Look for a newer version when the app starts (desktop). Each check tells GitHub the
    /// device's IP address; turning this off stops it.
    #[serde(default = "default_auto_update_check")]
    pub auto_update_check: bool,
    /// Phone: lock after the app has been out of sight this long (0 = never). The screen
    /// turning off always locks. Not used on the desktop.
    #[serde(default = "default_background_lock_secs")]
    pub background_lock_secs: u64,
}

fn default_background_lock_secs() -> u64 {
    60
}

fn default_auto_sync_secs() -> u64 {
    60
}

fn default_auto_update_check() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            auto_lock_secs: 300,
            clipboard_clear_secs: 45,
            auto_sync_secs: default_auto_sync_secs(),
            auto_update_check: default_auto_update_check(),
            background_lock_secs: default_background_lock_secs(),
        }
    }
}

impl Settings {
    pub fn validate(&self) -> Result<()> {
        let auto_sync_ok = self.auto_sync_secs == 0
            || (MIN_AUTO_SYNC_SECS..=MAX_AUTO_SYNC_SECS).contains(&self.auto_sync_secs);
        if !(MIN_AUTO_LOCK_SECS..=MAX_AUTO_LOCK_SECS).contains(&self.auto_lock_secs)
            || !(MIN_CLIPBOARD_SECS..=MAX_CLIPBOARD_SECS).contains(&self.clipboard_clear_secs)
            || !auto_sync_ok
            || self.background_lock_secs > MAX_BACKGROUND_LOCK_SECS
        {
            return Err(crate::error::AppError::InvalidInput);
        }
        Ok(())
    }
}

pub fn load_settings(conn: &Connection) -> Result<Settings> {
    match storage::get_meta(conn, META_SETTINGS)? {
        Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
        None => Ok(Settings::default()),
    }
}

pub fn save_settings(conn: &Connection, settings: &Settings) -> Result<()> {
    settings.validate()?;
    storage::set_meta(conn, META_SETTINGS, &serde_json::to_string(settings)?)
}

pub fn persist_settings(conn: &Connection, settings: &Settings) -> Result<()> {
    save_settings(conn, settings)
}

#[derive(Default)]
pub struct SyncState {
    pub access_token: Option<String>,
}

pub struct AppState {
    db: Mutex<Connection>,
    vault: Mutex<VaultSession>,
    settings: Mutex<Settings>,
    activity: Mutex<Instant>,
    ssh: SshService,
    sync: Mutex<SyncState>,
    /// A recovery key that has been checked, while the vault is still locked. Apart from the
    /// vault session, which only exists once there is a vault key to hold.
    recovery: Mutex<Option<RecoverySession>>,
}

impl AppState {
    pub fn new(conn: Connection) -> Result<Self> {
        let settings = load_settings(&conn)?;
        Ok(Self {
            db: Mutex::new(conn),
            vault: Mutex::new(VaultSession::default()),
            settings: Mutex::new(settings),
            activity: Mutex::new(Instant::now()),
            ssh: SshService::default(),
            sync: Mutex::new(SyncState::default()),
            recovery: Mutex::new(None),
        })
    }

    pub fn ssh(&self) -> &SshService {
        &self.ssh
    }

    pub fn sync(&self) -> MutexGuard<'_, SyncState> {
        self.sync
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn recovery_session(&self) -> MutexGuard<'_, Option<RecoverySession>> {
        self.recovery
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn db(&self) -> MutexGuard<'_, Connection> {
        self.db
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn vault(&self) -> MutexGuard<'_, VaultSession> {
        self.vault
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn settings(&self) -> MutexGuard<'_, Settings> {
        self.settings
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn touch(&self) {
        if let Ok(mut activity) = self.activity.lock() {
            *activity = Instant::now();
        }
    }

    pub fn idle_for(&self) -> Duration {
        self.activity
            .lock()
            .map(|activity| activity.elapsed())
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_saved_before_update_checks_existed_default_to_on() {
        let old = r#"{"auto_lock_secs":300,"clipboard_clear_secs":45,"auto_sync_secs":60}"#;
        let settings: Settings = serde_json::from_str(old).unwrap();
        assert!(settings.auto_update_check);
        let off = Settings {
            auto_update_check: false,
            ..Settings::default()
        };
        let round: Settings = serde_json::from_str(&serde_json::to_string(&off).unwrap()).unwrap();
        assert!(!round.auto_update_check);
    }

    #[test]
    fn background_lock_defaults_to_a_minute_and_is_bounded() {
        let old = r#"{"auto_lock_secs":300,"clipboard_clear_secs":45,"auto_sync_secs":60}"#;
        let settings: Settings = serde_json::from_str(old).unwrap();
        assert_eq!(settings.background_lock_secs, 60);
        for ok in [0, 1, 60, 3_600] {
            let s = Settings {
                background_lock_secs: ok,
                ..Settings::default()
            };
            assert!(s.validate().is_ok(), "{ok}");
        }
        let too_long = Settings {
            background_lock_secs: 3_601,
            ..Settings::default()
        };
        assert!(too_long.validate().is_err());
    }

    #[test]
    fn settings_defaults_are_valid() {
        assert!(Settings::default().validate().is_ok());
    }

    #[test]
    fn settings_reject_out_of_range_values() {
        let too_short = Settings {
            auto_lock_secs: 1,
            ..Settings::default()
        };
        assert!(too_short.validate().is_err());

        let too_long = Settings {
            clipboard_clear_secs: 10_000,
            ..Settings::default()
        };
        assert!(too_long.validate().is_err());
    }

    #[test]
    fn auto_sync_interval_is_validated_and_may_be_disabled() {
        let too_short = Settings {
            auto_sync_secs: 5,
            ..Settings::default()
        };
        assert!(too_short.validate().is_err());

        let too_long = Settings {
            auto_sync_secs: 10_000,
            ..Settings::default()
        };
        assert!(too_long.validate().is_err());

        let disabled = Settings {
            auto_sync_secs: 0,
            ..Settings::default()
        };
        assert!(disabled.validate().is_ok());
    }

    #[test]
    fn settings_roundtrip_through_meta() {
        let conn = storage::open_in_memory().unwrap();
        assert_eq!(load_settings(&conn).unwrap(), Settings::default());

        let custom = Settings {
            auto_lock_secs: 120,
            clipboard_clear_secs: 30,
            auto_sync_secs: 90,
            auto_update_check: false,
            background_lock_secs: 300,
        };
        save_settings(&conn, &custom).unwrap();
        assert_eq!(load_settings(&conn).unwrap(), custom);
    }

    #[test]
    fn settings_without_auto_sync_default_to_enabled() {
        let conn = storage::open_in_memory().unwrap();
        storage::set_meta(
            &conn,
            META_SETTINGS,
            "{\"auto_lock_secs\":300,\"clipboard_clear_secs\":45}",
        )
        .unwrap();
        assert_eq!(load_settings(&conn).unwrap().auto_sync_secs, 60);
    }
}
