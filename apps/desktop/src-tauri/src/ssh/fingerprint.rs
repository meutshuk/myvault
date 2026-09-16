use ssh_key::{HashAlg, PublicKey};

use crate::vault::SshHostKey;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostKeyDecision {
    Trusted,
    Unknown,
    Mismatch,
}

pub fn fingerprint_of(public_key: &PublicKey) -> String {
    public_key.fingerprint(HashAlg::Sha256).to_string()
}

pub fn decide(
    known: &[SshHostKey],
    presented_key_type: &str,
    presented_fingerprint: &str,
) -> HostKeyDecision {
    if known.iter().any(|entry| {
        entry.key_type == presented_key_type && entry.fingerprint == presented_fingerprint
    }) {
        return HostKeyDecision::Trusted;
    }
    if known.is_empty() {
        return HostKeyDecision::Unknown;
    }
    HostKeyDecision::Mismatch
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ssh::keys::{self, KEY_TYPE_ED25519};

    fn generated_public_key() -> PublicKey {
        let generated = keys::generate(KEY_TYPE_ED25519).unwrap();
        PublicKey::from_openssh(&generated.public_key).unwrap()
    }

    fn known_entry(key_type: &str, fingerprint: &str) -> SshHostKey {
        SshHostKey {
            key_type: key_type.to_string(),
            fingerprint: fingerprint.to_string(),
            added_at: "2026-01-01T00:00:00.000Z".to_string(),
        }
    }

    #[test]
    fn produces_openssh_sha256_fingerprints() {
        let fingerprint = fingerprint_of(&generated_public_key());
        assert!(fingerprint.starts_with("SHA256:"));
    }

    #[test]
    fn unknown_when_no_keys_are_known() {
        let decision = decide(&[], "ssh-ed25519", "SHA256:abc");
        assert_eq!(decision, HostKeyDecision::Unknown);
    }

    #[test]
    fn trusted_on_exact_match() {
        let known = vec![known_entry("ssh-ed25519", "SHA256:abc")];
        assert_eq!(
            decide(&known, "ssh-ed25519", "SHA256:abc"),
            HostKeyDecision::Trusted
        );
    }

    #[test]
    fn mismatch_when_fingerprint_differs() {
        let known = vec![known_entry("ssh-ed25519", "SHA256:abc")];
        assert_eq!(
            decide(&known, "ssh-ed25519", "SHA256:changed"),
            HostKeyDecision::Mismatch
        );
    }

    #[test]
    fn mismatch_when_a_different_key_type_is_offered() {
        let known = vec![known_entry("ssh-ed25519", "SHA256:abc")];
        assert_eq!(
            decide(&known, "ssh-rsa", "SHA256:abc"),
            HostKeyDecision::Mismatch
        );
    }

    #[test]
    fn trusted_when_any_known_entry_matches() {
        let known = vec![
            known_entry("ssh-rsa", "SHA256:old"),
            known_entry("ssh-ed25519", "SHA256:abc"),
        ];
        assert_eq!(
            decide(&known, "ssh-ed25519", "SHA256:abc"),
            HostKeyDecision::Trusted
        );
    }
}
