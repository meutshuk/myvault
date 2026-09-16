use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use argon2::{Algorithm, Argon2, Params, Version};
use hkdf::Hkdf;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use zeroize::Zeroizing;

use crate::error::{AppError, Result};

pub const KEY_LEN: usize = 32;
pub const NONCE_LEN: usize = 12;
pub const SALT_LEN: usize = 16;
pub const SCHEMA_VERSION: u32 = 1;
pub const KDF_VERSION: u8 = 1;
pub const KDF_ALGORITHM: &str = "argon2id";
pub const AUTH_KEY_LEN: usize = 32;
const AUTH_KEY_INFO: &[u8] = b"myvault-auth-v1";
const SYNC_TOKEN_AAD: &[u8] = b"myvault:sync-refresh-token";

pub type Key = Zeroizing<[u8; KEY_LEN]>;
pub type AuthKey = Zeroizing<[u8; AUTH_KEY_LEN]>;

pub fn random_bytes<const N: usize>() -> Result<[u8; N]> {
    let mut buf = [0u8; N];
    getrandom::fill(&mut buf).map_err(|_| AppError::Crypto)?;
    Ok(buf)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct KdfParams {
    pub version: u8,
    pub algorithm: String,
    pub m_cost: u32,
    pub t_cost: u32,
    pub p_cost: u32,
    pub salt: Vec<u8>,
}

impl KdfParams {
    pub fn recommended() -> Result<Self> {
        Ok(Self {
            version: KDF_VERSION,
            algorithm: KDF_ALGORITHM.to_string(),
            m_cost: 64 * 1024,
            t_cost: 3,
            p_cost: 4,
            salt: random_bytes::<SALT_LEN>()?.to_vec(),
        })
    }

    #[cfg(test)]
    pub fn for_tests() -> Self {
        Self {
            version: KDF_VERSION,
            algorithm: KDF_ALGORITHM.to_string(),
            m_cost: 512,
            t_cost: 1,
            p_cost: 1,
            salt: random_bytes::<SALT_LEN>().expect("os rng").to_vec(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Envelope {
    pub nonce: Vec<u8>,
    pub ciphertext: Vec<u8>,
}

pub fn derive_master_key(password: &[u8], params: &KdfParams) -> Result<Key> {
    if params.algorithm != KDF_ALGORITHM || params.version != KDF_VERSION || params.salt.len() < 8 {
        return Err(AppError::Crypto);
    }
    let argon_params = Params::new(params.m_cost, params.t_cost, params.p_cost, Some(KEY_LEN))
        .map_err(|_| AppError::Crypto)?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, argon_params);
    let mut key = Zeroizing::new([0u8; KEY_LEN]);
    argon2
        .hash_password_into(password, &params.salt, &mut key[..])
        .map_err(|_| AppError::Crypto)?;
    Ok(key)
}

pub fn generate_key() -> Result<Key> {
    Ok(Zeroizing::new(random_bytes::<KEY_LEN>()?))
}

pub fn derive_auth_key(master_key: &[u8; KEY_LEN]) -> Result<AuthKey> {
    let hkdf = Hkdf::<Sha256>::new(None, master_key);
    let mut out = Zeroizing::new([0u8; AUTH_KEY_LEN]);
    hkdf.expand(AUTH_KEY_INFO, &mut out[..])
        .map_err(|_| AppError::Crypto)?;
    Ok(out)
}

pub fn sync_token_aad() -> Vec<u8> {
    SYNC_TOKEN_AAD.to_vec()
}

pub fn wrap_refresh_token(vault_key: &[u8; KEY_LEN], token: &str) -> Result<Envelope> {
    encrypt(vault_key, token.as_bytes(), &sync_token_aad())
}

pub fn unwrap_refresh_token(vault_key: &[u8; KEY_LEN], envelope: &Envelope) -> Result<String> {
    let plaintext = decrypt(vault_key, envelope, &sync_token_aad())?;
    String::from_utf8(plaintext.to_vec()).map_err(|_| AppError::Decryption)
}

pub fn encrypt(key: &[u8; KEY_LEN], plaintext: &[u8], aad: &[u8]) -> Result<Envelope> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| AppError::Crypto)?;
    let nonce_bytes = random_bytes::<NONCE_LEN>()?;
    let nonce = Nonce::from(nonce_bytes);
    let ciphertext = cipher
        .encrypt(
            &nonce,
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| AppError::Crypto)?;
    Ok(Envelope {
        nonce: nonce_bytes.to_vec(),
        ciphertext,
    })
}

pub fn decrypt(key: &[u8; KEY_LEN], envelope: &Envelope, aad: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if envelope.nonce.len() != NONCE_LEN {
        return Err(AppError::Decryption);
    }
    let nonce_bytes: [u8; NONCE_LEN] = envelope
        .nonce
        .as_slice()
        .try_into()
        .map_err(|_| AppError::Decryption)?;
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| AppError::Crypto)?;
    let nonce = Nonce::from(nonce_bytes);
    let plaintext = cipher
        .decrypt(
            &nonce,
            Payload {
                msg: &envelope.ciphertext,
                aad,
            },
        )
        .map_err(|_| AppError::Decryption)?;
    Ok(Zeroizing::new(plaintext))
}

pub fn wrap_aad(params_version: u8) -> Vec<u8> {
    format!("myvault:vault-key-wrap:v{params_version}").into_bytes()
}

pub fn wrap_vault_key(
    master_key: &[u8; KEY_LEN],
    vault_key: &[u8; KEY_LEN],
    params_version: u8,
) -> Result<Envelope> {
    encrypt(master_key, &vault_key[..], &wrap_aad(params_version))
}

pub fn unwrap_vault_key(
    master_key: &[u8; KEY_LEN],
    envelope: &Envelope,
    params_version: u8,
) -> Result<Key> {
    let plaintext = decrypt(master_key, envelope, &wrap_aad(params_version))?;
    let bytes: [u8; KEY_LEN] = plaintext
        .as_slice()
        .try_into()
        .map_err(|_| AppError::Decryption)?;
    Ok(Zeroizing::new(bytes))
}

pub fn item_aad(item_id: &str, item_type: &str, schema_version: u32) -> Vec<u8> {
    format!("myvault:item:v{schema_version}:{item_type}:{item_id}").into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypt_decrypt_roundtrip_with_aad() {
        let key = generate_key().unwrap();
        let aad = item_aad("id-1", "login", SCHEMA_VERSION);
        let envelope = encrypt(&key, b"correct horse battery staple", &aad).unwrap();
        let plaintext = decrypt(&key, &envelope, &aad).unwrap();
        assert_eq!(&plaintext[..], b"correct horse battery staple");
    }

    #[test]
    fn tampered_ciphertext_is_rejected() {
        let key = generate_key().unwrap();
        let aad = item_aad("id-1", "login", SCHEMA_VERSION);
        let mut envelope = encrypt(&key, b"secret", &aad).unwrap();
        envelope.ciphertext[0] ^= 0x01;
        assert!(matches!(
            decrypt(&key, &envelope, &aad),
            Err(AppError::Decryption)
        ));
    }

    #[test]
    fn wrong_key_is_rejected() {
        let key = generate_key().unwrap();
        let other = generate_key().unwrap();
        let aad = item_aad("id-1", "login", SCHEMA_VERSION);
        let envelope = encrypt(&key, b"secret", &aad).unwrap();
        assert!(matches!(
            decrypt(&other, &envelope, &aad),
            Err(AppError::Decryption)
        ));
    }

    #[test]
    fn wrong_aad_is_rejected() {
        let key = generate_key().unwrap();
        let envelope = encrypt(&key, b"secret", &item_aad("id-1", "login", 1)).unwrap();
        let wrong = item_aad("id-2", "login", 1);
        assert!(matches!(
            decrypt(&key, &envelope, &wrong),
            Err(AppError::Decryption)
        ));
    }

    #[test]
    fn truncated_nonce_is_rejected() {
        let key = generate_key().unwrap();
        let aad = item_aad("id-1", "login", 1);
        let mut envelope = encrypt(&key, b"secret", &aad).unwrap();
        envelope.nonce.truncate(8);
        assert!(matches!(
            decrypt(&key, &envelope, &aad),
            Err(AppError::Decryption)
        ));
    }

    #[test]
    fn nonces_are_unique_per_encryption() {
        let key = generate_key().unwrap();
        let aad = item_aad("id-1", "login", 1);
        let first = encrypt(&key, b"same plaintext", &aad).unwrap();
        let second = encrypt(&key, b"same plaintext", &aad).unwrap();
        assert_ne!(first.nonce, second.nonce);
        assert_ne!(first.ciphertext, second.ciphertext);
    }

    #[test]
    fn vault_key_wrap_roundtrip() {
        let master = generate_key().unwrap();
        let vault = generate_key().unwrap();
        let envelope = wrap_vault_key(&master, &vault, KDF_VERSION).unwrap();
        let unwrapped = unwrap_vault_key(&master, &envelope, KDF_VERSION).unwrap();
        assert_eq!(&vault[..], &unwrapped[..]);
    }

    #[test]
    fn vault_key_unwrap_with_wrong_master_key_fails() {
        let master = generate_key().unwrap();
        let other = generate_key().unwrap();
        let vault = generate_key().unwrap();
        let envelope = wrap_vault_key(&master, &vault, KDF_VERSION).unwrap();
        assert!(matches!(
            unwrap_vault_key(&other, &envelope, KDF_VERSION),
            Err(AppError::Decryption)
        ));
    }

    #[test]
    fn derived_key_is_deterministic_for_same_params() {
        let params = KdfParams::for_tests();
        let first = derive_master_key(b"master password", &params).unwrap();
        let second = derive_master_key(b"master password", &params).unwrap();
        assert_eq!(&first[..], &second[..]);
    }

    #[test]
    fn derived_key_differs_for_different_salt() {
        let params = KdfParams::for_tests();
        let mut other = params.clone();
        other.salt = KdfParams::for_tests().salt;
        let first = derive_master_key(b"master password", &params).unwrap();
        let second = derive_master_key(b"master password", &other).unwrap();
        assert_ne!(&first[..], &second[..]);
    }

    #[test]
    fn unsupported_kdf_params_are_rejected() {
        let mut params = KdfParams::for_tests();
        params.algorithm = "pbkdf2".to_string();
        assert!(matches!(
            derive_master_key(b"pw", &params),
            Err(AppError::Crypto)
        ));

        let mut short_salt = KdfParams::for_tests();
        short_salt.salt = vec![1, 2, 3];
        assert!(matches!(
            derive_master_key(b"pw", &short_salt),
            Err(AppError::Crypto)
        ));
    }

    #[test]
    fn auth_key_is_deterministic_and_distinct_from_the_master_key() {
        let master = generate_key().unwrap();
        let first = derive_auth_key(&master).unwrap();
        let second = derive_auth_key(&master).unwrap();
        assert_eq!(&first[..], &second[..]);
        assert_ne!(&first[..], &master[..]);
    }

    #[test]
    fn auth_key_differs_for_different_master_keys() {
        let first = derive_auth_key(&generate_key().unwrap()).unwrap();
        let second = derive_auth_key(&generate_key().unwrap()).unwrap();
        assert_ne!(&first[..], &second[..]);
    }

    #[test]
    fn refresh_tokens_wrap_and_unwrap_with_the_vault_key() {
        let vault = generate_key().unwrap();
        let wrapped = wrap_refresh_token(&vault, "refresh-token-value").unwrap();
        assert_eq!(
            unwrap_refresh_token(&vault, &wrapped).unwrap(),
            "refresh-token-value"
        );

        let other = generate_key().unwrap();
        assert!(unwrap_refresh_token(&other, &wrapped).is_err());
    }
}
