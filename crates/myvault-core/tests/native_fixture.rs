//! A vault written by the native code, kept as a file so the WebAssembly build can be
//! checked against it (`crates/myvault-wasm/tests`). This test also proves the native
//! code still reads the file, so neither side can drift without a test failing.
//!
//! Regenerate with `MYVAULT_WRITE_FIXTURES=1 cargo test -p myvault-core --test native_fixture`.
//! The fixture uses cheap Argon2 settings and throwaway secrets; it is not a real vault.

use std::path::PathBuf;

use base64::Engine;
use myvault_core::crypto::{self, Envelope, KdfParams, SCHEMA_VERSION};
use serde_json::{json, Value};

const PASSWORD: &str = "correct horse battery staple";
const SALT: [u8; 16] = [7; 16];
const VAULT_KEY: [u8; 32] = [42; 32];

fn path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../myvault-wasm/tests/fixtures/native_vault.json")
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn params() -> KdfParams {
    let mut params = KdfParams::for_tests();
    params.salt = SALT.to_vec();
    params
}

fn seal(id: &str, item_type: &str, payload: &Value) -> Value {
    let aad = crypto::item_aad(id, item_type, SCHEMA_VERSION);
    let envelope = crypto::encrypt(&VAULT_KEY, payload.to_string().as_bytes(), &aad).unwrap();
    json!({
        "id": id, "item_type": item_type,
        "ciphertext": b64(&envelope.ciphertext), "nonce": b64(&envelope.nonce),
        "plaintext": payload,
    })
}

fn build() -> Value {
    let params = params();
    let master = crypto::derive_master_key(PASSWORD.as_bytes(), &params).unwrap();
    let wrapped = crypto::wrap_vault_key(&master, &VAULT_KEY, params.version).unwrap();
    let auth = crypto::derive_auth_key(&master).unwrap();
    json!({
        "password": PASSWORD,
        "kdf_params": serde_json::to_value(&params).unwrap(),
        "auth_key": b64(&auth[..]),
        "wrapped_vault_key": b64(&wrapped.ciphertext),
        "wrapped_nonce": b64(&wrapped.nonce),
        "vault_key_hex": VAULT_KEY.iter().map(|b| format!("{b:02x}")).collect::<String>(),
        "items": [
            seal("11111111-1111-4111-8111-111111111111", "login", &json!({
                "type": "login", "schema_version": 1, "name": "AWS Root Console",
                "username": "ops-security@acme.dev", "password": "hunter2-hunter2",
                "urls": ["https://console.aws.amazon.com"], "notes": "n",
                "totp": "JBSWY3DPEHPK3PXP", "favorite": true, "folder_id": null,
                "from_a_newer_app": {"keep": true}
            })),
            seal("22222222-2222-4222-8222-222222222222", "card", &json!({
                "type": "card", "schema_version": 1, "name": "Corporate Visa",
                "cardholder_name": "Alex Rivera", "number": "4111111111111111",
                "exp_month": "08", "exp_year": "2028", "code": "123", "pin": "", "notes": ""
            })),
            seal("33333333-3333-4333-8333-333333333333", "ssh_key", &json!({
                "type": "ssh_key", "schema_version": 1, "name": "deploy", "key_type": "ed25519",
                "public_key": "ssh-ed25519 AAAAC3", "private_key": "-----BEGIN PRIVATE KEY-----",
                "passphrase": "s3cret-passphrase", "notes": ""
            })),
        ],
    })
}

#[test]
fn the_native_fixture_is_current_and_opens() {
    if std::env::var("MYVAULT_WRITE_FIXTURES").is_ok() {
        std::fs::write(
            path(),
            serde_json::to_string_pretty(&build()).unwrap() + "\n",
        )
        .unwrap();
    }
    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(path()).unwrap()).unwrap();

    // Opens with the password, the way a sign-in does.
    let params: KdfParams = serde_json::from_value(fixture["kdf_params"].clone()).unwrap();
    let master = crypto::derive_master_key(PASSWORD.as_bytes(), &params).unwrap();
    assert_eq!(
        b64(&crypto::derive_auth_key(&master).unwrap()[..]),
        fixture["auth_key"].as_str().unwrap()
    );
    // Items written by this code decrypt to the plaintext stored beside them.
    for item in fixture["items"].as_array().unwrap() {
        let decode = |key: &str| -> Vec<u8> {
            let text = item[key].as_str().unwrap();
            decode_b64(text)
        };
        let aad = crypto::item_aad(
            item["id"].as_str().unwrap(),
            item["item_type"].as_str().unwrap(),
            SCHEMA_VERSION,
        );
        let plain = crypto::decrypt(
            &VAULT_KEY,
            &Envelope {
                nonce: decode("nonce"),
                ciphertext: decode("ciphertext"),
            },
            &aad,
        )
        .unwrap();
        let value: Value = serde_json::from_slice(&plain).unwrap();
        assert_eq!(value, item["plaintext"]);
    }
}

fn decode_b64(text: &str) -> Vec<u8> {
    base64::engine::general_purpose::STANDARD
        .decode(text)
        .unwrap()
}
