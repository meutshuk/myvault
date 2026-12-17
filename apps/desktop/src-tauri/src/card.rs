//! Credit card rules: how the parts of a card are cleaned up, checked and described.
//! Kept apart from the vault so the rules can be tested without a database.

const NUMBER_DIGITS: std::ops::RangeInclusive<usize> = 12..=19;
const CODE_DIGITS: std::ops::RangeInclusive<usize> = 3..=4;
const PIN_DIGITS: std::ops::RangeInclusive<usize> = 4..=12;

fn is_digits(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit())
}

fn digits_between(text: &str, allowed: &std::ops::RangeInclusive<usize>) -> bool {
    text.is_empty() || (is_digits(text) && allowed.contains(&text.len()))
}

/// Drops the spaces and dashes people type between groups, so "4111 1111 1111 1111"
/// and "4111-1111-1111-1111" are stored as the same number.
pub fn normalize_number(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect()
}

/// "7" becomes "07".
pub fn normalize_month(raw: &str) -> String {
    let month = raw.trim();
    if month.len() == 1 && is_digits(month) {
        format!("0{month}")
    } else {
        month.to_string()
    }
}

/// "27" becomes "2027", because apps and card issuers write both.
pub fn normalize_year(raw: &str) -> String {
    let year = raw.trim();
    if year.len() == 2 && is_digits(year) {
        format!("20{year}")
    } else {
        year.to_string()
    }
}

/// Empty, or 12 to 19 digits. A Luhn check is left out on purpose: some real cards
/// (store and gift cards) fail it, and refusing to save them would be worse.
pub fn valid_number(number: &str) -> bool {
    digits_between(number, &NUMBER_DIGITS)
}

/// Empty, or the 3 or 4 digit security code.
pub fn valid_code(code: &str) -> bool {
    digits_between(code, &CODE_DIGITS)
}

pub fn valid_pin(pin: &str) -> bool {
    digits_between(pin, &PIN_DIGITS)
}

/// Empty, or "01" to "12".
pub fn valid_month(month: &str) -> bool {
    month.is_empty()
        || (month.len() == 2 && is_digits(month) && matches!(month.parse::<u32>(), Ok(1..=12)))
}

/// Empty, or four digits.
pub fn valid_year(year: &str) -> bool {
    year.is_empty() || (year.len() == 4 && is_digits(year))
}

/// The card network, read from the first digits of the number.
pub fn brand(number: &str) -> &'static str {
    let prefix = |len: usize| {
        number
            .get(..len)
            .filter(|digits| is_digits(digits))
            .and_then(|digits| digits.parse::<u32>().ok())
    };
    if number.starts_with('4') {
        return "Visa";
    }
    match prefix(2) {
        Some(51..=55) => return "Mastercard",
        Some(34 | 37) => return "Amex",
        Some(65) => return "Discover",
        _ => {}
    }
    match prefix(4) {
        Some(2221..=2720) => "Mastercard",
        Some(6011) => "Discover",
        _ => "Card",
    }
}

/// "Visa •••• 4242": the brand and the last four digits, never more of the number.
pub fn subtitle(number: &str) -> Option<String> {
    let number = normalize_number(number);
    if number.len() < 4 || !is_digits(&number) {
        return None;
    }
    let last_four = &number[number.len() - 4..];
    Some(format!("{} •••• {last_four}", brand(&number)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spaces_and_dashes_are_dropped_from_a_number() {
        assert_eq!(normalize_number("4111 1111-1111 1111"), "4111111111111111");
        assert_eq!(normalize_number(" 4111111111111111 "), "4111111111111111");
        assert_eq!(normalize_number(""), "");
    }

    #[test]
    fn a_number_is_empty_or_twelve_to_nineteen_digits() {
        assert!(valid_number(""));
        assert!(valid_number("411111111111"));
        assert!(valid_number("4111111111111111"));
        assert!(valid_number("4111111111111111111"));
        assert!(!valid_number("41111111111"));
        assert!(!valid_number("41111111111111111111"));
        assert!(!valid_number("4111 1111 1111 1111"));
        assert!(!valid_number("4111-1111-1111-1111"));
        assert!(!valid_number("41111111111x1111"));
    }

    #[test]
    fn a_code_is_empty_or_three_or_four_digits() {
        assert!(valid_code(""));
        assert!(valid_code("123"));
        assert!(valid_code("1234"));
        assert!(!valid_code("12"));
        assert!(!valid_code("12345"));
        assert!(!valid_code("12a"));
    }

    #[test]
    fn a_pin_is_empty_or_four_to_twelve_digits() {
        assert!(valid_pin(""));
        assert!(valid_pin("1234"));
        assert!(valid_pin("123456789012"));
        assert!(!valid_pin("123"));
        assert!(!valid_pin("1234567890123"));
        assert!(!valid_pin("12 34"));
    }

    #[test]
    fn a_month_is_empty_or_01_to_12() {
        assert!(valid_month(""));
        assert!(valid_month("01"));
        assert!(valid_month("12"));
        assert!(!valid_month("00"));
        assert!(!valid_month("13"));
        assert!(!valid_month("1"));
        assert!(!valid_month("ab"));
    }

    #[test]
    fn a_year_is_empty_or_four_digits() {
        assert!(valid_year(""));
        assert!(valid_year("2027"));
        assert!(!valid_year("27"));
        assert!(!valid_year("20277"));
        assert!(!valid_year("20x7"));
    }

    #[test]
    fn short_months_and_years_are_filled_out() {
        assert_eq!(normalize_month("7"), "07");
        assert_eq!(normalize_month(" 11 "), "11");
        assert_eq!(normalize_month(""), "");
        assert_eq!(normalize_month("x"), "x");
        assert_eq!(normalize_year("27"), "2027");
        assert_eq!(normalize_year(" 2027 "), "2027");
        assert_eq!(normalize_year(""), "");
        assert_eq!(normalize_year("xy"), "xy");
    }

    #[test]
    fn brands_come_from_the_first_digits() {
        assert_eq!(brand("4111111111111111"), "Visa");
        assert_eq!(brand("5105105105105100"), "Mastercard");
        assert_eq!(brand("5555555555554444"), "Mastercard");
        assert_eq!(brand("2221000000000009"), "Mastercard");
        assert_eq!(brand("2720999999999996"), "Mastercard");
        assert_eq!(brand("378282246310005"), "Amex");
        assert_eq!(brand("340000000000009"), "Amex");
        assert_eq!(brand("6011111111111117"), "Discover");
        assert_eq!(brand("6500000000000002"), "Discover");
    }

    #[test]
    fn unknown_and_edge_prefixes_are_just_a_card() {
        assert_eq!(brand(""), "Card");
        assert_eq!(brand("1"), "Card");
        assert_eq!(brand("5000000000000000"), "Card");
        assert_eq!(brand("5600000000000000"), "Card");
        assert_eq!(brand("2220999999999999"), "Card");
        assert_eq!(brand("2721000000000000"), "Card");
        assert_eq!(brand("6000000000000000"), "Card");
        assert_eq!(brand("3500000000000000"), "Card");
        assert_eq!(brand("ab"), "Card");
    }

    #[test]
    fn the_subtitle_shows_the_brand_and_only_the_last_four_digits() {
        let subtitle = subtitle("4111111111111111").unwrap();
        assert_eq!(subtitle, "Visa •••• 1111");
        assert!(!subtitle.contains("4111111111"));
        assert_eq!(
            super::subtitle("4111 1111 1111 4242").as_deref(),
            Some("Visa •••• 4242")
        );
        assert_eq!(
            super::subtitle("378282246310005").as_deref(),
            Some("Amex •••• 0005")
        );
    }

    #[test]
    fn there_is_no_subtitle_without_a_usable_number() {
        assert_eq!(subtitle(""), None);
        assert_eq!(subtitle("123"), None);
        assert_eq!(subtitle("not a number"), None);
    }
}
