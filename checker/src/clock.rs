//! Unix time in seconds as UTC dates.

use std::time::{SystemTime, UNIX_EPOCH};

const DAY: u64 = 86_400;
const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

fn is_leap(year: u64) -> bool {
    year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400))
}

fn year_days(year: u64) -> u64 {
    365 + u64::from(is_leap(year))
}

fn month_days(year: u64, month: usize) -> u64 {
    match month {
        1 => 28 + u64::from(is_leap(year)),
        3 | 5 | 8 | 10 => 30,
        _ => 31,
    }
}

/// `YYYY-MM-DDTHH:MM:SSZ`
pub fn rfc3339(time: u64) -> String {
    let (mut days, seconds) = (time / DAY, time % DAY);
    let mut year = 1970;
    while days >= year_days(year) {
        days -= year_days(year);
        year += 1;
    }
    let mut month = 0;
    while days >= month_days(year, month) {
        days -= month_days(year, month);
        month += 1;
    }
    format!(
        "{year:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        month + 1,
        days + 1,
        seconds / 3600,
        seconds / 60 % 60,
        seconds % 60
    )
}

/// Read the date format that HTTP servers send, such as `Thu, 01 Jan 2026 00:00:30 GMT`.
pub fn parse_http_date(text: &str) -> Option<u64> {
    let fields: Vec<&str> = text.split_ascii_whitespace().collect();
    let [_, day, month, year, time, "GMT"] = fields[..] else {
        return None;
    };
    let number = |digits: &str, length: usize| {
        (digits.len() == length && digits.bytes().all(|b| b.is_ascii_digit()))
            .then(|| digits.parse::<u64>().ok())
            .flatten()
    };
    let year = number(year, 4).filter(|year| *year >= 1970)?;
    let month = MONTHS.iter().position(|name| *name == month)?;
    let day = number(day, 2).filter(|day| (1..=month_days(year, month)).contains(day))?;
    let time: Vec<u64> = time
        .split(':')
        .map(|part| number(part, 2))
        .collect::<Option<_>>()?;
    let [hour, minute, second] = time[..] else {
        return None;
    };
    // A leap second has the number 60.
    if hour > 23 || minute > 59 || second > 60 {
        return None;
    }
    let days = (1970..year).map(year_days).sum::<u64>()
        + (0..month).map(|month| month_days(year, month)).sum::<u64>()
        + day
        - 1;
    Some(days * DAY + hour * 3600 + minute * 60 + second)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DATES: [(u64, &str, &str); 6] = [
        (0, "1970-01-01T00:00:00Z", "Thu, 01 Jan 1970 00:00:00 GMT"),
        (
            951_782_400,
            "2000-02-29T00:00:00Z",
            "Tue, 29 Feb 2000 00:00:00 GMT",
        ),
        (
            1_709_251_199,
            "2024-02-29T23:59:59Z",
            "Thu, 29 Feb 2024 23:59:59 GMT",
        ),
        (
            1_767_225_599,
            "2025-12-31T23:59:59Z",
            "Wed, 31 Dec 2025 23:59:59 GMT",
        ),
        (
            1_767_225_630,
            "2026-01-01T00:00:30Z",
            "Thu, 01 Jan 2026 00:00:30 GMT",
        ),
        (
            4_107_542_400,
            "2100-03-01T00:00:00Z",
            "Mon, 01 Mar 2100 00:00:00 GMT",
        ),
    ];

    #[test]
    fn formats_and_parses_utc_dates() {
        for (time, formatted, http) in DATES {
            assert_eq!(rfc3339(time), formatted);
            assert_eq!(parse_http_date(http), Some(time), "{http}");
        }
        assert!(now() > 1_767_225_600);
    }

    #[test]
    fn rejects_other_dates() {
        for text in [
            "",
            "soon",
            "Thu, 01 Jan 2026 00:00:30",
            "Thu, 01 Jan 2026 00:00:30 +0900",
            "Thu, 01 Foo 2026 00:00:30 GMT",
            "Sun, 29 Feb 2026 00:00:00 GMT",
            "Mon, 00 Jan 2026 00:00:00 GMT",
            "Thu, 01 Jan 2026 24:00:00 GMT",
            "Thu, 01 Jan 2026 00:00 GMT",
            "Wed, 31 Dec 1969 23:59:59 GMT",
        ] {
            assert_eq!(parse_http_date(text), None, "{text}");
        }
    }
}
