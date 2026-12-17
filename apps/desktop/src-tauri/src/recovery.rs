//! The recovery key and the recovery kit.
//!
//! A recovery key is 20 random bytes that only the person holds. It is the last resort for a
//! forgotten master password: from it come two independent keys, one that wraps a copy of the
//! Vault Key for the server to hold, and one that proves to the server that the person has
//! the key. The server never receives the key itself, so it can open nothing with what it
//! stores. The scheme is described in `docs/SECURITY_MODEL.md`.
//!
//! No Argon2 here: the master password needs a slow KDF because people choose weak ones, but
//! this key already has 160 bits of entropy, so HKDF is enough.

use std::fmt;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use hkdf::Hkdf;
use printpdf::{
    BuiltinFont, Color, Mm, Op, PaintMode, PdfDocument, PdfFontHandle, PdfPage, PdfSaveOptions,
    Point, Pt, Rect, Rgb, TextItem, WindingOrder,
};
use sha2::Sha256;
use zeroize::Zeroizing;

use crate::crypto::{self, AuthKey, Envelope, Key, AUTH_KEY_LEN, KEY_LEN};
use crate::error::{AppError, Result};

pub const RECOVERY_KEY_BYTES: usize = 20;

/// Crockford's base32: digits and letters without I, L, O and U, which are easy to misread.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const SYMBOLS: usize = RECOVERY_KEY_BYTES * 8 / 5;
const GROUP_LEN: usize = 4;
const PREFIX: &str = "MV1";

const WRAP_INFO: &[u8] = b"myvault-recovery-wrap-v1";
const AUTH_INFO: &[u8] = b"myvault-recovery-auth-v1";
const WRAP_AAD: &[u8] = b"myvault:recovery-wrap:v1";

/// How long a new key waits to be saved and activated before it is thrown away.
pub const PENDING_TTL: Duration = Duration::from_secs(15 * 60);

pub struct RecoveryKey(Zeroizing<[u8; RECOVERY_KEY_BYTES]>);

// Never prints the key, so it cannot end up in a log or a panic message.
impl fmt::Debug for RecoveryKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RecoveryKey(..)")
    }
}

impl PartialEq for RecoveryKey {
    fn eq(&self, other: &Self) -> bool {
        // Not constant time, which is fine: nothing secret depends on the answer here.
        self.0[..] == other.0[..]
    }
}

impl RecoveryKey {
    pub fn generate() -> Result<Self> {
        Ok(Self(Zeroizing::new(crypto::random_bytes::<
            RECOVERY_KEY_BYTES,
        >()?)))
    }

    #[cfg(test)]
    pub fn from_bytes(bytes: [u8; RECOVERY_KEY_BYTES]) -> Self {
        Self(Zeroizing::new(bytes))
    }

    /// Reads a key as a person would type it: `MV1-` and the dashes are optional, spaces and
    /// case do not matter, and `O`, `I` and `L` are read as `0`, `1` and `1`.
    pub fn parse(text: &str) -> Result<Self> {
        let mut symbols = Zeroizing::new(String::with_capacity(PREFIX.len() + SYMBOLS));
        for c in text.chars() {
            if c.is_whitespace() || c == '-' {
                continue;
            }
            symbols.push(match c.to_ascii_uppercase() {
                'O' => '0',
                'I' | 'L' => '1',
                other => other,
            });
        }

        // `MV1` is itself made of valid symbols, so the length says whether it is the prefix.
        let body = match symbols.len() {
            SYMBOLS => &symbols[..],
            n if n == SYMBOLS + PREFIX.len() && symbols.starts_with(PREFIX) => {
                &symbols[PREFIX.len()..]
            }
            _ => return Err(AppError::InvalidRecoveryKey),
        };

        let mut bytes = Zeroizing::new([0u8; RECOVERY_KEY_BYTES]);
        let (mut accumulator, mut bits, mut next) = (0u32, 0u32, 0usize);
        for c in body.bytes() {
            let value = ALPHABET
                .iter()
                .position(|&symbol| symbol == c)
                .ok_or(AppError::InvalidRecoveryKey)? as u32;
            accumulator = (accumulator << 5) | value;
            bits += 5;
            if bits >= 8 {
                bits -= 8;
                bytes[next] = (accumulator >> bits) as u8;
                next += 1;
                accumulator &= (1 << bits) - 1;
            }
        }
        // 32 symbols are exactly 20 bytes, with no bits left over.
        debug_assert_eq!((next, bits), (RECOVERY_KEY_BYTES, 0));
        Ok(Self(bytes))
    }

    /// `MV1-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`, the form that is shown and printed.
    pub fn format(&self) -> Zeroizing<String> {
        let mut symbols = Zeroizing::new(String::with_capacity(SYMBOLS));
        let (mut accumulator, mut bits) = (0u32, 0u32);
        for &byte in self.0.iter() {
            accumulator = (accumulator << 8) | u32::from(byte);
            bits += 8;
            while bits >= 5 {
                bits -= 5;
                symbols.push(ALPHABET[((accumulator >> bits) & 31) as usize] as char);
            }
            accumulator &= (1 << bits) - 1;
        }

        let mut out = Zeroizing::new(String::with_capacity(
            PREFIX.len() + SYMBOLS + SYMBOLS / GROUP_LEN,
        ));
        out.push_str(PREFIX);
        for group in symbols.as_bytes().chunks(GROUP_LEN) {
            out.push('-');
            out.push_str(std::str::from_utf8(group).unwrap_or_default());
        }
        out
    }

    fn derive<const N: usize>(&self, info: &[u8]) -> Result<Zeroizing<[u8; N]>> {
        let hkdf = Hkdf::<Sha256>::new(None, &self.0[..]);
        let mut out = Zeroizing::new([0u8; N]);
        hkdf.expand(info, &mut out[..])
            .map_err(|_| AppError::Crypto)?;
        Ok(out)
    }

    /// Wraps the copy of the Vault Key that the server holds.
    pub fn wrap_key(&self) -> Result<Key> {
        self.derive::<KEY_LEN>(WRAP_INFO)
    }

    /// What the server checks to know the person has the key. It has no relation to the wrap
    /// key, so what the server stores to check it says nothing about the wrap.
    pub fn auth_key(&self) -> Result<AuthKey> {
        self.derive::<AUTH_KEY_LEN>(AUTH_INFO)
    }

    pub fn wrap_vault_key(&self, vault_key: &[u8; KEY_LEN]) -> Result<Envelope> {
        crypto::encrypt(&*self.wrap_key()?, &vault_key[..], WRAP_AAD)
    }

    pub fn unwrap_vault_key(&self, envelope: &Envelope) -> Result<Key> {
        let plaintext = crypto::decrypt(&*self.wrap_key()?, envelope, WRAP_AAD)?;
        let bytes: [u8; KEY_LEN] = plaintext
            .as_slice()
            .try_into()
            .map_err(|_| AppError::Decryption)?;
        Ok(Zeroizing::new(bytes))
    }
}

/// How long a checked recovery key waits for the new master password.
pub const RECOVERY_SESSION_TTL: Duration = Duration::from_secs(10 * 60);

/// A recovery key the server has accepted, waiting for the person to choose a new master
/// password. The vault is not unlocked: this is only what the reset needs, and it is kept in
/// memory alone and thrown away when the reset finishes, is cancelled, or times out.
pub struct RecoverySession {
    pub email: String,
    pub server_url: String,
    pub key: RecoveryKey,
    /// The account's Vault Key, opened with the recovery key. The reset wraps it again under
    /// the new password: it does not change, so no item is re-encrypted.
    pub vault_key: Key,
    pub started: Instant,
}

impl RecoverySession {
    pub fn is_expired(&self, now: Instant) -> bool {
        now.saturating_duration_since(self.started) >= RECOVERY_SESSION_TTL
    }
}

/// A key that has been shown but not yet made the account's recovery key.
///
/// Until it is activated the account's old key, if any, still works, so leaving halfway never
/// leaves the person without one. It lives in the unlocked [`VaultSession`] and goes with it:
/// locking, signing out and the auto-lock all clear it.
///
/// [`VaultSession`]: crate::vault::VaultSession
pub struct PendingRecovery {
    pub key: RecoveryKey,
    /// Proves to the server that the person knew the master password when the key was made, so
    /// that activating it later needs no password prompt. Derived, never the password itself.
    pub current_auth_key: AuthKey,
    /// `YYYY-MM-DD`, for the kit.
    pub created_on: String,
    pub started: Instant,
    /// Whether the server already holds this key, as after a reset with the old one, which
    /// has to send the next key along. Then there is nothing left to activate, only to save.
    pub active: bool,
}

impl PendingRecovery {
    pub fn is_expired(&self, now: Instant) -> bool {
        now.saturating_duration_since(self.started) >= PENDING_TTL
    }
}

/// The calendar date, in UTC, of a Unix time, as `YYYY-MM-DD`.
pub fn civil_date(unix_secs: u64) -> String {
    // Howard Hinnant's days-to-civil algorithm, which is exact for every date this needs.
    let days = (unix_secs / 86_400) as i64;
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 {
        month_index + 3
    } else {
        month_index - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

pub fn today() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or_default();
    civil_date(secs)
}

/// The host of a server URL as the kit shows it: no scheme, path or credentials.
pub fn display_host(server_url: &str) -> String {
    let rest = server_url
        .split_once("://")
        .map_or(server_url, |(_, rest)| rest);
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    authority
        .rsplit_once('@')
        .map_or(authority, |(_, host)| host)
        .to_string()
}

// --- The recovery kit PDF ----------------------------------------------------------------

const PAGE_WIDTH_MM: f32 = 210.0;
const PAGE_HEIGHT_MM: f32 = 297.0;
const MARGIN_MM: f32 = 20.0;
const INK: (f32, f32, f32) = (0.09, 0.09, 0.11);
const MUTED: (f32, f32, f32) = (0.38, 0.38, 0.42);
const WARNING: (f32, f32, f32) = (0.62, 0.12, 0.10);

/// Keeps what the built-in fonts can draw. Anything else, such as letters outside Latin-1 in
/// an email address, shows as `?` rather than as the wrong glyph.
fn printable(text: &str) -> String {
    text.chars()
        .map(|c| if (' '..='~').contains(&c) { c } else { '?' })
        .collect()
}

/// Greedy word wrap by character count, which is close enough for these fixed fonts and
/// sizes. A word longer than a line is broken, so a long email address cannot run off the page.
fn wrap(text: &str, width: usize) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    let mut line = String::new();
    for word in text.split_whitespace() {
        let mut word = word;
        while word.chars().count() > width {
            if !line.is_empty() {
                lines.push(std::mem::take(&mut line));
            }
            let split = word
                .char_indices()
                .nth(width)
                .map_or(word.len(), |(at, _)| at);
            lines.push(word[..split].to_string());
            word = &word[split..];
        }
        let needed = line.chars().count() + usize::from(!line.is_empty()) + word.chars().count();
        if needed > width && !line.is_empty() {
            lines.push(std::mem::take(&mut line));
        }
        if !line.is_empty() {
            line.push(' ');
        }
        line.push_str(word);
    }
    if !line.is_empty() {
        lines.push(line);
    }
    lines
}

struct PageBuilder {
    ops: Vec<Op>,
}

impl PageBuilder {
    fn text(
        &mut self,
        font: BuiltinFont,
        size: f32,
        colour: (f32, f32, f32),
        x: f32,
        y: f32,
        text: &str,
    ) {
        self.ops.extend([
            Op::SetFillColor {
                col: Color::Rgb(Rgb::new(colour.0, colour.1, colour.2, None)),
            },
            Op::StartTextSection,
            Op::SetFont {
                font: PdfFontHandle::Builtin(font),
                size: Pt(size),
            },
            Op::SetTextCursor {
                pos: Point::new(Mm(x), Mm(y)),
            },
            Op::ShowText {
                items: vec![TextItem::Text(printable(text))],
            },
            Op::EndTextSection,
        ]);
    }

    fn outline(&mut self, x: f32, y: f32, width: f32, height: f32) {
        self.ops.extend([
            Op::SetOutlineColor {
                col: Color::Rgb(Rgb::new(MUTED.0, MUTED.1, MUTED.2, None)),
            },
            Op::SetOutlineThickness { pt: Pt(1.2) },
            Op::DrawRectangle {
                rectangle: Rect {
                    x: Mm(x).into(),
                    y: Mm(y).into(),
                    width: Mm(width).into(),
                    height: Mm(height).into(),
                    mode: Some(PaintMode::Stroke),
                    winding_order: Some(WindingOrder::NonZero),
                },
            },
        ]);
    }
}

const STEPS: [&str; 5] = [
    "Use this only if you forget your master password. It is a last resort.",
    "Keep it offline: print this page, or keep the file on a drive that is not online. Do not store it in your vault or send it by email.",
    "Anyone who has this key and your email address can reset your master password and read everything in your vault. Guard it as you would your master password.",
    "To use it, choose \"Forgot master password?\" on the MyVault sign-in screen, then enter your email address and this key.",
    "Using it resets your master password, signs out your other devices and replaces this kit with a new one. Once you have used it, this kit no longer works.",
];

/// The kit as a one-page PDF with the key as real, selectable text.
///
/// `key` is the formatted key and `created_on` a `YYYY-MM-DD` date. The result holds the key,
/// so it is for writing to the file the person chose and then dropping.
pub fn recovery_kit_pdf(
    email: &str,
    server: &str,
    key: &str,
    created_on: &str,
) -> Zeroizing<Vec<u8>> {
    let mut page = PageBuilder { ops: Vec::new() };
    let mut y = PAGE_HEIGHT_MM - 30.0;

    page.text(
        BuiltinFont::HelveticaBold,
        26.0,
        INK,
        MARGIN_MM,
        y,
        "MyVault Recovery Kit",
    );
    y -= 9.0;
    page.text(
        BuiltinFont::Helvetica,
        12.0,
        MUTED,
        MARGIN_MM,
        y,
        "The last resort if you forget your master password",
    );
    y -= 14.0;

    let value_width = 52;
    for (label, value) in [
        ("Email", email),
        ("Server", server),
        ("Created", created_on),
    ] {
        page.text(
            BuiltinFont::HelveticaBold,
            10.0,
            MUTED,
            MARGIN_MM,
            y,
            &label.to_uppercase(),
        );
        for line in wrap(&printable(value), value_width) {
            page.text(
                BuiltinFont::Helvetica,
                13.0,
                INK,
                MARGIN_MM + 28.0,
                y,
                &line,
            );
            y -= 6.5;
        }
        y -= 3.5;
    }

    y -= 6.0;
    page.text(
        BuiltinFont::HelveticaBold,
        10.0,
        MUTED,
        MARGIN_MM,
        y,
        "RECOVERY KEY",
    );
    y -= 5.0;
    let box_height = 20.0;
    page.outline(
        MARGIN_MM,
        y - box_height,
        PAGE_WIDTH_MM - 2.0 * MARGIN_MM,
        box_height,
    );
    page.text(
        BuiltinFont::CourierBold,
        17.0,
        INK,
        MARGIN_MM + 6.0,
        y - box_height / 2.0 - 2.0,
        key,
    );
    y -= box_height + 14.0;

    page.text(
        BuiltinFont::HelveticaBold,
        13.0,
        WARNING,
        MARGIN_MM,
        y,
        "Read this",
    );
    y -= 8.0;
    for (number, step) in STEPS.iter().enumerate() {
        for (row, line) in wrap(step, 82).into_iter().enumerate() {
            if row == 0 {
                page.text(
                    BuiltinFont::HelveticaBold,
                    11.0,
                    INK,
                    MARGIN_MM,
                    y,
                    &format!("{}.", number + 1),
                );
            }
            page.text(BuiltinFont::Helvetica, 11.0, INK, MARGIN_MM + 8.0, y, &line);
            y -= 5.6;
        }
        y -= 3.0;
    }

    let mut document = PdfDocument::new("MyVault Recovery Kit");
    let mut warnings = Vec::new();
    let bytes = document
        .with_pages(vec![PdfPage::new(
            Mm(PAGE_WIDTH_MM),
            Mm(PAGE_HEIGHT_MM),
            page.ops,
        )])
        .save(&PdfSaveOptions::default(), &mut warnings);
    Zeroizing::new(bytes)
}

/// The text of a kit's page, one run per line, read back from the PDF.
#[cfg(test)]
pub(crate) fn kit_text(pdf: &[u8]) -> String {
    let mut warnings = Vec::new();
    let parsed = PdfDocument::parse(pdf, &printpdf::PdfParseOptions::default(), &mut warnings)
        .expect("the kit is a valid PDF");
    assert_eq!(parsed.page_count(), 1);
    parsed.pages[0]
        .ops
        .iter()
        .filter_map(|op| match op {
            Op::ShowText { items } => Some(items),
            _ => None,
        })
        .flatten()
        .filter_map(|item| match item {
            TextItem::Text(text) => Some(text.as_str()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The bytes 0, 1, 2, ... 19, and what an independent implementation (Python, following
    /// RFC 5869 and Crockford's alphabet) gives for them.
    fn sequence() -> RecoveryKey {
        RecoveryKey::from_bytes(std::array::from_fn(|i| i as u8))
    }

    const SEQUENCE_FORMATTED: &str = "MV1-000G-40R4-0M30-E209-185G-R38E-1W81-24GK";
    const SEQUENCE_WRAP_KEY: &str =
        "3ec377ec376562ea7d8d7985be44200b4f24f5a2a12374fc00920bd9a5dc41ca";
    const SEQUENCE_AUTH_KEY: &str =
        "113fedfc6462772960421bf91a9c4ca2b197ca82209ef0087b3c3600286f0dc5";

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|byte| format!("{byte:02x}")).collect()
    }

    #[test]
    fn the_format_matches_an_independent_implementation() {
        assert_eq!(&*sequence().format(), SEQUENCE_FORMATTED);
    }

    #[test]
    fn the_derivations_match_an_independent_implementation() {
        let key = sequence();
        assert_eq!(hex(&key.wrap_key().unwrap()[..]), SEQUENCE_WRAP_KEY);
        assert_eq!(hex(&key.auth_key().unwrap()[..]), SEQUENCE_AUTH_KEY);
    }

    #[test]
    fn a_generated_key_is_eight_groups_of_four_after_the_prefix() {
        let formatted = RecoveryKey::generate().unwrap().format();
        let parts: Vec<&str> = formatted.split('-').collect();
        assert_eq!(parts[0], "MV1");
        assert_eq!(parts.len(), 9);
        for group in &parts[1..] {
            assert_eq!(group.len(), 4);
            assert!(group.bytes().all(|b| ALPHABET.contains(&b)), "{group}");
        }
    }

    #[test]
    fn keys_are_random_and_survive_formatting() {
        let first = RecoveryKey::generate().unwrap();
        let second = RecoveryKey::generate().unwrap();
        assert_ne!(first, second);
        assert_eq!(RecoveryKey::parse(&first.format()).unwrap(), first);
        assert_eq!(RecoveryKey::parse(&second.format()).unwrap(), second);
    }

    #[test]
    fn typing_it_by_hand_is_forgiving() {
        let key = sequence();
        let variants = [
            SEQUENCE_FORMATTED.to_lowercase(),
            SEQUENCE_FORMATTED.replace('-', " "),
            SEQUENCE_FORMATTED.replace('-', ""),
            SEQUENCE_FORMATTED.replace("MV1-", ""),
            SEQUENCE_FORMATTED
                .replace("MV1-", "")
                .to_lowercase()
                .replace('-', " "),
            format!("  {SEQUENCE_FORMATTED}\n"),
            "MV1 - 000G - 40R4 - 0M30 - E209 - 185G - R38E - 1W81 - 24GK".to_string(),
            // O is read as 0, and I and L as 1.
            SEQUENCE_FORMATTED
                .replace("000G", "OOOG")
                .replace("1W81", "IW8L"),
            // Pasted from a PDF, which can put a line break anywhere.
            SEQUENCE_FORMATTED.replace("E209-", "E2\n09-"),
        ];
        for variant in variants {
            assert_eq!(RecoveryKey::parse(&variant).unwrap(), key, "{variant:?}");
        }
    }

    #[test]
    fn the_prefix_is_told_from_a_key_that_happens_to_start_with_the_same_letters() {
        // The first symbols of this key are M, V and 1, which spell the prefix.
        let mut bytes = [0u8; RECOVERY_KEY_BYTES];
        bytes[0] = 0xA6;
        bytes[1] = 0xC2;
        let key = RecoveryKey::from_bytes(bytes);
        let formatted = key.format();
        assert_eq!(&*formatted, "MV1-MV10-0000-0000-0000-0000-0000-0000-0000");

        assert_eq!(RecoveryKey::parse(&formatted).unwrap(), key);
        assert_eq!(
            RecoveryKey::parse(&formatted.replace("MV1-", "")).unwrap(),
            key
        );
    }

    #[test]
    fn a_mistyped_key_is_refused() {
        let good = SEQUENCE_FORMATTED;
        let cases = [
            String::new(),
            "   ".to_string(),
            "MV1".to_string(),
            good[..good.len() - 1].to_string(),
            format!("{good}0"),
            // U is not in the alphabet.
            good.replace("24GK", "24GU"),
            good.replace("000G", "00#G"),
            // The right length with the wrong prefix.
            good.replace("MV1", "XY1"),
            // A prefix and a symbol too many, or too few.
            good.replacen("-", "-0", 1),
            good.replace("-24GK", ""),
        ];
        for case in cases {
            assert!(
                matches!(RecoveryKey::parse(&case), Err(AppError::InvalidRecoveryKey)),
                "{case:?}"
            );
        }
    }

    #[test]
    fn the_two_derived_keys_are_independent_of_each_other_and_of_the_key() {
        let key = sequence();
        let wrap = key.wrap_key().unwrap();
        let auth = key.auth_key().unwrap();
        assert_ne!(wrap[..], auth[..]);
        assert_ne!(wrap[..20], key.0[..]);
        assert_ne!(auth[..20], key.0[..]);

        // Deterministic for a key, and different for every other key.
        assert_eq!(key.wrap_key().unwrap()[..], wrap[..]);
        let other = RecoveryKey::generate().unwrap();
        assert_ne!(other.wrap_key().unwrap()[..], wrap[..]);
        assert_ne!(other.auth_key().unwrap()[..], auth[..]);
    }

    #[test]
    fn the_vault_key_round_trips_under_the_recovery_key_and_only_that() {
        let vault_key = crypto::generate_key().unwrap();
        let key = RecoveryKey::generate().unwrap();
        let envelope = key.wrap_vault_key(&vault_key).unwrap();

        assert_eq!(key.unwrap_vault_key(&envelope).unwrap()[..], vault_key[..]);
        assert!(RecoveryKey::generate()
            .unwrap()
            .unwrap_vault_key(&envelope)
            .is_err());

        // Another wrap of the same key is a fresh ciphertext under a fresh nonce.
        let again = key.wrap_vault_key(&vault_key).unwrap();
        assert_ne!(again.nonce, envelope.nonce);
        assert_ne!(again.ciphertext, envelope.ciphertext);

        // A damaged wrap is refused rather than opened to something else.
        let mut damaged = envelope;
        damaged.ciphertext[0] ^= 1;
        assert!(key.unwrap_vault_key(&damaged).is_err());
    }

    #[test]
    fn the_wrap_is_bound_to_its_purpose() {
        // The same bytes sealed for another purpose do not open as a recovery wrap.
        let vault_key = crypto::generate_key().unwrap();
        let key = RecoveryKey::generate().unwrap();
        let elsewhere =
            crypto::encrypt(&key.wrap_key().unwrap(), &vault_key[..], b"something else").unwrap();
        assert!(key.unwrap_vault_key(&elsewhere).is_err());
    }

    #[test]
    fn the_key_never_shows_in_debug_output() {
        let key = sequence();
        let shown = format!("{key:?} {:?}", Some(&key));
        assert!(!shown.contains("000G"));
        assert!(!shown.contains("MV1"));
    }

    #[test]
    fn a_pending_key_expires_after_fifteen_minutes() {
        let now = Instant::now();
        let pending = PendingRecovery {
            key: sequence(),
            current_auth_key: crypto::derive_auth_key(&[0; KEY_LEN]).unwrap(),
            created_on: "2026-01-01".into(),
            started: now,
            active: false,
        };
        assert!(!pending.is_expired(now));
        assert!(!pending.is_expired(now + PENDING_TTL - Duration::from_secs(1)));
        assert!(pending.is_expired(now + PENDING_TTL));
        assert!(pending.is_expired(now + PENDING_TTL * 4));
    }

    #[test]
    fn dates_are_right_across_leap_years_and_centuries() {
        for (secs, expected) in [
            (0, "1970-01-01"),
            (86_399, "1970-01-01"),
            (86_400, "1970-01-02"),
            (951_782_400, "2000-02-29"),
            (951_868_800, "2000-03-01"),
            (1_709_164_800, "2024-02-29"),
            (1_709_251_200, "2024-03-01"),
            (1_700_000_000, "2023-11-14"),
            (1_735_689_599, "2024-12-31"),
            (1_735_689_600, "2025-01-01"),
            (4_102_444_800, "2100-01-01"),
            (4_107_542_400, "2100-03-01"),
        ] {
            assert_eq!(civil_date(secs), expected, "{secs}");
        }
        let today = today();
        assert_eq!(today.len(), 10);
        assert!(today.starts_with("20"), "{today}");
    }

    #[test]
    fn the_server_is_shown_without_scheme_path_or_credentials() {
        assert_eq!(
            display_host("https://vault.example.com"),
            "vault.example.com"
        );
        assert_eq!(
            display_host("https://vault.example.com/"),
            "vault.example.com"
        );
        assert_eq!(
            display_host("http://127.0.0.1:8793/api/v1"),
            "127.0.0.1:8793"
        );
        assert_eq!(
            display_host("https://user:secret@vault.example.com/x?y#z"),
            "vault.example.com"
        );
        assert_eq!(display_host("vault.example.com"), "vault.example.com");
    }

    #[test]
    fn long_text_wraps_inside_the_page_and_loses_nothing() {
        let text = "one two three four five six seven eight nine ten";
        let lines = wrap(text, 14);
        assert!(
            lines.iter().all(|line| line.chars().count() <= 14),
            "{lines:?}"
        );
        assert_eq!(lines.join(" "), text);

        // A word wider than a line is broken, not left to run off the page.
        let address = format!("{}@example.com", "a".repeat(100));
        let lines = wrap(&address, 40);
        assert!(
            lines.iter().all(|line| line.chars().count() <= 40),
            "{lines:?}"
        );
        assert_eq!(lines.concat(), address);
        assert!(wrap("", 10).is_empty());
    }

    #[test]
    fn the_kit_is_a_one_page_pdf_that_holds_the_key_as_text() {
        let key = sequence().format();
        let pdf = recovery_kit_pdf("owner@example.com", "vault.example.com", &key, "2026-12-16");
        assert!(pdf.starts_with(b"%PDF-"));
        assert!(pdf.trim_ascii_end().ends_with(b"%%EOF"));

        let text = kit_text(&pdf);

        for expected in [
            "MyVault Recovery Kit",
            "owner@example.com",
            "vault.example.com",
            "2026-12-16",
            &*key,
            "Forgot master password?",
        ] {
            assert!(text.contains(expected), "missing {expected:?} in {text}");
        }
    }

    #[test]
    fn an_unusual_email_cannot_break_the_kit() {
        let key = sequence().format();
        for email in [
            "ünïcödé@例え.jp".to_string(),
            format!("{}@example.com", "x".repeat(250)),
            String::new(),
            "line\nbreak\t@example.com".to_string(),
        ] {
            let pdf = recovery_kit_pdf(&email, "vault.example.com", &key, "2026-12-16");
            assert!(pdf.starts_with(b"%PDF-"), "{email:?}");
        }
    }
}
