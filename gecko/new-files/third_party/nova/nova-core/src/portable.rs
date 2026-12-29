//! Portable edition support.
//!
//! Portable mode is *explicit*: it is active when a `portable.marker` file or
//! a `data` directory sits next to the browser executable (or when
//! `NOVA_PORTABLE_ROOT` names a folder for launchers and tests). All eligible
//! browser data then lives in `<exe folder>\data` instead of the installed
//! per-user data root.
//!
//! Some Windows artifacts cannot move into a portable folder: Credential
//! Manager entries (VPN profiles, AI provider tokens, saved password-manager
//! sessions), Jump Lists, file associations and OS crash reporting. Those are
//! listed in [`PortableStatus::os_artifacts`]; nothing is silently copied out
//! of an installed profile into a portable folder.
//!
//! A read-only or full medium never causes a silent fallback to the installed
//! profile: [`PortableLayout::ensure`] reports the problem and the caller is
//! expected to surface it. Nova makes no registry writes of its own; the
//! optional Jump List is Shell-managed and is suppressed by
//! [`PortablePolicy::write_jump_list`] in portable mode.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::next_id;

pub const MARKER_FILE: &str = "portable.marker";
pub const DATA_DIR: &str = "data";
/// Explicit override used by launchers and tests (checked after the
/// `NOVA_DATA_DIR` development override).
pub const ROOT_ENV: &str = "NOVA_PORTABLE_ROOT";

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PortableMode {
    /// A `portable.marker` file next to the executable requested portable mode.
    Marker,
    /// A `data` directory next to the executable requested portable mode.
    DataDirectory,
    /// `NOVA_PORTABLE_ROOT` named the folder (launcher/test override).
    Environment,
}

impl PortableMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::Marker => "portable marker",
            Self::DataDirectory => "data folder",
            Self::Environment => "environment override",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PortableMedia {
    Fixed,
    Removable,
    Unknown,
}

impl PortableMedia {
    pub fn label(self) -> &'static str {
        match self {
            Self::Fixed => "fixed disk",
            Self::Removable => "removable media",
            Self::Unknown => "unknown media",
        }
    }
}

/// A detected portable installation. `root` is the data directory used for
/// profiles, logs, cache and settings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PortableLayout {
    pub exe_dir: PathBuf,
    pub root: PathBuf,
    pub mode: PortableMode,
    pub marker_path: Option<PathBuf>,
}

/// Detect portable mode from an explicit executable directory. Pure so tests
/// never depend on where the test binary lives.
pub fn detect_at(exe_dir: &Path) -> Option<PortableLayout> {
    detect_from(exe_dir, None)
}

pub fn detect_from(exe_dir: &Path, override_root: Option<&Path>) -> Option<PortableLayout> {
    if let Some(root) = override_root {
        return Some(PortableLayout {
            exe_dir: exe_dir.to_path_buf(),
            root: root.to_path_buf(),
            mode: PortableMode::Environment,
            marker_path: None,
        });
    }
    let marker = exe_dir.join(MARKER_FILE);
    let data = exe_dir.join(DATA_DIR);
    if marker.is_file() {
        return Some(PortableLayout {
            exe_dir: exe_dir.to_path_buf(),
            root: data,
            mode: PortableMode::Marker,
            marker_path: Some(marker),
        });
    }
    if data.is_dir() {
        return Some(PortableLayout {
            exe_dir: exe_dir.to_path_buf(),
            root: data,
            mode: PortableMode::DataDirectory,
            marker_path: None,
        });
    }
    None
}

/// Detect portable mode for the running executable.
pub fn detect() -> Option<PortableLayout> {
    let exe = std::env::current_exe().ok()?;
    let exe_dir = exe.parent()?;
    let override_root = std::env::var_os(ROOT_ENV).map(PathBuf::from);
    detect_from(exe_dir, override_root.as_deref())
}

/// Data root for portable mode, or `None` for a normal installation.
pub fn portable_data_root() -> Option<PathBuf> {
    detect().map(|layout| layout.root)
}

// ---------------------------------------------------------------------------
// Status, policy and errors
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PortableStatus {
    pub enabled: bool,
    pub mode: Option<PortableMode>,
    pub data_dir: Option<String>,
    pub writable: bool,
    pub media: PortableMedia,
    pub warnings: Vec<String>,
    /// Windows/OS artifacts that remain outside the portable folder.
    pub os_artifacts: Vec<String>,
}

impl Default for PortableStatus {
    fn default() -> Self {
        Self::installed()
    }
}

impl PortableStatus {
    /// Status for a normal installed profile.
    pub fn installed() -> Self {
        Self {
            enabled: false,
            mode: None,
            data_dir: None,
            writable: true,
            media: PortableMedia::Unknown,
            warnings: Vec::new(),
            os_artifacts: Vec::new(),
        }
    }

    pub fn from_layout(layout: &PortableLayout) -> Self {
        let writable = layout.is_writable();
        let media = layout.media();
        let mut warnings = Vec::new();
        if !writable {
            warnings.push(format!(
                "The portable folder {} is read-only. Changes cannot be saved, and Nova will not fall back to the installed profile.",
                layout.root.display()
            ));
        }
        if media == PortableMedia::Removable {
            warnings.push(
                "Nova is running from removable media. Close Nova before removing the drive; the profile database uses WAL files."
                    .into(),
            );
        }
        Self {
            enabled: true,
            mode: Some(layout.mode),
            data_dir: Some(layout.root.display().to_string()),
            writable,
            media,
            warnings,
            os_artifacts: os_artifacts(),
        }
    }

    /// Short line for Settings -> About.
    pub fn summary(&self) -> String {
        if !self.enabled {
            return "Installed edition (data in your Windows user profile)".into();
        }
        let mode = self.mode.map(PortableMode::label).unwrap_or("portable");
        format!(
            "Portable edition ({mode}) - data in {}{}",
            self.data_dir.as_deref().unwrap_or("?"),
            if self.writable { "" } else { ", read-only" }
        )
    }
}

/// What portable mode does about OS integration. Registry-backed features are
/// disabled; Credential Manager stays available because Windows provides no
/// portable alternative, and that limit is documented instead of hidden.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PortablePolicy {
    pub write_jump_list: bool,
    pub write_file_associations: bool,
    pub use_credential_manager: bool,
}

impl PortableLayout {
    pub fn policy(&self) -> PortablePolicy {
        PortablePolicy {
            write_jump_list: false,
            write_file_associations: false,
            use_credential_manager: true,
        }
    }

    pub fn media(&self) -> PortableMedia {
        media_for(&self.root)
    }

    pub fn is_writable(&self) -> bool {
        if self.root.exists() {
            probe_writable(&self.root)
        } else {
            self.root
                .parent()
                .map(probe_writable)
                .unwrap_or_else(|| probe_writable(&self.root))
        }
    }

    pub fn status(&self) -> PortableStatus {
        PortableStatus::from_layout(self)
    }

    /// Create the portable data folder and verify it is writable. A read-only
    /// medium is reported, never redirected to the installed profile.
    pub fn ensure(&self) -> Result<(), PortableError> {
        if self.root.exists() && !self.root.is_dir() {
            return Err(PortableError::ReadOnly(self.root.clone()));
        }
        if !self.root.exists() {
            match std::fs::create_dir_all(&self.root) {
                Ok(()) => {}
                Err(error) if is_write_protection(&error) => {
                    return Err(PortableError::ReadOnly(self.root.clone()));
                }
                Err(error) => return Err(error.into()),
            }
        }
        if !probe_writable(&self.root) {
            return Err(PortableError::ReadOnly(self.root.clone()));
        }
        Ok(())
    }
}

/// The OS artifacts a portable installation cannot carry. Kept as data so the
/// Settings page and documentation show the same list.
pub fn os_artifacts() -> Vec<String> {
    vec![
        "Windows Credential Manager: VPN configurations, AI provider tokens and saved password-manager sessions stay in the Windows user profile."
            .into(),
        "Windows Jump Lists and file associations: Shell-managed; disabled in portable mode instead of written to the registry."
            .into(),
        "Windows Error Reporting and crash dumps: written outside the portable folder by the operating system."
            .into(),
    ]
}

#[derive(Debug, thiserror::Error)]
pub enum PortableError {
    #[error("the portable data folder {0} is not writable (read-only or full media)")]
    ReadOnly(PathBuf),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

impl From<PortableError> for crate::NovaError {
    fn from(error: PortableError) -> Self {
        match error {
            PortableError::ReadOnly(path) => crate::NovaError::PermissionDenied(format!(
                "the portable data folder {} is not writable",
                path.display()
            )),
            PortableError::Io(source) => {
                crate::NovaError::Other(format!("portable data error: {source}"))
            }
        }
    }
}

fn is_write_protection(error: &std::io::Error) -> bool {
    if error.kind() == std::io::ErrorKind::PermissionDenied {
        return true;
    }
    // ERROR_ACCESS_DENIED, ERROR_WRITE_PROTECT, ERROR_CANNOT_MAKE, ERROR_DISK_FULL
    matches!(error.raw_os_error(), Some(5 | 19 | 82 | 112))
}

/// Write a probe file and remove it again. Any failure counts as not writable.
pub fn probe_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".nova-write-probe-{}", next_id()));
    match std::fs::write(&probe, b"probe") {
        Ok(()) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// Drive-type probing needs a platform backend; the engine-neutral core has
/// none, so removable media is reported as unknown rather than guessed.
fn media_for(_path: &Path) -> PortableMedia {
    PortableMedia::Unknown
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "nova-portable-{tag}-{}-{}",
            std::process::id(),
            next_id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn marker_file_enables_portable_mode() {
        let dir = temp_dir("marker");
        std::fs::write(dir.join(MARKER_FILE), b"").unwrap();
        let layout = detect_at(&dir).unwrap();
        assert_eq!(layout.mode, PortableMode::Marker);
        assert_eq!(layout.root, dir.join(DATA_DIR));
        assert_eq!(
            layout.marker_path.as_deref(),
            Some(dir.join(MARKER_FILE).as_path())
        );
        assert_eq!(layout.exe_dir, dir);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn exe_adjacent_data_dir_enables_portable_mode() {
        let dir = temp_dir("data-dir");
        std::fs::create_dir_all(dir.join(DATA_DIR)).unwrap();
        let layout = detect_at(&dir).unwrap();
        assert_eq!(layout.mode, PortableMode::DataDirectory);
        assert_eq!(layout.root, dir.join(DATA_DIR));
        assert!(layout.marker_path.is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn marker_wins_over_an_existing_data_dir() {
        let dir = temp_dir("both");
        std::fs::write(dir.join(MARKER_FILE), b"").unwrap();
        std::fs::create_dir_all(dir.join(DATA_DIR)).unwrap();
        assert_eq!(detect_at(&dir).unwrap().mode, PortableMode::Marker);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_normal_installation_is_not_portable() {
        let dir = temp_dir("normal");
        assert!(detect_at(&dir).is_none());
        // A file named like the marker but of the wrong kind does not count.
        std::fs::create_dir_all(dir.join(MARKER_FILE)).unwrap();
        assert!(detect_at(&dir).is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn environment_override_is_explicit() {
        let exe = temp_dir("exe");
        let root = temp_dir("override-root");
        let layout = detect_from(&exe, Some(&root)).unwrap();
        assert_eq!(layout.mode, PortableMode::Environment);
        assert_eq!(layout.root, root);
        assert_eq!(layout.exe_dir, exe);
        let _ = std::fs::remove_dir_all(exe);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn ensure_creates_the_portable_folder_and_cleans_its_probe() {
        let dir = temp_dir("ensure");
        std::fs::write(dir.join(MARKER_FILE), b"").unwrap();
        let layout = detect_at(&dir).unwrap();
        layout.ensure().unwrap();
        assert!(layout.root.is_dir());
        let leftovers: Vec<_> = std::fs::read_dir(&layout.root)
            .unwrap()
            .flatten()
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".nova-write-probe")
            })
            .collect();
        assert!(leftovers.is_empty());
        assert!(layout.is_writable());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_read_only_location_is_reported_and_never_redirected() {
        let dir = temp_dir("readonly");
        // A marker requests portable mode while a file occupies the data
        // folder path: the location is unusable without needing ACLs (which
        // would make the test environment-dependent).
        std::fs::write(dir.join(MARKER_FILE), b"").unwrap();
        std::fs::write(dir.join(DATA_DIR), b"not a directory").unwrap();
        let layout = detect_at(&dir).unwrap();
        assert!(!layout.is_writable());
        match layout.ensure() {
            Err(PortableError::ReadOnly(path)) => assert_eq!(path, layout.root),
            other => panic!("expected a read-only error, got {other:?}"),
        }
        let status = layout.status();
        assert!(status.enabled);
        assert!(!status.writable);
        assert!(status.warnings.iter().any(|w| w.contains("read-only")));
        assert!(status.summary().contains("read-only"));
        // No fallback data folder was created anywhere.
        assert!(dir.join(DATA_DIR).is_file());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn status_lists_the_os_artifacts_that_stay_behind() {
        let dir = temp_dir("status");
        std::fs::write(dir.join(MARKER_FILE), b"").unwrap();
        let layout = detect_at(&dir).unwrap();
        let status = layout.status();
        assert!(status.enabled);
        assert_eq!(status.mode, Some(PortableMode::Marker));
        assert_eq!(status.os_artifacts.len(), 3);
        assert!(status
            .os_artifacts
            .iter()
            .any(|item| item.contains("Credential Manager")));
        assert!(status.summary().contains("Portable edition"));
        assert_eq!(layout.media(), PortableMedia::Unknown);
        let installed = PortableStatus::installed();
        assert!(!installed.enabled);
        assert!(installed.os_artifacts.is_empty());
        assert!(installed.summary().contains("Installed edition"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn policy_disables_registry_backed_integration_but_keeps_credential_manager() {
        let dir = temp_dir("policy");
        std::fs::write(dir.join(MARKER_FILE), b"").unwrap();
        let policy = detect_at(&dir).unwrap().policy();
        assert!(!policy.write_jump_list);
        assert!(!policy.write_file_associations);
        // Windows has no portable Credential Manager; this remains documented.
        assert!(policy.use_credential_manager);
        let _ = std::fs::remove_dir_all(dir);
    }
}
