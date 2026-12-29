//! Small shared helpers with focused tests.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::next_id;

const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Seconds since the Unix epoch, or 0 for a clock before it.
pub fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or(0)
}

/// Make a server-provided filename safe for a Windows download directory.
pub fn safe_filename(input: &str) -> String {
    let name = input
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(input)
        .trim_matches([' ', '.'])
        .to_string();
    let mut out: String = name
        .chars()
        .filter(|c| {
            !c.is_control() && !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
        })
        .collect();
    out = out.trim_matches([' ', '.']).to_string();
    if out.is_empty() {
        return "download".into();
    }
    let stem = out.split('.').next().unwrap_or(&out).to_ascii_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        out = format!("_{out}");
    }
    if out.chars().count() > 180 {
        let dot = out.rfind('.').unwrap_or(out.len());
        let extension: String = out[dot..].chars().take(20).collect();
        let keep = 180usize.saturating_sub(extension.chars().count());
        out = format!(
            "{}{}",
            out.chars().take(keep).collect::<String>(),
            extension
        );
    }
    out
}

/// Find a non-colliding path without overwriting an existing file.
pub fn unique_path(dir: &Path, filename: &str) -> PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(filename);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("download");
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
    for index in 1..10_000 {
        let name = if ext.is_empty() {
            format!("{stem} ({index})")
        } else {
            format!("{stem} ({index}).{ext}")
        };
        let candidate = dir.join(name);
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!("{stem}-{}", next_id()))
}

/// Serialize for embedding in a trusted local page's script call.
pub fn js_json<T: Serialize>(value: &T) -> String {
    serde_json::to_string(value)
        .unwrap_or_else(|_| "null".into())
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "nova-util-{tag}-{}-{}",
            std::process::id(),
            next_id()
        ))
    }

    #[test]
    fn strips_paths_and_invalid_chars() {
        assert_eq!(safe_filename("../../evil.exe"), "evil.exe");
        assert_eq!(safe_filename("a\\b\\c.txt"), "c.txt");
        assert_eq!(safe_filename("bad<>:\"|?*.zip"), "bad.zip");
        assert_eq!(safe_filename("  name.  "), "name");
        assert_eq!(safe_filename(""), "download");
        assert_eq!(safe_filename(".."), "download");
    }

    #[test]
    fn handles_reserved_names() {
        assert_eq!(safe_filename("CON"), "_CON");
        assert_eq!(safe_filename("con.txt"), "_con.txt");
        assert_eq!(safe_filename("LPT9.log"), "_LPT9.log");
        assert_eq!(safe_filename("console.txt"), "console.txt");
    }

    #[test]
    fn limits_length_and_keeps_extension() {
        let name = format!("{}.gguf", "a".repeat(400));
        let safe = safe_filename(&name);
        assert!(safe.chars().count() <= 180);
        assert!(safe.ends_with(".gguf"));
    }

    #[test]
    fn unique_paths_do_not_overwrite() {
        let dir = temp_dir("unique");
        std::fs::create_dir_all(&dir).unwrap();
        let first = unique_path(&dir, "file.txt");
        std::fs::write(&first, b"x").unwrap();
        let second = unique_path(&dir, "file.txt");
        assert_ne!(first, second);
        assert!(!second.exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn js_json_escapes_line_separators() {
        let json = js_json(&serde_json::json!({ "x": "a\u{2028}b" }));
        assert!(json.contains("\\u2028"));
    }

    #[test]
    fn now_unix_is_a_plausible_epoch_timestamp() {
        // Later than 2020-01-01 and not absurdly far in the future.
        let now = now_unix();
        assert!(now > 1_577_836_800, "{now}");
        assert!(now < 4_102_444_800, "{now}");
    }
}
