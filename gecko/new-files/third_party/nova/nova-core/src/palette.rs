//! Command palette: fuzzy matching and execution policy.
//!
//! The chrome builds the command list from its real state (open tabs,
//! bookmarks, history, workspaces, settings routes) and this module decides
//! which commands match a typed query and whether one may run. Presentation
//! stays in the chrome document; no command here carries markup or a URL that
//! the page could navigate to on its own.
//!
//! Destructive commands are refused without an explicit confirmation, and a
//! disabled command is refused even when confirmed. The policy is enforced in
//! Rust, not only by the dialog. In the Gecko fork the actions are privileged
//! chrome commands dispatched by the chrome, not engine calls.

use serde::Serialize;

/// Longest accepted query. Longer input is rejected at the IPC boundary.
pub const MAX_QUERY_CHARS: usize = crate::commands::MAX_PALETTE_QUERY_CHARS;
/// Upper bound on commands built for one palette opening.
pub const MAX_COMMANDS: usize = 300;
/// How many ranked results are sent to the UI.
pub const MAX_RESULTS: usize = 60;

/// One palette entry. It contains only display text and policy flags; the
/// action itself stays in the shell keyed by `id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Command {
    pub id: String,
    pub title: String,
    pub description: String,
    pub group: String,
    /// Ask before running (close window, clear downloads, delete workspace).
    pub destructive: bool,
    pub enabled: bool,
    /// Why a command is disabled. Always empty when enabled.
    pub reason: String,
}

impl Command {
    pub fn new(
        id: impl Into<String>,
        title: impl Into<String>,
        description: impl Into<String>,
        group: impl Into<String>,
    ) -> Self {
        Self {
            id: id.into(),
            title: title.into(),
            description: description.into(),
            group: group.into(),
            destructive: false,
            enabled: true,
            reason: String::new(),
        }
    }

    pub fn destructive(mut self) -> Self {
        self.destructive = true;
        self
    }

    /// A command that is listed but cannot run yet, with an honest reason.
    pub fn disabled(mut self, reason: impl Into<String>) -> Self {
        self.enabled = false;
        self.reason = reason.into();
        self
    }
}

/// Score one fuzzy match of `query` inside `candidate`.
///
/// Matching is a case-insensitive subsequence search, so `nt` finds
/// "New tab". The score rewards matches at the start, at word boundaries and
/// consecutive characters, which keeps short queries useful without hiding
/// longer titles. `None` means the query does not match.
pub fn fuzzy_score(query: &str, candidate: &str) -> Option<i32> {
    let query = query.trim();
    if query.is_empty() {
        return Some(0);
    }
    if query.chars().count() > MAX_QUERY_CHARS {
        return None;
    }
    let needle: Vec<char> = query.to_lowercase().chars().collect();
    let haystack: Vec<char> = candidate.to_lowercase().chars().collect();
    if needle.len() > haystack.len() {
        return None;
    }
    let mut score = 0;
    let mut hay_index = 0;
    let mut previous_match: Option<usize> = None;
    for (needle_index, wanted) in needle.iter().enumerate() {
        let mut found = None;
        while hay_index < haystack.len() {
            let current = hay_index;
            hay_index += 1;
            if haystack[current] != *wanted {
                continue;
            }
            found = Some(current);
            score += 10;
            if current == 0 {
                score += 25;
            } else if matches!(
                haystack[current - 1],
                ' ' | '-' | '_' | '/' | ':' | '.' | '(' | '['
            ) {
                score += 18;
            }
            if previous_match == Some(current.saturating_sub(1)) {
                score += 12;
            }
            if needle_index == 0 && current == 0 {
                score += 20;
            }
            previous_match = Some(current);
            break;
        }
        let found = found?;
        hay_index = found + 1;
    }
    // Contiguous substring matches beat scattered ones at equal length.
    if let Some(position) = candidate.to_lowercase().find(&query.to_lowercase()) {
        score += 30;
        if position == 0 {
            score += 20;
        }
    }
    Some(score)
}

/// Indices of matching commands, best first. An empty query keeps the
/// catalog's own order so related commands stay grouped.
pub fn rank(query: &str, commands: &[Command]) -> Vec<usize> {
    let mut scored: Vec<(i32, usize)> = Vec::new();
    for (index, command) in commands.iter().take(MAX_COMMANDS).enumerate() {
        let best = [
            fuzzy_score(query, &command.title),
            fuzzy_score(query, &command.description),
            fuzzy_score(query, &command.group),
        ]
        .into_iter()
        .flatten()
        .max();
        if let Some(score) = best {
            scored.push((score, index));
        }
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    scored
        .into_iter()
        .take(MAX_RESULTS)
        .map(|(_, index)| index)
        .collect()
}

/// Outcome of asking to run one command.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExecuteCheck {
    Ok,
    NotFound,
    /// The command exists but this build/session cannot run it.
    Disabled,
    /// A destructive command needs a second, explicit confirmation.
    NeedsConfirmation,
}

/// Look one command up by id and decide whether it may run now.
pub fn check_execution(commands: &[Command], id: &str, confirmed: bool) -> ExecuteCheck {
    let Some(command) = commands.iter().find(|command| command.id == id) else {
        return ExecuteCheck::NotFound;
    };
    if !command.enabled {
        return ExecuteCheck::Disabled;
    }
    if command.destructive && !confirmed {
        return ExecuteCheck::NeedsConfirmation;
    }
    ExecuteCheck::Ok
}

#[cfg(test)]
mod tests {
    use super::*;

    fn catalog() -> Vec<Command> {
        vec![
            Command::new("new_tab", "New tab", "Open a blank Nova tab", "Tabs"),
            Command::new(
                "freeze",
                "Freeze background tabs",
                "Suspend every eligible background tab",
                "Performance",
            ),
            Command::new(
                "downloads",
                "Open downloads",
                "Show the download panel",
                "Downloads",
            ),
            Command::new(
                "clear_downloads",
                "Clear download list",
                "Remove finished entries; files stay on disk",
                "Downloads",
            )
            .destructive(),
            Command::new("screenshot", "Take screenshot", "Capture the page", "Tools")
                .disabled("Page capture is not implemented in this build."),
            Command::new(
                "close_window",
                "Close window",
                "Close this Nova window",
                "Window",
            )
            .destructive(),
        ]
    }

    #[test]
    fn subsequence_matching_is_case_insensitive() {
        assert!(fuzzy_score("nt", "New tab").is_some());
        assert!(fuzzy_score("NT", "new TAB").is_some());
        assert!(fuzzy_score("", "anything").is_some());
        assert_eq!(fuzzy_score("zz", "New tab"), None);
        assert_eq!(fuzzy_score("tabnew", "New tab"), None, "order matters");
        assert_eq!(fuzzy_score("x".repeat(MAX_QUERY_CHARS).as_str(), "x"), None);
    }

    #[test]
    fn prefix_and_boundary_matches_rank_first() {
        let commands = catalog();
        let ranked = rank("down", &commands);
        let titles: Vec<&str> = ranked
            .iter()
            .map(|index| commands[*index].title.as_str())
            .collect();
        assert_eq!(titles.first(), Some(&"Open downloads"));
        assert!(titles.contains(&"Clear download list"));
        // Empty query keeps the catalog order.
        assert_eq!(rank("", &commands), vec![0, 1, 2, 3, 4, 5]);
        // The description is searched too.
        let ranked = rank("suspend", &commands);
        assert_eq!(ranked, vec![1]);
    }

    #[test]
    fn results_are_bounded() {
        let commands: Vec<Command> = (0..MAX_COMMANDS + 50)
            .map(|index| Command::new(format!("c{index}"), format!("Command {index}"), "", "G"))
            .collect();
        assert_eq!(rank("command", &commands).len(), MAX_RESULTS);
        assert!(fuzzy_score("command", "Command 0").is_some());
    }

    #[test]
    fn destructive_commands_require_confirmation() {
        let commands = catalog();
        assert_eq!(
            check_execution(&commands, "clear_downloads", false),
            ExecuteCheck::NeedsConfirmation
        );
        assert_eq!(
            check_execution(&commands, "clear_downloads", true),
            ExecuteCheck::Ok
        );
        // Non-destructive commands never ask.
        assert_eq!(
            check_execution(&commands, "new_tab", false),
            ExecuteCheck::Ok
        );
        // Unknown ids are refused, never guessed.
        assert_eq!(
            check_execution(&commands, "does.not.exist", true),
            ExecuteCheck::NotFound
        );
    }

    #[test]
    fn a_disabled_command_is_refused_even_when_confirmed() {
        let commands = catalog();
        assert_eq!(
            check_execution(&commands, "screenshot", true),
            ExecuteCheck::Disabled
        );
        let screenshot = &commands[4];
        assert!(!screenshot.enabled);
        assert!(!screenshot.reason.is_empty());
        // Enabling it is a shell decision; the reason is cleared with it.
        let enabled = Command::new("screenshot", "Take screenshot", "", "Tools");
        assert!(enabled.enabled);
        assert!(enabled.reason.is_empty());
    }
}
