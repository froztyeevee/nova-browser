//! Development diagnostics are compiled out of release behavior.
//!
//! Debug builds keep the NOVA_DIAG* hooks used by the GUI and shell test
//! harnesses. Release builds never read them: a shipped browser must not expose
//! internal state or test-only command injection through environment variables.

use std::ffi::OsString;

pub fn var(name: &str) -> Result<String, std::env::VarError> {
    if cfg!(debug_assertions) {
        std::env::var(name)
    } else {
        Err(std::env::VarError::NotPresent)
    }
}

pub fn var_os(name: &str) -> Option<OsString> {
    if cfg!(debug_assertions) {
        std::env::var_os(name)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unset_variable_is_absent() {
        assert!(var_os("NOVA_DIAG_TEST_DEFINITELY_UNSET").is_none());
        assert!(var("NOVA_DIAG_TEST_DEFINITELY_UNSET").is_err());
    }
}
