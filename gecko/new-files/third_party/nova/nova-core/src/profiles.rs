//! Profile registry policy.
//!
//! Nova keeps only the registry: a stable id, a display name and a creation
//! time per profile. In the Gecko fork `nsIToolkitProfileService` owns the
//! actual profile directories, so this module never creates or deletes them.
//! Removing an entry here is registry policy; deleting the corresponding
//! Gecko profile directory is a separate request to the profile service.
//!
//! The registry file (`profiles.json`) is written atomically through a
//! temporary file and a rename, and every id is validated before it could be
//! used as a path component.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::commands::validate_profile_name;
use crate::util::now_unix;
use crate::{io_error, next_id, NovaError, Result};

pub const REGISTRY_FILE: &str = "profiles.json";
pub const REGISTRY_VERSION: u32 = 1;
pub const MAX_PROFILE_ID_CHARS: usize = 128;

/// Registry location under a Nova data root.
pub fn registry_path(root: &Path) -> PathBuf {
    root.join(REGISTRY_FILE)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub created_at: i64,
}

#[derive(Debug, Serialize, Deserialize)]
struct RegistryFile {
    version: u32,
    profiles: Vec<Profile>,
}

pub struct ProfileRegistry {
    path: PathBuf,
    profiles: Vec<Profile>,
}

/// A profile id is one portable path component: bounded ASCII letters,
/// digits, `-`, `_` and `.`, and never `.` or `..`.
pub fn validate_profile_id(id: &str) -> Result<()> {
    if id.is_empty() || id.chars().count() > MAX_PROFILE_ID_CHARS {
        return Err(NovaError::Other("invalid profile id".into()));
    }
    if id == "." || id == ".." {
        return Err(NovaError::Other("invalid profile id".into()));
    }
    if !id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(NovaError::Other("invalid profile id".into()));
    }
    Ok(())
}

fn default_profile() -> Profile {
    Profile {
        id: "default".into(),
        name: "Default".into(),
        created_at: now_unix(),
    }
}

fn new_profile_id() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    format!(
        "profile-{:x}-{:x}",
        std::process::id(),
        nanos ^ u128::from(next_id())
    )
}

impl ProfileRegistry {
    pub fn load(root: &Path) -> Result<Self> {
        std::fs::create_dir_all(root).map_err(|error| io_error(root, error))?;
        let path = registry_path(root);
        if !path.exists() {
            let registry = Self {
                path,
                profiles: vec![default_profile()],
            };
            registry.save()?;
            return Ok(registry);
        }
        let raw = std::fs::read_to_string(&path).map_err(|error| io_error(&path, error))?;
        let file: RegistryFile = serde_json::from_str(&raw).map_err(|error| {
            NovaError::Storage(format!("{} is not valid JSON: {error}", path.display()))
        })?;
        if file.version > REGISTRY_VERSION {
            return Err(NovaError::Storage(format!(
                "{} was written by a newer Nova version",
                path.display()
            )));
        }
        let mut registry = Self {
            path,
            profiles: file.profiles,
        };
        registry.validate()?;
        if registry.profiles.is_empty() {
            registry.profiles.push(default_profile());
            registry.save()?;
        }
        Ok(registry)
    }

    /// Every persisted id and name must still be valid and ids unique.
    fn validate(&self) -> Result<()> {
        let mut seen = std::collections::HashSet::new();
        for profile in &self.profiles {
            validate_profile_id(&profile.id)?;
            validate_profile_name(&profile.name)?;
            if !seen.insert(profile.id.as_str()) {
                return Err(NovaError::Storage(format!(
                    "duplicate profile id {}",
                    profile.id
                )));
            }
        }
        Ok(())
    }

    fn save(&self) -> Result<()> {
        let file = RegistryFile {
            version: REGISTRY_VERSION,
            profiles: self.profiles.clone(),
        };
        let raw = serde_json::to_vec_pretty(&file).map_err(|error| {
            NovaError::Storage(format!("serialize {}: {error}", self.path.display()))
        })?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, raw).map_err(|error| io_error(&tmp, error))?;
        std::fs::rename(&tmp, &self.path).map_err(|error| io_error(&self.path, error))?;
        Ok(())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn list(&self) -> &[Profile] {
        &self.profiles
    }

    pub fn get(&self, id: &str) -> Option<&Profile> {
        self.profiles.iter().find(|profile| profile.id == id)
    }

    pub fn default_profile(&self) -> &Profile {
        // `load` always keeps at least one profile and the default is never
        // removable, so this cannot be empty.
        self.get("default").unwrap_or(&self.profiles[0])
    }

    pub fn create(&mut self, name: &str) -> Result<Profile> {
        validate_profile_name(name)?;
        let profile = Profile {
            id: new_profile_id(),
            name: name.trim().to_string(),
            created_at: now_unix(),
        };
        self.profiles.push(profile.clone());
        self.save()?;
        Ok(profile)
    }

    pub fn rename(&mut self, id: &str, name: &str) -> Result<()> {
        validate_profile_name(name)?;
        let profile = self
            .profiles
            .iter_mut()
            .find(|profile| profile.id == id)
            .ok_or_else(|| NovaError::NotFound(format!("profile {id}")))?;
        profile.name = name.trim().to_string();
        self.save()
    }

    /// Remove an entry from the registry. The engine profile directory is
    /// owned by Gecko's profile service and is not touched here.
    pub fn remove(&mut self, id: &str) -> Result<Profile> {
        if id == "default" {
            return Err(NovaError::Other(
                "the default profile cannot be removed".into(),
            ));
        }
        let index = self
            .profiles
            .iter()
            .position(|profile| profile.id == id)
            .ok_or_else(|| NovaError::NotFound(format!("profile {id}")))?;
        let removed = self.profiles.remove(index);
        self.save()?;
        Ok(removed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root() -> PathBuf {
        std::env::temp_dir().join(format!(
            "nova-profiles-{}-{}",
            std::process::id(),
            next_id()
        ))
    }

    #[test]
    fn default_profile_is_created() {
        let root = temp_root();
        let registry = ProfileRegistry::load(&root).unwrap();
        assert_eq!(registry.list().len(), 1);
        assert_eq!(registry.default_profile().id, "default");
        assert_eq!(registry.path(), root.join(REGISTRY_FILE));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn create_rename_remove() {
        let root = temp_root();
        let mut registry = ProfileRegistry::load(&root).unwrap();
        let profile = registry.create("Work").unwrap();
        validate_profile_id(&profile.id).unwrap();
        registry.rename(&profile.id, "Office").unwrap();
        assert_eq!(registry.get(&profile.id).unwrap().name, "Office");
        registry.remove(&profile.id).unwrap();
        assert!(registry.get(&profile.id).is_none());
        assert!(registry.remove("default").is_err());
        assert!(registry.rename("missing", "Name").is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn invalid_names_rejected() {
        let root = temp_root();
        let mut registry = ProfileRegistry::load(&root).unwrap();
        assert!(registry.create("").is_err());
        assert!(registry.create("bad\nname").is_err());
        assert!(registry.create(&"x".repeat(41)).is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn registry_persists() {
        let root = temp_root();
        {
            let mut registry = ProfileRegistry::load(&root).unwrap();
            registry.create("Persisted").unwrap();
        }
        let registry = ProfileRegistry::load(&root).unwrap();
        assert!(registry
            .list()
            .iter()
            .any(|profile| profile.name == "Persisted"));
        // The atomic write leaves no temporary file behind.
        assert!(!root.join("profiles.json.tmp").exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn ids_are_unique_and_path_safe() {
        let root = temp_root();
        let mut registry = ProfileRegistry::load(&root).unwrap();
        let first = registry.create("One").unwrap();
        let second = registry.create("Two").unwrap();
        assert_ne!(first.id, second.id);
        for id in [&first.id, &second.id] {
            assert!(!id.contains('/') && !id.contains('\\') && id != "..");
            validate_profile_id(id).unwrap();
        }
        for bad in ["", "..", "../escape", "a b", "a\\b", &"x".repeat(129)] {
            assert!(validate_profile_id(bad).is_err(), "{bad}");
        }
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_registry_with_an_unsafe_id_is_rejected() {
        let root = temp_root();
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join(REGISTRY_FILE),
            r#"{"version":1,"profiles":[{"id":"../escape","name":"Bad","created_at":0}]}"#,
        )
        .unwrap();
        assert!(ProfileRegistry::load(&root).is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_registry_with_duplicate_ids_is_rejected() {
        let root = temp_root();
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join(REGISTRY_FILE),
            r#"{"version":1,"profiles":[
                {"id":"default","name":"Default","created_at":0},
                {"id":"default","name":"Again","created_at":0}
            ]}"#,
        )
        .unwrap();
        assert!(ProfileRegistry::load(&root).is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_newer_registry_version_is_rejected() {
        let root = temp_root();
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join(REGISTRY_FILE), r#"{"version":2,"profiles":[]}"#).unwrap();
        assert!(ProfileRegistry::load(&root).is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn an_empty_registry_gets_the_default_profile_back() {
        let root = temp_root();
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join(REGISTRY_FILE), r#"{"version":1,"profiles":[]}"#).unwrap();
        let registry = ProfileRegistry::load(&root).unwrap();
        assert_eq!(registry.default_profile().id, "default");
        let _ = std::fs::remove_dir_all(root);
    }
}
