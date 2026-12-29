//! Shared types and filesystem layout for Nova Browser.
//!
//! This crate is intentionally free of Gecko dependencies so it can be built
//! and tested with plain `cargo` on every target platform.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use thiserror::Error;

pub const PRODUCT_NAME: &str = "Nova Browser";
pub const PRODUCT_TAGLINE: &str = "Built for gamers. Designed for everyone.";
pub const PRODUCT_ID: &str = "nova-browser";
pub const CONFIG_SCHEMA_VERSION: u32 = 1;

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

/// Process-unique id for in-memory objects and temp paths.
pub fn next_id() -> u64 {
    NEXT_ID.fetch_add(1, Ordering::Relaxed)
}

/// Errors shared across Nova crates.
#[derive(Debug, Error)]
pub enum NovaError {
    #[error("configuration error: {0}")]
    Config(String),

    #[error("I/O error at {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },

    #[error("invalid URL: {0}")]
    InvalidUrl(String),

    #[error("not found: {0}")]
    NotFound(String),

    #[error("already exists: {0}")]
    AlreadyExists(String),

    #[error("permission denied: {0}")]
    PermissionDenied(String),

    #[error("not supported: {0}")]
    NotSupported(String),

    #[error("storage error: {0}")]
    Storage(String),

    #[error("Gecko engine not found: {0}")]
    EngineNotFound(String),

    #[error("database error: {0}")]
    Database(String),

    #[error("{0}")]
    Other(String),
}

pub type Result<T> = std::result::Result<T, NovaError>;

pub mod address;
pub mod commands;
pub mod diagnostics;
pub mod focus;
pub mod gestures;
pub mod logging;
pub mod palette;
pub mod paths;
pub mod portable;
pub mod power;
pub mod profiles;
pub mod scroll;
pub mod url;
pub mod util;

/// Map an I/O error to a [`NovaError`] that records which path failed.
pub fn io_error(path: impl AsRef<Path>, source: std::io::Error) -> NovaError {
    NovaError::Io {
        path: path.as_ref().to_path_buf(),
        source,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum UiMode {
    #[default]
    Everyday,
    Gaming,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct WorkspaceId(pub String);

impl WorkspaceId {
    pub fn new(id: impl Into<String>) -> Self {
        Self(id.into())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct TabId(pub u64);

impl TabId {
    pub fn new() -> Self {
        Self(next_id())
    }
}

impl Default for TabId {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum LoadState {
    #[default]
    Idle,
    Loading,
    Loaded,
    Failed(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum RequestDecision {
    Allow,
    Block { reason: String },
    Redirect { target: String },
}

impl RequestDecision {
    pub fn is_blocked(&self) -> bool {
        matches!(self, Self::Block { .. })
    }
}

pub mod url_helpers {
    use super::{NovaError, Result};
    use url::Url;

    pub fn normalize(input: &str) -> Result<Url> {
        let trimmed = input.trim();
        if trimmed.is_empty() {
            return Err(NovaError::InvalidUrl("empty URL".into()));
        }
        let candidate = if trimmed.contains("://") {
            trimmed.to_string()
        } else {
            format!("https://{trimmed}")
        };
        Url::parse(&candidate).map_err(|e| NovaError::InvalidUrl(e.to_string()))
    }
}

/// Runtime directory layout for Nova data.
///
/// Nova keeps its own settings and Shield database separate from the Gecko
/// profile. Browser data (Places, permissions, logins) stays in Gecko's profile
/// service and is never duplicated here.
#[derive(Debug, Clone)]
pub struct Paths {
    root: PathBuf,
}

impl Paths {
    /// Use the platform configuration directory (e.g. `%APPDATA%` on Windows).
    pub fn new() -> Result<Self> {
        let base = dirs::config_dir()
            .ok_or_else(|| NovaError::Config("no configuration directory available".into()))?;
        Ok(Self::with_root(base.join(PRODUCT_ID)))
    }

    /// Use an explicit root. Useful for tests and portable installs.
    pub fn with_root(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn settings(&self) -> PathBuf {
        self.root.join("settings.json")
    }

    pub fn database(&self) -> PathBuf {
        self.root.join("nova.sqlite3")
    }

    pub fn shield_dir(&self) -> PathBuf {
        self.root.join("shield")
    }

    pub fn shield_lists(&self) -> PathBuf {
        self.shield_dir().join("lists")
    }

    pub fn profiles_dir(&self) -> PathBuf {
        self.root.join("profiles")
    }

    pub fn logs_dir(&self) -> PathBuf {
        self.root.join("logs")
    }

    /// Create all Nova directories. Idempotent.
    pub fn ensure(&self) -> Result<()> {
        for dir in [
            self.root.clone(),
            self.shield_lists(),
            self.profiles_dir(),
            self.logs_dir(),
        ] {
            std::fs::create_dir_all(&dir).map_err(|e| io_error(&dir, e))?;
        }
        Ok(())
    }
}

impl Default for Paths {
    fn default() -> Self {
        Self::new().unwrap_or_else(|_| Self::with_root(PathBuf::from(PRODUCT_ID)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("nova-core-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        p
    }

    #[test]
    fn paths_are_derived_from_root() {
        let p = Paths::with_root(temp_root("paths"));
        assert_eq!(p.settings(), p.root().join("settings.json"));
        assert_eq!(p.database(), p.root().join("nova.sqlite3"));
        assert_eq!(p.shield_lists(), p.root().join("shield/lists"));
    }

    #[test]
    fn ensure_creates_directories() {
        let root = temp_root("ensure");
        let p = Paths::with_root(&root);
        p.ensure().expect("directories should be created");
        assert!(p.shield_lists().is_dir());
        assert!(p.profiles_dir().is_dir());
        p.ensure().expect("ensure must be idempotent");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn error_message_contains_path() {
        let err = io_error("C:/missing/file", std::io::Error::other("gone"));
        assert!(err.to_string().contains("C:/missing/file"));
    }
}
