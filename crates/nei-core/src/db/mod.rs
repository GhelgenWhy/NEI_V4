pub mod migrations;

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::Connection;

use crate::error::{DomainError, DomainResult};
use crate::model::VaultInfo;

#[derive(Debug, Clone)]
pub struct Vault {
    root_dir: PathBuf,
    db_path: PathBuf,
    attachments_dir: PathBuf,
}

impl Vault {
    pub fn open_or_create<P: AsRef<Path>>(root: P) -> DomainResult<Self> {
        let root_dir = root.as_ref().to_path_buf();
        if root_dir.as_os_str().is_empty() {
            return Err(DomainError::Validation(
                "vault path must not be empty".to_string(),
            ));
        }

        fs::create_dir_all(&root_dir)?;
        let attachments_dir = root_dir.join("attachments");
        fs::create_dir_all(&attachments_dir)?;

        let db_path = root_dir.join("nei.db");
        let vault = Self {
            root_dir,
            db_path,
            attachments_dir,
        };

        let mut conn = vault.connect()?;
        migrations::apply_migrations(&mut conn)?;
        Ok(vault)
    }

    pub fn open_existing<P: AsRef<Path>>(root: P) -> DomainResult<Self> {
        let root_dir = root.as_ref().to_path_buf();
        let db_path = root_dir.join("nei.db");
        if !db_path.exists() {
            return Err(DomainError::NotFound(format!(
                "vault database not found at {}",
                db_path.display()
            )));
        }

        let attachments_dir = root_dir.join("attachments");
        fs::create_dir_all(&attachments_dir)?;

        let vault = Self {
            root_dir,
            db_path,
            attachments_dir,
        };

        let mut conn = vault.connect()?;
        migrations::apply_migrations(&mut conn)?;
        Ok(vault)
    }

    pub fn connect(&self) -> DomainResult<Connection> {
        let conn = Connection::open(&self.db_path)?;
        conn.busy_timeout(Duration::from_millis(5000))?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        Ok(conn)
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    pub fn attachments_dir(&self) -> &Path {
        &self.attachments_dir
    }

    pub fn schema_version(&self) -> DomainResult<i64> {
        let conn = self.connect()?;
        let version: i64 = conn.query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |row| row.get(0),
        )?;
        Ok(version)
    }

    pub fn db_revision(&self) -> DomainResult<i64> {
        let conn = self.connect()?;
        let rev: i64 = conn.query_row(
            "SELECT COALESCE(MAX(rowid), 0) FROM change_sets",
            [],
            |row| row.get(0),
        )?;
        Ok(rev)
    }

    pub fn info(&self) -> DomainResult<VaultInfo> {
        let conn = self.connect()?;
        let schema_version: i64 = conn.query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |row| row.get(0),
        )?;
        let db_revision: i64 = conn.query_row(
            "SELECT COALESCE(MAX(rowid), 0) FROM change_sets",
            [],
            |row| row.get(0),
        )?;
        Ok(VaultInfo {
            path: self.root_dir.to_string_lossy().to_string(),
            db_path: self.db_path.to_string_lossy().to_string(),
            schema_version,
            db_revision,
        })
    }
}
