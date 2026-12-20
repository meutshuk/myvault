//! One-time codes (TOTP, RFC 6238) for logins.
//!
//! A login stores what the website gave the user: either the base32 secret or the
//! whole `otpauth://totp/...` link. Codes are made here, in Rust, from the stored
//! value; the secret is never sent to the webview.

use std::ops::RangeInclusive;
#[cfg(not(target_arch = "wasm32"))]
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use totp_rs::{Builder, Secret, Totp};

use crate::error::{CoreError, Result};

/// 80 bits, the size Google Authenticator and many sites hand out. totp-rs's checked
/// constructor insists on 128, which would refuse those, so the checks are done here.
const SECRET_BYTES: RangeInclusive<usize> = 10..=256;
const DIGITS: RangeInclusive<u8> = 6..=8;
const PERIOD_SECS: RangeInclusive<u64> = 15..=120;
const URI_SCHEME: &str = "otpauth:";

/// The code to show now and how long it stays good.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TotpCode {
    pub code: String,
    /// Seconds each code lasts.
    pub period: u64,
    /// Seconds until the next code.
    pub remaining_secs: u64,
}

fn is_link(input: &str) -> bool {
    input
        .get(..URI_SCHEME.len())
        .is_some_and(|start| start.eq_ignore_ascii_case(URI_SCHEME))
}

/// The form that is stored. A link is kept as it is, trimmed. A secret loses the
/// spaces, dashes and padding that sites add for reading, and is made upper case.
pub fn normalize(input: &str) -> String {
    let input = input.trim();
    if is_link(input) {
        return input.to_string();
    }
    input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-' && *c != '=')
        .flat_map(char::to_uppercase)
        .collect()
}

fn parse(input: &str) -> Result<Totp> {
    let input = normalize(input);
    let totp = if is_link(&input) {
        Totp::from_url_unchecked(&input).map_err(|_| CoreError::InvalidTotp)?
    } else {
        let secret = Secret::try_from_base32(&input).map_err(|_| CoreError::InvalidTotp)?;
        Builder::new().with_secret(secret).build_noncompliant()
    };
    // Only SHA-1, SHA-256 and SHA-512 exist in this build, so the algorithm is
    // already one of those; the rest is checked here.
    if !SECRET_BYTES.contains(&totp.secret().as_bytes().len())
        || !DIGITS.contains(&totp.digits())
        || !PERIOD_SECS.contains(&totp.step())
    {
        return Err(CoreError::InvalidTotp);
    }
    Ok(totp)
}

/// Empty means no one-time codes. Anything else must be a usable secret or link.
pub fn validate(input: &str) -> Result<()> {
    if normalize(input).is_empty() {
        return Ok(());
    }
    parse(input).map(|_| ())
}

/// The code for a moment given as seconds since 1970.
pub fn code_at(input: &str, unix_time: u64) -> Result<TotpCode> {
    let totp = parse(input)?;
    let period = totp.step();
    Ok(TotpCode {
        code: totp.generate(unix_time).to_string(),
        period,
        remaining_secs: period - unix_time % period,
    })
}

/// Not built for WebAssembly, where there is no system clock: callers pass the time
/// to `code_at` instead.
#[cfg(not(target_arch = "wasm32"))]
pub fn current_code(input: &str) -> Result<TotpCode> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| CoreError::Internal)?
        .as_secs();
    code_at(input, now)
}

#[cfg(test)]
mod tests {
    use super::*;

    // RFC 6238 appendix B: the secret is the ASCII string "12345678901234567890"
    // (SHA-1), "...90123456789012" (SHA-256) and the same repeated to 64 bytes (SHA-512).
    const SHA1_SECRET: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

    fn link(extra: &str) -> String {
        format!(
            "otpauth://totp/Example:alex@example.com?secret={SHA1_SECRET}&issuer=Example{extra}"
        )
    }

    #[test]
    fn it_matches_the_rfc_6238_sha1_vector() {
        let link = link("&digits=8");
        assert_eq!(code_at(&link, 59).unwrap().code, "94287082");
        assert_eq!(code_at(&link, 1111111109).unwrap().code, "07081804");
        assert_eq!(code_at(&link, 1111111111).unwrap().code, "14050471");
        assert_eq!(code_at(&link, 1234567890).unwrap().code, "89005924");
        assert_eq!(code_at(&link, 2000000000).unwrap().code, "69279037");
    }

    #[test]
    fn it_matches_the_rfc_6238_sha256_and_sha512_vectors() {
        let sha256 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA";
        let link256 = format!("otpauth://totp/x?secret={sha256}&algorithm=SHA256&digits=8");
        assert_eq!(code_at(&link256, 59).unwrap().code, "46119246");
        assert_eq!(code_at(&link256, 1111111109).unwrap().code, "68084774");

        let sha512 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA";
        let link512 = format!("otpauth://totp/x?secret={sha512}&algorithm=SHA512&digits=8");
        assert_eq!(code_at(&link512, 59).unwrap().code, "90693936");
        assert_eq!(code_at(&link512, 1111111109).unwrap().code, "25091201");
    }

    #[test]
    fn a_bare_secret_gives_six_digit_codes_every_thirty_seconds() {
        let first = code_at(SHA1_SECRET, 59).unwrap();
        assert_eq!(first.code, "287082");
        assert_eq!(first.period, 30);
        assert_eq!(first.remaining_secs, 1);

        // The same code all through the step, the next one after it.
        assert_eq!(code_at(SHA1_SECRET, 30).unwrap().code, "287082");
        assert_eq!(code_at(SHA1_SECRET, 30).unwrap().remaining_secs, 30);
        assert_ne!(code_at(SHA1_SECRET, 60).unwrap().code, "287082");
    }

    #[test]
    fn leading_zeros_are_kept() {
        // 1111111109 gives 081804 at six digits.
        assert_eq!(code_at(SHA1_SECRET, 1111111109).unwrap().code, "081804");
    }

    #[test]
    fn a_secret_is_cleaned_up_before_it_is_stored() {
        assert_eq!(normalize("  gezd gnbv-gy3t qojq=== "), "GEZDGNBVGY3TQOJQ");
        assert_eq!(normalize(SHA1_SECRET), SHA1_SECRET);
        assert_eq!(normalize("   "), "");
    }

    #[test]
    fn a_link_is_kept_as_it_is() {
        let typed = format!("  {}\n", link(""));
        assert_eq!(normalize(&typed), link(""));
        assert_eq!(
            normalize("OTPAUTH://totp/x?secret=ABC"),
            "OTPAUTH://totp/x?secret=ABC"
        );
    }

    #[test]
    fn a_secret_typed_any_way_gives_the_same_code() {
        let spaced = "gezd gnbv gy3t qojq gezd gnbv gy3t qojq";
        assert_eq!(
            code_at(spaced, 59).unwrap(),
            code_at(SHA1_SECRET, 59).unwrap()
        );
    }

    #[test]
    fn eighty_bit_secrets_are_accepted() {
        // 16 base32 characters: what many sites and Google Authenticator hand out.
        assert!(validate("JBSWY3DPEHPK3PXP").is_ok());
        assert_eq!(code_at("JBSWY3DPEHPK3PXP", 0).unwrap().code.len(), 6);
    }

    #[test]
    fn nothing_is_valid_as_no_codes() {
        assert!(validate("").is_ok());
        assert!(validate("   ").is_ok());
        assert!(matches!(code_at("", 0), Err(CoreError::InvalidTotp)));
    }

    #[test]
    fn bad_secrets_and_links_are_rejected() {
        for bad in [
            "not base32 !!",
            "ABC",
            "JBSWY3D",
            "1111111111111111",
            "otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1",
            "otpauth://totp/x",
            "otpauth://totp/x?secret=ABC",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=5",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=9",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=ten",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=0",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=14",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=121",
            "https://example.com/?secret=JBSWY3DPEHPK3PXP",
        ] {
            assert!(
                matches!(validate(bad), Err(CoreError::InvalidTotp)),
                "{bad:?} should be rejected"
            );
        }
    }

    #[test]
    fn a_link_may_set_digits_and_period() {
        let link = "otpauth://totp/Example:a?secret=JBSWY3DPEHPK3PXP&digits=7&period=60";
        let code = code_at(link, 90).unwrap();
        assert_eq!(code.code.len(), 7);
        assert_eq!(code.period, 60);
        assert_eq!(code.remaining_secs, 30);
    }

    #[test]
    fn errors_do_not_contain_the_secret() {
        let err = validate("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=9").unwrap_err();
        assert!(!err.to_string().contains("JBSWY3DPEHPK3PXP"));
        assert_eq!(err.to_string(), "invalid 2FA secret");
    }

    #[test]
    fn the_current_code_has_the_right_shape() {
        let code = current_code("JBSWY3DPEHPK3PXP").unwrap();
        assert_eq!(code.code.len(), 6);
        assert!(code.code.bytes().all(|b| b.is_ascii_digit()));
        assert!((1..=30).contains(&code.remaining_secs));
    }
}
