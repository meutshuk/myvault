//! The other direction of the cross-compat check: an item and an Auth Key written by the
//! WebAssembly build (`crates/myvault-wasm/scripts/reverse-fixture.mjs`) must open and
//! match here, in the native code the desktop app uses.

use base64::Engine;
use myvault_core::crypto::{self, Envelope, KdfParams, SCHEMA_VERSION};
use serde_json::Value;

const FIXTURE: &str = include_str!("../../myvault-wasm/tests/fixtures/wasm_vault.json");

fn decode(text: &str) -> Vec<u8> {
    base64::engine::general_purpose::STANDARD
        .decode(text)
        .unwrap()
}

#[test]
fn what_the_wasm_build_wrote_opens_natively() {
    let fixture: Value = serde_json::from_str(FIXTURE).unwrap();

    // Same password and KDF params give the same Auth Key on both sides.
    let params: KdfParams = serde_json::from_value(fixture["kdf_params"].clone()).unwrap();
    let master =
        crypto::derive_master_key(fixture["password"].as_str().unwrap().as_bytes(), &params)
            .unwrap();
    let auth = crypto::derive_auth_key(&master).unwrap();
    assert_eq!(
        base64::engine::general_purpose::STANDARD.encode(&auth[..]),
        fixture["auth_key"].as_str().unwrap()
    );

    // An item the WASM side encrypted decrypts here and holds what was written.
    let key: Vec<u8> = (0..32)
        .map(|i| {
            u8::from_str_radix(
                &fixture["vault_key_hex"].as_str().unwrap()[i * 2..i * 2 + 2],
                16,
            )
            .unwrap()
        })
        .collect();
    let key: [u8; 32] = key.try_into().unwrap();
    let item = &fixture["item"];
    let aad = crypto::item_aad(
        item["id"].as_str().unwrap(),
        item["item_type"].as_str().unwrap(),
        SCHEMA_VERSION,
    );
    let plain = crypto::decrypt(
        &key,
        &Envelope {
            nonce: decode(item["nonce"].as_str().unwrap()),
            ciphertext: decode(item["ciphertext"].as_str().unwrap()),
        },
        &aad,
    )
    .unwrap();
    let value: Value = serde_json::from_slice(&plain).unwrap();
    assert_eq!(value["name"], fixture["expected"]["name"]);
    assert_eq!(value["password"], fixture["expected"]["password"]);
    assert_eq!(value["type"], "login");
}
