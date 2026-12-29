//! Explicit address-bar state for one tab.
//!
//! Every tab owns one [`TabAddress`]. The chrome mirrors the active tab's
//! state, but the engine stays authoritative for what it actually committed,
//! so a chrome push can never invent a URL.
//!
//! The state is deliberately split into named fields instead of deriving the
//! address from `tab.url` alone:
//!
//! * `committed_url` - the last document the engine actually committed. This
//!   is the only source for the origin/security indicator.
//! * `pending_url` - a navigation the user just started. It is displayed until
//!   the engine commits (possibly after redirects) or fails.
//! * `edit_text` / `editing` - what the user is typing right now. A state push
//!   never overwrites it, and committing or cancelling clears it.
//! * `selected_suggestion` - the suggestion the user picked, kept only long
//!   enough to resolve the full destination.
//! * `autocomplete_generation` / `autocomplete_query` - reject late provider or
//!   history results, so an older `"a"` response can never replace the
//!   destination selected from `"af"`.
//! * `request_id` - generation of the navigation that owns (or last owned) the
//!   address. The chrome echoes it back, so both sides can drop stale events.
//!
//! No timers are involved: every transition is driven by a real input,
//! navigation or autocomplete event. In the Gecko fork the navigation inputs
//! come from `nsIWebProgressListener` progress events and session-history
//! notifications instead of WebView2 callbacks.

use crate::TabId;

/// One fully resolved address-bar suggestion.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SuggestionChoice {
    /// `search`, `history`, `bookmark` or `provider`.
    pub kind: String,
    /// Visible label.
    pub text: String,
    /// The value the chrome used to send back before destinations existed.
    pub value: String,
    /// Complete navigation destination (never a bare prefix).
    pub destination: String,
}

impl SuggestionChoice {
    pub fn new(
        kind: impl Into<String>,
        text: impl Into<String>,
        value: impl Into<String>,
        destination: impl Into<String>,
    ) -> Self {
        Self {
            kind: kind.into(),
            text: text.into(),
            value: value.into(),
            destination: destination.into(),
        }
    }

    /// Whether `input` names this suggestion in any of its visible forms.
    pub fn matches_input(&self, input: &str) -> bool {
        let input = input.trim();
        !input.is_empty()
            && (input == self.text || input == self.value || input == self.destination)
    }
}

/// A navigation that started while the user was editing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NavigationIntent {
    pub url: String,
    pub request_id: u64,
    /// Suggestion that resolved to this destination, if the user picked one.
    pub suggestion: Option<SuggestionChoice>,
}

/// A failed top-level navigation, as reported by the engine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AddressFailure {
    pub url: String,
    /// Engine status. In Gecko this is the `nsresult` name or code.
    pub status: String,
}

/// What one autocomplete request is allowed to update.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AutocompleteRequest {
    pub generation: u64,
    pub query: String,
}

/// Read-only view of the address shown for one tab.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AddressDisplay {
    pub tab_id: TabId,
    pub text: String,
    pub editing: bool,
    pub pending: bool,
    pub failed: bool,
    pub request_id: u64,
}

/// Engine-neutral navigation input.
///
/// Gecko feeds these from `nsIWebProgressListener`: a location change for
/// every started or redirected top-level load, a document stop for the final
/// state, and the request's `nsresult` for failures.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NavigationEvent {
    /// A top-level load started or was redirected to this URL.
    Location(String),
    /// The document finished loading at this URL.
    Finished(String),
    /// The load stopped without an error (superseded by a newer request).
    Cancelled,
    /// The load failed with this engine status.
    Failed(String),
}

/// Address state of exactly one tab.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TabAddress {
    tab_id: TabId,
    committed_url: String,
    pending_url: Option<String>,
    edit_text: Option<String>,
    selected_suggestion: Option<SuggestionChoice>,
    editing: bool,
    autocomplete_generation: u64,
    autocomplete_query: String,
    suggestions: Vec<SuggestionChoice>,
    failure: Option<AddressFailure>,
    request_id: u64,
}

impl TabAddress {
    pub fn new(tab_id: TabId, url: &str) -> Self {
        Self {
            tab_id,
            committed_url: url.to_string(),
            pending_url: None,
            edit_text: None,
            selected_suggestion: None,
            editing: false,
            autocomplete_generation: 0,
            autocomplete_query: String::new(),
            suggestions: Vec::new(),
            failure: None,
            request_id: 0,
        }
    }

    pub fn tab_id(&self) -> TabId {
        self.tab_id
    }

    pub fn committed_url(&self) -> &str {
        &self.committed_url
    }

    pub fn pending_url(&self) -> Option<&str> {
        self.pending_url.as_deref()
    }

    pub fn request_id(&self) -> u64 {
        self.request_id
    }

    pub fn failure(&self) -> Option<&AddressFailure> {
        self.failure.as_ref()
    }

    pub fn editing(&self) -> bool {
        self.editing
    }

    pub fn edit_text(&self) -> Option<&str> {
        self.edit_text.as_deref()
    }

    pub fn selected_suggestion(&self) -> Option<&SuggestionChoice> {
        self.selected_suggestion.as_ref()
    }

    pub fn suggestions(&self) -> &[SuggestionChoice] {
        &self.suggestions
    }

    /// What the address field must show. An active edit always wins, then a
    /// pending navigation, then the committed document.
    pub fn display_url(&self) -> &str {
        match (&self.edit_text, &self.pending_url) {
            (Some(text), _) if self.editing => text,
            (_, Some(pending)) => pending,
            _ => &self.committed_url,
        }
    }

    pub fn display(&self) -> AddressDisplay {
        AddressDisplay {
            tab_id: self.tab_id,
            text: self.display_url().to_string(),
            editing: self.editing,
            pending: self.pending_url.is_some(),
            failed: self.failure.is_some(),
            request_id: self.request_id,
        }
    }

    /// A surface was replaced outside the address-bar flow (restore, split
    /// swap, environment migration). The new document owns the address and any
    /// edit for the old one is obsolete.
    pub fn show_source(&mut self, url: &str) {
        self.committed_url = url.to_string();
        self.pending_url = None;
        self.failure = None;
        self.clear_edit();
    }

    /// The address input gained keyboard focus. Text is not changed: only an
    /// actual edit may replace the buffer.
    pub fn focus(&mut self) {
        self.editing = true;
    }

    /// The user typed `text`. Starts a new autocomplete generation so any
    /// in-flight response for the previous text is rejected.
    pub fn edit(&mut self, text: &str) -> AutocompleteRequest {
        self.editing = true;
        self.edit_text = Some(text.to_string());
        self.selected_suggestion = None;
        // A new prefix starts a new attempt; the old error no longer applies.
        self.failure = None;
        self.suggestions.clear();
        self.autocomplete_generation = self.autocomplete_generation.saturating_add(1);
        self.autocomplete_query = text.trim().to_string();
        AutocompleteRequest {
            generation: self.autocomplete_generation,
            query: self.autocomplete_query.clone(),
        }
    }

    /// Open a new generation without changing the text (provider refresh).
    pub fn begin_autocomplete(&mut self) -> Option<AutocompleteRequest> {
        if !self.editing {
            return None;
        }
        self.autocomplete_generation = self.autocomplete_generation.saturating_add(1);
        self.autocomplete_query = self
            .edit_text
            .as_deref()
            .unwrap_or_default()
            .trim()
            .to_string();
        Some(AutocompleteRequest {
            generation: self.autocomplete_generation,
            query: self.autocomplete_query.clone(),
        })
    }

    /// Accept autocomplete results only for the current text and generation.
    /// A late result for an older prefix returns `false` and changes nothing.
    pub fn apply_autocomplete(
        &mut self,
        generation: u64,
        query: &str,
        items: Vec<SuggestionChoice>,
    ) -> bool {
        if !self.editing
            || generation != self.autocomplete_generation
            || query != self.autocomplete_query
        {
            return false;
        }
        if self.edit_text.as_deref().map(str::trim).unwrap_or_default() != query {
            return false;
        }
        self.suggestions = items;
        self.selected_suggestion = None;
        true
    }

    /// Mirror the shell's current list for `query` without advancing the
    /// generation. Rejected when the user changed the text in the meantime.
    pub fn show_suggestions(&mut self, query: &str, items: Vec<SuggestionChoice>) -> bool {
        if !self.editing || self.edit_text.as_deref().map(str::trim).unwrap_or_default() != query {
            return false;
        }
        self.suggestions = items;
        true
    }

    /// The suggestion matching `input`, if any. Used to resolve a click or
    /// Enter on a suggestion to its complete destination.
    pub fn resolve_suggestion(&self, input: &str) -> Option<SuggestionChoice> {
        self.suggestions
            .iter()
            .find(|item| item.matches_input(input))
            .cloned()
    }

    /// The user picked suggestion `index`. The prefix is replaced by the full
    /// destination immediately, stale autocomplete is cancelled, suggestions
    /// close and the pending navigation is recorded.
    pub fn select_suggestion(&mut self, index: usize, request_id: u64) -> Option<NavigationIntent> {
        let suggestion = self.suggestions.get(index).cloned()?;
        self.selected_suggestion = Some(suggestion.clone());
        self.clear_edit();
        self.failure = None;
        self.pending_url = Some(suggestion.destination.clone());
        self.request_id = request_id;
        Some(NavigationIntent {
            url: suggestion.destination.clone(),
            request_id,
            suggestion: Some(suggestion),
        })
    }

    /// The user submitted `url` from the address bar. The destination is
    /// pending until the engine commits or fails it.
    pub fn begin_navigation(&mut self, url: &str, request_id: u64) -> NavigationIntent {
        let suggestion = self
            .selected_suggestion
            .take()
            .filter(|item| item.destination == url)
            .or_else(|| {
                self.suggestions
                    .iter()
                    .find(|item| item.destination == url)
                    .cloned()
            });
        self.clear_edit();
        self.failure = None;
        self.pending_url = Some(url.to_string());
        self.request_id = request_id;
        NavigationIntent {
            url: url.to_string(),
            request_id,
            suggestion,
        }
    }

    /// Back, forward or reload: the pending address is abandoned and a fresh
    /// generation starts. The engine events then update the committed URL.
    pub fn history_navigation(&mut self, request_id: u64) {
        self.clear_edit();
        self.pending_url = None;
        self.failure = None;
        self.request_id = request_id;
    }

    /// A top-level navigation was requested for `url`. While one is pending,
    /// events from the document being left are ignored, so they can never
    /// restore the previous URL. A different URL is a redirect of the pending
    /// navigation.
    pub fn navigation_requested(&mut self, url: &str) -> bool {
        if let Some(pending) = self.pending_url.clone() {
            if url == self.committed_url && url != pending {
                return false;
            }
            self.pending_url = Some(url.to_string());
            return true;
        }
        self.committed_url = url.to_string();
        self.failure = None;
        true
    }

    /// The engine started loading a URL (including every redirect hop).
    pub fn load_started(&mut self, url: &str) -> bool {
        self.navigation_requested(url)
    }

    /// A top-level navigation completed successfully. The final URL replaces
    /// the pending one, so a redirect ends on the destination, not the prefix.
    pub fn load_finished(&mut self, url: &str) -> bool {
        if let Some(pending) = self.pending_url.clone() {
            if url == self.committed_url && url != pending {
                return false;
            }
            self.committed_url = url.to_string();
            self.pending_url = None;
            self.failure = None;
            return true;
        }
        self.committed_url = url.to_string();
        self.failure = None;
        true
    }

    /// A navigation was stopped or superseded by a newer one. It is not a
    /// failure: the destination the user asked for stays visible and no error
    /// is attributed to it.
    pub fn load_cancelled(&mut self) -> bool {
        if let Some(url) = self.pending_url.take() {
            self.committed_url = url;
            self.failure = None;
            return true;
        }
        false
    }

    /// A top-level navigation failed. The failed destination stays visible
    /// (never the old page) and the error is reported with it.
    pub fn load_failed(&mut self, status: &str) -> bool {
        let url = self
            .pending_url
            .take()
            .unwrap_or_else(|| self.committed_url.clone());
        self.committed_url = url.clone();
        self.failure = Some(AddressFailure {
            url,
            status: status.to_string(),
        });
        true
    }

    /// Feed one engine-neutral navigation event. The individual methods stay
    /// public for callers that already know which event they have.
    pub fn apply_navigation(&mut self, event: NavigationEvent) -> bool {
        match event {
            NavigationEvent::Location(url) => self.load_started(&url),
            NavigationEvent::Finished(url) => self.load_finished(&url),
            NavigationEvent::Cancelled => self.load_cancelled(),
            NavigationEvent::Failed(status) => self.load_failed(&status),
        }
    }

    /// Escape or blur: drop the edit without touching the pending or committed
    /// navigation.
    pub fn cancel_edit(&mut self) {
        self.clear_edit();
    }

    fn clear_edit(&mut self) {
        self.editing = false;
        self.edit_text = None;
        self.selected_suggestion = None;
        self.suggestions.clear();
        self.autocomplete_generation = self.autocomplete_generation.saturating_add(1);
        self.autocomplete_query.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn suggestion(kind: &str, text: &str, value: &str, destination: &str) -> SuggestionChoice {
        SuggestionChoice::new(kind, text, value, destination)
    }

    fn typed_address(text: &str) -> (TabAddress, AutocompleteRequest, Vec<SuggestionChoice>) {
        let mut address = TabAddress::new(TabId(7), "https://example.com/");
        let request = address.edit(text);
        let items = vec![
            suggestion("search", text, text, "https://search.example/?q=prefix"),
            suggestion(
                "history",
                "Aftonbladet",
                "https://www.aftonbladet.se/",
                "https://www.aftonbladet.se/",
            ),
            suggestion(
                "bookmark",
                "Aftonbladet Sport",
                "https://www.aftonbladet.se/sport/",
                "https://www.aftonbladet.se/sport/",
            ),
        ];
        assert!(address.apply_autocomplete(request.generation, &request.query, items.clone()));
        (address, request, items)
    }

    #[test]
    fn selecting_a_suggestion_replaces_the_prefix_and_commits_the_redirect_target() {
        let (mut address, _, items) = typed_address("a");
        assert_eq!(address.display_url(), "a");

        let intent = address.select_suggestion(1, 41).expect("selection");
        assert_eq!(intent.url, items[1].destination);
        assert_eq!(intent.request_id, 41);
        assert_eq!(intent.suggestion.as_ref(), Some(&items[1]));
        // The prefix is gone the instant the suggestion is picked.
        assert_eq!(address.display_url(), "https://www.aftonbladet.se/");
        assert!(address.pending_url().is_some());
        assert!(!address.editing());
        assert!(address.suggestions().is_empty());
        assert_eq!(address.request_id(), 41);

        // The engine redirects before committing.
        assert!(address.load_started("https://aftonbladet.se/"));
        assert_eq!(address.display_url(), "https://aftonbladet.se/");
        assert!(address.load_finished("https://www.aftonbladet.se/"));
        assert_eq!(address.pending_url(), None);
        assert_eq!(address.committed_url(), "https://www.aftonbladet.se/");
        assert_eq!(address.display_url(), "https://www.aftonbladet.se/");
    }

    #[test]
    fn a_late_autocomplete_response_can_never_restore_the_typed_prefix() {
        // The critical regression, repeated deterministically: type "a", pick
        // a suggestion, then deliver the old "a" response.
        for run in 0..30 {
            let (mut address, stale, items) = typed_address("a");
            let request = 100 + run;
            address.select_suggestion(2, request).expect("selection");
            assert_eq!(address.display_url(), items[2].destination);
            assert!(
                !address.apply_autocomplete(stale.generation, "a", items.clone()),
                "run {run}: stale autocomplete was accepted"
            );
            assert_eq!(address.display_url(), items[2].destination);
            // A stale completion of the old document is ignored too.
            assert!(!address.load_finished("https://example.com/"));
            assert_eq!(address.display_url(), items[2].destination);
            // The new document commits.
            assert!(address.load_finished(&items[2].destination));
            assert_eq!(address.committed_url(), items[2].destination);
        }
    }

    #[test]
    fn autocomplete_requires_the_current_generation_query_and_text() {
        let mut address = TabAddress::new(TabId(1), "https://example.com/");
        let first = address.edit("a");
        let second = address.edit("af");
        let items = vec![suggestion(
            "search",
            "af",
            "af",
            "https://search.example/?q=af",
        )];
        assert!(!address.apply_autocomplete(first.generation, "a", items.clone()));
        assert!(!address.apply_autocomplete(second.generation, "a", items.clone()));
        assert!(address.apply_autocomplete(second.generation, "af", items.clone()));
        // A repeated response for the same generation is still accepted, but
        // the text itself was never rewritten.
        assert!(address.apply_autocomplete(second.generation, "af", items));
        // The text is still exactly what the user typed.
        assert_eq!(address.edit_text(), Some("af"));
    }

    #[test]
    fn editing_text_is_never_overwritten_by_navigation_pushes() {
        let mut address = TabAddress::new(TabId(3), "https://example.com/one");
        address.edit("typed");
        address.navigation_requested("https://example.com/two");
        address.load_finished("https://example.com/two");
        assert_eq!(address.display_url(), "typed");
        assert!(address.editing());
        // Escape restores the newest committed URL, not the old one.
        address.cancel_edit();
        assert_eq!(address.display_url(), "https://example.com/two");
    }

    #[test]
    fn a_failed_navigation_keeps_the_failed_url_and_reports_it() {
        let mut address = TabAddress::new(TabId(4), "https://example.com/");
        address.begin_navigation("https://unreachable.example/", 9);
        assert!(address.load_failed("CONNECTION_ABORTED"));
        assert_eq!(address.committed_url(), "https://unreachable.example/");
        assert_eq!(address.pending_url(), None);
        assert_eq!(address.display_url(), "https://unreachable.example/");
        let failure = address.failure().expect("failure");
        assert_eq!(failure.url, "https://unreachable.example/");
        assert_eq!(failure.status, "CONNECTION_ABORTED");
        // Typing a new prefix starts a new attempt and clears the error.
        address.edit("retry");
        assert!(address.failure().is_none());
        address.cancel_edit();
        // The next real navigation clears the error too.
        address.navigation_requested("https://example.org/");
        assert!(address.failure().is_none());
    }

    #[test]
    fn a_cancelled_navigation_is_not_reported_as_a_failure() {
        let mut address = TabAddress::new(TabId(6), "https://example.com/");
        address.begin_navigation("https://example.com/next", 4);
        assert!(address.load_cancelled());
        assert_eq!(address.committed_url(), "https://example.com/next");
        assert_eq!(address.pending_url(), None);
        assert!(address.failure().is_none());
        // Cancelling again changes nothing.
        assert!(!address.load_cancelled());
    }

    #[test]
    fn history_navigation_drops_the_pending_address() {
        let mut address = TabAddress::new(TabId(5), "https://example.com/");
        address.begin_navigation("https://example.com/next", 2);
        address.history_navigation(3);
        assert_eq!(address.pending_url(), None);
        assert_eq!(address.request_id(), 3);
        assert_eq!(address.committed_url(), "https://example.com/");
        assert!(address.load_finished("https://example.com/"));
        assert_eq!(address.request_id(), 3);
    }

    #[test]
    fn per_tab_state_is_isolated() {
        let mut first = TabAddress::new(TabId(1), "https://first.example/");
        let mut second = TabAddress::new(TabId(2), "https://second.example/");
        first.edit("draft for first");
        second.edit("draft for second");
        first.begin_navigation("https://first.example/next", 1);
        assert_eq!(second.edit_text(), Some("draft for second"));
        assert_eq!(second.display_url(), "draft for second");
        assert_eq!(first.display_url(), "https://first.example/next");
    }

    #[test]
    fn display_distinguishes_pending_failed_and_committed() {
        let mut address = TabAddress::new(TabId(8), "https://example.com/");
        let display = address.display();
        assert!(!display.pending && !display.failed && !display.editing);
        address.begin_navigation("https://example.com/page", 1);
        assert!(address.display().pending);
        address.load_failed("TIMEOUT");
        assert!(address.display().failed);
        assert_eq!(address.display().text, "https://example.com/page");
    }

    #[test]
    fn non_default_ports_and_components_survive_every_transition() {
        let url = "https://example.com:8443/deep/path?q=1#frag";
        let mut address = TabAddress::new(TabId(9), url);
        assert_eq!(address.committed_url(), url);
        address.begin_navigation("http://localhost:3000/a?b#c", 1);
        assert_eq!(address.display_url(), "http://localhost:3000/a?b#c");
        address.load_finished("http://localhost:3000/a?b#c");
        assert_eq!(address.committed_url(), "http://localhost:3000/a?b#c");
    }

    #[test]
    fn navigation_events_drive_the_same_transitions() {
        let mut address = TabAddress::new(TabId(10), "https://example.com/");
        address.begin_navigation("https://example.com/start", 1);
        assert!(address.apply_navigation(NavigationEvent::Location(
            "https://example.com/redirected".into()
        )));
        assert_eq!(address.display_url(), "https://example.com/redirected");
        assert!(address.apply_navigation(NavigationEvent::Finished(
            "https://example.com/final".into()
        )));
        assert_eq!(address.committed_url(), "https://example.com/final");
        assert_eq!(address.pending_url(), None);

        address.begin_navigation("https://unreachable.example/", 2);
        assert!(address.apply_navigation(NavigationEvent::Failed(
            "NS_ERROR_CONNECTION_REFUSED".into()
        )));
        assert_eq!(
            address.failure().unwrap().status,
            "NS_ERROR_CONNECTION_REFUSED"
        );

        address.begin_navigation("https://example.com/slow", 3);
        assert!(address.apply_navigation(NavigationEvent::Cancelled));
        assert_eq!(address.committed_url(), "https://example.com/slow");
        assert!(address.failure().is_none());
    }
}
