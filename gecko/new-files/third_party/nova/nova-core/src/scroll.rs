//! Scroll verification policy.
//!
//! The injected `scroll-verify.js` runtime (which stays in the chrome) reports
//! what the document actually measured: top-level offsets, inner containers,
//! same-origin frames, scrollbar geometry and the opaque cross-origin frame
//! count. This module turns two consecutive samples into a verdict so a
//! diagnostic never calls an unchanged `window.scrollY` "broken" when the page
//! is simply at a boundary, when no input was observed, or when the engine's
//! own PDF viewer owns the scrolling.
//!
//! Samples are numeric facts only: no URL, page text or token is stored, so a
//! private session's verification state is as disposable as the document it
//! belongs to.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// One measured scroll state of a document.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ScrollSample {
    pub x: i64,
    pub y: i64,
    pub max_x: i64,
    pub max_y: i64,
    /// Scroll events observed by the runtime in this document so far.
    pub events: u64,
    /// The engine's PDF viewer (pdf.js in Gecko) or another engine-managed
    /// document.
    pub engine_managed: bool,
    /// Cross-origin frames were present but cannot be read (by design).
    pub opaque_frames: u32,
}

impl ScrollSample {
    /// Read the fields the runtime reports. Missing or malformed values are
    /// treated as unknown (zero), never as a failure.
    pub fn from_json(value: &serde_json::Value) -> Self {
        let number = |key: &str| {
            value
                .get(key)
                .and_then(serde_json::Value::as_i64)
                .unwrap_or(0)
        };
        Self {
            x: number("x"),
            y: number("y"),
            max_x: number("maxX"),
            max_y: number("maxY"),
            events: value
                .get("events")
                .and_then(|events| events.get("total"))
                .and_then(serde_json::Value::as_u64)
                .unwrap_or(0),
            engine_managed: value
                .get("engineManaged")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false),
            opaque_frames: value
                .get("opaqueFrames")
                .and_then(serde_json::Value::as_u64)
                .unwrap_or(0)
                .min(u32::MAX as u64) as u32,
        }
    }
}

/// What one sample proves about scrolling.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScrollVerdict {
    /// The offset moved since the previous sample.
    Scrolled,
    /// Input arrived but the document was already at an edge.
    Boundary,
    /// Not enough evidence; this is never reported as a failure.
    Unverified,
}

impl ScrollVerdict {
    pub fn label(self) -> &'static str {
        match self {
            Self::Scrolled => "scrolled",
            Self::Boundary => "boundary",
            Self::Unverified => "unverified",
        }
    }
}

/// Classify the transition from `before` to `after`.
///
/// `before == None` is the first sample of a document: without a baseline the
/// only honest answer is [`ScrollVerdict::Unverified`].
pub fn classify(before: Option<ScrollSample>, after: ScrollSample) -> ScrollVerdict {
    let Some(before) = before else {
        return ScrollVerdict::Unverified;
    };
    // A PDF viewer scrolls inside the engine document; window offsets stay 0.
    if after.engine_managed {
        return ScrollVerdict::Unverified;
    }
    if after.x != before.x || after.y != before.y {
        return ScrollVerdict::Scrolled;
    }
    // No new scroll event means no input was observed, so nothing can be said
    // about why the offset did not move.
    if after.events <= before.events {
        return ScrollVerdict::Unverified;
    }
    // Without knowing the input axis, a boundary is only proven when neither
    // axis could move any further.
    let edge_y =
        after.y <= 1 || (after.max_y > 0 && after.y >= after.max_y - 1) || after.max_y == 0;
    let edge_x =
        after.x <= 1 || (after.max_x > 0 && after.x >= after.max_x - 1) || after.max_x == 0;
    if edge_y && edge_x {
        ScrollVerdict::Boundary
    } else {
        ScrollVerdict::Unverified
    }
}

/// Per-tab previous samples for the development scroll diagnostic.
///
/// Cheap to clone: every clone shares the same map, so an async engine callback
/// can classify without borrowing the app. Entries are removed when their tab
/// closes; the map is bounded by the tab count.
#[derive(Clone, Default)]
pub struct SampleBook {
    samples: Arc<Mutex<HashMap<u64, ScrollSample>>>,
}

impl SampleBook {
    /// Classify one sample against the tab's previous one and remember it.
    pub fn classify_next(&self, tab: u64, sample: ScrollSample) -> ScrollVerdict {
        let Ok(mut samples) = self.samples.lock() else {
            return ScrollVerdict::Unverified;
        };
        let previous = samples.get(&tab).copied();
        samples.insert(tab, sample);
        classify(previous, sample)
    }

    /// Drop a tab's history. Called when the tab is closed.
    pub fn forget(&self, tab: u64) {
        if let Ok(mut samples) = self.samples.lock() {
            samples.remove(&tab);
        }
    }

    pub fn len(&self) -> usize {
        self.samples
            .lock()
            .map(|samples| samples.len())
            .unwrap_or(0)
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(x: i64, y: i64, max_x: i64, max_y: i64, events: u64) -> ScrollSample {
        ScrollSample {
            x,
            y,
            max_x,
            max_y,
            events,
            engine_managed: false,
            opaque_frames: 0,
        }
    }

    #[test]
    fn first_sample_is_unverified_not_broken() {
        assert_eq!(
            classify(None, sample(0, 0, 0, 4000, 0)),
            ScrollVerdict::Unverified
        );
    }

    #[test]
    fn moving_offsets_are_a_scroll() {
        let before = sample(0, 1200, 0, 4000, 3);
        let after = sample(0, 1500, 0, 4000, 4);
        assert_eq!(classify(Some(before), after), ScrollVerdict::Scrolled);
        // Horizontal movement counts the same way.
        let before = sample(0, 1200, 800, 4000, 3);
        let after = sample(120, 1200, 800, 4000, 4);
        assert_eq!(classify(Some(before), after), ScrollVerdict::Scrolled);
    }

    #[test]
    fn unchanged_offset_at_an_edge_is_a_boundary() {
        let before = sample(0, 4000, 0, 4000, 5);
        let after = sample(0, 4000, 0, 4000, 6);
        assert_eq!(classify(Some(before), after), ScrollVerdict::Boundary);
        // Top edge, horizontal range absent.
        let before = sample(0, 0, 0, 4000, 0);
        let after = sample(0, 0, 0, 4000, 1);
        assert_eq!(classify(Some(before), after), ScrollVerdict::Boundary);
    }

    #[test]
    fn unchanged_offset_in_the_middle_is_unverified() {
        let before = sample(0, 2000, 0, 4000, 5);
        let after = sample(0, 2000, 0, 4000, 6);
        assert_eq!(classify(Some(before), after), ScrollVerdict::Unverified);
    }

    #[test]
    fn no_new_event_is_unverified() {
        let before = sample(0, 2000, 0, 4000, 5);
        let after = sample(0, 2000, 0, 4000, 5);
        assert_eq!(classify(Some(before), after), ScrollVerdict::Unverified);
    }

    #[test]
    fn engine_managed_documents_are_never_called_broken() {
        let before = sample(0, 0, 0, 0, 2);
        let mut after = sample(0, 0, 0, 0, 3);
        after.engine_managed = true;
        assert_eq!(classify(Some(before), after), ScrollVerdict::Unverified);
    }

    #[test]
    fn json_samples_parse_without_trusting_missing_fields() {
        let value: serde_json::Value = serde_json::from_str(
            r#"{"x":0,"y":2100,"maxX":0,"maxY":9000,"events":{"total":7},
                "engineManaged":false,"opaqueFrames":2}"#,
        )
        .unwrap();
        let parsed = ScrollSample::from_json(&value);
        assert_eq!(parsed.y, 2100);
        assert_eq!(parsed.max_y, 9000);
        assert_eq!(parsed.events, 7);
        assert_eq!(parsed.opaque_frames, 2);
        // Garbage is "unknown", not a crash or a negative verdict.
        assert_eq!(
            ScrollSample::from_json(&serde_json::json!({"y": "nope"})),
            ScrollSample::default()
        );
    }

    #[test]
    fn book_keeps_tabs_independent_and_forgets_closed_ones() {
        let book = SampleBook::default();
        assert!(book.is_empty());
        assert_eq!(
            book.classify_next(1, sample(0, 100, 0, 1000, 1)),
            ScrollVerdict::Unverified
        );
        // Tab 2 has no baseline even though tab 1 does.
        assert_eq!(
            book.classify_next(2, sample(0, 500, 0, 1000, 1)),
            ScrollVerdict::Unverified
        );
        assert_eq!(
            book.classify_next(1, sample(0, 300, 0, 1000, 2)),
            ScrollVerdict::Scrolled
        );
        assert_eq!(book.len(), 2);
        book.forget(1);
        assert_eq!(book.len(), 1);
        // The forgotten tab starts over.
        assert_eq!(
            book.classify_next(1, sample(0, 300, 0, 1000, 2)),
            ScrollVerdict::Unverified
        );
    }

    #[test]
    fn book_is_shared_between_clones() {
        let book = SampleBook::default();
        let clone = book.clone();
        clone.classify_next(9, sample(0, 1, 0, 2, 1));
        assert_eq!(book.len(), 1);
    }

    #[test]
    fn same_domain_tabs_keep_independent_scroll_baselines() {
        // Two tabs on the same site are still two documents: one tab's
        // movement must never become the other tab's "before" sample.
        let book = SampleBook::default();
        assert_eq!(
            book.classify_next(1, sample(0, 100, 0, 2000, 1)),
            ScrollVerdict::Unverified
        );
        assert_eq!(
            book.classify_next(2, sample(0, 100, 0, 2000, 1)),
            ScrollVerdict::Unverified
        );
        assert_eq!(
            book.classify_next(1, sample(0, 300, 0, 2000, 2)),
            ScrollVerdict::Scrolled
        );
        // Tab 2 did not move even though tab 1 did, so its verdict stays
        // honest instead of inheriting tab 1's scroll.
        assert_eq!(
            book.classify_next(2, sample(0, 100, 0, 2000, 2)),
            ScrollVerdict::Unverified
        );
        assert_eq!(book.len(), 2);
    }

    #[test]
    fn inner_scroller_movement_is_never_called_a_page_failure() {
        // A same-origin iframe or nested container scrolls without changing
        // the top-level offsets. The runtime reports the event, so the honest
        // verdict is Unverified - never Boundary and never "broken".
        let before = sample(0, 800, 0, 5000, 4);
        let after = sample(0, 800, 0, 5000, 5);
        assert_eq!(classify(Some(before), after), ScrollVerdict::Unverified);
        // Once the top-level document moves it is a real scroll again.
        let moved = sample(0, 900, 0, 5000, 6);
        assert_eq!(classify(Some(after), moved), ScrollVerdict::Scrolled);
        // Opaque cross-origin frames are counted but do not block a verdict.
        let mut opaque = sample(0, 900, 0, 5000, 7);
        opaque.opaque_frames = 3;
        assert_eq!(classify(Some(moved), opaque), ScrollVerdict::Unverified);
        let moved_again = sample(0, 950, 0, 5000, 8);
        assert_eq!(classify(Some(opaque), moved_again), ScrollVerdict::Scrolled);
    }

    #[test]
    fn a_moved_offset_wins_even_when_the_event_counter_lags() {
        // The engine can coalesce events; actual movement is stronger evidence
        // than the counter and must never be classified as unverified.
        let before = sample(0, 100, 0, 1000, 9);
        let after = sample(0, 250, 0, 1000, 9);
        assert_eq!(classify(Some(before), after), ScrollVerdict::Scrolled);
        // An unchanged offset with a lagging counter stays unverified.
        let unchanged = sample(0, 250, 0, 1000, 9);
        assert_eq!(classify(Some(after), unchanged), ScrollVerdict::Unverified);
    }
}
