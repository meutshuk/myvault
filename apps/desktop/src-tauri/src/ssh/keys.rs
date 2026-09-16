use std::sync::Arc;

use russh::keys::PrivateKeyWithHashAlg;
use ssh_key::{
    getrandom::SysRng, rand_core::UnwrapErr, Algorithm, EcdsaCurve, HashAlg, LineEnding, PrivateKey,
};

use crate::error::{AppError, Result};

pub const KEY_TYPE_ED25519: &str = "ssh-ed25519";
pub const KEY_TYPE_ECDSA_P256: &str = "ecdsa-sha2-nistp256";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GeneratedKey {
    pub key_type: String,
    pub public_key: String,
    pub private_key: String,
}

pub fn generate(key_type: &str) -> Result<GeneratedKey> {
    let algorithm = match key_type {
        KEY_TYPE_ED25519 => Algorithm::Ed25519,
        KEY_TYPE_ECDSA_P256 => Algorithm::Ecdsa {
            curve: EcdsaCurve::NistP256,
        },
        _ => return Err(AppError::InvalidInput),
    };
    let mut rng = UnwrapErr(SysRng);
    let private_key = PrivateKey::random(&mut rng, algorithm).map_err(|_| AppError::Crypto)?;
    describe(&private_key)
}

pub fn import(private_key_pem: &str, passphrase: &str) -> Result<GeneratedKey> {
    describe(&parse_for_auth(private_key_pem, passphrase)?)
}

pub fn parse_for_auth(private_key_pem: &str, passphrase: &str) -> Result<PrivateKey> {
    let parsed = PrivateKey::from_openssh(private_key_pem).map_err(|_| AppError::InvalidInput)?;
    if parsed.is_encrypted() {
        if passphrase.is_empty() {
            return Err(AppError::InvalidInput);
        }
        return parsed
            .decrypt(passphrase)
            .map_err(|_| AppError::InvalidInput);
    }
    Ok(parsed)
}

pub fn to_auth_key(private_key: &PrivateKey) -> PrivateKeyWithHashAlg {
    let hash = if private_key.algorithm().is_rsa() {
        Some(HashAlg::Sha256)
    } else {
        None
    };
    PrivateKeyWithHashAlg::new(Arc::new(private_key.clone()), hash)
}

pub fn key_type_name(public_key: &ssh_key::PublicKey) -> String {
    public_key
        .to_openssh()
        .ok()
        .and_then(|line| line.split_whitespace().next().map(str::to_string))
        .unwrap_or_default()
}

fn describe(private_key: &PrivateKey) -> Result<GeneratedKey> {
    let public_key = private_key
        .public_key()
        .to_openssh()
        .map_err(|_| AppError::Crypto)?;
    let key_type = public_key
        .split_whitespace()
        .next()
        .unwrap_or_default()
        .to_string();
    if key_type.is_empty() {
        return Err(AppError::Crypto);
    }
    let private_key = private_key
        .to_openssh(LineEnding::LF)
        .map_err(|_| AppError::Crypto)?
        .to_string();
    Ok(GeneratedKey {
        key_type,
        public_key,
        private_key,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_a_usable_ed25519_keypair() {
        let generated = generate(KEY_TYPE_ED25519).unwrap();
        assert_eq!(generated.key_type, "ssh-ed25519");
        assert!(generated.public_key.starts_with("ssh-ed25519 "));
        assert!(generated.private_key.contains("OPENSSH PRIVATE KEY"));

        let reparsed = parse_for_auth(&generated.private_key, "").unwrap();
        assert_eq!(
            reparsed.public_key().to_openssh().unwrap(),
            generated.public_key
        );
    }

    #[test]
    fn generates_a_usable_ecdsa_keypair() {
        let generated = generate(KEY_TYPE_ECDSA_P256).unwrap();
        assert_eq!(generated.key_type, "ecdsa-sha2-nistp256");
        assert!(generated.public_key.starts_with("ecdsa-sha2-nistp256 "));
    }

    #[test]
    fn generated_keys_are_unique() {
        let first = generate(KEY_TYPE_ED25519).unwrap();
        let second = generate(KEY_TYPE_ED25519).unwrap();
        assert_ne!(first.public_key, second.public_key);
    }

    #[test]
    fn unsupported_key_types_are_rejected() {
        assert!(matches!(generate("ssh-dss"), Err(AppError::InvalidInput)));
    }

    #[test]
    fn imports_an_unencrypted_openssh_key() {
        let generated = generate(KEY_TYPE_ED25519).unwrap();
        let imported = import(&generated.private_key, "").unwrap();
        assert_eq!(imported.public_key, generated.public_key);
        assert_eq!(imported.key_type, generated.key_type);
    }

    #[test]
    fn rejects_garbage_key_material() {
        assert!(matches!(
            import("not a key", ""),
            Err(AppError::InvalidInput)
        ));
    }

    #[test]
    fn requires_a_passphrase_for_encrypted_keys() {
        let generated = generate(KEY_TYPE_ED25519).unwrap();
        let parsed = parse_for_auth(&generated.private_key, "").unwrap();
        let encrypted = parsed.encrypt(&mut UnwrapErr(SysRng), "hunter42").unwrap();
        let encrypted_pem = encrypted.to_openssh(LineEnding::LF).unwrap().to_string();

        assert!(matches!(
            import(&encrypted_pem, ""),
            Err(AppError::InvalidInput)
        ));
        assert!(matches!(
            import(&encrypted_pem, "wrong"),
            Err(AppError::InvalidInput)
        ));

        let imported = import(&encrypted_pem, "hunter42").unwrap();
        assert_eq!(imported.public_key, generated.public_key);
    }
}
