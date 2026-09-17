use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

fn enabled() -> bool {
    static ENABLED: OnceLock<bool> = OnceLock::new();
    *ENABLED.get_or_init(|| {
        std::env::var("MYVAULT_LOG")
            .map(|value| {
                !matches!(
                    value.trim().to_ascii_lowercase().as_str(),
                    "0" | "false" | "off"
                )
            })
            .unwrap_or(true)
    })
}

fn timestamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let day = secs % 86_400;
    format!("{:02}:{:02}:{:02}", day / 3600, (day % 3600) / 60, day % 60)
}

pub fn command(name: &str) {
    if enabled() {
        eprintln!("[myvault {}] ipc   {name}", timestamp());
    }
}

pub fn event(name: &str) {
    if enabled() {
        eprintln!("[myvault {}] event {name}", timestamp());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timestamp_is_hh_mm_ss() {
        let stamp = timestamp();
        assert_eq!(stamp.len(), 8);
        let parts: Vec<&str> = stamp.split(':').collect();
        assert_eq!(parts.len(), 3);
        assert!(parts.iter().all(|part| part.len() == 2));
    }

    #[test]
    fn command_and_event_do_not_panic() {
        command("item_list");
        event("vault-locked");
    }
}
