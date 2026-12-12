use std::collections::HashSet;

use rusqlite::{params, OptionalExtension};
use serde_json::json;

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{now_utc_rfc3339, BacklinkItem, DocumentRecord, Entity, Actor};
use crate::service::audit::{record_change_set, ChangeEntry};
use crate::service::entity::{fetch_entity_conn, row_to_entity, sync_fts_entity};

pub fn get_document(vault: &Vault, entity_id: &str) -> DomainResult<DocumentRecord> {
    let conn = vault.connect()?;
    fetch_entity_conn(&conn, entity_id)?;

    let existing = conn
        .query_row(
            "SELECT entity_id, markdown, revision FROM documents WHERE entity_id = ?1",
            [entity_id],
            |row| {
                Ok(DocumentRecord {
                    entity_id: row.get(0)?,
                    markdown: row.get(1)?,
                    revision: row.get(2)?,
                })
            },
        )
        .optional()?;

    Ok(existing.unwrap_or_else(|| DocumentRecord {
        entity_id: entity_id.to_string(),
        markdown: String::new(),
        revision: 0,
    }))
}

pub fn save_document(
    vault: &Vault,
    entity_id: &str,
    markdown: String,
    expected_revision: i64,
    actor: &Actor,
) -> DomainResult<DocumentRecord> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let entity = fetch_entity_conn(&tx, entity_id)?.entity;
    let current = tx
        .query_row(
            "SELECT entity_id, markdown, revision FROM documents WHERE entity_id = ?1",
            [entity_id],
            |row| {
                Ok(DocumentRecord {
                    entity_id: row.get(0)?,
                    markdown: row.get(1)?,
                    revision: row.get(2)?,
                })
            },
        )
        .optional()?;

    let current_rev = current.as_ref().map(|d| d.revision).unwrap_or(0);
    if current_rev != expected_revision {
        return Err(DomainError::Conflict(format!(
            "document revision mismatch for '{entity_id}': expected {expected_revision}, actual {current_rev}"
        )));
    }

    let next_rev = current_rev + 1;
    tx.execute(
        "INSERT INTO documents (entity_id, markdown, revision) VALUES (?1, ?2, ?3)
         ON CONFLICT(entity_id) DO UPDATE SET
            markdown = excluded.markdown,
            revision = excluded.revision",
        params![entity_id, markdown, next_rev],
    )?;

    let now = now_utc_rfc3339();
    tx.execute(
        "UPDATE entities SET updated_at = ?1 WHERE id = ?2",
        params![now, entity_id],
    )?;

    sync_fts_entity(&tx, entity_id)?;

    let saved = DocumentRecord {
        entity_id: entity_id.to_string(),
        markdown,
        revision: next_rev,
    };

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Saved document for '{}'", entity.title),
        &[ChangeEntry {
            entity_or_relation_id: entity_id.to_string(),
            operation: "document.save".to_string(),
            before_json: Some(
                current
                    .map(|c| serde_json::to_value(c))
                    .transpose()?
                    .unwrap_or_else(|| json!({ "entity_id": entity_id, "markdown": "", "revision": 0 })),
            ),
            after_json: Some(serde_json::to_value(&saved)?),
        }],
    )?;

    tx.commit()?;
    Ok(saved)
}

pub fn list_backlinks(vault: &Vault, entity_id: &str) -> DomainResult<Vec<BacklinkItem>> {
    let conn = vault.connect()?;
    let target = fetch_entity_conn(&conn, entity_id)?.entity;

    let mut out = Vec::new();
    let mut seen_pairs: HashSet<(String, String)> = HashSet::new();

    // 1. Incoming relations
    let mut rel_stmt = conn.prepare(
        "SELECT e.id, e.type, e.title, e.description, e.status, e.priority, e.properties_json,
                e.created_at, e.updated_at, e.archived_at, e.revision, r.type
         FROM relations r
         INNER JOIN entities e ON e.id = r.source_id
         WHERE r.target_id = ?1 AND e.archived_at IS NULL
         ORDER BY e.title ASC, e.id ASC",
    )?;
    let rel_rows = rel_stmt.query_map([entity_id], |row| {
        let ent = row_to_entity(row)?;
        let rel_type: String = row.get(11)?;
        Ok((ent, rel_type))
    })?;
    for item in rel_rows {
        let (ent, rel_type) = item?;
        if seen_pairs.insert((ent.id.clone(), format!("relation:{rel_type}"))) {
            out.push(BacklinkItem {
                entity: ent,
                via: format!("relation:{rel_type}"),
            });
        }
    }

    // 2. Wikilink mentions [[Title]] in other documents
    let needle_lower = format!("[[{}]]", target.title.to_lowercase());
    let needle_alias_prefix = format!("[[{}|", target.title.to_lowercase());
    let mut doc_stmt = conn.prepare(
        "SELECT e.id, e.type, e.title, e.description, e.status, e.priority, e.properties_json,
                e.created_at, e.updated_at, e.archived_at, e.revision, d.markdown
         FROM documents d
         INNER JOIN entities e ON e.id = d.entity_id
         WHERE e.id != ?1 AND e.archived_at IS NULL
         ORDER BY e.title ASC, e.id ASC",
    )?;
    let doc_rows = doc_stmt.query_map([entity_id], |row| {
        let ent = row_to_entity(row)?;
        let md: String = row.get(11)?;
        Ok((ent, md))
    })?;

    for item in doc_rows {
        let (ent, md): (Entity, String) = item?;
        let md_lower = md.to_lowercase();
        if md_lower.contains(&needle_lower) || md_lower.contains(&needle_alias_prefix) {
            if seen_pairs.insert((ent.id.clone(), "wikilink".to_string())) {
                out.push(BacklinkItem {
                    entity: ent,
                    via: "wikilink".to_string(),
                });
            }
        }
    }

    Ok(out)
}
