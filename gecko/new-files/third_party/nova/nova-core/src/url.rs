//! Address-bar input handling and URL safety helpers.
//!
//! In the Gecko fork Nova's internal pages are privileged chrome documents
//! (`chrome://nova/...` or `about:nova`) instead of https hosts. The legacy
//! web hosts are still recognized so stored URLs keep classifying correctly.

use std::net::IpAddr;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use url::Url;

use crate::{NovaError, Result};

/// One of Nova's privileged internal documents.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InternalPage {
    /// The outer browser chrome.
    Chrome,
    /// The New Tab page.
    NewTab,
    Settings,
    Labs,
}

impl InternalPage {
    pub const ALL: [Self; 4] = [Self::Chrome, Self::NewTab, Self::Settings, Self::Labs];

    /// Web host used by the pre-Gecko shell.
    pub fn legacy_host(self) -> &'static str {
        match self {
            Self::Chrome => "nova.ui",
            Self::NewTab => "nova.newtab",
            Self::Settings => "nova.settings",
            Self::Labs => "nova.labs",
        }
    }

    /// Web URL used by the pre-Gecko shell.
    pub fn legacy_url(self) -> &'static str {
        match self {
            Self::Chrome => "https://nova.ui/index.html",
            Self::NewTab => "https://nova.newtab/index.html",
            Self::Settings => "https://nova.settings/index.html",
            Self::Labs => "https://nova.labs/index.html",
        }
    }

    /// Route below `about:nova`; empty for the chrome document itself.
    pub fn about_route(self) -> &'static str {
        match self {
            Self::Chrome => "",
            Self::NewTab => "newtab",
            Self::Settings => "settings",
            Self::Labs => "labs",
        }
    }

    pub fn about_url(self) -> String {
        match self.about_route() {
            "" => "about:nova".to_string(),
            route => format!("about:nova#{route}"),
        }
    }

    pub fn from_about_route(route: &str) -> Self {
        let route = route
            .split(['/', '?', '&'])
            .next()
            .unwrap_or_default()
            .trim();
        match route {
            "newtab" => Self::NewTab,
            "settings" => Self::Settings,
            "labs" => Self::Labs,
            _ => Self::Chrome,
        }
    }

    pub fn from_host(host: &str) -> Option<Self> {
        let host = host.trim_end_matches('.').to_ascii_lowercase();
        Self::ALL
            .into_iter()
            .find(|page| page.legacy_host() == host)
    }

    /// Classify a parsed URL as one of Nova's internal documents.
    pub fn from_url(url: &Url) -> Option<Self> {
        match url.scheme() {
            "http" | "https" => Self::from_host(url.host_str()?),
            "chrome" => (url.host_str() == Some("nova")).then_some(Self::Chrome),
            "about" => (url.path() == "nova")
                .then(|| Self::from_about_route(url.fragment().unwrap_or_default())),
            _ => None,
        }
    }
}

/// Query marker added to internal page URLs in private windows.
///
/// The Gecko fork reads the private state from the window itself, so this
/// helper is only needed for documents still served over the legacy hosts.
pub const PRIVATE_MARKER: &str = "private=1";

/// Insert [`PRIVATE_MARKER`] into an internal URL's query, before any fragment.
pub fn with_private_marker(url: &str, private: bool) -> String {
    if !private {
        return url.to_string();
    }
    let (head, fragment) = match url.split_once('#') {
        Some((head, fragment)) => (head, Some(fragment)),
        None => (url, None),
    };
    let separator = if head.contains('?') { '&' } else { '?' };
    let mut marked = format!("{head}{separator}{PRIVATE_MARKER}");
    if let Some(fragment) = fragment {
        marked.push('#');
        marked.push_str(fragment);
    }
    marked
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchEngine {
    pub id: String,
    pub name: String,
    /// Must contain `{query}`.
    pub search_template: String,
    pub suggestions_template: Option<String>,
}

impl SearchEngine {
    pub fn google() -> Self {
        Self {
            id: "google".into(),
            name: "Google".into(),
            search_template: "https://www.google.com/search?q={query}".into(),
            suggestions_template: Some(
                "https://suggestqueries.google.com/complete/search?client=firefox&q={query}".into(),
            ),
        }
    }

    pub fn bing() -> Self {
        Self {
            id: "bing".into(),
            name: "Bing".into(),
            search_template: "https://www.bing.com/search?q={query}".into(),
            suggestions_template: Some("https://api.bing.com/osjson.aspx?query={query}".into()),
        }
    }

    pub fn duckduckgo() -> Self {
        Self {
            id: "duckduckgo".into(),
            name: "DuckDuckGo".into(),
            search_template: "https://duckduckgo.com/?q={query}".into(),
            suggestions_template: Some("https://duckduckgo.com/ac/?q={query}&type=list".into()),
        }
    }

    pub fn builtins() -> Vec<Self> {
        vec![Self::google(), Self::bing(), Self::duckduckgo()]
    }

    pub fn search_url(&self, query: &str) -> Option<Url> {
        let encoded = encode_query(query);
        let raw = self.search_template.replace("{query}", &encoded);
        Url::parse(&raw).ok()
    }

    pub fn suggestion_url(&self, query: &str) -> Option<Url> {
        let encoded = encode_query(query);
        let raw = self
            .suggestions_template
            .as_ref()?
            .replace("{query}", &encoded);
        Url::parse(&raw).ok()
    }

    pub fn validate(&self) -> Result<()> {
        if self.id.trim().is_empty() {
            return Err(NovaError::Config("search engine id is empty".into()));
        }
        if self.name.trim().is_empty() {
            return Err(NovaError::Config("search engine name is empty".into()));
        }
        if !self.search_template.contains("{query}") {
            return Err(NovaError::Config(
                "search template must contain {query}".into(),
            ));
        }
        let probe = self
            .search_url("nova")
            .ok_or_else(|| NovaError::Config("search template is not a valid URL".into()))?;
        if probe.scheme() != "https" && probe.host_str() != Some("localhost") {
            return Err(NovaError::Config("search template must use https".into()));
        }
        if let Some(template) = &self.suggestions_template {
            if !template.contains("{query}") {
                return Err(NovaError::Config(
                    "suggestion template must contain {query}".into(),
                ));
            }
        }
        Ok(())
    }
}

fn encode_query(query: &str) -> String {
    url::form_urlencoded::byte_serialize(query.as_bytes()).collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InputTarget {
    Navigate(Url),
    Search {
        engine_id: String,
        query: String,
        url: Url,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum InputError {
    #[error("Enter an address or search term")]
    Empty,
    #[error("Nova cannot open {0} addresses")]
    UnsupportedScheme(String),
    #[error("That address is not valid")]
    Invalid,
}

/// Turn address-bar text into a navigation target.
///
/// Bare hosts become URLs (http for localhost/IPs, https otherwise); everything
/// else becomes a search. Dangerous schemes are rejected rather than searched.
/// `about:nova` and `chrome://nova` are resolved by the chrome before this
/// function is called, never from arbitrary typed text.
pub fn normalize_input(
    input: &str,
    engine: &SearchEngine,
) -> std::result::Result<InputTarget, InputError> {
    let input = input.trim();
    if input.is_empty() {
        return Err(InputError::Empty);
    }

    if let Some((scheme, rest)) = input.split_once(':') {
        let scheme = scheme.to_ascii_lowercase();
        let known = matches!(
            scheme.as_str(),
            "http"
                | "https"
                | "javascript"
                | "data"
                | "file"
                | "vbscript"
                | "about"
                | "mailto"
                | "tel"
                | "ftp"
                | "chrome"
                | "resource"
                | "moz-extension"
                | "view-source"
                | "jar"
                | "ws"
                | "wss"
                | "nova"
        );
        if known || rest.starts_with("//") {
            match scheme.as_str() {
                "http" | "https" => {
                    let url = Url::parse(input).map_err(|_| InputError::Invalid)?;
                    return Ok(InputTarget::Navigate(url));
                }
                _ => return Err(InputError::UnsupportedScheme(scheme)),
            }
        }
    }

    if looks_like_host(input) {
        let candidate = if is_local_authority(input) {
            format!("http://{input}")
        } else {
            format!("https://{input}")
        };
        if let Ok(url) = Url::parse(&candidate) {
            if url.host_str().is_some() {
                return Ok(InputTarget::Navigate(url));
            }
        }
    }

    let url = engine.search_url(input).ok_or(InputError::Invalid)?;
    Ok(InputTarget::Search {
        engine_id: engine.id.clone(),
        query: input.to_string(),
        url,
    })
}

fn is_local_authority(input: &str) -> bool {
    let authority = input.split(['/', '?', '#']).next().unwrap_or(input);
    let authority = authority
        .rsplit_once('@')
        .map(|(_, host)| host)
        .unwrap_or(authority);
    let host = if let Some(rest) = authority.strip_prefix('[') {
        rest.split_once(']').map(|(host, _)| host).unwrap_or(rest)
    } else {
        authority
            .split_once(':')
            .filter(|(_, port)| port.chars().all(|c| c.is_ascii_digit()))
            .map(|(host, _)| host)
            .unwrap_or(authority)
    };
    host.eq_ignore_ascii_case("localhost") || host.parse::<IpAddr>().is_ok()
}

fn looks_like_host(input: &str) -> bool {
    if input.contains(char::is_whitespace) {
        return false;
    }
    if input.parse::<IpAddr>().is_ok() {
        return true;
    }
    let authority = input.split(['/', '?', '#']).next().unwrap_or(input);
    let authority = authority
        .rsplit_once('@')
        .map(|(_, host)| host)
        .unwrap_or(authority);
    if authority.starts_with('[') {
        return authority
            .split_once(']')
            .and_then(|(host, rest)| {
                (rest.is_empty() || rest.starts_with(':'))
                    .then(|| host.trim_start_matches('[').parse::<IpAddr>().ok())
            })
            .flatten()
            .is_some();
    }
    let host_only = authority
        .split_once(':')
        .filter(|(_, port)| port.chars().all(|c| c.is_ascii_digit()))
        .map(|(host, _)| host)
        .unwrap_or(authority);
    if host_only.eq_ignore_ascii_case("localhost") {
        return true;
    }
    if host_only.parse::<IpAddr>().is_ok() {
        return true;
    }
    if !host_only.contains('.') {
        return false;
    }
    !host_only.starts_with('.')
        && !host_only.ends_with('.')
        && host_only
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_'))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SecurityState {
    Secure,
    Insecure,
    Internal,
    Unknown,
}

pub fn security_state(url: &Url) -> SecurityState {
    if is_internal_url(url) {
        return SecurityState::Internal;
    }
    match url.scheme() {
        "https" => SecurityState::Secure,
        "http" => SecurityState::Insecure,
        _ => SecurityState::Unknown,
    }
}

pub fn is_internal_url(url: &Url) -> bool {
    InternalPage::from_url(url).is_some()
}

/// Nova's own Labs document.
pub fn is_labs_url(url: &Url) -> bool {
    InternalPage::from_url(url) == Some(InternalPage::Labs)
}

/// Nova's own New Tab document.
pub fn is_newtab_url(url: &Url) -> bool {
    InternalPage::from_url(url) == Some(InternalPage::NewTab)
}

/// A privileged Nova page the address bar may open by name. Only these fixed
/// destinations exist; the input never selects an arbitrary URL or file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NovaInternalTarget {
    NewTab,
    Settings(Option<String>),
    Labs(Option<String>),
}

/// Parse `nova://labs`, `nova://settings#/privacy` or `nova://newtab` typed in
/// the address bar. The host must be exact; anything else is not an internal
/// target and falls through to normal URL/search handling.
pub fn parse_nova_input(input: &str) -> Option<NovaInternalTarget> {
    let trimmed = input.trim();
    let scheme = "nova://";
    if trimmed.len() < scheme.len() || !trimmed[..scheme.len()].eq_ignore_ascii_case(scheme) {
        return None;
    }
    let rest = &trimmed[scheme.len()..];
    let (host, tail) = match rest.find(['/', '?', '#']) {
        Some(index) => (&rest[..index], &rest[index..]),
        None => (rest, ""),
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    let fragment = tail
        .split_once('#')
        .map(|(_, fragment)| fragment)
        .unwrap_or("");
    match host.as_str() {
        "newtab" => Some(NovaInternalTarget::NewTab),
        "settings" => Some(NovaInternalTarget::Settings(clean_route(fragment))),
        "labs" => Some(NovaInternalTarget::Labs(clean_route(fragment))),
        _ => None,
    }
}

/// Resolve an already-parsed internal URL (for example the address shown in a
/// Nova tab) back to its privileged destination.
pub fn internal_target_from_url(url: &Url) -> Option<NovaInternalTarget> {
    let page = InternalPage::from_url(url)?;
    if matches!(url.scheme(), "http" | "https")
        && !matches!(url.port_or_known_default(), None | Some(443))
    {
        return None;
    }
    let fragment = url.fragment().unwrap_or("");
    let route = if url.scheme() == "about" {
        fragment.split_once('/').map(|(_, rest)| rest).unwrap_or("")
    } else {
        fragment
    };
    match page {
        InternalPage::NewTab => Some(NovaInternalTarget::NewTab),
        InternalPage::Settings => Some(NovaInternalTarget::Settings(clean_route(route))),
        InternalPage::Labs => Some(NovaInternalTarget::Labs(clean_route(route))),
        InternalPage::Chrome => None,
    }
}

/// Route fragments are typed ids, never markup or a URL. Unknown characters
/// are dropped instead of being forwarded to a privileged page.
fn clean_route(fragment: &str) -> Option<String> {
    let route: String = fragment
        .trim()
        .trim_start_matches('/')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_'))
        .take(128)
        .collect();
    (!route.is_empty()).then_some(route)
}

/// An HTTP(S) address that belongs to the unprivileged content environment:
/// a normal web document, not one of Nova's internal hosts. Hosts are compared
/// exactly, so `nova.newtab.example.com` is still external content.
pub fn is_external_web_url(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") && !is_internal_url(url)
}

/// [`is_external_web_url`] for a raw engine callback string.
pub fn is_external_web_target(raw: &str) -> bool {
    Url::parse(raw)
        .map(|url| is_external_web_url(&url))
        .unwrap_or(false)
}

pub fn host_or_empty(url: &Url) -> String {
    url.host_str().unwrap_or_default().to_ascii_lowercase()
}

pub fn registrable_domain(host: &str) -> String {
    // Small, dependency-free approximation for UI grouping. Permissions and
    // Shields compare exact hosts plus parent suffixes, never this alone.
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if host.parse::<IpAddr>().is_ok() || host == "localhost" {
        return host;
    }
    let labels: Vec<&str> = host.split('.').filter(|s| !s.is_empty()).collect();
    if labels.len() <= 2 {
        return labels.join(".");
    }
    // Common two-level public suffixes.
    const TWO_LEVEL: &[&str] = &[
        "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "co.jp", "co.nz",
        "com.br", "com.cn", "com.tr", "co.in", "co.za",
    ];
    let tail = format!("{}.{}", labels[labels.len() - 2], labels[labels.len() - 1]);
    if TWO_LEVEL.contains(&tail.as_str()) && labels.len() >= 3 {
        format!("{}.{}", labels[labels.len() - 3], tail)
    } else {
        tail
    }
}

pub fn is_third_party(request_host: &str, top_host: &str) -> bool {
    if request_host.is_empty() || top_host.is_empty() {
        return false;
    }
    let req = request_host.trim_end_matches('.').to_ascii_lowercase();
    let top = top_host.trim_end_matches('.').to_ascii_lowercase();
    if req == top {
        return false;
    }
    let req_reg = registrable_domain(&req);
    let top_reg = registrable_domain(&top);
    req_reg != top_reg
}

#[cfg(test)]
mod tests {
    use super::*;

    fn google() -> SearchEngine {
        SearchEngine::google()
    }

    #[test]
    fn normalizes_bare_domains_to_https() {
        let target = normalize_input("example.com", &google()).unwrap();
        assert_eq!(
            target,
            InputTarget::Navigate(Url::parse("https://example.com/").unwrap())
        );
    }

    #[test]
    fn keeps_explicit_http_and_paths() {
        let target = normalize_input("http://example.com/a?b=1", &google()).unwrap();
        assert_eq!(
            target,
            InputTarget::Navigate(Url::parse("http://example.com/a?b=1").unwrap())
        );
    }

    #[test]
    fn uses_http_for_local_development() {
        for input in ["localhost:8080", "127.0.0.1:9000/x", "[::1]:1234"] {
            let InputTarget::Navigate(url) = normalize_input(input, &google()).unwrap() else {
                panic!("expected navigate for {input}");
            };
            assert_eq!(url.scheme(), "http");
        }
    }

    #[test]
    fn turns_words_into_google_search() {
        let target = normalize_input("nova browser", &google()).unwrap();
        let InputTarget::Search { query, url, .. } = target else {
            panic!("expected search");
        };
        assert_eq!(query, "nova browser");
        assert_eq!(url.host_str(), Some("www.google.com"));
        assert!(
            url.query().unwrap().contains("nova+browser")
                || url.query().unwrap().contains("nova%20browser")
        );
    }

    #[test]
    fn rejects_dangerous_schemes() {
        for input in [
            "javascript:alert(1)",
            "data:text/html,<h1>x</h1>",
            "file:///C:/Windows",
            "vbscript:msgbox(1)",
            "chrome://nova/content/browser.xhtml",
            "resource://gre/modules/AppConstants.sys.mjs",
            "moz-extension://abcd/page.html",
        ] {
            assert!(matches!(
                normalize_input(input, &google()),
                Err(InputError::UnsupportedScheme(_))
            ));
        }
    }

    #[test]
    fn rejects_empty() {
        assert_eq!(normalize_input("   ", &google()), Err(InputError::Empty));
    }

    #[test]
    fn search_engine_validation() {
        assert!(SearchEngine::google().validate().is_ok());
        let mut bad = SearchEngine::google();
        bad.search_template = "http://example.com/?q={query}".into();
        assert!(bad.validate().is_err());
        bad.search_template = "https://example.com/?q=nope".into();
        assert!(bad.validate().is_err());
        bad.search_template = "https://example.com/?q={query}".into();
        bad.suggestions_template = Some("https://example.com/s?q=nope".into());
        assert!(bad.validate().is_err());
    }

    #[test]
    fn security_states() {
        assert_eq!(
            security_state(&Url::parse("https://example.com").unwrap()),
            SecurityState::Secure
        );
        assert_eq!(
            security_state(&Url::parse("http://example.com").unwrap()),
            SecurityState::Insecure
        );
        assert_eq!(
            security_state(&Url::parse(InternalPage::Chrome.legacy_url()).unwrap()),
            SecurityState::Internal
        );
        assert_eq!(
            security_state(&Url::parse("about:nova#settings").unwrap()),
            SecurityState::Internal
        );
        assert_eq!(
            security_state(&Url::parse("about:blank").unwrap()),
            SecurityState::Unknown
        );
    }

    #[test]
    fn internal_pages_cover_legacy_gecko_and_about_forms() {
        for page in InternalPage::ALL {
            let legacy = Url::parse(page.legacy_url()).unwrap();
            assert_eq!(InternalPage::from_url(&legacy), Some(page), "{legacy}");
            let about = Url::parse(&page.about_url()).unwrap();
            assert_eq!(InternalPage::from_url(&about), Some(page), "{about}");
            assert!(is_internal_url(&legacy));
            assert!(is_internal_url(&about));
        }
        let chrome = Url::parse("chrome://nova/content/browser/nova/home.html").unwrap();
        assert_eq!(InternalPage::from_url(&chrome), Some(InternalPage::Chrome));
        assert!(is_internal_url(&chrome));
        // Hosts are matched exactly, never as suffixes.
        assert_eq!(
            InternalPage::from_url(&Url::parse("https://nova.newtab.example.com/").unwrap()),
            None
        );
    }

    #[test]
    fn private_marker_is_only_added_for_private_windows() {
        let chrome = InternalPage::Chrome.legacy_url();
        assert_eq!(with_private_marker(chrome, false), chrome);
        assert_eq!(
            with_private_marker(chrome, true),
            "https://nova.ui/index.html?private=1"
        );
    }

    #[test]
    fn private_marker_keeps_fragments_and_existing_query() {
        let settings = InternalPage::Settings.legacy_url();
        assert_eq!(
            with_private_marker(&format!("{settings}#/privacy"), true),
            "https://nova.settings/index.html?private=1#/privacy"
        );
        assert_eq!(
            with_private_marker("https://nova.newtab/index.html?x=1#payload", true),
            "https://nova.newtab/index.html?x=1&private=1#payload"
        );
    }

    #[test]
    fn marked_internal_urls_stay_internal() {
        for page in InternalPage::ALL {
            let marked = with_private_marker(page.legacy_url(), true);
            let url = Url::parse(&marked).unwrap();
            assert!(is_internal_url(&url), "{marked}");
            assert_eq!(security_state(&url), SecurityState::Internal);
        }
    }

    #[test]
    fn nova_address_routes_resolve_only_to_known_pages() {
        assert_eq!(
            parse_nova_input("nova://labs"),
            Some(NovaInternalTarget::Labs(None))
        );
        assert_eq!(
            parse_nova_input("  NOVA://Labs#enabled "),
            Some(NovaInternalTarget::Labs(Some("enabled".into())))
        );
        assert_eq!(
            parse_nova_input("nova://settings#/advanced/labs"),
            Some(NovaInternalTarget::Settings(Some("advanced/labs".into())))
        );
        assert_eq!(
            parse_nova_input("nova://newtab"),
            Some(NovaInternalTarget::NewTab)
        );
        // Unknown hosts, arbitrary schemes and injected markup are refused.
        for bad in [
            "nova://evil",
            "nova://labs.example.com",
            "https://labs",
            "file:///C:/Windows",
            "javascript:alert(1)",
            "labs",
        ] {
            assert_eq!(parse_nova_input(bad), None, "{bad}");
        }
        // The fragment is filtered to a typed route shape.
        assert_eq!(
            parse_nova_input("nova://labs#<script>alert(1)</script>"),
            Some(NovaInternalTarget::Labs(Some("scriptalert1/script".into())))
        );
    }

    #[test]
    fn internal_urls_round_trip_to_their_opener() {
        for (raw, expected) in [
            (
                InternalPage::Labs.legacy_url(),
                NovaInternalTarget::Labs(None),
            ),
            (
                "https://nova.settings/index.html#/privacy/shields",
                NovaInternalTarget::Settings(Some("privacy/shields".into())),
            ),
            (
                InternalPage::NewTab.legacy_url(),
                NovaInternalTarget::NewTab,
            ),
            (
                "about:nova#settings/privacy",
                NovaInternalTarget::Settings(Some("privacy".into())),
            ),
        ] {
            let url = Url::parse(raw).unwrap();
            assert_eq!(internal_target_from_url(&url), Some(expected), "{raw}");
        }
        assert_eq!(
            internal_target_from_url(&Url::parse("https://example.com/").unwrap()),
            None
        );
        // A non-default port is a different origin and is never treated as an
        // internal page.
        assert_eq!(
            internal_target_from_url(&Url::parse("https://nova.labs:8443/").unwrap()),
            None
        );
    }

    #[test]
    fn external_web_targets_exclude_every_internal_host() {
        for page in InternalPage::ALL {
            let internal = page.legacy_url();
            let url = Url::parse(internal).unwrap();
            assert!(is_internal_url(&url));
            assert!(!is_external_web_url(&url));
            assert!(!is_external_web_target(internal));
        }
        for external in [
            "https://example.com/",
            "http://127.0.0.1:8080/page",
            "https://nova.newtab.example.com/",
            "https://evil.example/?next=https://nova.newtab/",
        ] {
            assert!(is_external_web_target(external), "{external}");
        }
        // Non-web schemes are not content either.
        for other in [
            "about:blank",
            "data:text/html,x",
            "file:///C:/x",
            "nova://ui",
            "chrome://nova/content/browser.xhtml",
        ] {
            assert!(!is_external_web_target(other), "{other}");
        }
        let newtab = Url::parse(InternalPage::NewTab.legacy_url()).unwrap();
        assert!(is_newtab_url(&newtab));
        assert!(!is_newtab_url(&Url::parse("https://example.com/").unwrap()));
    }

    #[test]
    fn third_party_detection() {
        assert!(!is_third_party("cdn.example.com", "example.com"));
        assert!(is_third_party("tracker.net", "example.com"));
        assert!(!is_third_party("example.com", "example.com"));
    }

    #[test]
    fn registrable_domain_examples() {
        assert_eq!(registrable_domain("www.example.co.uk"), "example.co.uk");
        assert_eq!(registrable_domain("a.b.example.com"), "example.com");
        assert_eq!(registrable_domain("localhost"), "localhost");
    }

    #[test]
    fn search_queries_survive_encoding_unchanged() {
        let engine = SearchEngine::google();
        for query in ["a&b=c", "100% rust", "fråga #1", "two words"] {
            let InputTarget::Search {
                query: kept, url, ..
            } = normalize_input(query, &engine).unwrap()
            else {
                panic!("expected a search for {query:?}");
            };
            assert_eq!(kept, query, "the typed text is never rewritten");
            let sent = url
                .query_pairs()
                .find(|(key, _)| key == "q")
                .map(|(_, value)| value.into_owned())
                .expect("q parameter");
            assert_eq!(sent, query, "the destination keeps the whole query");
        }
    }

    #[test]
    fn typed_addresses_keep_ports_paths_queries_and_fragments() {
        for (input, expected) in [
            (
                "example.com:8443/a?b=1#c",
                "https://example.com:8443/a?b=1#c",
            ),
            ("http://example.com/a", "http://example.com/a"),
            ("127.0.0.1:8080/x", "http://127.0.0.1:8080/x"),
        ] {
            let InputTarget::Navigate(url) = normalize_input(input, &google()).unwrap() else {
                panic!("expected navigation for {input}");
            };
            assert_eq!(url.as_str(), expected, "{input}");
        }
    }

    #[test]
    fn a_typed_first_character_is_never_empty_after_trimming_inner_text() {
        let target = normalize_input("  a  ", &google()).unwrap();
        let InputTarget::Search { query, .. } = target else {
            panic!("expected search");
        };
        assert_eq!(query, "a");
        assert_eq!(normalize_input("   ", &google()), Err(InputError::Empty));
    }
}
