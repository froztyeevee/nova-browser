//! Nova data locations.
//!
//! Gecko's profile service (`nsIToolkitProfileService`) owns the actual
//! profile directories: cookies, history, permissions and logins live there.
//! This module only covers the data root Nova keeps beside it: its own
//! per-profile database, logs, cache and the profile registry.
//!
//! Installed builds use `%LOCALAPPDATA%\NovaBrowser`; the portable edition uses
//! `<exe folder>\data`; `NOVA_DATA_DIR` overrides both in debug builds.

use std::path::{Path, PathBuf};

use crate::portable;

pub const DATA_DIR_NAME: &str = "NovaBrowser";

/// Nova-owned paths for one profile under a data root.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppPaths {
    pub root: PathBuf,
    /// Nova's own per-profile data. The engine profile directory is Gecko's.
    pub profile_dir: PathBuf,
    /// Nova's per-profile database (settings and Shield state).
    pub db_path: PathBuf,
    pub logs_dir: PathBuf,
    pub cache_dir: PathBuf,
}

impl AppPaths {
    pub fn for_profile(root: &Path, profile_id: &str) -> Self {
        let profile_dir = root.join("profiles").join(profile_id);
        Self {
            root: root.to_path_buf(),
            db_path: profile_dir.join("nova.sqlite3"),
            logs_dir: root.join("logs"),
            cache_dir: root.join("cache"),
            profile_dir,
        }
    }

    /// Registry file shared by every profile under this data root.
    pub fn profile_registry(&self) -> PathBuf {
        crate::profiles::registry_path(&self.root)
    }

    /// Create the directories Nova owns. Gecko creates its profile directory.
    pub fn ensure(&self) -> std::io::Result<()> {
        for dir in [&self.profile_dir, &self.logs_dir, &self.cache_dir] {
            std::fs::create_dir_all(dir)?;
        }
        Ok(())
    }
}

/// Root for Nova's own data. Debug builds honor `NOVA_DATA_DIR`; a portable
/// launch never reads or writes the installed per-user data root.
pub fn data_root() -> PathBuf {
    let override_dir = {
        #[cfg(debug_assertions)]
        {
            std::env::var_os("NOVA_DATA_DIR").map(PathBuf::from)
        }
        #[cfg(not(debug_assertions))]
        {
            None
        }
    };
    resolve_data_root(
        override_dir,
        portable::portable_data_root(),
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from),
        std::env::var_os("HOME").map(PathBuf::from),
        std::env::temp_dir(),
    )
}

fn resolve_data_root(
    override_dir: Option<PathBuf>,
    portable: Option<PathBuf>,
    local_app_data: Option<PathBuf>,
    home: Option<PathBuf>,
    temp: PathBuf,
) -> PathBuf {
    if let Some(dir) = override_dir {
        return dir;
    }
    if let Some(dir) = portable {
        return dir;
    }
    if let Some(local) = local_app_data {
        return local.join(DATA_DIR_NAME);
    }
    if let Some(home) = home {
        return home.join(".local/share/nova-browser");
    }
    temp.join(DATA_DIR_NAME)
}

/// Remove a directory, retrying briefly while a scanner or indexer holds it.
pub fn remove_dir_retry(path: &Path, attempts: u32) -> std::io::Result<()> {
    let mut last = None;
    for attempt in 0..attempts.max(1) {
        match std::fs::remove_dir_all(path) {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => {
                last = Some(error);
                std::thread::sleep(std::time::Duration::from_millis(150 * (attempt as u64 + 1)));
            }
        }
    }
    Err(last.unwrap_or_else(|| std::io::Error::other("could not remove directory")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::next_id;

    fn temp_root(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "nova-paths-{tag}-{}-{}",
            std::process::id(),
            next_id()
        ))
    }

    #[test]
    fn profile_paths_are_separate_and_shared_dirs_stay_shared() {
        let root = temp_root("paths");
        let first = AppPaths::for_profile(&root, "default");
        let second = AppPaths::for_profile(&root, "other");
        assert_ne!(first.profile_dir, second.profile_dir);
        assert_ne!(first.db_path, second.db_path);
        assert_eq!(first.logs_dir, second.logs_dir);
        assert_eq!(first.cache_dir, second.cache_dir);
        assert_eq!(first.profile_registry(), root.join("profiles.json"));
        first.ensure().unwrap();
        assert!(first.profile_dir.is_dir());
        assert!(first.logs_dir.is_dir());
        assert!(first.cache_dir.is_dir());
        assert!(!root.join("profiles/other").exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn data_root_precedence_is_override_portable_installed_temp() {
        let temp = PathBuf::from("C:/temp");
        let cases = [
            (
                resolve_data_root(
                    Some("C:/override".into()),
                    Some("C:/portable".into()),
                    Some("C:/local".into()),
                    Some("C:/home".into()),
                    temp.clone(),
                ),
                PathBuf::from("C:/override"),
            ),
            (
                resolve_data_root(
                    None,
                    Some("C:/portable".into()),
                    Some("C:/local".into()),
                    Some("C:/home".into()),
                    temp.clone(),
                ),
                PathBuf::from("C:/portable"),
            ),
            (
                resolve_data_root(
                    None,
                    None,
                    Some("C:/local".into()),
                    Some("C:/home".into()),
                    temp.clone(),
                ),
                PathBuf::from("C:/local").join(DATA_DIR_NAME),
            ),
            (
                resolve_data_root(None, None, None, Some("C:/home".into()), temp.clone()),
                PathBuf::from("C:/home/.local/share/nova-browser"),
            ),
            (
                resolve_data_root(None, None, None, None, temp.clone()),
                temp.join(DATA_DIR_NAME),
            ),
        ];
        for (actual, expected) in cases {
            assert_eq!(actual, expected);
        }
    }

    #[test]
    fn remove_dir_retry_is_idempotent() {
        let dir = temp_root("remove");
        std::fs::create_dir_all(dir.join("nested")).unwrap();
        std::fs::write(dir.join("nested/file"), b"x").unwrap();
        remove_dir_retry(&dir, 2).unwrap();
        assert!(!dir.exists());
        remove_dir_retry(&dir, 2).unwrap();
    }
}
