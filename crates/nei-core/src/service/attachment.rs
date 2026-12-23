use std::fs;
use std::path::{Component, Path, PathBuf};

use rusqlite::params;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{Actor, AttachmentRecord};
use crate::service::audit::{record_change_set, ChangeEntry};
use crate::service::entity::fetch_entity_conn;

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('.');
    if trimmed.is_empty() {
        "attachment.bin".to_string()
    } else {
        trimmed.to_string()
    }
}

fn guess_mime(path: &Path) -> String {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("pdf") => "application/pdf",
        Some("md") | Some("markdown") => "text/markdown",
        Some("txt") => "text/plain",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    }
    .to_string()
}

pub fn add_attachment(
    vault: &Vault,
    entity_id: &str,
    source_path: &Path,
    actor: &Actor,
) -> DomainResult<AttachmentRecord> {
    if !source_path.is_file() {
        return Err(DomainError::NotFound(format!(
            "attachment source file not found: {}",
            source_path.display()
        )));
    }
    let bytes = fs::read(source_path)?;
    let original_name = source_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("attachment.bin")
        .to_string();
    let mime = guess_mime(source_path);
    add_attachment_bytes(vault, entity_id, &original_name, &mime, &bytes, actor)
}

pub fn add_attachment_bytes(
    vault: &Vault,
    entity_id: &str,
    original_name: &str,
    mime: &str,
    bytes: &[u8],
    actor: &Actor,
) -> DomainResult<AttachmentRecord> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;
    fetch_entity_conn(&tx, entity_id)?;

    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let sha256 = format!("{:x}", hasher.finalize());

    let id = Uuid::new_v4().to_string();
    let safe_name = sanitize_filename(original_name);
    let relative_path = format!("{id}_{safe_name}");

    let attachments_dir = fs::canonicalize(vault.attachments_dir())?;
    let dest_path = attachments_dir.join(&relative_path);
    if !dest_path.starts_with(&attachments_dir) {
        return Err(DomainError::Forbidden(
            "attachment destination escaped attachments directory".to_string(),
        ));
    }

    fs::write(&dest_path, bytes)?;

    let record = AttachmentRecord {
        id: id.clone(),
        entity_id: entity_id.to_string(),
        relative_path: relative_path.clone(),
        original_name: original_name.to_string(),
        mime: mime.to_string(),
        size: bytes.len() as i64,
        sha256: sha256.clone(),
    };

    tx.execute(
        "INSERT INTO attachments (id, entity_id, relative_path, original_name, mime, size, sha256)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            record.id,
            record.entity_id,
            record.relative_path,
            record.original_name,
            record.mime,
            record.size,
            record.sha256,
        ],
    )?;

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Added attachment '{}'", record.original_name),
        &[ChangeEntry {
            entity_or_relation_id: record.id.clone(),
            operation: "attachment.add".to_string(),
            before_json: None,
            after_json: Some(serde_json::to_value(&record)?),
        }],
    )?;

    tx.commit()?;
    Ok(record)
}

pub fn list_attachments(vault: &Vault, entity_id: &str) -> DomainResult<Vec<AttachmentRecord>> {
    let conn = vault.connect()?;
    fetch_entity_conn(&conn, entity_id)?;

    let mut stmt = conn.prepare(
        "SELECT id, entity_id, relative_path, original_name, mime, size, sha256
         FROM attachments WHERE entity_id = ?1 ORDER BY original_name ASC, id ASC",
    )?;
    let rows = stmt.query_map([entity_id], |row| {
        Ok(AttachmentRecord {
            id: row.get(0)?,
            entity_id: row.get(1)?,
            relative_path: row.get(2)?,
            original_name: row.get(3)?,
            mime: row.get(4)?,
            size: row.get(5)?,
            sha256: row.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn resolve_attachment_path(vault: &Vault, relative_path: &str) -> DomainResult<PathBuf> {
    if relative_path.is_empty() || relative_path.contains('\\') {
        return Err(DomainError::Forbidden(
            "invalid attachment relative path".to_string(),
        ));
    }
    let rel = Path::new(relative_path);
    for comp in rel.components() {
        match comp {
            Component::Normal(_) => {}
            _ => {
                return Err(DomainError::Forbidden(
                    "path traversal is forbidden for attachments".to_string(),
                ));
            }
        }
    }

    let base = fs::canonicalize(vault.attachments_dir())?;
    let candidate = base.join(rel);
    if !candidate.exists() {
        return Err(DomainError::NotFound(format!(
            "attachment file '{}' not found",
            relative_path
        )));
    }
    let canonical = fs::canonicalize(&candidate)?;
    if !canonical.starts_with(&base) {
        return Err(DomainError::Forbidden(
            "attachment path escapes vault attachments directory".to_string(),
        ));
    }
    Ok(canonical)
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 63) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 63) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub fn read_attachment_data_url(
    vault: &Vault,
    relative_path: &str,
    mime: &str,
) -> DomainResult<String> {
    let path = resolve_attachment_path(vault, relative_path)?;
    let bytes = fs::read(path)?;
    let safe_mime = if mime.trim().is_empty() {
        guess_mime(Path::new(relative_path))
    } else {
        mime.trim().to_string()
    };
    let encoded = encode_base64(&bytes);
    Ok(format!("data:{safe_mime};base64,{encoded}"))
}

pub fn list_attachment_files(vault: &Vault) -> DomainResult<Vec<String>> {
    let dir = vault.attachments_dir();
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut names = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_file() {
            if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                if !name.starts_with('.') && !name.contains(".tmp.") {
                    names.push(name.to_string());
                }
            }
        }
    }
    names.sort();
    Ok(names)
}

pub fn read_attachment_raw_bytes(vault: &Vault, relative_path: &str) -> DomainResult<Vec<u8>> {
    let path = resolve_attachment_path(vault, relative_path)?;
    Ok(fs::read(path)?)
}

pub fn write_attachment_raw_bytes(
    vault: &Vault,
    relative_path: &str,
    bytes: &[u8],
) -> DomainResult<()> {
    if relative_path.is_empty() || relative_path.contains('\\') || relative_path.contains('/') {
        return Err(DomainError::Forbidden(
            "invalid attachment relative path".to_string(),
        ));
    }
    let rel = Path::new(relative_path);
    let mut count = 0usize;
    for comp in rel.components() {
        match comp {
            Component::Normal(_) => count += 1,
            _ => {
                return Err(DomainError::Forbidden(
                    "path traversal is forbidden for attachments".to_string(),
                ));
            }
        }
    }
    if count != 1 {
        return Err(DomainError::Forbidden(
            "attachment must be a single filename".to_string(),
        ));
    }

    let base_dir = vault.attachments_dir();
    fs::create_dir_all(&base_dir)?;
    let base = fs::canonicalize(&base_dir)?;
    let dest = base.join(rel);
    if !dest.starts_with(&base) {
        return Err(DomainError::Forbidden(
            "attachment destination escapes attachments directory".to_string(),
        ));
    }
    fs::write(dest, bytes)?;
    Ok(())
}
