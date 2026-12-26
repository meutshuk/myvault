//! Which logins may be offered to an app or web page that asks the phone to fill.
//!
//! Everything about the asker is untrusted except the calling package, which Android supplies.
//! A web domain counts only when that package is a browser we know (otherwise any app could
//! claim to be a bank's site). Matching is on the registrable domain from the public suffix
//! list, never a substring, so `examp1e.com` and `example.com.evil.net` do not match
//! `example.com`. See `docs/SECURITY_MODEL.md`, "Autofill service".
//!
//! This module has no Android in it; `commands::autofill` wires it to the phone.

use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

use crate::error::{AppError, Result};
use crate::vault::{self, ItemPayload, LoginRef, VaultSession};

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
const APP_SCHEME: &str = "androidapp://";

/// Browsers whose `webDomain` we believe. A list shipped in the app, not something a request
/// can add to.
const BROWSERS: &[&str] = &[
    "com.android.chrome",
    "com.chrome.beta",
    "org.mozilla.firefox",
    "org.mozilla.firefox_beta",
    "org.mozilla.fenix",
    "com.brave.browser",
    "com.microsoft.emmx",
    "com.sec.android.app.sbrowser",
    "com.vivaldi.browser",
    "com.opera.browser",
    "com.duckduckgo.mobile.android",
];

/// What the Kotlin side read off the screen that asked to be filled.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Request {
    /// The app showing the fields, from the system. Not from the page.
    pub caller_package: String,
    /// The page's host, as the browser reported it.
    #[serde(default)]
    pub web_domain: Option<String>,
    /// `http` or `https`; missing is treated as not secure.
    #[serde(default)]
    pub web_scheme: Option<String>,
    /// The fields sit in a frame from another origin than the page.
    #[serde(default)]
    pub cross_origin_frame: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Asker {
    Web { host: String, secure: bool },
    App { package: String },
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Caution {
    /// The page is on plain `http`.
    Insecure,
    /// The form is in a frame from a different site.
    CrossOrigin,
}

/// Who is asking, for the picker to show.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AskerInfo {
    /// `web` or `app`.
    pub kind: &'static str,
    /// The domain or the package name.
    pub label: String,
    /// The person must confirm before anything is filled.
    pub caution: Option<Caution>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum MatchKind {
    /// Same host, or the app's own package.
    Exact,
    /// Same registrable domain, another host (`console.aws.amazon.com` for `amazon.com`).
    Domain,
}

/// A login as the picker sees it: names, never secrets.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Candidate {
    pub id: String,
    pub name: String,
    pub username: String,
    pub icon: Option<String>,
    pub favorite: bool,
    /// Why it is suggested; `None` in a manual search result that does not match.
    pub matched: Option<MatchKind>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Candidates {
    pub asker: AskerInfo,
    /// Logins that belong to the asker. Empty for an app or site with none saved.
    pub matches: Vec<Candidate>,
    /// Logins found by the search box, when the person typed one.
    pub results: Vec<Candidate>,
}

/// A username and password on their way to the plugin. Wiped when dropped.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub struct Credential {
    pub username: String,
    pub password: Zeroizing<String>,
}

impl Drop for Credential {
    fn drop(&mut self) {
        self.username.zeroize();
    }
}

impl Request {
    /// Decides who is asking. A web domain from anything but a known browser is dropped.
    pub fn asker(&self) -> Asker {
        let package = self.caller_package.trim();
        if BROWSERS.contains(&package) {
            if let Some(host) = self.web_domain.as_deref().and_then(clean_host) {
                return Asker::Web {
                    host,
                    secure: self
                        .web_scheme
                        .as_deref()
                        .is_some_and(|scheme| scheme.eq_ignore_ascii_case("https")),
                };
            }
        }
        Asker::App {
            package: package.to_string(),
        }
    }

    pub fn caution(&self) -> Option<Caution> {
        match self.asker() {
            Asker::Web { secure: false, .. } => Some(Caution::Insecure),
            Asker::Web { .. } if self.cross_origin_frame => Some(Caution::CrossOrigin),
            _ => None,
        }
    }

    pub fn info(&self) -> AskerInfo {
        match self.asker() {
            Asker::Web { host, .. } => AskerInfo {
                kind: "web",
                label: host,
                caution: self.caution(),
            },
            Asker::App { package } => AskerInfo {
                kind: "app",
                label: package,
                caution: None,
            },
        }
    }
}

/// A host in lower case, without port, path or dot at the end. `None` for anything that is
/// not a plausible host.
fn clean_host(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let raw = raw.split_once("://").map_or(raw, |(_, rest)| rest);
    let authority = raw.split(['/', '?', '#']).next().unwrap_or("");
    let authority = authority.rsplit('@').next().unwrap_or("");
    let host = if let Some(rest) = authority.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else if authority.parse::<std::net::Ipv6Addr>().is_ok() {
        // A bare IPv6 address, as some browsers report it.
        authority
    } else {
        authority.split(':').next().unwrap_or("")
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    let plausible = !host.is_empty()
        && host.len() <= 253
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_' | ':'));
    plausible.then_some(host)
}

fn is_ip(host: &str) -> bool {
    host.parse::<std::net::IpAddr>().is_ok()
}

/// The registrable domain, or `None` for IP addresses, `localhost` and bare suffixes: those
/// match only on the exact host.
fn registrable(host: &str) -> Option<String> {
    if is_ip(host) || !host.contains('.') {
        return None;
    }
    let domain = psl::domain(host.as_bytes())?;
    String::from_utf8(domain.as_bytes().to_vec()).ok()
}

/// A saved address split into its scheme and host.
struct SavedUrl {
    scheme: Option<String>,
    host: String,
}

fn parse_saved(url: &str) -> Option<SavedUrl> {
    let url = url.trim();
    let scheme = url
        .split_once("://")
        .map(|(scheme, _)| scheme.to_ascii_lowercase());
    Some(SavedUrl {
        host: clean_host(url)?,
        scheme,
    })
}

/// How a saved address fits the asker, if it does.
fn url_match(saved: &str, asker: &Asker) -> Option<MatchKind> {
    match asker {
        Asker::App { package } => saved
            .trim()
            .strip_prefix(APP_SCHEME)
            .filter(|saved_package| !saved_package.is_empty() && saved_package == package)
            .map(|_| MatchKind::Exact),
        Asker::Web { host, secure } => {
            let saved = parse_saved(saved)?;
            match saved.scheme.as_deref() {
                None | Some("http") | Some("https") => {}
                // androidapp:// and anything else is not a web address.
                Some(_) => return None,
            }
            // A page on plain http never gets what was saved for an https site.
            if saved.scheme.as_deref() == Some("https") && !secure {
                return None;
            }
            if saved.host == *host {
                return Some(MatchKind::Exact);
            }
            match (registrable(&saved.host), registrable(host)) {
                (Some(left), Some(right)) if left == right => Some(MatchKind::Domain),
                _ => None,
            }
        }
    }
}

fn best_match(login: &LoginRef, asker: &Asker) -> Option<MatchKind> {
    login
        .urls
        .iter()
        .filter_map(|url| url_match(url, asker))
        .min()
}

fn candidate(login: &LoginRef, matched: Option<MatchKind>) -> Candidate {
    Candidate {
        id: login.id.clone(),
        name: login.name.clone(),
        username: login.username.clone(),
        icon: login.icon.clone(),
        favorite: login.favorite,
        matched,
    }
}

/// Logins that belong to the asker, best match first, then favourites, then by name.
pub fn matching(logins: &[LoginRef], asker: &Asker) -> Vec<Candidate> {
    let mut found: Vec<(MatchKind, &LoginRef)> = logins
        .iter()
        .filter_map(|login| best_match(login, asker).map(|kind| (kind, login)))
        .collect();
    found.sort_by(|(left_kind, left), (right_kind, right)| {
        left_kind
            .cmp(right_kind)
            .then(right.favorite.cmp(&left.favorite))
            .then(left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    found
        .into_iter()
        .map(|(kind, login)| candidate(login, Some(kind)))
        .collect()
}

/// The search box: every login whose name, username or address contains the text.
pub fn search(logins: &[LoginRef], asker: &Asker, query: &str) -> Vec<Candidate> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Vec::new();
    }
    let mut found: Vec<Candidate> = logins
        .iter()
        .filter(|login| {
            login.name.to_lowercase().contains(&query)
                || login.username.to_lowercase().contains(&query)
                || login
                    .urls
                    .iter()
                    .any(|url| url.to_lowercase().contains(&query))
        })
        .map(|login| candidate(login, best_match(login, asker)))
        .collect();
    found.sort_by_key(|c| c.name.to_lowercase());
    found
}

pub fn candidates(
    conn: &rusqlite::Connection,
    session: &VaultSession,
    request: &Request,
    query: Option<&str>,
) -> Result<Candidates> {
    let logins = vault::list_logins(conn, session)?;
    let asker = request.asker();
    Ok(Candidates {
        matches: matching(&logins, &asker),
        results: query.map_or_else(Vec::new, |q| search(&logins, &asker, q)),
        asker: request.info(),
    })
}

/// The credential for one login. A plain-http page or a cross-origin frame needs
/// `confirmed`, which the picker sets only after the person said yes. Picking a login that
/// does not match the asker is allowed: choosing it by hand is the person's call, and the
/// picker has shown who is asking.
pub fn credential(
    conn: &rusqlite::Connection,
    session: &VaultSession,
    request: &Request,
    id: &str,
    confirmed: bool,
) -> Result<Credential> {
    if request.caution().is_some() && !confirmed {
        return Err(AppError::InvalidInput);
    }
    match vault::get_live_item(conn, session, id)? {
        ItemPayload::Login {
            username, password, ..
        } => Ok(Credential {
            username,
            password: Zeroizing::new(password),
        }),
        _ => Err(AppError::ItemNotFound),
    }
}

/// Saves `androidapp://<package>` on a login so the app matches next time.
pub fn remember_app(
    conn: &rusqlite::Connection,
    session: &VaultSession,
    request: &Request,
    id: &str,
) -> Result<()> {
    let Asker::App { package } = request.asker() else {
        return Err(AppError::InvalidInput);
    };
    if !valid_package(&package) {
        return Err(AppError::InvalidInput);
    }
    let mut payload = vault::get_live_item(conn, session, id)?;
    let ItemPayload::Login { urls, .. } = &mut payload else {
        return Err(AppError::InvalidInput);
    };
    let entry = format!("{APP_SCHEME}{package}");
    if !urls.iter().any(|url| url.trim() == entry) {
        urls.push(entry);
        vault::save_item(conn, session, Some(id.to_string()), &payload)?;
    }
    Ok(())
}

/// A login typed in another app, held in Rust until the person confirms or the vault locks.
pub struct Capture {
    pub request: Request,
    pub username: String,
    pub password: Zeroizing<String>,
}

/// What the save screen shows. The password is not in it.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SaveOffer {
    pub asker: AskerInfo,
    pub username: String,
    pub suggested_name: String,
    /// Logins for the same site or app with the same username: the offer is to update one.
    pub existing: Vec<Candidate>,
}

pub fn offer(conn: &rusqlite::Connection, session: &VaultSession) -> Result<Option<SaveOffer>> {
    let Some(capture) = session.pending_save() else {
        return Ok(None);
    };
    let logins = vault::list_logins(conn, session)?;
    let asker = capture.request.asker();
    let existing = matching(&logins, &asker)
        .into_iter()
        .filter(|c| c.username.eq_ignore_ascii_case(&capture.username))
        .collect();
    Ok(Some(SaveOffer {
        asker: capture.request.info(),
        username: capture.username.clone(),
        suggested_name: suggested_name(&asker),
        existing,
    }))
}

/// A name for a new login: the site without `www.`, or the app's last word.
fn suggested_name(asker: &Asker) -> String {
    match asker {
        Asker::Web { host, .. } => host.strip_prefix("www.").unwrap_or(host).to_string(),
        Asker::App { package } => package.rsplit('.').next().unwrap_or(package).to_string(),
    }
}

/// Saves the captured login: a new one named `name`, or the password of `update_id`. Either
/// way the asker's address is added if the login does not have it. The capture is used up
/// only if the save worked.
pub fn confirm_save(
    conn: &rusqlite::Connection,
    session: &mut VaultSession,
    name: &str,
    update_id: Option<&str>,
) -> Result<String> {
    if !session.is_unlocked() {
        return Err(AppError::Locked);
    }
    let capture = session.take_pending_save().ok_or(AppError::InvalidInput)?;
    let result = save_capture(conn, session, &capture, name, update_id);
    if result.is_err() {
        session.set_pending_save(capture);
    }
    result
}

fn save_capture(
    conn: &rusqlite::Connection,
    session: &VaultSession,
    capture: &Capture,
    name: &str,
    update_id: Option<&str>,
) -> Result<String> {
    let address = match capture.request.asker() {
        Asker::Web { host, secure } => {
            format!("{}://{host}", if secure { "https" } else { "http" })
        }
        Asker::App { package } => {
            if !valid_package(&package) {
                return Err(AppError::InvalidInput);
            }
            format!("{APP_SCHEME}{package}")
        }
    };
    let mut payload = match update_id {
        Some(id) => vault::get_live_item(conn, session, id)?,
        None => {
            let name = name.trim();
            if name.is_empty() || name.len() > 200 {
                return Err(AppError::InvalidInput);
            }
            ItemPayload::Login {
                schema_version: crate::crypto::SCHEMA_VERSION,
                name: name.to_string(),
                username: String::new(),
                password: String::new(),
                urls: Vec::new(),
                notes: String::new(),
                totp: String::new(),
                meta: Default::default(),
            }
        }
    };
    let ItemPayload::Login {
        username,
        password,
        urls,
        ..
    } = &mut payload
    else {
        return Err(AppError::InvalidInput);
    };
    if update_id.is_none() {
        *username = capture.username.clone();
    }
    *password = capture.password.to_string();
    let covered = urls
        .iter()
        .any(|url| url_match(url, &capture.request.asker()).is_some());
    if !covered {
        urls.push(address);
    }
    vault::save_item(conn, session, update_id.map(str::to_string), &payload)
}

/// An Android application id: dot-separated words, at least two.
fn valid_package(package: &str) -> bool {
    let mut segments = 0;
    for segment in package.split('.') {
        let mut chars = segment.chars();
        let ok = chars.next().is_some_and(|c| c.is_ascii_alphabetic())
            && chars.all(|c| c.is_ascii_alphanumeric() || c == '_');
        if !ok {
            return false;
        }
        segments += 1;
    }
    segments >= 2 && package.len() <= 255
}

#[cfg(test)]
mod tests {
    use super::*;

    fn login(id: &str, name: &str, urls: &[&str]) -> LoginRef {
        LoginRef {
            id: id.into(),
            name: name.into(),
            username: format!("{id}@mail.test"),
            urls: urls.iter().map(|u| u.to_string()).collect(),
            favorite: false,
            icon: None,
        }
    }

    fn browser(domain: &str, scheme: &str) -> Request {
        Request {
            caller_package: "com.android.chrome".into(),
            web_domain: Some(domain.into()),
            web_scheme: Some(scheme.into()),
            cross_origin_frame: false,
        }
    }

    fn app(package: &str) -> Request {
        Request {
            caller_package: package.into(),
            web_domain: None,
            web_scheme: None,
            cross_origin_frame: false,
        }
    }

    fn ids(found: &[Candidate]) -> Vec<&str> {
        found.iter().map(|c| c.id.as_str()).collect()
    }

    fn web_matches(saved: &[&str], domain: &str, scheme: &str) -> Vec<String> {
        let logins = vec![login("a", "A", saved)];
        matching(&logins, &browser(domain, scheme).asker())
            .into_iter()
            .map(|c| c.id)
            .collect()
    }

    #[test]
    fn a_login_in_the_trash_is_neither_offered_nor_filled_nor_updated() {
        use crate::commands::test_support::{new_device, save};
        let state = new_device();
        let id = save(&state, "GitHub");
        let request = browser("github.com", "https");
        assert!(credential(&state.db(), &state.vault(), &request, &id, true).is_ok());

        crate::trash::put(&state.db(), &state.vault(), &id, 1).unwrap();
        assert!(matches!(
            credential(&state.db(), &state.vault(), &request, &id, true),
            Err(AppError::ItemNotFound)
        ));
        assert!(matches!(
            remember_app(&state.db(), &state.vault(), &app("com.github.android"), &id),
            Err(AppError::ItemNotFound)
        ));
    }

    #[test]
    fn same_host_and_subdomains_match() {
        for (saved, page) in [
            ("example.com", "example.com"),
            ("https://example.com/login", "example.com"),
            ("example.com", "www.example.com"),
            ("www.example.com", "example.com"),
            ("https://console.aws.amazon.com", "signin.aws.amazon.com"),
            ("EXAMPLE.com", "Example.COM"),
            ("example.com:8443", "example.com"),
            ("example.com.", "example.com"),
            ("https://user@example.com/x", "example.com"),
            ("example.co.uk", "login.example.co.uk"),
        ] {
            assert_eq!(
                web_matches(&[saved], page, "https"),
                ["a"],
                "{saved} vs {page}"
            );
        }
    }

    #[test]
    fn look_alikes_and_other_sites_do_not_match() {
        for (saved, page) in [
            ("example.com", "examp1e.com"),
            ("example.com", "example.com.evil.net"),
            ("example.com", "evil-example.com"),
            ("example.com", "notexample.com"),
            ("example.com", "example.co"),
            ("example.com", "example.org"),
            ("example.com", "example.com.au"),
            ("example.com", "evil.net"),
            // A different registrable domain on a shared suffix.
            ("alice.github.io", "bob.github.io"),
            ("example.co.uk", "other.co.uk"),
            ("example.co.uk", "co.uk"),
            // The page itself is a bare suffix.
            ("example.com", "com"),
        ] {
            assert!(
                web_matches(&[saved], page, "https").is_empty(),
                "{saved} vs {page}"
            );
        }
    }

    #[test]
    fn a_private_suffix_keeps_users_apart() {
        assert_eq!(
            web_matches(&["alice.github.io"], "alice.github.io", "https"),
            ["a"]
        );
        assert_eq!(
            web_matches(&["alice.github.io"], "www.alice.github.io", "https"),
            ["a"]
        );
        assert!(web_matches(&["github.io"], "alice.github.io", "https").is_empty());
    }

    #[test]
    fn ip_addresses_and_localhost_match_only_the_same_host() {
        assert_eq!(
            web_matches(&["192.168.1.10"], "192.168.1.10", "http"),
            ["a"]
        );
        assert_eq!(
            web_matches(&["http://192.168.1.10:8080"], "192.168.1.10", "http"),
            ["a"]
        );
        assert!(web_matches(&["192.168.1.10"], "192.168.2.10", "http").is_empty());
        assert!(web_matches(&["192.168.1.10"], "10.168.1.10", "http").is_empty());
        assert!(web_matches(&["1.2.3.4"], "9.2.3.4", "http").is_empty());
        assert_eq!(web_matches(&["localhost"], "localhost", "http"), ["a"]);
        assert!(web_matches(&["localhost"], "intranet", "http").is_empty());
        assert_eq!(web_matches(&["http://[::1]:3000/"], "::1", "http"), ["a"]);
    }

    #[test]
    fn an_http_page_never_gets_an_https_login() {
        assert!(web_matches(&["https://example.com"], "example.com", "http").is_empty());
        // No scheme saved: it was typed as a bare domain, so both are fine.
        assert_eq!(web_matches(&["example.com"], "example.com", "http"), ["a"]);
        assert_eq!(
            web_matches(&["http://example.com"], "example.com", "http"),
            ["a"]
        );
        assert_eq!(
            web_matches(&["http://example.com"], "example.com", "https"),
            ["a"]
        );
        // A missing scheme from the browser counts as not secure.
        let request = Request {
            web_scheme: None,
            ..browser("example.com", "https")
        };
        assert!(matching(
            &[login("a", "A", &["https://example.com"])],
            &request.asker()
        )
        .is_empty());
    }

    #[test]
    fn exact_host_ranks_before_a_sibling_subdomain() {
        let logins = vec![
            login("zeta", "Zeta", &["example.com"]),
            login("exact", "Exact", &["app.example.com"]),
            login("fav", "Fav", &["mail.example.com"]),
        ];
        let mut logins = logins;
        logins[2].favorite = true;
        let found = matching(&logins, &browser("app.example.com", "https").asker());
        assert_eq!(ids(&found), ["exact", "fav", "zeta"]);
        assert_eq!(found[0].matched, Some(MatchKind::Exact));
        assert_eq!(found[1].matched, Some(MatchKind::Domain));
    }

    #[test]
    fn a_login_with_several_addresses_uses_the_best_one() {
        let logins = vec![login(
            "a",
            "A",
            &["example.org", "www.example.com", "example.com"],
        )];
        let found = matching(&logins, &browser("example.com", "https").asker());
        assert_eq!(found[0].matched, Some(MatchKind::Exact));
    }

    #[test]
    fn apps_match_only_their_own_package() {
        let logins = vec![
            login("bank", "Bank", &["androidapp://com.bank.app", "bank.com"]),
            login("web", "Web", &["bank.com"]),
            login("other", "Other", &["androidapp://com.bank.app.evil"]),
            login("prefix", "Prefix", &["androidapp://com.bank"]),
            login("empty", "Empty", &["androidapp://"]),
        ];
        let found = matching(&logins, &app("com.bank.app").asker());
        assert_eq!(ids(&found), ["bank"]);
        // An unknown app, or a lookalike package, gets nothing.
        assert!(matching(&logins, &app("com.bank.app2").asker()).is_empty());
        assert!(matching(&logins, &app("com.other").asker()).is_empty());
        assert!(matching(&logins, &app("").asker()).is_empty());
    }

    #[test]
    fn a_web_page_never_matches_an_app_entry_or_the_other_way_round() {
        let logins = vec![login("a", "A", &["androidapp://com.example.app"])];
        assert!(matching(&logins, &browser("example.com", "https").asker()).is_empty());
        assert!(matching(&logins, &browser("app.example.com", "https").asker()).is_empty());
        let web = vec![login("w", "W", &["example.com"])];
        assert!(matching(&web, &app("com.example.app").asker()).is_empty());
    }

    #[test]
    fn a_web_domain_is_trusted_only_from_a_known_browser() {
        let liar = Request {
            caller_package: "com.evil.fake".into(),
            web_domain: Some("bank.com".into()),
            web_scheme: Some("https".into()),
            cross_origin_frame: false,
        };
        assert_eq!(
            liar.asker(),
            Asker::App {
                package: "com.evil.fake".into()
            }
        );
        assert!(matching(&[login("a", "A", &["bank.com"])], &liar.asker()).is_empty());
        assert_eq!(liar.info().kind, "app");
        assert_eq!(liar.info().label, "com.evil.fake");

        for package in BROWSERS {
            let request = Request {
                caller_package: (*package).into(),
                ..browser("bank.com", "https")
            };
            assert!(matches!(request.asker(), Asker::Web { .. }), "{package}");
        }
        // Package names are exact: a lookalike is not a browser.
        let lookalike = Request {
            caller_package: "com.android.chrome.fake".into(),
            ..browser("bank.com", "https")
        };
        assert!(matches!(lookalike.asker(), Asker::App { .. }));
        let padded = Request {
            caller_package: "COM.ANDROID.CHROME".into(),
            ..browser("bank.com", "https")
        };
        assert!(matches!(padded.asker(), Asker::App { .. }));
    }

    #[test]
    fn a_browser_with_a_junk_domain_gets_no_suggestions() {
        for domain in [
            "",
            " ",
            "bank.com/evil",
            "a b",
            "ba nk.com",
            "bank.com\n.evil",
        ] {
            let request = browser(domain, "https");
            let asker = request.asker();
            if let Asker::Web { host, .. } = &asker {
                // Anything accepted has been reduced to a plain host.
                assert!(
                    !host.contains('/') && !host.contains(' '),
                    "{domain:?} -> {host}"
                );
            }
        }
        assert!(matches!(browser("", "https").asker(), Asker::App { .. }));
        assert!(matches!(browser("a b", "https").asker(), Asker::App { .. }));
    }

    #[test]
    fn cautions() {
        assert_eq!(
            browser("example.com", "http").caution(),
            Some(Caution::Insecure)
        );
        assert_eq!(browser("example.com", "https").caution(), None);
        let frame = Request {
            cross_origin_frame: true,
            ..browser("example.com", "https")
        };
        assert_eq!(frame.caution(), Some(Caution::CrossOrigin));
        assert_eq!(app("com.example.app").caution(), None);
        // The picker is told who is asking and why to be careful.
        assert_eq!(frame.info().label, "example.com");
    }

    #[test]
    fn search_finds_by_name_username_or_address_and_marks_matches() {
        let logins = vec![
            login("a", "GitHub", &["github.com"]),
            login("b", "Work mail", &["mail.example.com"]),
            login("c", "Bank", &[]),
        ];
        let asker = browser("github.com", "https").asker();
        assert_eq!(ids(&search(&logins, &asker, "git")), ["a"]);
        assert_eq!(ids(&search(&logins, &asker, "WORK")), ["b"]);
        assert_eq!(ids(&search(&logins, &asker, "example.com")), ["b"]);
        assert_eq!(
            search(&logins, &asker, "git")[0].matched,
            Some(MatchKind::Exact)
        );
        assert_eq!(search(&logins, &asker, "bank")[0].matched, None);
        assert!(search(&logins, &asker, "   ").is_empty());
    }

    #[test]
    fn package_names_are_checked_before_they_are_saved() {
        for good in ["com.bank.app", "org.mozilla.firefox_beta", "a.b"] {
            assert!(valid_package(good), "{good}");
        }
        for bad in [
            "",
            "bank",
            "com..app",
            "com.app.",
            ".com.app",
            "com.1app",
            "com.ba nk",
            "com/app",
            "com.app\n",
        ] {
            assert!(!valid_package(bad), "{bad:?}");
        }
    }
}
