//! The leak check: asks Have I Been Pwned whether a password is in a known leak. It is off
//! until the person turns it on, and is the only thing that tells anyone but the sync server
//! something that comes from the vault.
//!
//! What it tells is the first 5 characters of a password's SHA-1 hash, which about a
//! thousand leaked passwords share. The reply lists all of those and is compared here. The
//! service never learns the password, whether it was found, or which site it is for; it does
//! see the device's IP address. Replies are padded, so their size gives nothing away either.
//! SHA-1 is what the service's list is made with. It protects nothing here.
//!
//! The answers are kept in one record, encrypted with the vault key. The record being there
//! is what "on" means, so signing out turns the check off and wipes the answers.

use std::collections::{BTreeMap, BTreeSet};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use tokio::task::JoinSet;

use myvault_core::audit::Login;

use crate::crypto::{self, Envelope};
use crate::error::{AppError, Result};
use crate::security;
use crate::state::AppState;
use crate::storage;
use crate::sync;
use crate::vault::VaultSession;

pub const SERVICE: &str = "https://api.pwnedpasswords.com";

const META_LEAK_CHECK: &str = "leak_check";
const AAD: &[u8] = b"myvault:leak-check:v1";

/// How much of a hash is sent.
const PREFIX: usize = 5;
/// How many questions are open at a time.
const AT_ONCE: usize = 4;
/// Everything is asked again after this long: the service keeps adding leaks.
const RECHECK_SECS: u64 = 7 * 24 * 60 * 60;
/// Real replies are around 80 KB.
const REPLY_LIMIT: usize = 1024 * 1024;

/// What is known so far, by the hash of the password.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Answers {
    /// When all passwords were last asked about, in Unix seconds.
    checked_at: Option<u64>,
    leaked: BTreeMap<String, bool>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LeakStatus {
    pub checked_at: Option<u64>,
    /// There are passwords to ask about: new ones, or all of them after a week.
    pub due: bool,
}

impl Answers {
    pub fn is_leaked(&self, password: &str) -> bool {
        self.leaked.get(&hash(password)) == Some(&true)
    }

    pub fn status(&self, logins: &[Login], now: u64) -> LeakStatus {
        LeakStatus {
            checked_at: self.checked_at,
            due: self.is_old(now)
                || hashes(logins)
                    .iter()
                    .any(|hash| !self.leaked.contains_key(hash)),
        }
    }

    fn is_old(&self, now: u64) -> bool {
        self.checked_at
            .is_none_or(|at| now.saturating_sub(at) >= RECHECK_SECS)
    }
}

fn hash(password: &str) -> String {
    Sha1::digest(password)
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect()
}

/// The hashes of all passwords, each once and in an order that has nothing to do with the
/// vault's.
fn hashes(logins: &[Login]) -> BTreeSet<String> {
    logins
        .iter()
        .filter(|login| !login.password.is_empty())
        .map(|login| hash(&login.password))
        .collect()
}

/// The answers so far, or `None` while the check is off. A record this vault key cannot open
/// is another vault's or damaged, and counts as off.
pub fn load(conn: &Connection, session: &VaultSession) -> Result<Option<Answers>> {
    let key = session.vault_key()?;
    let Some(json) = storage::get_meta(conn, META_LEAK_CHECK)? else {
        return Ok(None);
    };
    let Ok(envelope) = serde_json::from_str::<Envelope>(&json) else {
        return Ok(None);
    };
    Ok(crypto::decrypt(key, &envelope, AAD)
        .ok()
        .and_then(|plaintext| serde_json::from_slice(&plaintext).ok()))
}

fn save(conn: &Connection, session: &VaultSession, answers: &Answers) -> Result<()> {
    let plaintext = zeroize::Zeroizing::new(serde_json::to_vec(answers)?);
    let envelope = crypto::encrypt(session.vault_key()?, &plaintext, AAD)?;
    storage::set_meta(conn, META_LEAK_CHECK, &serde_json::to_string(&envelope)?)
}

/// Turns the check on. Nothing is asked until `run`.
pub fn turn_on(conn: &Connection, session: &VaultSession) -> Result<()> {
    if load(conn, session)?.is_none() {
        save(conn, session, &Answers::default())?;
    }
    Ok(())
}

/// Turns the check off and forgets every answer.
pub fn turn_off(conn: &Connection, session: &VaultSession) -> Result<()> {
    session.vault_key()?;
    storage::delete_meta(conn, META_LEAK_CHECK)
}

/// Asks `service` about the passwords that have no answer yet, or about all of them when
/// `everything` is set or the last time was a week ago. Does nothing while the check is off.
/// What was answered before a failure is kept, so the next try only asks for the rest.
pub async fn run(state: &AppState, service: &str, everything: bool, now: u64) -> Result<()> {
    let (asked, all) = {
        let conn = state.db();
        let session = state.vault();
        let Some(answers) = load(&conn, &session)? else {
            return Ok(());
        };
        let all = everything || answers.is_old(now);
        let mut asked = hashes(&security::logins(&conn, &session)?);
        asked.retain(|hash| all || !answers.leaked.contains_key(hash));
        (asked, all)
    };

    let (found, outcome) = ask_all(service, asked).await;

    // The person may have locked, signed out or turned the check off meanwhile. Then the
    // answers are dropped: `load` fails or finds nothing.
    let conn = state.db();
    let session = state.vault();
    let Some(mut answers) = load(&conn, &session)? else {
        return Ok(());
    };
    answers.leaked.extend(found);
    let in_use = hashes(&security::logins(&conn, &session)?);
    answers.leaked.retain(|hash, _| in_use.contains(hash));
    if all && outcome.is_ok() {
        answers.checked_at = Some(now);
    }
    save(&conn, &session, &answers)?;
    outcome
}

/// Asks about every hash, a few at a time, and stops at the first failure.
async fn ask_all(service: &str, asked: BTreeSet<String>) -> (BTreeMap<String, bool>, Result<()>) {
    let mut found = BTreeMap::new();
    if asked.is_empty() {
        return (found, Ok(()));
    }
    let client = match sync::http_client() {
        Ok(client) => client,
        Err(_) => return (found, Err(AppError::LeakService)),
    };
    // Hashes that start the same have the same answer.
    let mut questions: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for hash in asked {
        questions
            .entry(hash[..PREFIX].to_string())
            .or_default()
            .push(hash);
    }
    let mut waiting = questions.into_iter();
    let mut open = JoinSet::new();
    loop {
        while open.len() < AT_ONCE {
            let Some((prefix, hashes)) = waiting.next() else {
                break;
            };
            let (client, url) = (client.clone(), format!("{service}/range/{prefix}"));
            open.spawn(async move { ask(&client, &url, hashes).await });
        }
        match open.join_next().await {
            None => return (found, Ok(())),
            Some(Ok(Ok(answers))) => found.extend(answers),
            Some(Ok(Err(error))) => return (found, Err(error)),
            Some(Err(_)) => return (found, Err(AppError::Internal)),
        }
    }
}

async fn ask(
    client: &reqwest::Client,
    url: &str,
    hashes: Vec<String>,
) -> Result<Vec<(String, bool)>> {
    let mut response = client
        .get(url)
        .header("Add-Padding", "true")
        .header("User-Agent", "MyVault")
        .send()
        .await
        .map_err(|_| AppError::LeakService)?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(AppError::LeakService);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| AppError::LeakService)? {
        body.extend_from_slice(&chunk);
        if body.len() > REPLY_LIMIT {
            return Err(AppError::LeakService);
        }
    }
    let leaked = parse_reply(&body).ok_or(AppError::LeakService)?;
    Ok(hashes
        .into_iter()
        .map(|hash| {
            let found = leaked.contains(&hash[PREFIX..]);
            (hash, found)
        })
        .collect())
}

/// The rest of each leaked hash in a reply, from lines of `REST:COUNT`. A count of zero is
/// padding. Anything else than such lines is not an answer, so it must not read as "safe".
fn parse_reply(body: &[u8]) -> Option<BTreeSet<&str>> {
    let mut leaked = BTreeSet::new();
    let text = std::str::from_utf8(body).ok()?;
    for line in text.lines() {
        let (rest, count) = line.split_once(':')?;
        if rest.len() != 40 - PREFIX || !rest.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return None;
        }
        if count.trim().parse::<u64>().ok()? > 0 {
            leaked.insert(rest);
        }
    }
    (!text.trim().is_empty()).then_some(leaked)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::test_support::{login_item, new_device};
    use crate::sync::fake_server::FakeServer;
    use crate::trash;
    use crate::vault::{self, ItemPayload};

    const NOW: u64 = 1_800_000_000;
    const LEAKED: &str = "butterfly1";
    const SAFE: &str = "q9!Lr2@vTz7&mWx4#Kd";

    fn save_login(state: &AppState, name: &str, password: &str) -> String {
        let mut item = login_item(name);
        if let ItemPayload::Login { password: own, .. } = &mut item {
            *own = password.into();
        }
        vault::save_item(&state.db(), &state.vault(), None, &item).unwrap()
    }

    fn on(state: &AppState) {
        turn_on(&state.db(), &state.vault()).unwrap();
    }

    fn answers(state: &AppState) -> Option<Answers> {
        load(&state.db(), &state.vault()).unwrap()
    }

    fn due(state: &AppState, now: u64) -> bool {
        let logins = security::logins(&state.db(), &state.vault()).unwrap();
        answers(state).unwrap().status(&logins, now).due
    }

    fn block_on<T>(future: impl std::future::Future<Output = T>) -> T {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap()
            .block_on(future)
    }

    #[test]
    fn the_hash_is_the_one_the_service_uses() {
        assert_eq!(hash("password"), "5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8");
    }

    #[test]
    fn nothing_is_asked_while_the_check_is_off() {
        let service = FakeServer::start();
        let state = new_device();
        save_login(&state, "Forum", LEAKED);
        block_on(run(&state, &service.url, true, NOW)).unwrap();
        assert!(service.requests().is_empty());
        assert!(answers(&state).is_none());
    }

    #[test]
    fn a_question_is_five_characters_and_nothing_else() {
        let service = FakeServer::start();
        service.leak(&hash(LEAKED));
        let state = new_device();
        save_login(&state, "Forum", LEAKED);
        save_login(&state, "Bank", SAFE);
        save_login(&state, "Bank again", SAFE);
        on(&state);
        block_on(run(&state, &service.url, false, NOW)).unwrap();

        let found = answers(&state).unwrap();
        assert!(found.is_leaked(LEAKED));
        assert!(!found.is_leaked(SAFE));
        assert_eq!(found.checked_at, Some(NOW));

        let mut paths: Vec<String> = Vec::new();
        for request in service.requests() {
            assert_eq!((request.method.as_str(), request.body_len), ("GET", 0));
            assert_eq!(request.header("add-padding"), Some("true"));
            assert!(request.header("authorization").is_none());
            assert!(request.header("cookie").is_none());
            paths.push(request.path);
        }
        paths.sort();
        let mut expected = [LEAKED, SAFE].map(|word| format!("/range/{}", &hash(word)[..5]));
        expected.sort();
        assert_eq!(paths, expected, "each password once");
    }

    #[test]
    fn later_only_new_passwords_are_asked_about_until_a_week_has_passed() {
        let service = FakeServer::start();
        let state = new_device();
        let first = save_login(&state, "Bank", SAFE);
        on(&state);
        block_on(run(&state, &service.url, false, NOW)).unwrap();
        assert!(!due(&state, NOW));

        save_login(&state, "Forum", LEAKED);
        assert!(due(&state, NOW));
        block_on(run(&state, &service.url, false, NOW + 60)).unwrap();
        assert_eq!(service.requests().len(), 2);
        assert_eq!(answers(&state).unwrap().checked_at, Some(NOW));

        let later = NOW + RECHECK_SECS;
        assert!(due(&state, later));
        trash::put(&state.db(), &state.vault(), &first, NOW).unwrap();
        block_on(run(&state, &service.url, false, later)).unwrap();
        assert_eq!(service.requests().len(), 3, "not the one in the trash");
        let kept = answers(&state).unwrap();
        assert_eq!(kept.leaked.len(), 1, "its answer is forgotten too");
        assert_eq!(kept.checked_at, Some(later));
    }

    #[test]
    fn a_failure_is_reported_and_does_not_read_as_safe() {
        let service = FakeServer::start();
        let state = new_device();
        save_login(&state, "Forum", LEAKED);
        on(&state);
        service.break_id(&hash(LEAKED)[..5]);
        let failed = block_on(run(&state, &service.url, true, NOW));
        assert!(matches!(failed, Err(AppError::LeakService)));
        let kept = answers(&state).unwrap();
        assert_eq!((kept.checked_at, kept.leaked.len()), (None, 0));
        assert!(due(&state, NOW));

        let offline = block_on(run(&state, "http://127.0.0.1:1", true, NOW));
        assert!(matches!(offline, Err(AppError::LeakService)));
    }

    #[test]
    fn answers_that_arrive_after_locking_or_turning_off_are_dropped() {
        let state = new_device();
        save_login(&state, "Forum", LEAKED);
        on(&state);
        turn_off(&state.db(), &state.vault()).unwrap();
        assert!(answers(&state).is_none());
        on(&state);
        state.vault().lock();
        let service = FakeServer::start();
        assert!(matches!(
            block_on(run(&state, &service.url, true, NOW)),
            Err(AppError::Locked)
        ));
        assert!(service.requests().is_empty());
    }

    #[test]
    fn the_stored_answers_are_encrypted_and_bound_to_the_vault() {
        let service = FakeServer::start();
        let state = new_device();
        save_login(&state, "Forum", LEAKED);
        on(&state);
        block_on(run(&state, &service.url, true, NOW)).unwrap();
        let stored = storage::get_meta(&state.db(), META_LEAK_CHECK)
            .unwrap()
            .unwrap();
        assert!(!stored.contains(&hash(LEAKED)) && !stored.contains("checked_at"));

        let other = new_device();
        storage::set_meta(&other.db(), META_LEAK_CHECK, &stored).unwrap();
        assert!(answers(&other).is_none());
    }

    #[test]
    #[ignore = "asks the real service"]
    fn the_real_service_answers() {
        let state = new_device();
        save_login(&state, "Forum", "password");
        save_login(&state, "Bank", SAFE);
        on(&state);
        block_on(run(&state, SERVICE, true, NOW)).unwrap();
        let found = answers(&state).unwrap();
        assert!(found.is_leaked("password") && !found.is_leaked(SAFE));
    }

    #[test]
    fn a_reply_is_read_strictly() {
        let rest = "0".repeat(35);
        let padded = format!("{rest}:0\r\n{}:12\r\n", "A".repeat(35));
        let leaked = parse_reply(padded.as_bytes()).unwrap();
        assert!(leaked.contains("A".repeat(35).as_str()) && leaked.len() == 1);
        for bad in ["", "\r\n", "<html></html>", "ABC:1", "no colon"] {
            assert!(parse_reply(bad.as_bytes()).is_none(), "{bad:?}");
        }
    }
}
