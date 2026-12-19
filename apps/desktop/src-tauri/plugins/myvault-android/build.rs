// The plugin has no commands for the webview: the app wraps what it needs in its own
// narrow commands, so a page can never call into the native side directly.
const COMMANDS: &[&str] = &[];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
