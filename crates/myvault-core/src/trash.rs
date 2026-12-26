//! How long an item stays in the trash. The same rule for the desktop app and the extension.

/// Days an item can still be restored after it went to the trash.
pub const KEEP_DAYS: u32 = 30;

const DAY_SECS: u64 = 24 * 60 * 60;

/// Days until an item that has been in the trash since `since` is removed for good, with a
/// part of a day counted as a whole one. 0 once it is due. Both are Unix seconds and must
/// come from the same clock.
pub fn days_left(since: u64, now: u64) -> u32 {
    let due = since.saturating_add(u64::from(KEEP_DAYS) * DAY_SECS);
    let days = due.saturating_sub(now).div_ceil(DAY_SECS);
    u32::try_from(days).map_or(KEEP_DAYS, |days| days.min(KEEP_DAYS))
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_800_000_000;

    #[test]
    fn an_item_is_due_after_thirty_days_and_not_a_second_before() {
        let kept = u64::from(KEEP_DAYS) * DAY_SECS;
        assert_eq!(days_left(NOW, NOW), 30);
        assert_eq!(days_left(NOW, NOW + 1), 30);
        assert_eq!(days_left(NOW, NOW + DAY_SECS), 29);
        assert_eq!(days_left(NOW, NOW + kept - 1), 1);
        assert_eq!(days_left(NOW, NOW + kept), 0);
        assert_eq!(days_left(0, NOW), 0);
    }

    #[test]
    fn a_clock_that_went_backwards_never_makes_an_item_due() {
        assert_eq!(days_left(NOW, 0), 30);
        assert_eq!(days_left(u64::MAX, NOW), 30);
    }
}
