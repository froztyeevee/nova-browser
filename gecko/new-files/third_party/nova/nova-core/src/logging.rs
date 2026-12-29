//! Local-only logging with conservative redaction.
//!
//! Never log full URLs, query strings, page text, cookies, tokens, passwords or
//! private-browsing activity. Logs stay on the device and are pruned.
//!
//! The engine-neutral core has no logging framework dependency: callers write
//! already-formatted lines to [`LocalLog`] and use [`redacted_url`] or
//! [`redacted_host`] for anything that came from the network.

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::util::now_unix;

/// How many days of log files are kept.
pub const KEEP_DAYS: u64 = 7;
pub const LOG_FILE_PREFIX: &str = "nova.log";

/// Append-only local log file for one process.
pub struct LocalLog {
    file: File,
    path: PathBuf,
}

impl LocalLog {
    /// Open today's log file, creating the directory and pruning old files.
    pub fn open(logs_dir: &Path) -> std::io::Result<Self> {
        std::fs::create_dir_all(logs_dir)?;
        prune_logs(logs_dir, KEEP_DAYS);
        let path = logs_dir.join(format!("{LOG_FILE_PREFIX}.{}", utc_date(now_unix())));
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        Ok(Self { file, path })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Append one timestamped line. Control characters are replaced so a
    /// logged value can never forge an extra log entry.
    pub fn write_line(&mut self, level: &str, message: &str) -> std::io::Result<()> {
        writeln!(
            self.file,
            "{} {} {}",
            utc_timestamp(now_unix()),
            sanitize(level),
            sanitize(message)
        )
    }
}

fn sanitize(line: &str) -> String {
    line.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
}

fn prune_logs(dir: &Path, keep_days: u64) {
    let cutoff = std::time::SystemTime::now()
        .checked_sub(std::time::Duration::from_secs(keep_days * 86_400));
    prune_logs_before(dir, cutoff);
}

/// Remove Nova log files modified before `cutoff`; other files are untouched.
fn prune_logs_before(dir: &Path, cutoff: Option<std::time::SystemTime>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if !entry
            .file_name()
            .to_string_lossy()
            .starts_with(LOG_FILE_PREFIX)
        {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let old = cutoff
            .and_then(|cutoff| meta.modified().ok().map(|m| m < cutoff))
            .unwrap_or(false);
        if old {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Safe for logs: scheme and host only, never path, query or fragment.
pub fn redacted_url(url: &str) -> String {
    match url::Url::parse(url) {
        Ok(parsed) => match parsed.host_str() {
            Some(host) => format!("{}://{}", parsed.scheme(), host),
            None => parsed.scheme().to_string(),
        },
        Err(_) => "<invalid-url>".into(),
    }
}

pub fn redacted_host(url: &str) -> String {
    url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase()))
        .unwrap_or_else(|| "<unknown>".into())
}

/// `YYYY-MM-DD` in UTC.
pub fn utc_date(now: i64) -> String {
    let days = now.div_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!("{year:04}-{month:02}-{day:02}")
}

/// `YYYY-MM-DD HH:MM:SS` in UTC.
pub fn utc_timestamp(now: i64) -> String {
    let days = now.div_euclid(86_400);
    let secs = now.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}",
        secs / 3600,
        (secs % 3600) / 60,
        secs % 60
    )
}

/// Days since 1970-01-01 to a civil date (Howard Hinnant's algorithm).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (
        if month <= 2 { year + 1 } else { year },
        month as u32,
        day as u32,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::next_id;

    fn temp_dir(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "nova-logging-{tag}-{}-{}",
            std::process::id(),
            next_id()
        ))
    }

    #[test]
    fn urls_are_redacted() {
        assert_eq!(
            redacted_url("https://example.com/a?token=secret"),
            "https://example.com"
        );
        assert_eq!(redacted_host("https://example.com/a"), "example.com");
        assert_eq!(redacted_url("not a url"), "<invalid-url>");
        assert_eq!(redacted_host("not a url"), "<unknown>");
    }

    #[test]
    fn timestamps_are_utc() {
        assert_eq!(utc_date(0), "1970-01-01");
        assert_eq!(utc_timestamp(0), "1970-01-01 00:00:00");
        assert_eq!(utc_date(-86_400), "1969-12-31");
        // 2000-01-01 and the 2024 leap day.
        assert_eq!(utc_date(946_684_800), "2000-01-01");
        assert_eq!(utc_timestamp(1_709_164_800), "2024-02-29 00:00:00");
        assert_eq!(utc_timestamp(1_709_164_800 + 3661), "2024-02-29 01:01:01");
    }

    #[test]
    fn log_lines_are_written_inside_the_log_directory() {
        let dir = temp_dir("write");
        let mut log = LocalLog::open(&dir).unwrap();
        assert!(log.path().starts_with(&dir));
        log.write_line("INFO", "navigation done\nforged ERROR line")
            .unwrap();
        let text = std::fs::read_to_string(log.path()).unwrap();
        assert!(text.contains("INFO navigation done forged ERROR line"));
        assert_eq!(text.lines().count(), 1, "{text}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn pruning_removes_only_old_nova_logs() {
        let dir = temp_dir("prune");
        std::fs::create_dir_all(&dir).unwrap();
        let old_log = dir.join("nova.log.2020-01-01");
        let unrelated = dir.join("notes.txt");
        std::fs::write(&old_log, b"old").unwrap();
        std::fs::write(&unrelated, b"keep").unwrap();
        // A cutoff in the future makes every existing file "old".
        let cutoff = std::time::SystemTime::now() + std::time::Duration::from_secs(86_400);
        prune_logs_before(&dir, Some(cutoff));
        assert!(!old_log.exists());
        assert!(unrelated.exists(), "unrelated files are never pruned");
        let _ = std::fs::remove_dir_all(dir);
    }
}
