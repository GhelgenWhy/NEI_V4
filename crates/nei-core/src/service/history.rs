use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{
    now_utc_rfc3339, Actor, CanvasPosition, ChangeLogEntry, ChangeSetRecord, DocumentRecord,
    EntityWithDetails, Relation, RelationType,
};
use crate::service::audit::{record_change_set, ChangeEntry};
use crate::service::entity::{fetch_entity_conn, sync_fts_entity};

fn is_undoable_operation(op: &str) -> bool {
    matches!(
        op,
        "entity.create"
            | "entity.update"
            | "entity.archive"
            | "entity.unarchive"
            | "entity.deactivate"
            | "entity.activate"
            | "entity.trash"
            | "entity.restore"
            | "task.transition"
            | "document.save"
            | "relation.create"
            | "relation.delete"
            | "workspace.save_positions"
            | "redo.entity"
            | "redo.entity_create"
            | "redo.document"
            | "redo.relation_create"
            | "redo.relation_delete"
            | "redo.positions"
    )
}

fn load_change_set_entries(conn: &Connection, change_set_id: &str) -> DomainResult<Vec<ChangeLogEntry>> {
    let mut stmt = conn.prepare(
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
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

fn apply_entity_snapshot(
    conn: &Connection,
    before_ent: &EntityWithDetails,
    now: &str,
) -> DomainResult<()> {
    let current_rev: i64 = conn.query_row(
        "SELECT revision FROM entities WHERE id = ?1",
        [&before_ent.entity.id],
        |r| r.get(0),
    )?;
    let next_rev = current_rev + 1;

    conn.execute(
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
        conn.execute(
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

    sync_fts_entity(conn, &before_ent.entity.id)?;
    Ok(())
}

fn apply_document_snapshot(conn: &Connection, doc_val: &Value) -> DomainResult<String> {
    let entity_id = doc_val
        .get("entity_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| DomainError::Validation("missing entity_id".to_string()))?;
    let markdown = doc_val
        .get("markdown")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let current_rev: i64 = conn
        .query_row(
            "SELECT revision FROM documents WHERE entity_id = ?1",
            [entity_id],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0);
    let next_rev = current_rev + 1;
    conn.execute(
        "INSERT INTO documents (entity_id, markdown, revision) VALUES (?1, ?2, ?3)
         ON CONFLICT(entity_id) DO UPDATE SET
            markdown = excluded.markdown,
            revision = excluded.revision",
        params![entity_id, markdown, next_rev],
    )?;
    sync_fts_entity(conn, entity_id)?;
    Ok(entity_id.to_string())
}

fn apply_positions_snapshot(conn: &Connection, snapshot: &Value) -> DomainResult<String> {
    let workspace_id = snapshot
        .get("workspace_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| DomainError::Validation("missing workspace_id in position undo".to_string()))?;

    let target_ids: Vec<String> = snapshot
        .get("target_entity_ids")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    let positions: Vec<Option<CanvasPosition>> = snapshot
        .get("positions")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .ok_or_else(|| DomainError::Validation("missing positions in position snapshot".to_string()))?;

    for (idx, maybe_pos) in positions.iter().enumerate() {
        match maybe_pos {
            Some(pos) => {
                conn.execute(
                    "INSERT INTO canvas_positions (workspace_id, entity_id, x, y, width, height, pinned)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                     ON CONFLICT(workspace_id, entity_id) DO UPDATE SET
                        x = excluded.x,
                        y = excluded.y,
                        width = excluded.width,
                        height = excluded.height,
                        pinned = excluded.pinned",
                    params![
                        pos.workspace_id,
                        pos.entity_id,
                        pos.x,
                        pos.y,
                        pos.width,
                        pos.height,
                        if pos.pinned { 1 } else { 0 },
                    ],
                )?;
            }
            None => {
                if let Some(eid) = target_ids.get(idx) {
                    conn.execute(
                        "DELETE FROM canvas_positions WHERE workspace_id = ?1 AND entity_id = ?2",
                        params![workspace_id, eid],
                    )?;
                }
            }
        }
    }

    Ok(workspace_id.to_string())
}

fn capture_entity_bundle(conn: &Connection, entity_id: &str) -> DomainResult<Value> {
    let details = fetch_entity_conn(conn, entity_id)?;
    let doc: Option<DocumentRecord> = conn
        .query_row(
            "SELECT entity_id, markdown, revision FROM documents WHERE entity_id = ?1",
            [entity_id],
            |r| {
                Ok(DocumentRecord {
                    entity_id: r.get(0)?,
                    markdown: r.get(1)?,
                    revision: r.get(2)?,
                })
            },
        )
        .optional()?;

    let mut rel_stmt = conn.prepare(
        "SELECT id, source_id, target_id, type, properties_json, created_at
         FROM relations WHERE source_id = ?1 OR target_id = ?1",
    )?;
    let relations: Vec<Relation> = rel_stmt
        .query_map([entity_id], |r| {
            let rel_type_str: String = r.get(3)?;
            let props_str: String = r.get(4)?;
            Ok(Relation {
                id: r.get(0)?,
                source_id: r.get(1)?,
                target_id: r.get(2)?,
                rel_type: RelationType::parse(&rel_type_str).unwrap_or(RelationType::RelatesTo),
                properties_json: serde_json::from_str(&props_str).unwrap_or_else(|_| json!({})),
                created_at: r.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut pos_stmt = conn.prepare(
        "SELECT workspace_id, entity_id, x, y, width, height, pinned
         FROM canvas_positions WHERE entity_id = ?1",
    )?;
    let positions: Vec<CanvasPosition> = pos_stmt
        .query_map([entity_id], |r| {
            Ok(CanvasPosition {
                workspace_id: r.get(0)?,
                entity_id: r.get(1)?,
                x: r.get(2)?,
                y: r.get(3)?,
                width: r.get(4)?,
                height: r.get(5)?,
                pinned: r.get::<_, i64>(6)? != 0,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(json!({
        "entity": details,
        "document": doc,
        "relations": relations,
        "positions": positions,
    }))
}

fn restore_entity_bundle(conn: &Connection, bundle: &Value) -> DomainResult<String> {
    let details: EntityWithDetails = serde_json::from_value(
        bundle
            .get("entity")
            .cloned()
            .ok_or_else(|| DomainError::Validation("missing entity in create snapshot".to_string()))?,
    )?;
    let e = &details.entity;

    conn.execute(
        "INSERT INTO entities (id, type, title, description, status, priority, properties_json,
                               created_at, updated_at, archived_at, revision)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            e.id,
            e.entity_type.as_str(),
            e.title,
            e.description,
            e.status,
            e.priority,
            serde_json::to_string(&e.properties_json)?,
            e.created_at,
            e.updated_at,
            e.archived_at,
            e.revision,
        ],
    )?;

    if let Some(ref td) = details.task_details {
        conn.execute(
            "INSERT INTO task_details (entity_id, due_date, due_at, scheduled_at, estimate_min,
                                       waiting_reason, waiting_until, completed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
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

    if let Some(doc_val) = bundle.get("document").filter(|v| !v.is_null()) {
        let doc: DocumentRecord = serde_json::from_value(doc_val.clone())?;
        conn.execute(
            "INSERT INTO documents (entity_id, markdown, revision) VALUES (?1, ?2, ?3)",
            params![doc.entity_id, doc.markdown, doc.revision],
        )?;
    }

    if let Some(rels_val) = bundle.get("relations").and_then(|v| v.as_array()) {
        for r_val in rels_val {
            let rel: Relation = serde_json::from_value(r_val.clone())?;
            let both_exist: bool = conn
                .query_row(
                    "SELECT COUNT(*) = 2 FROM entities WHERE id IN (?1, ?2)",
                    params![rel.source_id, rel.target_id],
                    |r| r.get(0),
                )
                .unwrap_or(false);
            if both_exist {
                conn.execute(
                    "INSERT OR IGNORE INTO relations (id, source_id, target_id, type, properties_json, created_at)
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
            }
        }
    }

    if let Some(pos_val) = bundle.get("positions").and_then(|v| v.as_array()) {
        for p_val in pos_val {
            let pos: CanvasPosition = serde_json::from_value(p_val.clone())?;
            conn.execute(
                "INSERT OR IGNORE INTO canvas_positions (workspace_id, entity_id, x, y, width, height, pinned)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    pos.workspace_id,
                    pos.entity_id,
                    pos.x,
                    pos.y,
                    pos.width,
                    pos.height,
                    if pos.pinned { 1 } else { 0 },
                ],
            )?;
        }
    }

    sync_fts_entity(conn, &e.id)?;
    Ok(e.id.clone())
}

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
    let already_undone_and_not_redone: bool = tx
        .query_row(
            "SELECT 1 FROM change_sets u
             WHERE u.source_ref = ?1
               AND NOT EXISTS (
                   SELECT 1 FROM change_sets r WHERE r.source_ref = 'redo:' || u.id
               )
             LIMIT 1",
            [&undo_ref],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false);
    if already_undone_and_not_redone {
        return Err(DomainError::Conflict(format!(
            "change set '{change_set_id}' has already been undone"
        )));
    }

    let entries = load_change_set_entries(&tx, change_set_id)?;
    if entries.is_empty() {
        return Err(DomainError::Validation(
            "change set has no undoable entries".to_string(),
        ));
    }

    // Refuse undo only if a newer active (not undone) edit exists for touched IDs.
    for entry in &entries {
        let has_newer: bool = tx
            .query_row(
                "SELECT 1
                 FROM change_log cl
                 INNER JOIN change_sets cs ON cs.id = cl.change_set_id
                 WHERE cl.entity_or_relation_id = ?1
                   AND cs.rowid > ?2
                   AND COALESCE(cs.source_ref, '') NOT LIKE 'undo:%'
                   AND NOT EXISTS (
                       SELECT 1 FROM change_sets u
                       WHERE u.source_ref = 'undo:' || cs.id
                         AND NOT EXISTS (
                             SELECT 1 FROM change_sets r WHERE r.source_ref = 'redo:' || u.id
                         )
                   )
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
            "entity.update"
            | "entity.archive"
            | "entity.unarchive"
            | "entity.deactivate"
            | "entity.activate"
            | "entity.trash"
            | "entity.restore"
            | "task.transition"
            | "redo.entity" => {
                let before_val = entry.before_json.as_ref().ok_or_else(|| {
                    DomainError::Validation("missing before_json for entity undo".to_string())
                })?;
                let before_ent: EntityWithDetails = serde_json::from_value(before_val.clone())?;
                apply_entity_snapshot(&tx, &before_ent, &now)?;
                undo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: before_ent.entity.id.clone(),
                    operation: "undo.entity".to_string(),
                    before_json: entry.after_json.clone(),
                    after_json: Some(before_val.clone()),
                });
            }
            "entity.create" | "redo.entity_create" => {
                let bundle = capture_entity_bundle(&tx, &entry.entity_or_relation_id)?;
                tx.execute(
                    "DELETE FROM fts_entities WHERE entity_id = ?1",
                    [&entry.entity_or_relation_id],
                )?;
                tx.execute(
                    "DELETE FROM entities WHERE id = ?1",
                    [&entry.entity_or_relation_id],
                )?;
                undo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: entry.entity_or_relation_id.clone(),
                    operation: "undo.entity_create".to_string(),
                    before_json: Some(bundle),
                    after_json: None,
                });
            }
            "document.save" | "redo.document" => {
                let before_val = entry.before_json.as_ref().ok_or_else(|| {
                    DomainError::Validation("missing before_json for document undo".to_string())
                })?;
                let entity_id = apply_document_snapshot(&tx, before_val)?;
                undo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: entity_id,
                    operation: "undo.document".to_string(),
                    before_json: entry.after_json.clone(),
                    after_json: Some(before_val.clone()),
                });
            }
            "relation.create" | "redo.relation_create" => {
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
            "relation.delete" | "redo.relation_delete" => {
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
                    after_json: Some(before_val.clone()),
                });
            }
            "workspace.save_positions" | "redo.positions" => {
                let before_val = entry.before_json.as_ref().ok_or_else(|| {
                    DomainError::Validation("missing before_json for positions undo".to_string())
                })?;
                let ws_id = apply_positions_snapshot(&tx, before_val)?;
                undo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: ws_id,
                    operation: "undo.positions".to_string(),
                    before_json: entry.after_json.clone(),
                    after_json: Some(before_val.clone()),
                });
            }
            other => {
                return Err(DomainError::Validation(format!(
                    "undo is not supported for operation '{other}'"
                )));
            }
        }
    }

    let clean_summary = target_summary.strip_prefix("Redo: ").unwrap_or(&target_summary);
    let new_cs_id = record_change_set(
        &tx,
        actor,
        Some(&undo_ref),
        &format!("Undo: {clean_summary}"),
        &undo_log_entries,
    )?;

    tx.commit()?;

    let history = list_history(vault, None, Some(10))?;
    history
        .into_iter()
        .find(|cs| cs.id == new_cs_id)
        .ok_or_else(|| DomainError::Internal("failed to read created undo change set".to_string()))
}

pub fn redo_change_set(
    vault: &Vault,
    undo_change_set_id: &str,
    actor: &Actor,
) -> DomainResult<ChangeSetRecord> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let (target_rowid, source_ref, target_summary): (i64, Option<String>, String) = tx
        .query_row(
            "SELECT rowid, source_ref, summary FROM change_sets WHERE id = ?1",
            [undo_change_set_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
        .ok_or_else(|| DomainError::NotFound(format!("undo change set '{undo_change_set_id}' not found")))?;

    if !source_ref.as_deref().unwrap_or("").starts_with("undo:") {
        return Err(DomainError::Validation(format!(
            "change set '{undo_change_set_id}' is not an undo entry"
        )));
    }

    let redo_ref = format!("redo:{undo_change_set_id}");
    let already_redone: bool = tx
        .query_row(
            "SELECT 1 FROM change_sets WHERE source_ref = ?1 LIMIT 1",
            [&redo_ref],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false);
    if already_redone {
        return Err(DomainError::Conflict(format!(
            "undo change set '{undo_change_set_id}' has already been redone"
        )));
    }

    let entries = load_change_set_entries(&tx, undo_change_set_id)?;
    if entries.is_empty() {
        return Err(DomainError::Validation(
            "undo change set has no redoable entries".to_string(),
        ));
    }

    // Block out-of-order redo if any newer active edit or newer un-redone undo touched this ID.
    for entry in &entries {
        let has_conflict: bool = tx
            .query_row(
                "SELECT 1
                 FROM change_log cl
                 INNER JOIN change_sets cs ON cs.id = cl.change_set_id
                 WHERE cl.entity_or_relation_id = ?1
                   AND cs.rowid > ?2
                   AND COALESCE(cs.source_ref, '') NOT LIKE 'redo:%'
                   AND (
                       COALESCE(cs.source_ref, '') NOT LIKE 'undo:%'
                       OR NOT EXISTS (
                           SELECT 1 FROM change_sets r WHERE r.source_ref = 'redo:' || cs.id
                       )
                   )
                 LIMIT 1",
                params![entry.entity_or_relation_id, target_rowid],
                |_| Ok(true),
            )
            .optional()?
            .unwrap_or(false);
        if has_conflict {
            return Err(DomainError::Conflict(format!(
                "cannot redo '{undo_change_set_id}': newer changes exist for '{}'",
                entry.entity_or_relation_id
            )));
        }
    }

    let now = now_utc_rfc3339();
    let mut redo_log_entries = Vec::new();

    for entry in &entries {
        match entry.operation.as_str() {
            "undo.entity" => {
                let target_val = entry.before_json.as_ref().ok_or_else(|| {
                    DomainError::Validation("missing before_json for entity redo".to_string())
                })?;
                let target_ent: EntityWithDetails = serde_json::from_value(target_val.clone())?;
                apply_entity_snapshot(&tx, &target_ent, &now)?;
                redo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: target_ent.entity.id.clone(),
                    operation: "redo.entity".to_string(),
                    before_json: entry.after_json.clone(),
                    after_json: Some(target_val.clone()),
                });
            }
            "undo.entity_create" => {
                let bundle = entry.before_json.as_ref().ok_or_else(|| {
                    DomainError::Validation("missing entity bundle for create redo".to_string())
                })?;
                let entity_id = restore_entity_bundle(&tx, bundle)?;
                let restored = fetch_entity_conn(&tx, &entity_id)?;
                redo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: entity_id,
                    operation: "redo.entity_create".to_string(),
                    before_json: None,
                    after_json: Some(serde_json::to_value(&restored)?),
                });
            }
            "undo.document" => {
                let target_val = entry.before_json.as_ref().ok_or_else(|| {
                    DomainError::Validation("missing before_json for document redo".to_string())
                })?;
                let entity_id = apply_document_snapshot(&tx, target_val)?;
                redo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: entity_id,
                    operation: "redo.document".to_string(),
                    before_json: entry.after_json.clone(),
                    after_json: Some(target_val.clone()),
                });
            }
            "undo.relation_delete" => {
                let rel_val = entry.before_json.as_ref().ok_or_else(|| {
                    DomainError::Validation("missing before_json for relation create redo".to_string())
                })?;
                let rel: Relation = serde_json::from_value(rel_val.clone())?;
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
                redo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: rel.id.clone(),
                    operation: "redo.relation_create".to_string(),
                    before_json: None,
                    after_json: Some(rel_val.clone()),
                });
            }
            "undo.relation_restore" => {
                tx.execute(
                    "DELETE FROM relations WHERE id = ?1",
                    [&entry.entity_or_relation_id],
                )?;
                redo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: entry.entity_or_relation_id.clone(),
                    operation: "redo.relation_delete".to_string(),
                    before_json: entry.after_json.clone(),
                    after_json: None,
                });
            }
            "undo.positions" => {
                let target_val = entry.before_json.as_ref().ok_or_else(|| {
                    DomainError::Validation("missing before_json for positions redo".to_string())
                })?;
                let ws_id = apply_positions_snapshot(&tx, target_val)?;
                redo_log_entries.push(ChangeEntry {
                    entity_or_relation_id: ws_id,
                    operation: "redo.positions".to_string(),
                    before_json: entry.after_json.clone(),
                    after_json: Some(target_val.clone()),
                });
            }
            other => {
                return Err(DomainError::Validation(format!(
                    "redo is not supported for operation '{other}'"
                )));
            }
        }
    }

    let clean_summary = target_summary.strip_prefix("Undo: ").unwrap_or(&target_summary);
    let new_cs_id = record_change_set(
        &tx,
        actor,
        Some(&redo_ref),
        &format!("Redo: {clean_summary}"),
        &redo_log_entries,
    )?;

    tx.commit()?;

    let history = list_history(vault, None, Some(10))?;
    history
        .into_iter()
        .find(|cs| cs.id == new_cs_id)
        .ok_or_else(|| DomainError::Internal("failed to read created redo change set".to_string()))
}

pub fn undo_latest(vault: &Vault, actor: &Actor) -> DomainResult<ChangeSetRecord> {
    let candidates: Vec<String> = {
        let conn = vault.connect()?;
        let mut stmt = conn.prepare(
            "SELECT cs.id
             FROM change_sets cs
             WHERE COALESCE(cs.source_ref, '') NOT LIKE 'undo:%'
               AND NOT EXISTS (
                   SELECT 1 FROM change_sets u
                   WHERE u.source_ref = 'undo:' || cs.id
                     AND NOT EXISTS (
                         SELECT 1 FROM change_sets r WHERE r.source_ref = 'redo:' || u.id
                     )
               )
             ORDER BY cs.rowid DESC
             LIMIT 30",
        )?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    for cs_id in candidates {
        let entries = {
            let conn = vault.connect()?;
            load_change_set_entries(&conn, &cs_id)?
        };
        if entries.is_empty() || !entries.iter().all(|e| is_undoable_operation(&e.operation)) {
            continue;
        }
        return undo_change_set(vault, &cs_id, actor);
    }

    Err(DomainError::NotFound("nothing to undo".to_string()))
}

pub fn redo_latest(vault: &Vault, actor: &Actor) -> DomainResult<ChangeSetRecord> {
    let rows: Vec<(String, Option<String>)> = {
        let conn = vault.connect()?;
        let mut stmt = conn.prepare(
            "SELECT cs.id, cs.source_ref
             FROM change_sets cs
             ORDER BY cs.rowid DESC
             LIMIT 60",
        )?;
        let mapped = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)))?;
        mapped.collect::<Result<Vec<_>, _>>()?
    };

    let redone_targets: std::collections::HashSet<String> = rows
        .iter()
        .filter_map(|(_id, sref)| sref.as_deref().and_then(|s| s.strip_prefix("redo:")))
        .map(|s| s.to_string())
        .collect();

    for (cs_id, sref) in rows {
        let src = sref.as_deref().unwrap_or("");
        if src.starts_with("undo:") {
            if redone_targets.contains(&cs_id) {
                continue;
            }
            return redo_change_set(vault, &cs_id, actor);
        }
        if src.starts_with("redo:") {
            continue;
        }
        // Any newer non-undo / non-redo action invalidates the redo stack.
        break;
    }

    Err(DomainError::NotFound("nothing to redo".to_string()))
}
