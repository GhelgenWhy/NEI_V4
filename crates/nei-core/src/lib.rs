//! Core domain library for NEI v4.
//!
//! Provides SQLite persistence, schema migrations, domain services,
//! task state availability engine, and backup/export primitives.

pub fn core_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn core_version_is_non_empty() {
        assert!(!core_version().is_empty());
    }
}
