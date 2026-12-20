//! When the phone locks the vault because the app left the screen. Android reports two
//! things through the plugin: how long the app has been out of sight, and whether the
//! plugin already knows a lock is due (the screen turned off, or the app came back after the
//! limit while the vault was open). This module only decides; `lib.rs` polls and locks.

/// What the plugin knows about the app being in view.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lifecycle {
    /// Why the plugin says a lock is due: `screen_off` or `background`; `None` if it does not.
    pub must_lock: Option<String>,
    /// How long the app has been out of sight, in milliseconds; 0 while it is in view.
    pub backgrounded_ms: u64,
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    Background,
    ScreenOff,
}

impl Reason {
    /// The word the lock screen is told.
    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    pub fn as_str(self) -> &'static str {
        match self {
            Reason::Background => "background",
            Reason::ScreenOff => "screen_off",
        }
    }
}

/// Whether the vault must lock now. `limit_secs` is the setting; 0 means never lock for the
/// app being out of sight. A screen turning off locks whatever the setting says.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn decide(life: &Lifecycle, limit_secs: u64) -> Option<Reason> {
    match life.must_lock.as_deref() {
        Some("screen_off") => return Some(Reason::ScreenOff),
        Some(_) if limit_secs > 0 => return Some(Reason::Background),
        _ => {}
    }
    (limit_secs > 0 && life.backgrounded_ms >= limit_secs.saturating_mul(1000))
        .then_some(Reason::Background)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn life(must_lock: Option<&str>, backgrounded_ms: u64) -> Lifecycle {
        Lifecycle {
            must_lock: must_lock.map(str::to_string),
            backgrounded_ms,
        }
    }

    #[test]
    fn nothing_happens_while_the_app_is_in_view() {
        assert_eq!(decide(&life(None, 0), 60), None);
        assert_eq!(decide(&life(None, 0), 0), None);
    }

    #[test]
    fn locks_once_the_app_has_been_away_for_the_limit() {
        assert_eq!(decide(&life(None, 59_999), 60), None);
        assert_eq!(decide(&life(None, 60_000), 60), Some(Reason::Background));
        assert_eq!(decide(&life(None, 5_000_000), 60), Some(Reason::Background));
        // The shortest setting is one second: effectively as soon as it leaves.
        assert_eq!(decide(&life(None, 1_000), 1), Some(Reason::Background));
    }

    #[test]
    fn never_means_never_for_the_background_timer() {
        assert_eq!(decide(&life(None, u64::MAX), 0), None);
        assert_eq!(decide(&life(Some("background"), 0), 0), None);
    }

    #[test]
    fn the_screen_turning_off_always_locks() {
        assert_eq!(
            decide(&life(Some("screen_off"), 0), 60),
            Some(Reason::ScreenOff)
        );
        assert_eq!(
            decide(&life(Some("screen_off"), 0), 0),
            Some(Reason::ScreenOff)
        );
    }

    #[test]
    fn coming_back_after_the_limit_locks_even_if_the_timer_never_ran() {
        assert_eq!(
            decide(&life(Some("background"), 0), 60),
            Some(Reason::Background)
        );
    }

    #[test]
    fn reasons_have_stable_names() {
        assert_eq!(Reason::Background.as_str(), "background");
        assert_eq!(Reason::ScreenOff.as_str(), "screen_off");
    }
}
