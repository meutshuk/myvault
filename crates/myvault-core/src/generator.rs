use serde::{Deserialize, Serialize};

use crate::crypto::random_bytes;
use crate::error::{CoreError, Result};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PasswordOptions {
    pub length: usize,
    pub uppercase: bool,
    pub lowercase: bool,
    pub digits: bool,
    pub symbols: bool,
}

impl Default for PasswordOptions {
    fn default() -> Self {
        Self {
            length: 20,
            uppercase: true,
            lowercase: true,
            digits: true,
            symbols: true,
        }
    }
}

const UPPERCASE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOWERCASE: &[u8] = b"abcdefghijklmnopqrstuvwxyz";
const DIGITS: &[u8] = b"0123456789";
const SYMBOLS: &[u8] = b"!@#$%^&*()-_=+[]{};:,.?";

fn uniform(upper: u32) -> Result<u32> {
    if upper == 0 {
        return Err(CoreError::InvalidInput);
    }
    let zone = u32::MAX - (u32::MAX % upper);
    loop {
        let candidate = u32::from_le_bytes(random_bytes::<4>()?);
        if candidate < zone {
            return Ok(candidate % upper);
        }
    }
}

pub fn generate_password(options: &PasswordOptions) -> Result<String> {
    if options.length < 8 || options.length > 128 {
        return Err(CoreError::InvalidInput);
    }

    let mut sets: Vec<&[u8]> = Vec::new();
    if options.lowercase {
        sets.push(LOWERCASE);
    }
    if options.uppercase {
        sets.push(UPPERCASE);
    }
    if options.digits {
        sets.push(DIGITS);
    }
    if options.symbols {
        sets.push(SYMBOLS);
    }
    if sets.is_empty() {
        return Err(CoreError::InvalidInput);
    }

    let pool: Vec<u8> = sets.iter().flat_map(|set| set.iter().copied()).collect();
    let mut chars: Vec<u8> = Vec::with_capacity(options.length);

    for set in &sets {
        let index = uniform(set.len() as u32)? as usize;
        chars.push(set[index]);
    }
    while chars.len() < options.length {
        let index = uniform(pool.len() as u32)? as usize;
        chars.push(pool[index]);
    }
    for i in (1..chars.len()).rev() {
        let j = uniform((i + 1) as u32)? as usize;
        chars.swap(i, j);
    }

    String::from_utf8(chars).map_err(|_| CoreError::Internal)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_options_produce_requested_length() {
        let password = generate_password(&PasswordOptions::default()).unwrap();
        assert_eq!(password.chars().count(), 20);
    }

    #[test]
    fn respects_selected_charsets_only() {
        let options = PasswordOptions {
            length: 32,
            uppercase: false,
            lowercase: false,
            digits: true,
            symbols: false,
        };
        let password = generate_password(&options).unwrap();
        assert!(password.chars().all(|c| c.is_ascii_digit()));
    }

    #[test]
    fn includes_every_selected_charset() {
        let options = PasswordOptions {
            length: 12,
            uppercase: true,
            lowercase: true,
            digits: true,
            symbols: true,
        };
        let password = generate_password(&options).unwrap();
        assert!(password.chars().any(|c| c.is_ascii_uppercase()));
        assert!(password.chars().any(|c| c.is_ascii_lowercase()));
        assert!(password.chars().any(|c| c.is_ascii_digit()));
        assert!(password.chars().any(|c| !c.is_ascii_alphanumeric()));
    }

    #[test]
    fn rejects_invalid_lengths() {
        let short = PasswordOptions {
            length: 4,
            ..PasswordOptions::default()
        };
        assert!(matches!(
            generate_password(&short),
            Err(CoreError::InvalidInput)
        ));

        let long = PasswordOptions {
            length: 4096,
            ..PasswordOptions::default()
        };
        assert!(matches!(
            generate_password(&long),
            Err(CoreError::InvalidInput)
        ));
    }

    #[test]
    fn rejects_empty_charset_selection() {
        let options = PasswordOptions {
            length: 16,
            uppercase: false,
            lowercase: false,
            digits: false,
            symbols: false,
        };
        assert!(matches!(
            generate_password(&options),
            Err(CoreError::InvalidInput)
        ));
    }

    #[test]
    fn generates_distinct_values() {
        let options = PasswordOptions::default();
        let first = generate_password(&options).unwrap();
        let second = generate_password(&options).unwrap();
        assert_ne!(first, second);
    }
}
