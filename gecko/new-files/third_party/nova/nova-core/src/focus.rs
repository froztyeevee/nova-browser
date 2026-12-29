//! Focus: optional, time-boxed distraction reduction.
//!
//! Focus never rewrites the user's stored preferences. It is a runtime layer:
//! while a session is active (and the current site is not excepted) the chrome
//! reads reduced values for widget visibility, wallpaper motion, Nova
//! notifications and quiet download notices. Ending the session - by timer,
//! by hand, or by closing the window - simply stops applying the layer, so the
//! previous behavior returns exactly as it was.
//!
//! This module is pure policy with an injected clock. In the Gecko fork it is
//! a chrome-level helper: the effects only change what the privileged chrome
//! renders, and no engine pref is written. No WebView2, Win32 or database
//! types appear here.

use std::net::IpAddr;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// Shortest accepted Focus duration.
pub const MIN_MINUTES: u32 = 5;
/// Longest accepted Focus duration (eight hours).
pub const MAX_MINUTES: u32 = 480;
/// Duration offered when none is configured.
pub const DEFAULT_MINUTES: u32 = 25;
/// Upper bound on website exceptions.
pub const MAX_EXCEPTIONS: usize = 50;
/// Longest accepted normalized host.
pub const MAX_HOST_CHARS: usize = 255;

/// Focus preferences, stored in the profile settings. They describe what Focus
/// should reduce, not what is currently active.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct FocusSettings {
    /// Hide New Tab widgets (clock, shortcuts, recent pages, stats) during Focus.
    pub hide_widgets: bool,
    /// Stop the animated Nova Home wallpaper during Focus.
    pub pause_wallpaper: bool,
    /// Suppress Nova's own information notices during Focus.
    pub silence_notifications: bool,
    /// Duration used by the one-click start command.
    pub default_minutes: u32,
    /// Sites where Focus pauses while they are the active tab.
    pub exceptions: Vec<String>,
}

impl Default for FocusSettings {
    fn default() -> Self {
        Self {
            hide_widgets: true,
            pause_wallpaper: true,
            silence_notifications: true,
            default_minutes: DEFAULT_MINUTES,
            exceptions: Vec::new(),
        }
    }
}

impl FocusSettings {
    pub fn validate(&self) -> Result<(), Vec<String>> {
        let mut errors = Vec::new();
        if !(MIN_MINUTES..=MAX_MINUTES).contains(&self.default_minutes) {
            errors.push(format!(
                "Focus duration must be between {MIN_MINUTES} and {MAX_MINUTES} minutes."
            ));
        }
        if self.exceptions.len() > MAX_EXCEPTIONS {
            errors.push(format!(
                "At most {MAX_EXCEPTIONS} Focus exceptions are allowed."
            ));
        }
        for exception in &self.exceptions {
            match normalize_host(exception) {
                Some(host) if host == exception.trim().to_ascii_lowercase() => {}
                Some(_) => errors.push(format!(
                    "Focus exception “{exception}” must be a plain host name."
                )),
                None => errors.push(format!(
                    "Focus exception “{exception}” is not a valid host."
                )),
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }

    /// Deduplicated, normalized exceptions, bounded.
    pub fn normalized_exceptions(&self) -> Vec<String> {
        let mut hosts = Vec::new();
        for exception in &self.exceptions {
            let Some(host) = normalize_host(exception) else {
                continue;
            };
            if !hosts.contains(&host) && hosts.len() < MAX_EXCEPTIONS {
                hosts.push(host);
            }
        }
        hosts
    }

    /// Whether this site pauses Focus.
    pub fn excepts(&self, host: &str) -> bool {
        site_excepted(host, &self.normalized_exceptions())
    }
}

/// One running Focus session. Holds only its deadline; nothing is persisted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FocusSession {
    ends_at: Instant,
    duration: Duration,
}

impl FocusSession {
    /// Start a session of `minutes`, or `None` for an out-of-range duration.
    pub fn start(now: Instant, minutes: u32) -> Option<Self> {
        if !(MIN_MINUTES..=MAX_MINUTES).contains(&minutes) {
            return None;
        }
        let duration = Duration::from_secs(u64::from(minutes) * 60);
        Some(Self {
            ends_at: now + duration,
            duration,
        })
    }

    pub fn ends_at(&self) -> Instant {
        self.ends_at
    }

    pub fn duration(&self) -> Duration {
        self.duration
    }

    pub fn remaining(&self, now: Instant) -> Duration {
        self.ends_at.saturating_duration_since(now)
    }

    pub fn remaining_secs(&self, now: Instant) -> u64 {
        self.remaining(now).as_secs()
    }

    pub fn expired(&self, now: Instant) -> bool {
        now >= self.ends_at
    }
}

/// What Focus reduces right now. All false means the stored preferences are
/// in effect unchanged.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct FocusEffects {
    pub hide_widgets: bool,
    pub pause_wallpaper: bool,
    pub silence_notifications: bool,
}

impl FocusEffects {
    pub fn none() -> Self {
        Self::default()
    }

    pub fn any(&self) -> bool {
        self.hide_widgets || self.pause_wallpaper || self.silence_notifications
    }
}

/// Effective reductions for a session state. `paused` is true while the
/// active site is excepted: the session keeps its timer, but its reductions
/// are lifted so the user is never trapped on an excluded site.
pub fn effects(settings: &FocusSettings, active: bool, paused: bool) -> FocusEffects {
    if !active || paused {
        return FocusEffects::none();
    }
    FocusEffects {
        hide_widgets: settings.hide_widgets,
        pause_wallpaper: settings.pause_wallpaper,
        silence_notifications: settings.silence_notifications,
    }
}

/// Human countdown, e.g. `24:05` or `1:02:00`.
pub fn format_remaining(seconds: u64) -> String {
    let hours = seconds / 3600;
    let minutes = (seconds % 3600) / 60;
    let seconds = seconds % 60;
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes}:{seconds:02}")
    }
}

/// Normalize a user-entered site to a lowercase host: accepts `example.com`,
/// `example.com:8443`, `https://example.com/path` and `[::1]:3000`.
pub fn normalize_host(input: &str) -> Option<String> {
    let raw = input.trim();
    if raw.is_empty() || raw.chars().count() > MAX_HOST_CHARS + 8 {
        return None;
    }
    if raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return None;
    }
    let host = if raw.contains("://") {
        // Reject an empty authority: the URL parser accepts `https:///path`
        // and treats `path` as the host, which is not a site the user named.
        let authority = raw
            .split_once("://")
            .map(|(_, rest)| rest.split(['/', '?', '#']).next().unwrap_or(""))
            .unwrap_or("");
        if authority.is_empty() {
            return None;
        }
        let parsed = url::Url::parse(raw).ok()?;
        parsed.host_str()?.to_string()
    } else {
        let without_path = raw.split(['/', '?', '#']).next().unwrap_or("");
        if let Some(rest) = without_path.strip_prefix('[') {
            // Bracketed IPv6, optionally followed by :port.
            let (inside, tail) = rest.split_once(']')?;
            if !tail.is_empty() && !tail.starts_with(':') {
                return None;
            }
            inside.to_string()
        } else if without_path.matches(':').count() > 1 {
            // Bare IPv6 without brackets; keep it whole.
            without_path.to_string()
        } else {
            without_path.split(':').next().unwrap_or("").to_string()
        }
    };
    let host = host.trim().trim_matches('.').to_ascii_lowercase();
    if host.is_empty() || host.chars().count() > MAX_HOST_CHARS {
        return None;
    }
    if host.parse::<IpAddr>().is_ok() {
        return Some(host);
    }
    if !host
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_'))
    {
        return None;
    }
    if host.split('.').any(|label| label.is_empty()) {
        return None;
    }
    Some(host)
}

/// Exception matching: an exact host or a subdomain of an excepted host.
/// IP addresses only match exactly.
pub fn site_excepted(host: &str, exceptions: &[String]) -> bool {
    let host = host.trim().trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() {
        return false;
    }
    let host_is_ip = host.parse::<IpAddr>().is_ok();
    exceptions.iter().any(|pattern| {
        let pattern = pattern.trim().trim_end_matches('.').to_ascii_lowercase();
        if pattern.is_empty() {
            return false;
        }
        if host == pattern {
            return true;
        }
        if host_is_ip || pattern.parse::<IpAddr>().is_ok() {
            return false;
        }
        host.ends_with(&format!(".{pattern}"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn durations_are_bounded() {
        let now = Instant::now();
        assert!(FocusSession::start(now, MIN_MINUTES).is_some());
        assert!(FocusSession::start(now, MAX_MINUTES).is_some());
        assert!(FocusSession::start(now, MIN_MINUTES - 1).is_none());
        assert!(FocusSession::start(now, MAX_MINUTES + 1).is_none());
        let session = FocusSession::start(now, 25).unwrap();
        assert_eq!(session.duration(), Duration::from_secs(25 * 60));
        assert_eq!(session.remaining_secs(now), 25 * 60);
        assert!(!session.expired(now));
        assert!(session.expired(session.ends_at()));
    }

    #[test]
    fn countdown_is_honest_and_formatted() {
        let now = Instant::now();
        let session = FocusSession::start(now, 5).unwrap();
        let halfway = now + Duration::from_secs(150);
        assert_eq!(session.remaining_secs(halfway), 150);
        assert_eq!(format_remaining(150), "2:30");
        assert_eq!(format_remaining(0), "0:00");
        assert_eq!(format_remaining(3725), "1:02:05");
        // A clock that jumps past the end never panics or wraps.
        assert_eq!(
            session.remaining_secs(session.ends_at() + Duration::from_secs(99)),
            0
        );
    }

    #[test]
    fn effects_apply_only_while_active_and_not_paused() {
        let settings = FocusSettings::default();
        let on = effects(&settings, true, false);
        assert!(on.hide_widgets && on.pause_wallpaper && on.silence_notifications);
        assert!(!effects(&settings, false, false).any());
        assert!(
            !effects(&settings, true, true).any(),
            "an excepted site lifts every reduction"
        );
        let off = FocusSettings {
            hide_widgets: false,
            pause_wallpaper: false,
            silence_notifications: false,
            ..FocusSettings::default()
        };
        assert!(!effects(&off, true, false).any());
    }

    #[test]
    fn ending_restores_the_original_preferences_exactly() {
        // Effects are derived, never written: the stored settings are the same
        // before, during and after a session.
        let settings = FocusSettings::default();
        let before = settings.clone();
        let _during = effects(&settings, true, false);
        let after = effects(&settings, false, false);
        assert_eq!(settings, before);
        assert_eq!(after, FocusEffects::none());
    }

    #[test]
    fn hosts_are_normalized_strictly() {
        for (input, expected) in [
            ("example.com", "example.com"),
            ("Example.COM.", "example.com"),
            ("example.com:8443", "example.com"),
            ("https://example.com/path?q=1", "example.com"),
            ("http://user:pass@example.com/", "example.com"),
            ("[::1]:3000", "::1"),
            ("127.0.0.1:9000", "127.0.0.1"),
            (" news.ycombinator.com ", "news.ycombinator.com"),
        ] {
            assert_eq!(normalize_host(input).as_deref(), Some(expected), "{input}");
        }
        for bad in [
            "",
            "   ",
            "not a host",
            "http://",
            "exa mple.com",
            "https:///path",
        ] {
            assert_eq!(normalize_host(bad), None, "{bad}");
        }
    }

    #[test]
    fn exceptions_match_subdomains_but_not_ip_prefixes() {
        let exceptions = vec!["youtube.com".into(), "10.0.0.1".into()];
        assert!(site_excepted("youtube.com", &exceptions));
        assert!(site_excepted("m.youtube.com", &exceptions));
        assert!(!site_excepted("notyoutube.com", &exceptions));
        assert!(!site_excepted("youtube.com.evil.example", &exceptions));
        assert!(site_excepted("10.0.0.1", &exceptions));
        assert!(!site_excepted("10.0.0.10", &exceptions));
        assert!(!site_excepted("", &exceptions));
    }

    #[test]
    fn settings_validate_duration_and_exceptions() {
        assert!(FocusSettings::default().validate().is_ok());
        let bad = FocusSettings {
            default_minutes: 1,
            ..FocusSettings::default()
        };
        assert!(bad.validate().is_err());
        let bad = FocusSettings {
            exceptions: vec!["not a host".into()],
            ..FocusSettings::default()
        };
        assert!(bad.validate().is_err());
        let many = FocusSettings {
            exceptions: (0..MAX_EXCEPTIONS + 1)
                .map(|i| format!("s{i}.example"))
                .collect(),
            ..FocusSettings::default()
        };
        assert!(many.validate().is_err());
        let mixed = FocusSettings {
            exceptions: vec![
                "example.com".into(),
                "example.com".into(),
                "https://news.example.com/x".into(),
            ],
            ..FocusSettings::default()
        };
        assert_eq!(
            mixed.normalized_exceptions(),
            vec!["example.com".to_string(), "news.example.com".to_string()]
        );
        assert!(mixed.excepts("m.example.com"));
        assert!(!mixed.excepts("other.test"));
    }
}
