//! Optional mouse gestures: a small, validated binding table.
//!
//! # Conflict policy
//!
//! Nova only recognizes gestures that start and end over its own chrome (the
//! tab strip and toolbar), never over a website. A page therefore never loses
//! a pointer event to a gesture, and a page's own drag/selection handlers can
//! never fight one. In the Gecko fork the recognizer listens on the chrome's
//! own pointer events (privileged chrome JS); content is a separate event
//! target and never sees a gesture. Additional rules keep gestures out of the
//! way of native and assistive behavior:
//!
//! - Only the left button is used; the right button always opens the normal
//!   context menu.
//! - A drag is ignored while Ctrl, Alt, Shift or the platform's Super/Windows
//!   key is held, so OS and assistive-technology shortcuts pass through
//!   unchanged.
//! - A drag that starts on a button, link, tab, input, select, scrollbar or
//!   any element with a drag handler is ignored.
//! - Gestures are off by default and every bound action also has a keyboard
//!   path, so nothing becomes gestures-only.
//!
//! # Matching
//!
//! A gesture is a sequence of directions (each leg must exceed a movement
//! threshold). Only an exact match fires: `Left` does not fire when the user
//! drew `Left, Up` and only `Left` is bound. Exact duplicate sequences are
//! rejected, so one drawn gesture can never mean two actions.

use serde::{Deserialize, Serialize};

/// Longest accepted gesture, in direction legs.
pub const MAX_SEQUENCE: usize = 4;
/// Most bindings a profile may store.
pub const MAX_BINDINGS: usize = 32;
/// Movement a leg must exceed before it counts as a direction, in logical
/// pixels. Shared with the chrome recognizer.
pub const LEG_THRESHOLD_PX: f64 = 48.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GestureDirection {
    Left,
    Right,
    Up,
    Down,
}

impl GestureDirection {
    pub const ALL: [Self; 4] = [Self::Left, Self::Right, Self::Up, Self::Down];

    pub fn label(self) -> &'static str {
        match self {
            Self::Left => "Left",
            Self::Right => "Right",
            Self::Up => "Up",
            Self::Down => "Down",
        }
    }

    pub fn arrow(self) -> &'static str {
        match self {
            Self::Left => "←",
            Self::Right => "→",
            Self::Up => "↑",
            Self::Down => "↓",
        }
    }

    /// Stable wire name, matching the serde representation.
    pub fn id(self) -> &'static str {
        match self {
            Self::Left => "left",
            Self::Right => "right",
            Self::Up => "up",
            Self::Down => "down",
        }
    }
}

/// What a completed gesture does. Every action is an ordinary browser command
/// that is also reachable from the menu or a shortcut.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GestureAction {
    Back,
    Forward,
    Reload,
    NewTab,
    CloseTab,
    ToggleSplitView,
    SwapSplitPanes,
}

impl GestureAction {
    pub const ALL: [Self; 7] = [
        Self::Back,
        Self::Forward,
        Self::Reload,
        Self::NewTab,
        Self::CloseTab,
        Self::ToggleSplitView,
        Self::SwapSplitPanes,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::Back => "Back",
            Self::Forward => "Forward",
            Self::Reload => "Reload",
            Self::NewTab => "New tab",
            Self::CloseTab => "Close tab",
            Self::ToggleSplitView => "Toggle split view",
            Self::SwapSplitPanes => "Swap split panes",
        }
    }

    /// Destructive actions deserve a clearer hint in the binding editor.
    pub fn destructive(self) -> bool {
        matches!(self, Self::CloseTab)
    }

    /// Stable wire name, matching the serde representation.
    pub fn id(self) -> &'static str {
        match self {
            Self::Back => "back",
            Self::Forward => "forward",
            Self::Reload => "reload",
            Self::NewTab => "new_tab",
            Self::CloseTab => "close_tab",
            Self::ToggleSplitView => "toggle_split_view",
            Self::SwapSplitPanes => "swap_split_panes",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GestureBinding {
    pub sequence: Vec<GestureDirection>,
    pub action: GestureAction,
}

impl GestureBinding {
    pub fn new(sequence: Vec<GestureDirection>, action: GestureAction) -> Self {
        Self { sequence, action }
    }

    pub fn arrows(&self) -> String {
        self.sequence
            .iter()
            .map(|direction| direction.arrow())
            .collect::<Vec<_>>()
            .join(" ")
    }
}

/// Persisted gesture configuration. Off by default: enabling is an explicit
/// choice and can be undone at any time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct GestureSettings {
    pub enabled: bool,
    pub bindings: Vec<GestureBinding>,
}

impl Default for GestureSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            bindings: Self::default_bindings(),
        }
    }
}

impl GestureSettings {
    /// Defaults keep the classic four swipes and one custom combination, so
    /// enabling gestures is immediately useful.
    pub fn default_bindings() -> Vec<GestureBinding> {
        vec![
            GestureBinding::new(vec![GestureDirection::Left], GestureAction::Back),
            GestureBinding::new(vec![GestureDirection::Right], GestureAction::Forward),
            GestureBinding::new(vec![GestureDirection::Up], GestureAction::NewTab),
            GestureBinding::new(vec![GestureDirection::Down], GestureAction::Reload),
            GestureBinding::new(
                vec![GestureDirection::Left, GestureDirection::Up],
                GestureAction::ToggleSplitView,
            ),
        ]
    }

    /// Reset bindings to the defaults. The enabled switch is kept: the user
    /// asked to reset the table, not to turn gestures off.
    pub fn reset_bindings(&mut self) {
        self.bindings = Self::default_bindings();
    }

    /// Exact-match resolution. A path that merely starts with a bound sequence
    /// does nothing, so a half-drawn custom combination never fires a shorter
    /// action by accident.
    pub fn resolve(&self, path: &[GestureDirection]) -> Option<GestureAction> {
        if !self.enabled || path.is_empty() {
            return None;
        }
        self.bindings
            .iter()
            .find(|binding| binding.sequence == path)
            .map(|binding| binding.action)
    }

    /// Add a binding or replace the action of an identical sequence.
    pub fn set_binding(
        &mut self,
        sequence: Vec<GestureDirection>,
        action: GestureAction,
    ) -> Result<(), String> {
        validate_sequence(&sequence)?;
        if let Some(existing) = self
            .bindings
            .iter_mut()
            .find(|binding| binding.sequence == sequence)
        {
            existing.action = action;
            return Ok(());
        }
        if self.bindings.len() >= MAX_BINDINGS {
            return Err(format!("At most {MAX_BINDINGS} gestures can be stored."));
        }
        self.bindings.push(GestureBinding::new(sequence, action));
        Ok(())
    }

    pub fn remove_binding(&mut self, sequence: &[GestureDirection]) -> bool {
        let before = self.bindings.len();
        self.bindings.retain(|binding| binding.sequence != sequence);
        self.bindings.len() != before
    }

    /// Every problem in the stored table.
    pub fn validate(&self) -> Vec<String> {
        let mut errors = Vec::new();
        if self.bindings.len() > MAX_BINDINGS {
            errors.push(format!("At most {MAX_BINDINGS} gestures can be stored."));
        }
        if self.enabled && self.bindings.is_empty() {
            errors.push("Mouse gestures are enabled but no gesture is bound.".into());
        }
        for (index, binding) in self.bindings.iter().enumerate() {
            if let Err(error) = validate_sequence(&binding.sequence) {
                errors.push(format!("Gesture {}: {error}", index + 1));
            }
            if self.bindings[..index]
                .iter()
                .any(|earlier| earlier.sequence == binding.sequence)
            {
                errors.push(format!(
                    "Gesture {} duplicates another binding.",
                    binding.arrows()
                ));
            }
        }
        errors
    }
}

pub fn validate_sequence(sequence: &[GestureDirection]) -> Result<(), String> {
    if sequence.is_empty() {
        return Err("A gesture needs at least one direction.".into());
    }
    if sequence.len() > MAX_SEQUENCE {
        return Err(format!(
            "A gesture can have at most {MAX_SEQUENCE} directions."
        ));
    }
    Ok(())
}

/// Inputs that decide whether a pointer drag may be interpreted as a gesture.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GestureContext {
    /// The press started on neutral chrome, not a button/tab/input.
    pub on_neutral_surface: bool,
    /// No overlay/popup is open (a menu row must never be dragged away).
    pub overlay_open: bool,
    /// Ctrl, Alt, Shift or the Super/Windows key is held.
    pub modifiers: bool,
    /// The pointer is over Nova chrome. Always true in the chrome recognizer;
    /// explicit so the policy is testable and documented.
    pub over_chrome: bool,
    /// The primary button drag began on a scrollbar.
    pub on_scrollbar: bool,
}

/// The single conflict policy used by the chrome recognizer.
pub fn should_recognize(context: GestureContext) -> bool {
    context.over_chrome
        && context.on_neutral_surface
        && !context.overlay_open
        && !context.modifiers
        && !context.on_scrollbar
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seq(directions: &[GestureDirection]) -> Vec<GestureDirection> {
        directions.to_vec()
    }

    #[test]
    fn defaults_are_off_but_valid_and_unique() {
        let settings = GestureSettings::default();
        assert!(!settings.enabled);
        assert_eq!(settings.validate(), Vec::<String>::new());
        // Enabling without touching the table is immediately usable.
        let mut enabled = settings.clone();
        enabled.enabled = true;
        assert_eq!(enabled.validate(), Vec::<String>::new());
        assert_eq!(
            enabled.resolve(&seq(&[GestureDirection::Left])),
            Some(GestureAction::Back)
        );
    }

    #[test]
    fn disabled_gestures_never_resolve() {
        let settings = GestureSettings::default();
        assert_eq!(settings.resolve(&seq(&[GestureDirection::Left])), None);
    }

    #[test]
    fn exact_match_only() {
        let settings = GestureSettings {
            enabled: true,
            ..GestureSettings::default()
        };
        // The custom combination wins when fully drawn...
        assert_eq!(
            settings.resolve(&seq(&[GestureDirection::Left, GestureDirection::Up])),
            Some(GestureAction::ToggleSplitView)
        );
        // ...and an extra leg never falls back to the shorter Left binding.
        assert_eq!(
            settings.resolve(&seq(&[
                GestureDirection::Left,
                GestureDirection::Up,
                GestureDirection::Down
            ])),
            None
        );
        assert_eq!(settings.resolve(&[]), None);
    }

    #[test]
    fn duplicate_sequences_are_rejected_by_validation() {
        let mut settings = GestureSettings::default();
        settings.bindings.push(GestureBinding::new(
            vec![GestureDirection::Left],
            GestureAction::Reload,
        ));
        let errors = settings.validate();
        assert_eq!(errors.len(), 1);
        assert!(errors[0].contains("duplicates"));
    }

    #[test]
    fn set_binding_replaces_an_exact_sequence_instead_of_duplicating() {
        let mut settings = GestureSettings::default();
        settings
            .set_binding(vec![GestureDirection::Left], GestureAction::Forward)
            .unwrap();
        assert_eq!(
            settings
                .bindings
                .iter()
                .filter(|binding| binding.sequence == [GestureDirection::Left])
                .count(),
            1
        );
        assert_eq!(
            settings.resolve(&seq(&[GestureDirection::Left])),
            None,
            "disabled settings still never resolve"
        );
        settings.enabled = true;
        assert_eq!(
            settings.resolve(&seq(&[GestureDirection::Left])),
            Some(GestureAction::Forward)
        );
    }

    #[test]
    fn sequence_bounds_are_enforced() {
        assert!(validate_sequence(&[]).is_err());
        assert!(validate_sequence(&[GestureDirection::Left; MAX_SEQUENCE]).is_ok());
        assert!(validate_sequence(&[GestureDirection::Left; MAX_SEQUENCE + 1]).is_err());
        let mut settings = GestureSettings::default();
        assert!(settings
            .set_binding(
                vec![GestureDirection::Down; MAX_SEQUENCE + 1],
                GestureAction::Back
            )
            .is_err());
    }

    #[test]
    fn enabled_without_bindings_is_invalid() {
        let mut settings = GestureSettings::default();
        settings.bindings.clear();
        settings.enabled = true;
        assert!(!settings.validate().is_empty());
        settings.enabled = false;
        assert!(settings.validate().is_empty());
    }

    #[test]
    fn reset_restores_defaults_and_keeps_the_switch() {
        let mut settings = GestureSettings {
            enabled: true,
            bindings: Vec::new(),
        };
        settings.reset_bindings();
        assert!(settings.enabled);
        assert_eq!(settings.bindings, GestureSettings::default_bindings());
    }

    #[test]
    fn removal_is_exact() {
        let mut settings = GestureSettings::default();
        assert!(settings.remove_binding(&[GestureDirection::Left]));
        assert!(!settings.remove_binding(&[GestureDirection::Left]));
        // The two-leg default sharing the Left prefix is untouched.
        assert!(settings
            .bindings
            .iter()
            .any(|binding| binding.sequence == [GestureDirection::Left, GestureDirection::Up]));
    }

    #[test]
    fn conflict_policy_avoids_websites_accessibility_and_context_menus() {
        let base = GestureContext {
            on_neutral_surface: true,
            overlay_open: false,
            modifiers: false,
            over_chrome: true,
            on_scrollbar: false,
        };
        assert!(should_recognize(base));
        // Never over web content, so websites keep every pointer event.
        assert!(!should_recognize(GestureContext {
            over_chrome: false,
            ..base
        }));
        // Never while a popup is open.
        assert!(!should_recognize(GestureContext {
            overlay_open: true,
            ..base
        }));
        // Never with modifiers held (assistive/OS shortcuts).
        assert!(!should_recognize(GestureContext {
            modifiers: true,
            ..base
        }));
        // Never starting on an interactive control or scrollbar.
        assert!(!should_recognize(GestureContext {
            on_neutral_surface: false,
            ..base
        }));
        assert!(!should_recognize(GestureContext {
            on_scrollbar: true,
            ..base
        }));
    }

    #[test]
    fn gesture_wire_format_is_typed() {
        let raw = r#"{"enabled":true,"bindings":[{"sequence":["left","up"],"action":"toggle_split_view"}]}"#;
        let settings: GestureSettings = serde_json::from_str(raw).unwrap();
        assert!(settings.enabled);
        assert_eq!(
            settings.resolve(&seq(&[GestureDirection::Left, GestureDirection::Up])),
            Some(GestureAction::ToggleSplitView)
        );
        // Unknown directions or actions are rejected, not guessed.
        assert!(serde_json::from_str::<GestureSettings>(
            r#"{"enabled":true,"bindings":[{"sequence":["diagonal"],"action":"back"}]}"#
        )
        .is_err());
        assert!(serde_json::from_str::<GestureSettings>(
            r#"{"enabled":true,"bindings":[{"sequence":["left"],"action":"format_disk"}]}"#
        )
        .is_err());
    }
}
