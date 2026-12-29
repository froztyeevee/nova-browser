//! Pure power policy: sleeping-tab timers, battery saver and the
//! hardware-acceleration preference.
//!
//! The chrome reads the OS battery status and the tab facts; this module only
//! classifies them and does arithmetic. In the Gecko fork a "suspended" tab is
//! an unloaded/discarded tab: the chrome asks Gecko to discard it (the same
//! lifecycle as `browser.tabs.discard`, with session restore bringing it back)
//! instead of an engine-specific suspension call. Hardware acceleration is not
//! a browser switch any more either: it is written as Gecko pref data
//! (`layers.acceleration.disabled`, `gfx.webrender.software`) for the next
//! start.
//!
//! There are deliberately no process, window or executable types here, so no
//! policy path can name, inspect or change another application. Nova never
//! changes a Windows power plan or another process's priority.

use std::time::Duration;

use serde::{Deserialize, Serialize};

/// Selectable inactivity presets in minutes. `0` means "Never".
pub const SLEEP_PRESETS_MINUTES: [u32; 7] = [0, 1, 5, 15, 30, 60, 120];

/// Battery saver shortens a longer inactivity timer to this many minutes so
/// eligible background tabs sleep sooner. It never enables a disabled timer.
pub const BATTERY_SLEEP_CAP_MINUTES: u32 = 5;

/// The inactivity delay in effect, or `None` for "Never".
pub fn sleep_duration(minutes: u32, battery_saver: bool) -> Option<Duration> {
    if !valid_sleep_minutes(minutes) || minutes == 0 {
        return None;
    }
    let minutes = if battery_saver {
        minutes.min(BATTERY_SLEEP_CAP_MINUTES)
    } else {
        minutes
    };
    Some(Duration::from_secs(u64::from(minutes) * 60))
}

pub fn valid_sleep_minutes(minutes: u32) -> bool {
    SLEEP_PRESETS_MINUTES.contains(&minutes)
}

/// One tab as the inactivity timer sees it.
///
/// The chrome fills `blocked` from the shared tab rules (active/visible,
/// protected, audible, downloading, loading, media capture); those rules stay
/// in the shell and are deliberately not duplicated here.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SleepTab {
    pub id: u64,
    /// Time since this tab last owned the foreground or was created.
    pub idle: Duration,
    /// Something other than this timer requires the tab to stay loaded.
    pub blocked: bool,
    /// Gecko has already discarded the tab.
    pub unloaded: bool,
    /// This timer holds the tab discarded.
    pub sleep_held: bool,
}

impl SleepTab {
    pub fn new(id: u64) -> Self {
        Self {
            id,
            idle: Duration::ZERO,
            blocked: false,
            unloaded: false,
            sleep_held: false,
        }
    }
}

/// Tabs whose inactivity timer expired and that may be discarded now.
pub fn sleep_targets(tabs: &[SleepTab], delay: Option<Duration>) -> Vec<u64> {
    let Some(delay) = delay else {
        return Vec::new();
    };
    tabs.iter()
        .filter(|tab| tab.idle >= delay && !tab.blocked && !tab.unloaded)
        .map(|tab| tab.id)
        .collect()
}

/// Tabs discarded by the inactivity timer that must be let go: the tab needs
/// to stay loaded, or its timer is no longer due (the delay was raised, or
/// battery saver ended).
pub fn sleep_release_targets(tabs: &[SleepTab], delay: Option<Duration>) -> Vec<u64> {
    tabs.iter()
        .filter(|tab| tab.sleep_held)
        .filter(|tab| !still_wanted(tab, delay))
        .map(|tab| tab.id)
        .collect()
}

/// Whether a tab held by the sleep policy should stay discarded.
fn still_wanted(tab: &SleepTab, delay: Option<Duration>) -> bool {
    let Some(delay) = delay else {
        return false;
    };
    tab.idle >= delay && !tab.blocked
}

/// Where the machine gets its power. `Unknown` stands for a desktop with no
/// battery or a status call that failed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum PowerSource {
    #[default]
    Unknown,
    Ac,
    Battery,
}

/// Documented OS battery facts. Read-only: Nova never changes a power plan, a
/// charger policy or a system setting.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct BatteryStatus {
    pub source: PowerSource,
    /// 0-100, or `None` when the OS reports no battery or an unknown value.
    pub percent: Option<u8>,
    /// The OS's own battery-saver flag, shown for information.
    pub os_battery_saver: bool,
}

impl BatteryStatus {
    pub fn on_battery(self) -> bool {
        self.source == PowerSource::Battery
    }

    pub fn source_id(self) -> &'static str {
        match self.source {
            PowerSource::Unknown => "unknown",
            PowerSource::Ac => "ac",
            PowerSource::Battery => "battery",
        }
    }
}

/// Whether Nova's battery saver is in effect. The manual switch always wins;
/// the automatic switch only follows a reported battery, never an unknown
/// status.
pub fn battery_saver_active(manual: bool, auto: bool, status: BatteryStatus) -> bool {
    manual || (auto && status.on_battery())
}

/// Stored power preferences. They live inside the profile's settings document
/// like every other setting, so a private session keeps them in memory only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct PowerSettings {
    /// Minutes of inactivity before an eligible background tab sleeps.
    /// `0` disables the timer; Gaming Mode, Nova Boost and Freeze are separate.
    pub sleep_after_minutes: u32,
    /// Battery saver is on regardless of the power source.
    pub battery_saver: bool,
    /// Battery saver turns on by itself while the machine runs on battery.
    pub battery_saver_auto: bool,
    /// Gecko hardware acceleration, applied as pref data at startup.
    /// Changing it requires a restart.
    pub hardware_acceleration: bool,
}

impl Default for PowerSettings {
    fn default() -> Self {
        Self {
            sleep_after_minutes: 0,
            battery_saver: false,
            battery_saver_auto: false,
            hardware_acceleration: true,
        }
    }
}

impl PowerSettings {
    pub fn validate(&self) -> Vec<String> {
        let mut errors = Vec::new();
        if !valid_sleep_minutes(self.sleep_after_minutes) {
            errors.push(format!(
                "Sleeping-tab timer must be one of Never, {} minutes.",
                SLEEP_PRESETS_MINUTES[1..]
                    .iter()
                    .map(u32::to_string)
                    .collect::<Vec<_>>()
                    .join(", ")
            ));
        }
        errors
    }

    pub fn sleep_delay(&self, battery_saver: bool) -> Option<Duration> {
        sleep_duration(self.sleep_after_minutes, battery_saver)
    }

    /// Whether the stored hardware-acceleration choice differs from what this
    /// process started with. Gecko picks its graphics backend at startup, so
    /// the pref data only reaches it on the next start.
    pub fn restart_required(&self, applied: bool) -> bool {
        self.hardware_acceleration != applied
    }
}

/// Gecko pref that turns off layers acceleration.
pub const HARDWARE_ACCELERATION_DISABLED_PREF: &str = "layers.acceleration.disabled";
/// Gecko pref that forces WebRender's software backend.
pub const SOFTWARE_WEBRENDER_PREF: &str = "gfx.webrender.software";

/// One boolean Gecko pref written by the chrome.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PrefEntry {
    pub name: &'static str,
    pub value: bool,
}

/// Pref data for the hardware-acceleration choice. An empty list keeps
/// Gecko's defaults (hardware acceleration on).
pub fn hardware_acceleration_prefs(enabled: bool) -> Vec<PrefEntry> {
    if enabled {
        return Vec::new();
    }
    vec![
        PrefEntry {
            name: HARDWARE_ACCELERATION_DISABLED_PREF,
            value: true,
        },
        PrefEntry {
            name: SOFTWARE_WEBRENDER_PREF,
            value: true,
        },
    ]
}

pub const HARDWARE_ACCELERATION_REASON: &str = "Supported by Gecko: off sets layers.acceleration.disabled and gfx.webrender.software in Nova's profile. It takes effect after restarting Nova and is never turned off automatically.";
pub const HARDWARE_ACCELERATION_WARNING: &str = "Software rendering can make scrolling, video and 3D pages slower and raise CPU use. Do not turn it off to hide flicker unless you have measured a graphics-driver problem; Nova never disables hardware acceleration on its own.";

#[cfg(test)]
mod tests {
    use super::*;

    fn background(id: u64, idle_secs: u64) -> SleepTab {
        let mut tab = SleepTab::new(id);
        tab.idle = Duration::from_secs(idle_secs);
        tab
    }

    #[test]
    fn every_preset_is_valid_and_never_means_no_delay() {
        for minutes in SLEEP_PRESETS_MINUTES {
            assert!(valid_sleep_minutes(minutes), "{minutes}");
        }
        assert!(!valid_sleep_minutes(2));
        assert!(!valid_sleep_minutes(121));
        assert_eq!(sleep_duration(0, false), None);
        assert_eq!(sleep_duration(0, true), None, "saver never enables Never");
        assert_eq!(sleep_duration(2, false), None, "unknown values are inert");
        assert_eq!(
            sleep_duration(15, false),
            Some(Duration::from_secs(15 * 60))
        );
        assert_eq!(sleep_duration(1, false), Some(Duration::from_secs(60)));
    }

    #[test]
    fn battery_saver_caps_long_timers_but_keeps_short_ones() {
        assert_eq!(
            sleep_duration(120, true),
            Some(Duration::from_secs(
                u64::from(BATTERY_SLEEP_CAP_MINUTES) * 60
            ))
        );
        assert_eq!(sleep_duration(15, true), Some(Duration::from_secs(5 * 60)));
        assert_eq!(sleep_duration(1, true), Some(Duration::from_secs(60)));
        assert_eq!(sleep_duration(5, true), sleep_duration(5, false));
    }

    #[test]
    fn sleep_targets_require_an_expired_timer_and_no_blocking_rule() {
        let tabs = vec![background(1, 59), background(2, 60), background(3, 600)];
        assert_eq!(
            sleep_targets(&tabs, Some(Duration::from_secs(60))),
            vec![2, 3]
        );
        assert_eq!(sleep_targets(&tabs, None), Vec::<u64>::new());

        let mut blocked = background(4, 600);
        blocked.blocked = true;
        let mut already = background(5, 600);
        already.unloaded = true;
        assert_eq!(
            sleep_targets(&[blocked, already], Some(Duration::from_secs(60))),
            Vec::<u64>::new()
        );
    }

    #[test]
    fn sleep_release_lets_go_when_not_due_or_needed() {
        let mut due = background(1, 600);
        due.unloaded = true;
        due.sleep_held = true;
        let mut not_due = background(2, 30);
        not_due.unloaded = true;
        not_due.sleep_held = true;
        let mut blocked = background(3, 600);
        blocked.unloaded = true;
        blocked.sleep_held = true;
        blocked.blocked = true;
        let mut other_source = background(4, 600);
        other_source.unloaded = true;
        let tabs = vec![due, not_due, blocked, other_source];

        let delay = Some(Duration::from_secs(60));
        assert_eq!(sleep_release_targets(&tabs, delay), vec![2, 3]);
        // "Never" releases every sleep claim.
        assert_eq!(sleep_release_targets(&tabs, None), vec![1, 2, 3]);
        // A longer delay lets go of a tab that was unloaded under battery saver.
        let mut short = background(5, 120);
        short.unloaded = true;
        short.sleep_held = true;
        assert_eq!(
            sleep_release_targets(&[short], Some(Duration::from_secs(15 * 60))),
            vec![5]
        );
        assert_eq!(
            sleep_release_targets(&[short], Some(Duration::from_secs(5 * 60))),
            vec![5]
        );
        // Exactly at the deadline the tab is still wanted.
        assert_eq!(
            sleep_release_targets(&[short], Some(Duration::from_secs(120))),
            Vec::<u64>::new()
        );
    }

    #[test]
    fn battery_saver_follows_manual_auto_and_source() {
        let ac = BatteryStatus {
            source: PowerSource::Ac,
            percent: Some(80),
            os_battery_saver: false,
        };
        let battery = BatteryStatus {
            source: PowerSource::Battery,
            percent: Some(35),
            os_battery_saver: true,
        };
        let unknown = BatteryStatus::default();
        assert!(!battery_saver_active(false, false, battery));
        assert!(!battery_saver_active(false, true, ac));
        assert!(battery_saver_active(false, true, battery));
        assert!(battery_saver_active(true, false, ac));
        assert!(battery_saver_active(true, true, unknown));
        assert!(
            !battery_saver_active(false, true, unknown),
            "an unknown source never activates the automatic saver"
        );
        assert!(battery.on_battery());
        assert!(!ac.on_battery());
        assert_eq!(battery.source_id(), "battery");
    }

    #[test]
    fn power_settings_default_and_round_trip() {
        let settings = PowerSettings::default();
        assert_eq!(settings.sleep_after_minutes, 0);
        assert!(settings.hardware_acceleration);
        assert!(settings.validate().is_empty());
        assert_eq!(settings.sleep_delay(false), None);

        let saved = serde_json::to_string(&PowerSettings {
            sleep_after_minutes: 30,
            battery_saver: true,
            battery_saver_auto: true,
            hardware_acceleration: false,
        })
        .unwrap();
        let restored: PowerSettings = serde_json::from_str(&saved).unwrap();
        assert_eq!(restored.sleep_after_minutes, 30);
        assert!(restored.battery_saver);
        assert!(restored.battery_saver_auto);
        assert!(!restored.hardware_acceleration);

        // Missing fields fall back to defaults instead of failing a launch.
        let partial: PowerSettings = serde_json::from_str(r#"{"sleep_after_minutes":5}"#).unwrap();
        assert_eq!(partial.sleep_after_minutes, 5);
        assert!(partial.hardware_acceleration);
        assert!(!partial.battery_saver);

        let invalid = PowerSettings {
            sleep_after_minutes: 7,
            ..PowerSettings::default()
        };
        assert_eq!(invalid.validate().len(), 1);
        // Unknown keys are rejected, so a typo can never silently do nothing.
        assert!(serde_json::from_str::<PowerSettings>(r#"{"sleep_after_minutse":5}"#).is_err());
    }

    #[test]
    fn hardware_acceleration_is_pref_data_applied_at_startup() {
        assert!(hardware_acceleration_prefs(true).is_empty());
        let off = hardware_acceleration_prefs(false);
        assert_eq!(off.len(), 2);
        assert!(off
            .iter()
            .any(|pref| pref.name == HARDWARE_ACCELERATION_DISABLED_PREF && pref.value));
        assert!(off
            .iter()
            .any(|pref| pref.name == SOFTWARE_WEBRENDER_PREF && pref.value));
        // No engine switch string leaks in: the choice is prefs, not args.
        assert!(off
            .iter()
            .all(|pref| pref.name.starts_with("layers.") || pref.name.starts_with("gfx.")));
        let settings = PowerSettings::default();
        assert!(!settings.restart_required(true));
        let off = PowerSettings {
            hardware_acceleration: false,
            ..PowerSettings::default()
        };
        assert!(off.restart_required(true));
        assert!(!off.restart_required(false));
        assert!(HARDWARE_ACCELERATION_REASON.contains("layers.acceleration.disabled"));
        assert!(HARDWARE_ACCELERATION_WARNING.contains("flicker"));
    }

    /// The policy module must never gain a path to another process or to a
    /// WebView2/wry/tao type.
    #[test]
    fn policy_has_no_other_process_apis() {
        let source = include_str!("power.rs");
        let production = source.split("#[cfg(test)]").next().unwrap_or(source);
        for forbidden in [
            "OpenProcess",
            "TerminateProcess",
            "SetPriorityClass",
            "EnumProcesses",
            "QueryFullProcessImageName",
            "SetProcessInformation",
            "EmptyWorkingSet",
            "GetForegroundWindow",
            "taskkill",
            "std::process",
            "Command::new",
            "windows::",
            "wry::",
            "tao::",
            "webview2",
            "WebView2",
            "TrySuspend",
        ] {
            assert!(
                !production.contains(forbidden),
                "power policy must not reference {forbidden}"
            );
        }
    }
}
