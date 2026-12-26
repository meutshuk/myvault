//! Runs in Node under `wasm-pack test --node crates/myvault-wasm`. It opens a vault that
//! the native code wrote (`tests/fixtures/native_vault.json`, made by
//! `crates/myvault-core/tests/native_fixture.rs`) and checks the bindings end to end.
#![cfg(target_arch = "wasm32")]

use myvault_wasm::{
    generate_password, normalize_totp_secret, options_entropy_bits, trash_days_left, PendingUnlock,
    Session,
};
use serde_json::{json, Value};
use wasm_bindgen::prelude::*;
use wasm_bindgen_test::*;

const FIXTURE: &str = include_str!("fixtures/native_vault.json");

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console)]
    fn log(message: &str);
}

fn ok<T>(result: Result<T, JsError>) -> T {
    match result {
        Ok(value) => value,
        Err(_) => panic!("unexpected error from the bindings"),
    }
}

fn fixture() -> Value {
    serde_json::from_str(FIXTURE).unwrap()
}

fn s(value: &Value) -> &str {
    value.as_str().unwrap()
}

fn open(fixture: &Value) -> Session {
    let kdf = fixture["kdf_params"].to_string();
    let mut pending = ok(PendingUnlock::derive(s(&fixture["password"]), &kdf));
    assert_eq!(ok(pending.auth_key()), s(&fixture["auth_key"]));
    ok(pending.open(
        s(&fixture["wrapped_vault_key"]),
        s(&fixture["wrapped_nonce"]),
        1,
    ))
}

fn item<'a>(fixture: &'a Value, kind: &str) -> &'a Value {
    fixture["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["item_type"] == kind)
        .unwrap()
}

fn view(session: &Session, item: &Value) -> Value {
    let text = ok(session.view(
        s(&item["id"]),
        s(&item["item_type"]),
        s(&item["ciphertext"]),
        s(&item["nonce"]),
    ));
    serde_json::from_str(&text).unwrap()
}

#[wasm_bindgen_test]
fn opens_a_vault_written_by_the_native_code() {
    let fixture = fixture();
    let session = open(&fixture);
    for kind in ["login", "card"] {
        let item = item(&fixture, kind);
        assert_eq!(view(&session, item), item["plaintext"]);
    }
}

#[wasm_bindgen_test]
fn a_wrong_password_does_not_open_the_vault() {
    let fixture = fixture();
    let kdf = fixture["kdf_params"].to_string();
    let mut pending = ok(PendingUnlock::derive("not the password", &kdf));
    assert!(pending
        .open(
            s(&fixture["wrapped_vault_key"]),
            s(&fixture["wrapped_nonce"]),
            1
        )
        .is_err());
    // A used unlock cannot be used again.
    assert!(pending.auth_key().is_err());
}

#[wasm_bindgen_test]
fn a_salt_sent_as_base64_is_accepted() {
    let fixture = fixture();
    let mut kdf = fixture["kdf_params"].clone();
    let salt: Vec<u8> = kdf["salt"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b.as_u64().unwrap() as u8)
        .collect();
    // 16 bytes of 7: "BwcHBwcHBwcHBwcHBwcHBw=="
    assert_eq!(salt, vec![7u8; 16]);
    kdf["salt"] = json!("BwcHBwcHBwcHBwcHBwcHBw==");
    let pending = ok(PendingUnlock::derive(
        s(&fixture["password"]),
        &kdf.to_string(),
    ));
    assert_eq!(ok(pending.auth_key()), s(&fixture["auth_key"]));
}

#[wasm_bindgen_test]
fn ssh_secrets_never_leave_and_list_rows_have_no_secrets() {
    let fixture = fixture();
    let session = open(&fixture);
    let ssh = item(&fixture, "ssh_key");
    let shown = view(&session, ssh).to_string();
    assert!(!shown.contains("BEGIN PRIVATE KEY") && !shown.contains("s3cret-passphrase"));
    assert!(shown.contains("ssh-ed25519 AAAAC3"));

    let login = item(&fixture, "login");
    let row = ok(session.list_entry(
        s(&login["id"]),
        "login",
        s(&login["ciphertext"]),
        s(&login["nonce"]),
    ));
    assert!(row.contains("AWS Root Console"));
    assert!(!row.contains("hunter2") && !row.contains("JBSWY3"));

    let card = item(&fixture, "card");
    let row = ok(session.list_entry(
        s(&card["id"]),
        "card",
        s(&card["ciphertext"]),
        s(&card["nonce"]),
    ));
    assert!(row.contains("1111") && row.contains("08/28") && !row.contains("4111111111111111"));
}

#[wasm_bindgen_test]
fn an_item_does_not_decrypt_under_another_id_or_type() {
    let fixture = fixture();
    let session = open(&fixture);
    let login = item(&fixture, "login");
    assert!(session
        .view(
            s(&item(&fixture, "card")["id"]),
            "login",
            s(&login["ciphertext"]),
            s(&login["nonce"])
        )
        .is_err());
    assert!(session
        .view(
            s(&login["id"]),
            "note",
            s(&login["ciphertext"]),
            s(&login["nonce"])
        )
        .is_err());
}

#[wasm_bindgen_test]
fn gives_the_one_time_code_for_a_time() {
    let fixture = fixture();
    let session = open(&fixture);
    let login = item(&fixture, "login");
    let code: Value = serde_json::from_str(&ok(session.totp_code(
        s(&login["id"]),
        "login",
        s(&login["ciphertext"]),
        s(&login["nonce"]),
        59.0,
    )))
    .unwrap();
    assert_eq!(s(&code["code"]).len(), 6);
    assert_eq!(code["period"], 30);
    assert_eq!(code["remaining_secs"], 1);
    // A card has none.
    let card = item(&fixture, "card");
    assert!(session
        .totp_code(
            s(&card["id"]),
            "card",
            s(&card["ciphertext"]),
            s(&card["nonce"]),
            59.0
        )
        .is_err());
}

#[wasm_bindgen_test]
fn a_patch_keeps_everything_it_was_not_asked_to_change() {
    let fixture = fixture();
    let session = open(&fixture);
    let login = item(&fixture, "login");
    let sealed: Value = serde_json::from_str(&ok(session.encrypt_patch(
        s(&login["id"]),
        "login",
        s(&login["ciphertext"]),
        s(&login["nonce"]),
        &json!({"password": "brand-new-password"}).to_string(),
        1.8e9,
    )))
    .unwrap();
    let patched = json!({"id": login["id"], "item_type": "login", "ciphertext": sealed["ciphertext"], "nonce": sealed["nonce"]});
    let after = view(&session, &patched);
    assert_eq!(after["password"], "brand-new-password");
    assert_eq!(after["totp"], "JBSWY3DPEHPK3PXP");
    assert_eq!(after["favorite"], true);
    assert_eq!(after["from_a_newer_app"], json!({"keep": true}));
    // A fresh nonce every time.
    assert_ne!(sealed["nonce"], login["nonce"]);
    // The type cannot be changed.
    assert!(session
        .encrypt_patch(
            s(&login["id"]),
            "login",
            s(&login["ciphertext"]),
            s(&login["nonce"]),
            &json!({"type": "note"}).to_string(),
            1.8e9
        )
        .is_err());
}

#[wasm_bindgen_test]
fn a_new_item_round_trips_and_keys_survive_a_worker_restart() {
    let fixture = fixture();
    let session = open(&fixture);
    let id = "44444444-4444-4444-8444-444444444444";
    let made: Value = serde_json::from_str(&ok(session.encrypt_new(
        id,
        &json!({"type": "note", "name": "Recovery codes", "content": "abc"}).to_string(),
    )))
    .unwrap();
    assert_eq!(made["item_type"], "note");

    // The key goes to storage.session and comes back in a new worker.
    let restored = ok(Session::from_key(&session.export_key()));
    let item = json!({"id": id, "item_type": "note", "ciphertext": made["ciphertext"], "nonce": made["nonce"]});
    assert_eq!(view(&restored, &item)["content"], "abc");
    assert!(Session::from_key(&[1, 2, 3]).is_err());

    // A bad item is refused before anything is encrypted.
    assert!(session
        .encrypt_new(id, &json!({"type": "login", "name": ""}).to_string())
        .is_err());
}

#[wasm_bindgen_test]
fn a_site_icon_is_kept_listed_and_checked() {
    const ICON: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    let fixture = fixture();
    let session = open(&fixture);
    let id = "55555555-5555-4555-8555-555555555555";
    let fields = json!({
        "type": "login", "name": "GitHub", "username": "alex", "password": "pw",
        "urls": ["https://github.com"], "notes": "", "totp": "", "icon": ICON
    });
    let made: Value =
        serde_json::from_str(&ok(session.encrypt_new(id, &fields.to_string()))).unwrap();
    let list: Value = serde_json::from_str(&ok(session.list_entry(
        id,
        "login",
        s(&made["ciphertext"]),
        s(&made["nonce"]),
    )))
    .unwrap();
    assert_eq!(list["icon"], ICON);

    // An edit of something else keeps it; one that is not a small PNG is refused.
    let patched: Value = serde_json::from_str(&ok(session.encrypt_patch(
        id,
        "login",
        s(&made["ciphertext"]),
        s(&made["nonce"]),
        &json!({"password": "newer"}).to_string(),
        1.8e9,
    )))
    .unwrap();
    let after = json!({"id": id, "item_type": "login", "ciphertext": patched["ciphertext"], "nonce": patched["nonce"]});
    assert_eq!(view(&session, &after)["icon"], ICON);
    assert!(session
        .encrypt_patch(
            id,
            "login",
            s(&made["ciphertext"]),
            s(&made["nonce"]),
            &json!({"icon": "https://github.com/favicon.ico"}).to_string(),
            1.8e9
        )
        .is_err());
}

#[wasm_bindgen_test]
fn the_trash_and_old_passwords_work_through_the_binding() {
    const NOW: f64 = 1.8e9;
    let fixture = fixture();
    let session = open(&fixture);
    let login = item(&fixture, "login");
    let id = s(&login["id"]);
    let with = |sealed: String| -> Value {
        let sealed: Value = serde_json::from_str(&sealed).unwrap();
        json!({"id": id, "item_type": "login", "ciphertext": sealed["ciphertext"], "nonce": sealed["nonce"]})
    };
    let bytes = |item: &Value| {
        (
            s(&item["ciphertext"]).to_string(),
            s(&item["nonce"]).to_string(),
        )
    };

    let edit = json!({"password": "brand-new-password"}).to_string();
    let (c, n) = bytes(login);
    let changed = with(ok(session.encrypt_patch(id, "login", &c, &n, &edit, NOW)));
    let shown = view(&session, &changed);
    assert_eq!(
        shown["password_history"],
        json!([{"changed_at": 1_800_000_000}])
    );
    assert!(!shown.to_string().contains("hunter2-hunter2"));
    let (c, n) = bytes(&changed);
    assert_eq!(
        ok(session.old_password(id, "login", &c, &n, NOW)),
        "hunter2-hunter2"
    );
    assert!(session.old_password(id, "login", &c, &n, 5.0).is_err());

    let trashed = with(ok(session.encrypt_trashed(id, "login", &c, &n, NOW)));
    let (c, n) = bytes(&trashed);
    let entry: Value = serde_json::from_str(&ok(session.list_entry(id, "login", &c, &n))).unwrap();
    assert_eq!(entry["trashed_at"], 1_800_000_000);
    let restored = with(ok(session.encrypt_restored(id, "login", &c, &n)));
    assert_eq!(view(&session, &restored), shown);

    let (c, n) = bytes(&restored);
    let cleared = with(ok(
        session.encrypt_without_old_passwords(id, "login", &c, &n)
    ));
    assert!(view(&session, &cleared).get("password_history").is_none());

    assert_eq!(trash_days_left(NOW, NOW), 30);
    assert_eq!(trash_days_left(NOW, NOW + 30.0 * 86_400.0), 0);
    assert_eq!(trash_days_left(f64::NAN, NOW), 30);
}

#[wasm_bindgen_test]
fn a_copy_opens_under_its_own_id_only() {
    let fixture = fixture();
    let session = open(&fixture);
    let login = item(&fixture, "login");
    let new_id = "66666666-6666-4666-8666-666666666666";
    let sealed: Value = serde_json::from_str(&ok(session.encrypt_copy(
        s(&login["id"]),
        "login",
        s(&login["ciphertext"]),
        s(&login["nonce"]),
        new_id,
        " (conflict copy)",
    )))
    .unwrap();
    let copy = json!({"id": new_id, "item_type": "login", "ciphertext": sealed["ciphertext"], "nonce": sealed["nonce"]});
    let shown = view(&session, &copy);
    assert_eq!(shown["name"], "AWS Root Console (conflict copy)");
    assert_eq!(shown["password"], "hunter2-hunter2");
    assert_eq!(shown["from_a_newer_app"], json!({"keep": true}));
    // The copy is bound to the new id, not the old one.
    assert!(session
        .view(
            s(&login["id"]),
            "login",
            s(&sealed["ciphertext"]),
            s(&sealed["nonce"])
        )
        .is_err());
}

#[wasm_bindgen_test]
fn refresh_tokens_wrap_under_the_vault_key() {
    let session = open(&fixture());
    let sealed: Value =
        serde_json::from_str(&ok(session.wrap_refresh_token("refresh-token-value-1234"))).unwrap();
    assert_eq!(
        ok(session.unwrap_refresh_token(s(&sealed["ciphertext"]), s(&sealed["nonce"]))),
        "refresh-token-value-1234"
    );
}

#[wasm_bindgen_test]
fn the_generator_and_strength_helpers_work() {
    let options = json!({"length": 18, "uppercase": true, "lowercase": true, "digits": true, "symbols": false}).to_string();
    let password = ok(generate_password(&options));
    assert_eq!(password.len(), 18);
    assert!(password.chars().all(|c| c.is_ascii_alphanumeric()));
    assert!(ok(options_entropy_bits(&options)) > 100.0);
    assert_eq!(
        ok(normalize_totp_secret("jbsw y3dp-ehpk 3pxp")),
        "JBSWY3DPEHPK3PXP"
    );
    assert!(normalize_totp_secret("not base32 !!").is_err());
}

/// Not a pass/fail on speed: it prints how long the real parameters take here, because
/// unlock time is a product decision (m = 64 MiB, t = 3, p = 4 on the desktop).
#[wasm_bindgen_test]
fn argon2_at_the_real_parameters_finishes() {
    let kdf = json!({"version": 1, "algorithm": "argon2id", "m_cost": 65536, "t_cost": 3, "p_cost": 4, "salt": [9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9]}).to_string();
    let start = js_sys::Date::now();
    let pending = ok(PendingUnlock::derive("a master password", &kdf));
    let elapsed = js_sys::Date::now() - start;
    log(&format!("ARGON2_MS={elapsed}"));
    assert_eq!(ok(pending.auth_key()).len(), 44);
    assert!(elapsed < 60_000.0);
}
