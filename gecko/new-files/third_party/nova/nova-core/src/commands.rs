//! Typed command boundary between trusted local UI and the browser shell.
//!
//! Messages are validated by serde, size-limited at the IPC boundary and
//! dispatched only through explicit match arms. UI code never gets a generic
//! "run this" or "navigate anything" command.
//!
//! This is the engine-neutral core taxonomy. In the Gecko fork the chrome is
//! privileged XHTML/JS talking to `libxul`, and the shell-only commands
//! (downloads, bookmarks storage, AI, extensions, sync, VPN, vault, workspace
//! management) stay with their owning crates.

use serde::{Deserialize, Serialize};
use url::Url;

use crate::{NovaError, Result};

pub const MAX_IPC_BYTES: usize = 64 * 1024;
pub const MAX_INPUT_CHARS: usize = 8 * 1024;
pub const MAX_ID_CHARS: usize = 128;
/// Longest accepted palette command id. Composite ids embed a tab, bookmark
/// or workspace id, so they are allowed more room than a plain id.
pub const MAX_PALETTE_ID_CHARS: usize = 512;
/// Longest accepted palette query.
pub const MAX_PALETTE_QUERY_CHARS: usize = 200;
/// Longest accepted filter-list subscription URL.
pub const MAX_FILTER_URL_CHARS: usize = 2048;
pub const MAX_CONTEXT_URL_CHARS: usize = 4096;
pub const MAX_CONTEXT_SELECTION_CHARS: usize = 1000;
pub const MAX_CONTENT_MENU_ITEMS: usize = 8;
/// Longest accepted find-in-page query.
pub const MAX_FIND_QUERY_CHARS: usize = 2_000;
/// Largest accepted tab index or closed-tab index.
pub const MAX_TAB_INDEX: usize = 10_000;
/// Longest accepted window title.
pub const MAX_WINDOW_TITLE_CHARS: usize = 120;
/// Largest magnitude accepted for a window-menu position.
pub const MAX_WINDOW_MENU_COORD: f64 = 100_000.0;

fn invalid(message: impl Into<String>) -> NovaError {
    NovaError::Other(message.into())
}

/// Enforce the IPC message bound before parsing JSON.
pub fn check_ipc_size(bytes: usize) -> Result<()> {
    if bytes > MAX_IPC_BYTES {
        return Err(invalid(format!(
            "IPC message exceeds {MAX_IPC_BYTES} bytes"
        )));
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OverlayKind {
    Menu,
    Shields,
    History,
    Bookmarks,
    Downloads,
    About,
    Help,
    Suggestions,
    SiteInfo,
    BookmarkEditor,
    SavePage,
    Diagnostics,
    Stashes,
    Extensions,
    Bitwarden,
    Vpn,
    /// Crash-restore prompt shown after an unexpected shutdown.
    Recovery,
    /// Nova's own permission prompt.
    PermissionPrompt,
    TabSearch,
    Duplicates,
    SessionHistory,
    SavedTabs,
    Gestures,
    Palette,
    Workspaces,
    Sidebar,
    TabGroups,
    Focus,
    Freeze,
    Screenshot,
    Qr,
    SendTab,
    Translate,
    PageSource,
    WebApps,
    Dashboard,
}

/// Lifetime chosen in Nova's permission prompt.
///
/// `AllowAlways` and `Block` are remembered by the permission service; in the
/// Gecko fork that is the Gecko permission manager, not a WebView2 profile.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PermissionChoice {
    AllowOnce,
    AllowTab,
    AllowSession,
    AllowAlways,
    Block,
    Deny,
}

impl PermissionChoice {
    /// Whether the choice is remembered beyond this request.
    pub fn persists(self) -> bool {
        matches!(self, Self::AllowAlways | Self::Block)
    }

    /// Whether the choice is kept in Nova's in-memory rules.
    pub fn temporary(self) -> bool {
        matches!(self, Self::AllowTab | Self::AllowSession)
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::AllowOnce => "Allow once",
            Self::AllowTab => "Allow until this tab closes",
            Self::AllowSession => "Allow until Nova closes",
            Self::AllowAlways => "Always allow on this site",
            Self::Block => "Block on this site",
            Self::Deny => "Not now",
        }
    }

    /// Stable wire name, matching the serde representation.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::AllowOnce => "allow_once",
            Self::AllowTab => "allow_tab",
            Self::AllowSession => "allow_session",
            Self::AllowAlways => "allow_always",
            Self::Block => "block",
            Self::Deny => "deny",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClearKind {
    History,
    Cookies,
    Cache,
    Downloads,
    Permissions,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClearRange {
    All,
    Hour,
    Day,
    Week,
    Month,
}

impl ClearRange {
    pub fn cutoff(self, now: i64) -> Option<i64> {
        let seconds = match self {
            Self::All => return None,
            Self::Hour => 3600,
            Self::Day => 86_400,
            Self::Week => 7 * 86_400,
            Self::Month => 28 * 86_400,
        };
        Some(now - seconds)
    }
}

/// Core chrome commands.
///
/// Gecko owns the actual navigation, so these are policy requests rather than
/// WebView2 calls: the chrome sends them, the Gecko glue performs them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum UiCommand {
    Ready,
    Navigate {
        input: String,
        /// The chrome's address-bar navigation generation. The shell echoes
        /// it in its state pushes so an older asynchronous event can never be
        /// applied over a newer navigation.
        #[serde(default)]
        request_id: Option<u64>,
    },
    Suggest {
        query: String,
    },
    Back,
    Forward,
    Reload,
    Stop,
    NewTab,
    NewPrivateWindow,
    CloseTab {
        #[serde(default)]
        id: Option<u64>,
    },
    SelectTab {
        id: u64,
    },
    MoveTab {
        id: u64,
        to_index: usize,
    },
    CycleTab {
        delta: i32,
    },
    FocusAddress,
    FocusContent,
    OpenOverlay {
        overlay: OverlayKind,
    },
    ToggleOverlay {
        overlay: OverlayKind,
    },
    CloseOverlay,
    /// Open the command palette with an empty query.
    OpenPalette,
    /// Typed palette query; the shell re-ranks its command list.
    PaletteQuery {
        query: String,
    },
    /// Run one palette command by id. Destructive commands are refused
    /// without `confirmed: true`, even if the UI skips its own dialog.
    PaletteExecute {
        id: String,
        #[serde(default)]
        confirmed: bool,
    },
    ZoomIn,
    ZoomOut,
    ZoomReset,
    ToggleFullscreen,
    Find,
    FindQuery {
        query: String,
    },
    FindNext,
    FindPrevious,
    FindClose,
    Print,
    OpenEntry {
        url: String,
    },
    RestoreClosedTab {
        index: usize,
    },
    ClearClosedTabs,
    /// Answer to Nova's permission prompt. The id names one pending engine
    /// request; an unknown or already answered id is rejected by the shell.
    PermissionChoice {
        id: u64,
        choice: PermissionChoice,
    },
    ToggleTabProtection {
        #[serde(default)]
        id: Option<u64>,
    },
    ToggleSplitView,
    CloseSplitView,
    SwapSplitPanes,
    ToggleSplitOrientation,
    OpenInSplitView {
        url: String,
    },
    WindowRestore,
    WindowMove,
    WindowResize,
    WindowMinimize,
    WindowMaximize,
    /// Set this window's own name; an empty title clears it again.
    RenameWindow {
        title: String,
    },
    WindowMenuShown,
    WindowMenuHidden,
    WindowMenuAt {
        x: f64,
        y: f64,
    },
}

impl UiCommand {
    pub fn validate(&self) -> Result<()> {
        match self {
            Self::Navigate { input, .. } | Self::Suggest { query: input } => {
                if input.chars().count() > MAX_INPUT_CHARS {
                    return Err(invalid("address input is too long"));
                }
            }
            Self::FindQuery { query } => {
                if query.chars().count() > MAX_FIND_QUERY_CHARS {
                    return Err(invalid("find query is too long"));
                }
            }
            Self::OpenEntry { url } => {
                if url.chars().count() > MAX_INPUT_CHARS {
                    return Err(invalid("URL is too long"));
                }
            }
            Self::MoveTab { to_index, .. } => {
                if *to_index > MAX_TAB_INDEX {
                    return Err(invalid("invalid tab index"));
                }
            }
            Self::RestoreClosedTab { index } => {
                if *index > MAX_TAB_INDEX {
                    return Err(invalid("invalid closed tab"));
                }
            }
            Self::CycleTab { delta } if delta.unsigned_abs() > 1 => {
                return Err(invalid("invalid tab delta"));
            }
            Self::OpenInSplitView { url } => {
                if url.chars().count() > MAX_INPUT_CHARS {
                    return Err(invalid("address is too long"));
                }
            }
            Self::PaletteQuery { query } => {
                if query.chars().count() > MAX_PALETTE_QUERY_CHARS {
                    return Err(invalid("palette query is too long"));
                }
            }
            Self::PaletteExecute { id, .. } => {
                if id.is_empty() || id.chars().count() > MAX_PALETTE_ID_CHARS {
                    return Err(invalid("invalid palette command"));
                }
            }
            // An empty title is valid: it restores the default name.
            Self::RenameWindow { title } => {
                if title.chars().count() > MAX_WINDOW_TITLE_CHARS
                    || title.chars().any(char::is_control)
                {
                    return Err(invalid("invalid window name"));
                }
            }
            Self::WindowMenuAt { x, y }
                if !x.is_finite()
                    || !y.is_finite()
                    || x.abs() > MAX_WINDOW_MENU_COORD
                    || y.abs() > MAX_WINDOW_MENU_COORD =>
            {
                return Err(invalid("invalid window menu position"));
            }
            _ => {}
        }
        Ok(())
    }
}

/// Bounded, non-empty identifier used across the command boundary.
pub fn validate_id(id: &str) -> Result<()> {
    if id.is_empty() || id.chars().count() > MAX_ID_CHARS {
        return Err(invalid("invalid id"));
    }
    Ok(())
}

pub fn validate_profile_name(name: &str) -> Result<()> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 40 {
        return Err(invalid("Profile name must be 1-40 characters."));
    }
    if name.chars().any(|c| c.is_control()) {
        return Err(invalid("Profile name contains invalid characters."));
    }
    Ok(())
}

/// Subscription ids are generated by the filter service
/// (`easylist`, `custom-<hash>`, `local-<hash>`) and echoed back by the UI.
pub fn validate_filter_id(id: &str) -> Result<()> {
    if id.is_empty() || id.len() > MAX_ID_CHARS {
        return Err(invalid("invalid filter list id"));
    }
    if !id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(invalid("invalid filter list id"));
    }
    Ok(())
}

/// Loopback development addresses (`localhost`, `*.localhost`, 127.0.0.0/8 and
/// `::1`). HTTPS-only mode leaves them on HTTP so local servers keep working;
/// every other HTTP navigation is upgraded or refused.
pub fn is_local_dev_url(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        Some(url::Host::Domain(host)) => {
            let host = host.trim_end_matches('.').to_ascii_lowercase();
            host == "localhost" || host.ends_with(".localhost")
        }
        _ => false,
    }
}

/// Normalized `host[:port]` for an HTTP URL, used as the key of a session-only
/// HTTPS exception. The default port 80 is omitted so `example.com` and
/// `example.com:80` are the same authority.
pub fn http_authority(url: &Url) -> Option<String> {
    if url.scheme() != "http" {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    match url.port() {
        Some(port) if port != 80 => Some(format!("{host}:{port}")),
        _ => Some(host),
    }
}

/// Validate the authority typed into the HTTPS-only exception field. Only a
/// bare host or host:port is accepted; no scheme, path, query or credentials.
pub fn validate_http_authority(input: &str) -> Result<String> {
    let input = input.trim();
    if input.is_empty() || input.chars().count() > 255 {
        return Err(invalid(
            "Enter a host name such as example.com or example.com:8080.",
        ));
    }
    if input
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || matches!(c, '/' | '\\' | '@' | '#' | '?'))
    {
        return Err(invalid("Enter only a host name, optionally with a port."));
    }
    let parsed = Url::parse(&format!("http://{input}/"))
        .map_err(|_| invalid("That is not a valid host name."))?;
    if parsed.host_str().is_none() || parsed.path() != "/" || parsed.query().is_some() {
        return Err(invalid("That is not a valid host name."));
    }
    http_authority(&parsed).ok_or_else(|| invalid("That is not a valid host name."))
}

/// Site URLs used for engine cookie management: HTTP(S), bounded length and
/// no whitespace or control characters. No request is made by validation.
pub fn validate_site_url(url: &str) -> Result<()> {
    let url = url.trim();
    if url.is_empty() || url.chars().count() > MAX_FILTER_URL_CHARS {
        return Err(NovaError::InvalidUrl(
            "site address must be 1-2048 characters".into(),
        ));
    }
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(NovaError::InvalidUrl(
            "site address contains whitespace".into(),
        ));
    }
    match Url::parse(url) {
        Ok(parsed)
            if matches!(parsed.scheme(), "http" | "https")
                && parsed.host_str().is_some()
                && parsed.username().is_empty()
                && parsed.password().is_none() =>
        {
            Ok(())
        }
        Ok(_) => Err(NovaError::InvalidUrl(
            "enter a full http:// or https:// site address".into(),
        )),
        Err(error) => Err(NovaError::InvalidUrl(error.to_string())),
    }
}

/// Only HTTPS subscription URLs of bounded length are accepted. The filter
/// service performs the full SSRF and reachability validation.
pub fn validate_filter_url(url: &str) -> Result<()> {
    let url = url.trim();
    if url.is_empty() || url.chars().count() > MAX_FILTER_URL_CHARS {
        return Err(NovaError::InvalidUrl(
            "filter-list URL must be 1-2048 characters".into(),
        ));
    }
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(NovaError::InvalidUrl(
            "filter-list URL contains whitespace".into(),
        ));
    }
    match Url::parse(url) {
        Ok(parsed) if parsed.scheme() == "https" && parsed.host_str().is_some() => Ok(()),
        Ok(_) => Err(NovaError::InvalidUrl(
            "filter lists must be fetched over HTTPS".into(),
        )),
        Err(error) => Err(NovaError::InvalidUrl(error.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn overlay(kind: OverlayKind) {
        let json = serde_json::to_string(&kind).unwrap();
        assert_eq!(serde_json::from_str::<OverlayKind>(&json).unwrap(), kind);
    }

    #[test]
    fn ui_commands_roundtrip() {
        for command in [
            UiCommand::Ready,
            UiCommand::Navigate {
                input: "example.com".into(),
                request_id: Some(7),
            },
            UiCommand::Suggest {
                query: "nova".into(),
            },
            UiCommand::Back,
            UiCommand::NewPrivateWindow,
            UiCommand::CloseTab { id: Some(3) },
            UiCommand::MoveTab { id: 1, to_index: 4 },
            UiCommand::CycleTab { delta: -1 },
            UiCommand::OpenOverlay {
                overlay: OverlayKind::TabSearch,
            },
            UiCommand::PaletteQuery {
                query: "settings".into(),
            },
            UiCommand::PaletteExecute {
                id: "workspace:ws-1".into(),
                confirmed: true,
            },
            UiCommand::FindQuery {
                query: "needle".into(),
            },
            UiCommand::PermissionChoice {
                id: 9,
                choice: PermissionChoice::AllowTab,
            },
            UiCommand::OpenInSplitView {
                url: "https://example.com/".into(),
            },
            UiCommand::RenameWindow {
                title: "Nova".into(),
            },
            UiCommand::WindowMenuAt { x: 12.0, y: -8.5 },
        ] {
            let json = serde_json::to_string(&command).unwrap();
            let parsed: UiCommand = serde_json::from_str(&json).unwrap();
            assert_eq!(parsed, command, "{json}");
        }
    }

    #[test]
    fn optional_fields_default_and_required_fields_are_enforced() {
        let parsed: UiCommand =
            serde_json::from_str(r#"{"type":"navigate","input":"example.com"}"#).unwrap();
        assert_eq!(
            parsed,
            UiCommand::Navigate {
                input: "example.com".into(),
                request_id: None,
            }
        );
        let parsed: UiCommand = serde_json::from_str(r#"{"type":"close_tab"}"#).unwrap();
        assert_eq!(parsed, UiCommand::CloseTab { id: None });
        assert!(serde_json::from_str::<UiCommand>(r#"{"type":"navigate"}"#).is_err());
        assert!(serde_json::from_str::<UiCommand>(r#"{"type":"open_entry"}"#).is_err());
    }

    #[test]
    fn unknown_command_types_and_overlays_are_rejected() {
        assert!(serde_json::from_str::<UiCommand>(r#"{"type":"launch_missiles"}"#).is_err());
        assert!(serde_json::from_str::<UiCommand>(r#"{"type":"open_overlay"}"#).is_err());
        assert!(serde_json::from_str::<UiCommand>(
            r#"{"type":"open_overlay","overlay":"nonsense"}"#
        )
        .is_err());
        assert!(serde_json::from_str::<PermissionChoice>("\"allow_forever\"").is_err());
    }

    #[test]
    fn overlay_kinds_roundtrip() {
        for kind in [
            OverlayKind::Menu,
            OverlayKind::Shields,
            OverlayKind::History,
            OverlayKind::Bookmarks,
            OverlayKind::Downloads,
            OverlayKind::About,
            OverlayKind::Help,
            OverlayKind::Suggestions,
            OverlayKind::SiteInfo,
            OverlayKind::BookmarkEditor,
            OverlayKind::SavePage,
            OverlayKind::Diagnostics,
            OverlayKind::Stashes,
            OverlayKind::Extensions,
            OverlayKind::Bitwarden,
            OverlayKind::Vpn,
            OverlayKind::Recovery,
            OverlayKind::PermissionPrompt,
            OverlayKind::TabSearch,
            OverlayKind::Duplicates,
            OverlayKind::SessionHistory,
            OverlayKind::SavedTabs,
            OverlayKind::Gestures,
            OverlayKind::Palette,
            OverlayKind::Workspaces,
            OverlayKind::Sidebar,
            OverlayKind::TabGroups,
            OverlayKind::Focus,
            OverlayKind::Freeze,
            OverlayKind::Screenshot,
            OverlayKind::Qr,
            OverlayKind::SendTab,
            OverlayKind::Translate,
            OverlayKind::PageSource,
            OverlayKind::WebApps,
            OverlayKind::Dashboard,
        ] {
            overlay(kind);
        }
    }

    #[test]
    fn address_inputs_are_bounded() {
        let max = "a".repeat(MAX_INPUT_CHARS);
        assert!(UiCommand::Navigate {
            input: max.clone(),
            request_id: None,
        }
        .validate()
        .is_ok());
        assert!(UiCommand::Suggest { query: max }.validate().is_ok());
        let too_long = "a".repeat(MAX_INPUT_CHARS + 1);
        assert!(UiCommand::Navigate {
            input: too_long.clone(),
            request_id: None,
        }
        .validate()
        .is_err());
        assert!(UiCommand::Suggest { query: too_long }.validate().is_err());
        assert!(UiCommand::OpenEntry {
            url: "a".repeat(MAX_INPUT_CHARS + 1),
        }
        .validate()
        .is_err());
        assert!(UiCommand::OpenInSplitView {
            url: "a".repeat(MAX_INPUT_CHARS + 1),
        }
        .validate()
        .is_err());
    }

    #[test]
    fn find_query_and_tab_indices_are_bounded() {
        assert!(UiCommand::FindQuery {
            query: "x".repeat(MAX_FIND_QUERY_CHARS),
        }
        .validate()
        .is_ok());
        assert!(UiCommand::FindQuery {
            query: "x".repeat(MAX_FIND_QUERY_CHARS + 1),
        }
        .validate()
        .is_err());
        assert!(UiCommand::MoveTab {
            id: 1,
            to_index: MAX_TAB_INDEX,
        }
        .validate()
        .is_ok());
        assert!(UiCommand::MoveTab {
            id: 1,
            to_index: MAX_TAB_INDEX + 1,
        }
        .validate()
        .is_err());
        assert!(UiCommand::RestoreClosedTab {
            index: MAX_TAB_INDEX + 1,
        }
        .validate()
        .is_err());
        assert!(UiCommand::CycleTab { delta: 1 }.validate().is_ok());
        assert!(UiCommand::CycleTab { delta: -1 }.validate().is_ok());
        assert!(UiCommand::CycleTab { delta: 2 }.validate().is_err());
        assert!(UiCommand::CycleTab { delta: -2 }.validate().is_err());
    }

    #[test]
    fn palette_commands_are_bounded() {
        assert!(UiCommand::PaletteQuery {
            query: "x".repeat(MAX_PALETTE_QUERY_CHARS),
        }
        .validate()
        .is_ok());
        assert!(UiCommand::PaletteQuery {
            query: "x".repeat(MAX_PALETTE_QUERY_CHARS + 1),
        }
        .validate()
        .is_err());
        assert!(UiCommand::PaletteExecute {
            id: "x".repeat(MAX_PALETTE_ID_CHARS),
            confirmed: false,
        }
        .validate()
        .is_ok());
        assert!(UiCommand::PaletteExecute {
            id: "x".repeat(MAX_PALETTE_ID_CHARS + 1),
            confirmed: false,
        }
        .validate()
        .is_err());
        assert!(UiCommand::PaletteExecute {
            id: String::new(),
            confirmed: true,
        }
        .validate()
        .is_err());
    }

    #[test]
    fn window_commands_validate_their_text_and_position() {
        assert!(UiCommand::RenameWindow { title: "".into() }
            .validate()
            .is_ok());
        assert!(UiCommand::RenameWindow {
            title: "x".repeat(MAX_WINDOW_TITLE_CHARS),
        }
        .validate()
        .is_ok());
        assert!(UiCommand::RenameWindow {
            title: "x".repeat(MAX_WINDOW_TITLE_CHARS + 1),
        }
        .validate()
        .is_err());
        assert!(UiCommand::RenameWindow {
            title: "bad\nname".into(),
        }
        .validate()
        .is_err());
        for (x, y) in [(0.0, 0.0), (MAX_WINDOW_MENU_COORD, -MAX_WINDOW_MENU_COORD)] {
            assert!(UiCommand::WindowMenuAt { x, y }.validate().is_ok());
        }
        for (x, y) in [
            (f64::NAN, 0.0),
            (0.0, f64::INFINITY),
            (MAX_WINDOW_MENU_COORD + 1.0, 0.0),
            (0.0, -MAX_WINDOW_MENU_COORD - 1.0),
        ] {
            assert!(UiCommand::WindowMenuAt { x, y }.validate().is_err());
        }
    }

    #[test]
    fn ipc_messages_are_capped() {
        assert!(check_ipc_size(0).is_ok());
        assert!(check_ipc_size(MAX_IPC_BYTES).is_ok());
        assert!(check_ipc_size(MAX_IPC_BYTES + 1).is_err());
    }

    #[test]
    fn permission_choice_wire_names_match_serde() {
        for choice in [
            PermissionChoice::AllowOnce,
            PermissionChoice::AllowTab,
            PermissionChoice::AllowSession,
            PermissionChoice::AllowAlways,
            PermissionChoice::Block,
            PermissionChoice::Deny,
        ] {
            let json = serde_json::to_string(&choice).unwrap();
            assert_eq!(json, format!("\"{}\"", choice.as_str()));
        }
        assert!(PermissionChoice::AllowAlways.persists());
        assert!(PermissionChoice::Block.persists());
        assert!(!PermissionChoice::AllowOnce.persists());
        assert!(PermissionChoice::AllowTab.temporary());
        assert!(PermissionChoice::AllowSession.temporary());
        assert!(!PermissionChoice::AllowOnce.temporary());
    }

    #[test]
    fn clear_ranges_have_cutoffs() {
        assert_eq!(ClearRange::All.cutoff(1_000), None);
        assert_eq!(ClearRange::Hour.cutoff(10_000), Some(6_400));
        assert_eq!(ClearRange::Day.cutoff(100_000), Some(13_600));
        assert_eq!(ClearRange::Week.cutoff(1_000_000), Some(395_200));
        assert_eq!(ClearRange::Month.cutoff(1_000_000), Some(-1_419_200));
    }

    #[test]
    fn local_development_urls_are_recognized() {
        for url in [
            "http://localhost:8080/",
            "http://app.localhost/",
            "http://127.0.0.1/",
            "http://[::1]:3000/",
        ] {
            assert!(is_local_dev_url(&Url::parse(url).unwrap()), "{url}");
        }
        for url in [
            "http://example.com/",
            "http://192.168.1.1/",
            "https://example.com/",
        ] {
            assert!(!is_local_dev_url(&Url::parse(url).unwrap()), "{url}");
        }
    }

    #[test]
    fn https_exception_authority_is_normalized_and_strict() {
        assert_eq!(
            http_authority(&Url::parse("http://Example.com:80/a").unwrap()).as_deref(),
            Some("example.com")
        );
        assert_eq!(
            http_authority(&Url::parse("http://example.com:8080/a").unwrap()).as_deref(),
            Some("example.com:8080")
        );
        assert!(http_authority(&Url::parse("https://example.com/").unwrap()).is_none());
        for good in [
            "example.com",
            "Example.com",
            "example.com:8080",
            "127.0.0.1:9000",
        ] {
            assert!(validate_http_authority(good).is_ok(), "{good}");
        }
        let long = "a".repeat(300);
        for bad in [
            "",
            "https://example.com",
            "example.com/path",
            "user:pass@example.com",
            "example.com?q=1",
            "exa mple.com",
            long.as_str(),
        ] {
            assert!(validate_http_authority(bad).is_err(), "{bad}");
        }
        assert_eq!(
            validate_http_authority("Example.com:80").unwrap(),
            "example.com"
        );
    }

    #[test]
    fn site_and_filter_urls_are_validated() {
        assert!(validate_site_url("https://example.com/").is_ok());
        assert!(validate_site_url("http://127.0.0.1:8080/").is_ok());
        for bad in [
            "",
            "example.com",
            "file:///C:/x",
            "https://user:pass@example.com/",
            "https://exa mple.com/",
            "https://example.com/\r\nHost: evil",
        ] {
            assert!(validate_site_url(bad).is_err(), "{bad}");
        }
        assert!(validate_filter_url("https://lists.example/easylist.txt").is_ok());
        for bad in [
            "",
            "http://lists.example/easylist.txt",
            "https://lists.example/easylist.txt\r\nHost: evil",
            "easylist.txt",
        ] {
            assert!(validate_filter_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn ids_and_names_are_bounded() {
        assert!(validate_id("tab-1").is_ok());
        assert!(validate_id("").is_err());
        assert!(validate_id(&"x".repeat(MAX_ID_CHARS + 1)).is_err());
        assert!(validate_profile_name("Work").is_ok());
        assert!(validate_profile_name("  ").is_err());
        assert!(validate_profile_name(&"x".repeat(41)).is_err());
        assert!(validate_profile_name("bad\nname").is_err());
        assert!(validate_filter_id("easylist").is_ok());
        assert!(validate_filter_id("custom-abc_123.1").is_ok());
        assert!(validate_filter_id("../../config").is_err());
        assert!(validate_filter_id(&"x".repeat(MAX_ID_CHARS + 1)).is_err());
    }
}
