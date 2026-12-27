//! The password check: which logins have a password that is leaked, used twice or easy to
//! guess, are saved with an `http://` address, or could have a one-time code. It works on
//! the decrypted logins in memory and says only which item has which problem, never a
//! password.
//!
//! Nothing here goes online. Whether a password is in a known leak is up to the caller.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::OnceLock;

use serde::Serialize;
use url::{Host, Url};
use zeroize::Zeroizing;
use zxcvbn::feedback::Warning;
use zxcvbn::Score;

/// The sites that accept codes from an authenticator app (see `data/update-code-sites.py`).
const CODE_SITES: &str = include_str!("../data/code-sites.txt");

/// A password shorter than this that is easy to guess is called short, which says what to do.
const SHORT: usize = 12;

/// What the check needs to know about one login.
pub struct Login {
    pub id: String,
    pub name: String,
    pub username: String,
    pub password: Zeroizing<String>,
    pub urls: Vec<String>,
    pub has_totp: bool,
    /// The problems the person chose to ignore on this login, by name (`Problem::name`).
    pub ignored: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Problem {
    /// The password is in a public leak.
    Leaked,
    /// Other logins have the same password. These are their ids.
    Reused { same_as: Vec<String> },
    Weak {
        #[serde(flatten)]
        why: Weakness,
    },
    /// Websites saved with `http://`: what is typed there can be read on the way.
    Http { urls: Vec<String> },
    /// The site accepts one-time codes and the login has none.
    Code,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "why", rename_all = "snake_case")]
pub enum Weakness {
    /// One of the passwords everyone tries first.
    Common,
    Short {
        length: usize,
    },
    Guessable,
}

/// The names of all problems, as `ignored` holds them.
pub const PROBLEMS: [&str; 5] = ["leaked", "reused", "weak", "http", "code"];

impl Problem {
    pub fn name(&self) -> &'static str {
        match self {
            Problem::Leaked => "leaked",
            Problem::Reused { .. } => "reused",
            Problem::Weak { .. } => "weak",
            Problem::Http { .. } => "http",
            Problem::Code => "code",
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct Report {
    /// How many logins were looked at.
    pub checked: usize,
    /// The problems by item id, worst first. An item without any is not in here.
    pub problems: BTreeMap<String, Vec<Problem>>,
    /// How many problems were left out because the person ignores them.
    pub ignored: usize,
}

/// Checks every login given. `leaked` says whether a password is in a known leak.
pub fn check(logins: &[Login], leaked: impl Fn(&str) -> bool) -> Report {
    let mut sharing: HashMap<&str, Vec<&str>> = HashMap::new();
    for login in logins.iter().filter(|login| !login.password.is_empty()) {
        sharing.entry(&login.password).or_default().push(&login.id);
    }

    let mut report = Report {
        checked: logins.len(),
        ..Report::default()
    };
    for login in logins {
        let mut problems = Vec::new();
        if !login.password.is_empty() {
            if leaked(&login.password) {
                problems.push(Problem::Leaked);
            }
            let same_as: Vec<String> = sharing[login.password.as_str()]
                .iter()
                .filter(|id| **id != login.id)
                .map(|id| id.to_string())
                .collect();
            if !same_as.is_empty() {
                problems.push(Problem::Reused { same_as });
            }
            if let Some(why) = weakness(login) {
                problems.push(Problem::Weak { why });
            }
        }
        let addresses = || login.urls.iter().filter_map(|saved| parse(saved));
        let urls: Vec<String> = addresses()
            .filter(|url| url.scheme() == "http" && !is_this_device(url))
            .map(|url| url.to_string().trim_end_matches('/').to_string())
            .collect();
        if !urls.is_empty() {
            problems.push(Problem::Http { urls });
        }
        if !login.has_totp && addresses().any(|url| accepts_codes(&url)) {
            problems.push(Problem::Code);
        }

        let found = problems.len();
        problems.retain(|problem| !login.ignored.iter().any(|name| name == problem.name()));
        report.ignored += found - problems.len();
        if !problems.is_empty() {
            report.problems.insert(login.id.clone(), problems);
        }
    }
    report
}

/// Why a password is easy to guess, or `None` when it is not. The name, user name and
/// websites of the login count as guesses, since they are the first thing to try.
fn weakness(login: &Login) -> Option<Weakness> {
    let words: Vec<&str> = [login.name.as_str(), &login.username]
        .into_iter()
        .chain(login.urls.iter().map(String::as_str))
        .flat_map(|text| text.split(|c: char| !c.is_alphanumeric()))
        .filter(|word| word.len() > 2)
        .collect();
    let estimate = zxcvbn::zxcvbn(&login.password, &words);
    if estimate.score() >= Score::Three {
        return None;
    }
    let warning = estimate.feedback().and_then(|feedback| feedback.warning());
    let length = login.password.chars().count();
    Some(match warning {
        Some(
            Warning::ThisIsATop10Password
            | Warning::ThisIsATop100Password
            | Warning::ThisIsACommonPassword
            | Warning::ThisIsSimilarToACommonlyUsedPassword,
        ) => Weakness::Common,
        _ if length < SHORT => Weakness::Short { length },
        _ => Weakness::Guessable,
    })
}

/// A saved website as an address. One without a scheme means `https`.
fn parse(saved: &str) -> Option<Url> {
    let saved = saved.trim();
    let url = if saved.contains("://") {
        Url::parse(saved)
    } else {
        Url::parse(&format!("https://{saved}"))
    }
    .ok()?;
    (matches!(url.scheme(), "http" | "https") && url.has_host()).then_some(url)
}

/// `localhost` and the like: nothing travels, so nothing can be read on the way.
fn is_this_device(url: &Url) -> bool {
    match url.host() {
        Some(Host::Domain(name)) => name == "localhost" || name.ends_with(".localhost"),
        Some(Host::Ipv4(address)) => address.is_loopback(),
        Some(Host::Ipv6(address)) => address.is_loopback(),
        None => false,
    }
}

/// Whether the site, or one it is part of, is on the list.
fn accepts_codes(url: &Url) -> bool {
    static SITES: OnceLock<HashSet<&'static str>> = OnceLock::new();
    let sites = SITES.get_or_init(|| {
        CODE_SITES
            .lines()
            .filter(|line| !line.starts_with('#'))
            .collect()
    });
    let Some(host) = url.domain() else {
        return false;
    };
    let mut site = host.trim_end_matches('.');
    loop {
        if sites.contains(site) {
            return true;
        }
        match site.split_once('.') {
            Some((_, parent)) => site = parent,
            None => return false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STRONG: &str = "q9!Lr2@vTz7&mWx4#Kd";

    fn login(id: &str, password: &str, urls: &[&str]) -> Login {
        Login {
            id: id.into(),
            name: "Harbor Mail".into(),
            username: "alex@example.com".into(),
            password: Zeroizing::new(password.into()),
            urls: urls.iter().map(|url| url.to_string()).collect(),
            has_totp: false,
            ignored: Vec::new(),
        }
    }

    fn problems(login: Login) -> Vec<Problem> {
        let id = login.id.clone();
        let mut report = check(&[login], |_| false);
        report.problems.remove(&id).unwrap_or_default()
    }

    fn weak(password: &str) -> Option<Weakness> {
        weakness(&login("a", password, &[]))
    }

    #[test]
    fn a_good_login_has_no_problems() {
        let report = check(&[login("a", STRONG, &["https://mail.example"])], |_| false);
        assert_eq!(report.checked, 1);
        assert_eq!(report.ignored, 0);
        assert!(report.problems.is_empty());
    }

    #[test]
    fn a_shared_password_names_the_other_logins() {
        let logins = [
            login("a", STRONG, &[]),
            login("b", STRONG, &[]),
            login("c", "P4$hvN8!cRt2^yLq6*Zb", &[]),
            login("d", STRONG, &[]),
        ];
        let report = check(&logins, |_| false);
        assert_eq!(report.problems.len(), 3);
        assert_eq!(
            report.problems["b"],
            [Problem::Reused {
                same_as: vec!["a".into(), "d".into()]
            }]
        );
    }

    #[test]
    fn logins_without_a_password_are_not_weak_or_reused() {
        let report = check(&[login("a", "", &[]), login("b", "", &[])], |_| true);
        assert!(report.problems.is_empty());
    }

    #[test]
    fn weak_passwords_say_why() {
        for common in ["password", "123456", "P@ssw0rd"] {
            assert_eq!(weak(common), Some(Weakness::Common), "{common}");
        }
        assert_eq!(weak("xk7#q"), Some(Weakness::Short { length: 5 }));
        assert_eq!(weak("aaaaaaaaaaaaaaaaaaaa"), Some(Weakness::Guessable));
        for good in [
            STRONG,
            "sunny-Harbor-42-quilt",
            "correct horse battery staple",
        ] {
            assert_eq!(weak(good), None, "{good}");
        }
    }

    #[test]
    fn a_password_made_of_the_login_itself_is_weak() {
        let mut own = login("a", "quozfeldvank", &[]);
        assert!(weakness(&own).is_none(), "fine for someone else");
        own.username = "quozfeldvank@example.com".into();
        assert!(weakness(&own).is_some());
    }

    #[test]
    fn only_unprotected_websites_are_reported() {
        let found = problems(login(
            "a",
            STRONG,
            &[
                "https://ok.example",
                "http://forum.example/",
                "HTTP://Old.example/login",
                "plain.example",
                "http://localhost:3000",
                "http://127.0.0.1:8080/admin",
                "http://[::1]/",
                "androidapp://com.example",
                "not an address",
            ],
        ));
        assert_eq!(
            found,
            [Problem::Http {
                urls: vec![
                    "http://forum.example".into(),
                    "http://old.example/login".into()
                ]
            }]
        );
    }

    #[test]
    fn sites_that_accept_codes_are_found_by_any_of_their_addresses() {
        for site in [
            "https://github.com/login",
            "gist.github.com",
            "https://accounts.google.com/signin",
            "https://GitHub.com.",
        ] {
            assert_eq!(
                problems(login("a", STRONG, &[site])),
                [Problem::Code],
                "{site}"
            );
        }
        for site in [
            "https://notgithub.com",
            "https://github.com.evil.example",
            "https://com",
            "https://192.168.1.1",
            "https://unknown.example",
        ] {
            assert!(problems(login("a", STRONG, &[site])).is_empty(), "{site}");
        }
        let mut with_code = login("a", STRONG, &["https://github.com"]);
        with_code.has_totp = true;
        assert!(problems(with_code).is_empty());
    }

    #[test]
    fn ignored_problems_are_counted_and_left_out() {
        let mut ignoring = login("a", "123456", &["http://forum.example"]);
        ignoring.ignored = vec!["weak".into(), "reused".into()];
        let report = check(&[ignoring, login("b", "123456", &[])], |_| true);
        let names =
            |id: &str| -> Vec<&str> { report.problems[id].iter().map(Problem::name).collect() };
        assert_eq!(names("a"), ["leaked", "http"]);
        assert_eq!(names("b"), ["leaked", "reused", "weak"]);
        assert_eq!(report.ignored, 2);
    }

    #[test]
    fn the_report_has_no_password_in_it() {
        let logins = [login("a", "hunter2", &[]), login("b", "hunter2", &[])];
        let report = check(&logins, |_| true);
        let json = serde_json::to_string(&report).unwrap();
        assert!(!json.contains("hunter2"));
        assert!(
            json.contains(r#"{"kind":"weak","why":"common"}"#)
                || json.contains(r#""why":"short","length":7"#),
            "{json}"
        );
        for name in report.problems["a"].iter().map(Problem::name) {
            assert!(PROBLEMS.contains(&name));
        }
    }

    #[test]
    fn the_site_list_is_clean() {
        let sites: Vec<&str> = CODE_SITES
            .lines()
            .filter(|line| !line.starts_with('#'))
            .collect();
        assert!(sites.len() > 1_000);
        for site in sites {
            assert!(site.contains('.') && site.is_ascii(), "{site}");
            assert_eq!(site, site.trim().to_lowercase());
        }
    }
}
