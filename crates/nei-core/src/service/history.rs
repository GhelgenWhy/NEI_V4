use rusqlite::{params, OptionalExtension};
use serde_json::Value;

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{
    now_utc_rfc3339, Actor, ChangeLogEntry, ChangeSetRecord, EntityWithDetails, Relation,
};
use crate::service::audit::{record_change_set, ChangeEntry};
use crate::service::entity::sync_fts_entity;

pub fn list_history(
    vault: &Vault,
    entity_id: Option<&str>,
    limit: Option<u32>,
) -> DomainResult<Vec<ChangeSetRecord>> {
    let conn = vault.connect()?;
    let limit_i64 = limit.unwrap_or(50).clamp(1, 200) as i64;

    let mut sets = if let Some(eid) = entity_id {
        let mut stmt = conn.prepare(
            "SELECT DISTINCT cs.id, cs.actor_type, cs.actor_id, cs.source_ref, cs.timestamp, cs.summary, cs.rowid
             FROM change_sets cs
             INNER JOIN change_log cl ON cl.change_set_id = cs.id
             WHERE cl.entity_or_relation_id = ?1
             ORDER BY cs.rowid DESC
             LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![eid, limit_i64], |r| {
            Ok((
                ChangeSetRecord {
                    id: r.get(0)?,
                    actor_type: r.get(1)?,
                    actor_id: r.get(2)?,
                    source_ref: r.get(3)?,
                    timestamp: r.get(4)?,
                    summary: r.get(5)?,
                    entries: Vec::new(),
                },
                r.get::<_, i64>(6)?,
            ))
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    } else {
        let mut stmt = conn.prepare(
            "SELECT id, actor_type, actor_id, source_ref, timestamp, summary, rowid
             FROM change_sets
             ORDER BY rowid DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map([limit_i64], |r| {
            Ok((
                ChangeSetRecord {
                    id: r.get(0)?,
                    actor_type: r.get(1)?,
                    actor_id: r.get(2)?,
                    source_ref: r.get(3)?,
                    timestamp: r.get(4)?,
                    summary: r.get(5)?,
                    entries: Vec::new(),
                },
                r.get::<_, i64>(6)?,
            ))
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let mut log_stmt = conn.prepare(
        "SELECT id, change_set_id, entity_or_relation_id, operation, before_json, after_json
         FROM change_log WHERE change_set_id = ?1 ORDER BY rowid ASC",
    )?;

    for (cs, _) in &mut sets {
        let entries = log_stmt
            .query_map([&cs.id], |r| {
                let before_str: Option<String> = r.get(4)?;
                let after_str: Option<String> = r.get(5)?;
                Ok(ChangeLogEntry {
                    id: r.get(0)?,
                    change_set_id: r.get(1)?,
                    entity_or_relation_id: r.get(2)?,
                    operation: r.get(3)?,
                    before_json: before_str.and_then(|s| serde_json::from_str(&s).ok()),
                    after_json: after_str.and_then(|s| serde_json::from_str(&s).ok()),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        cs.entries = entries;
    }

    Ok(sets.into_iter().map(|(cs, _)| cs).collect())
}

pub fn undo_change_set(
    vault: &Vault,
    change_set_id: &str,
    actor: &Actor,
) -> DomainResult<ChangeSetRecord> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let (target_rowid, target_summary): (i64, String) = tx
        .query_row(
            "SELECT rowid, summary FROM change_sets WHERE id = ?1",
            [change_set_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| DomainError::NotFound(format!("change set '{change_set_id}' not found")))?;

    let undo_ref = format!("undo:{change_set_id}");
    let already_undone: bool = tx
        .query_row(
            "SELECT 1 FROM change_sets WHERE source_ref = ?1 LIMIT 1",
            [&undo_ref],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false);
    if already_undone {
        return Err(DomainError::Conflict(format!(
            "change set '{change_set_id}' has already been undone"
        )));
    }

    let entries: Vec<ChangeLogEntry> = {
        let mut stmt = tx.prepare(
            "SELECT id, change_set_id, entity_or_relation_id, operation, before_json, after_json
             FROM change_log WHERE change_set_id = ?1 ORDER BY rowid DESC",
        )?;
        let rows = stmt.query_map([change_set_id], |r| {
            let before_str: Option<String> = r.get(4)?;
            let after_str: Option<String> = r.get(5)?;
            Ok(ChangeLogEntry {
                id: r.get(0)?,
                change_set_id: r.get(1)?,
                entity_or_relation_id: r.get(2)?,
                operation: r.get(3)?,
                before_json: before_str.and_then(|s| serde_json::from_str(&s).ok()),
                after_json: after_str.and_then(|s| serde_json::from_str(&s).ok()),
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    if entries.is_empty() {
        return Err(DomainError::Validation(
            "change set has no undoable entries".to_string(),
        ));
    }

    // Refuse undo if any touched entity/relation has a newer change set!
    for entry in &entries {
        let has_newer: bool = tx
            .query_row(
                "SELECT 1
                 FROM change_log cl
                 INNER JOIN change_sets cs ON cs.id = cl.change_set_id
                 WHERE cl.entity_or_relation_id = ?1
                   AND cs.rowid > ?2
                 LIMIT 1",
                params![entry.entity_or_relation_id, target_rowid],
                |_| Ok(true),
            )
            .optional()?
            .unwrap_or(false);
        if has_newer {
            return Err(DomainError::Conflict(format!(
                "cannot undo '{change_set_id}': newer edits exist for '{}'",
                entry.entity_or_relation_id
            )));
        }
    }

    let now = now_utc_rfc3339();
    let mut undo_log_entries = Vec::new();

    for entry in &entries {
        match entry.operation.as_str() {
            "entity.update" | "entity.archive" | "entity.unarchive" | "task.transition" => {
                let before_val = entry.before_json.as_ref().ok_or_else(|| {
                    DomainError::Validation("missing before_json for entity undo".to_string())
                })?;
                let before_ent: EntityWithDetails = serde_json::from_value(before_val.clone())?;

                let current_rev: i64 = tx.query_row(
                    "SELECT revision FROM entities WHERE id = ?1",
                    [&before_ent.entity.id],
                    |r| r.get(0),
                )?;
                let next_rev = current_rev + 1;

                tx.execute(
                    "UPDATE entities
                     SET type = ?1, title = ?2, description = ?3, status = ?4, priority = ?5,
                         properties_json = ?6, archived_at = ?7, updated_at = ?8, revision = ?9
                     WHERE id = ?10",
                    params![
                        before_ent.entity.entity_type.as_str(),
                        before_ent.entity.title,
                        before_ent.entity.description,
                        before_ent.entity.status,
                        before_ent.entity.priority,
                        serde_json::to_string(&before_ent.entity.properties_json)?,
                        before_ent.entity.archived_at,
                        now,
                        next_rev,
                        before_ent.entity.id,
                    ],
                )?;

                if let Some(ref td) = before_ent.task_details {
                    tx.execute(
                        "INSERT INTO task_details (entity_id, due_date, due_at, scheduled_at,
                                                   estimate_min, waiting_reason, waiting_until, completed_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                         ON CONFLICT(entity_id) DO UPDATE SET
                            due_date = excluded.due_date,
                            due_at = excluded.due_at,
                            scheduled_at = excluded.scheduled_at,
                            estimate_min = excluded.estimate_min,
                            waiting_reason = excluded.waiting_reason,
                            waiting_until = excluded.waiting_until,
                            completed_at = excluded.completed_at",
                        params![
                            td.entity_id,
                            td.due_date,
                            td.due_at,
                            td.scheduled_at,
                            td.estimate_min,
                            td.waiting_reason,
                            td.waiting_until,
                            td.completed_at,
                        ],
                    )?;
                }

                sync_fts_entity(&tx, &before_ent.entity.id)?;
                undo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: before_ent.entity.id.clone(),
                    operation: "undo.entity".to_string(),
                    before_json: entry.after_json.clone(),
                    after_json: Some(before_val.clone()),
                });
            }
            "document.save" => {
                let before_val = entry.before_json.as_ref().ok_or_else(|| {
                    DomainError::Validation("missing before_json for document undo".to_string())
                })?;
                let entity_id = before_val
                    .get("entity_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| DomainError::Validation("missing entity_id".to_string()))?;
                let markdown = before_val
                    .get("markdown")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let current_rev: i64 = tx
                    .query_row(
                        "SELECT revision FROM documents WHERE entity_id = ?1",
                        [entity_id],
                        |r| r.get(0),
                    )
                    .optional()?
                    .unwrap_or(0);
                let next_rev = current_rev + 1;
                tx.execute(
                    "INSERT INTO documents (entity_id, markdown, revision) VALUES (?1, ?2, ?3)
                     ON CONFLICT(entity_id) DO UPDATE SET
                        markdown = excluded.markdown,
                        revision = excluded.revision",
                    params![entity_id, markdown, next_rev],
                )?;
                sync_fts_entity(&tx, entity_id)?;
                undo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: entity_id.to_string(),
                    operation: "undo.document".to_string(),
                    before_json: entry.after_json.clone(),
                    after_json: Some(before_val.clone()),
                });
            }
            "relation.create" => {
                tx.execute(
                    "DELETE FROM relations WHERE id = ?1",
                    [&entry.entity_or_relation_id],
                )?;
                undo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: entry.entity_or_relation_id.clone(),
                    operation: "undo.relation_delete".to_string(),
                    before_json: entry.after_json.clone(),
                    after_json: None,
                });
            }
            "relation.delete" => {
                let before_val = entry.before_json.as_ref().ok_or_else(|| {
                    DomainError::Validation("missing before_json for relation undo".to_string())
                })?;
                let rel: Relation = serde_json::from_value(before_val.clone())?;
                tx.execute(
                    "INSERT INTO relations (id, source_id, target_id, type, properties_json, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        rel.id,
                        rel.source_id,
                        rel.target_id,
                        rel.rel_type.as_str(),
                        serde_json::to_string(&rel.properties_json)?,
                        rel.created_at,
                    ],
                )?;
                undo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: rel.id.clone(),
                    operation: "undo.relation_restore".to_string(),
                    before_json: None,
                    after_json: Some(Value::from(before_val.clone())),
                });
            }
            other => {
                return Err(DomainError::Validation(format!(
                    "undo is not supported for operation '{other}'"
                )));
            }
        }
    }

    let new_cs_id = record_change_set(
        &tx,
        actor,
        Some(&undo_ref),
        &format!("Undo: {target_summary}"),
        &undo_log_entries,
    )?;

    tx.commit()?;

    let history = list_history(vault, None, Some(10))?;
    history
        .into_iter()
        .find(|cs| cs.id == new_cs_id)
        .ok_or_else(|| DomainError::Internal("failed to read created undo change set".to_string()))
}
