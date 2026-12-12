use std::fs;
use std::path::Path;
use std::time::Duration;

use rusqlite::backup::Backup;
use rusqlite::{params, Connection, TransactionBehavior};
use serde_json::{json, Value};

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{
    now_utc_rfc3339, Entity, EntityType, JsonSnapshot, Relation, RelationType, TaskDetails,
    VaultInfo,
};
use crate::service::entity::sync_fts_entity;

pub fn export_json_snapshot(vault: &Vault) -> DomainResult<JsonSnapshot> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Deferred)?;

    let schema_version: i64 = tx.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )?;

    let entities = {
        let mut stmt = tx.prepare(
            "SELECT id, type, title, description, status, priority, properties_json,
                    created_at, updated_at, archived_at, revision
             FROM entities ORDER BY created_at ASC, id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let type_str: String = row.get(1)?;
            let props_str: String = row.get(6)?;
            Ok(Entity {
                id: row.get(0)?,
                entity_type: EntityType::parse(&type_str).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        1,
                        rusqlite::types::Type::Text,
                        Box::new(std::io::Error::new(
                            std::io::ErrorKind::InvalidData,
                            e.to_string(),
                        )),
                    )
                })?,
                title: row.get(2)?,
                description: row.get(3)?,
                status: row.get(4)?,
                priority: row.get(5)?,
                properties_json: serde_json::from_str(&props_str).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        6,
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })?,
                created_at: row.get(7)?,
                updated_at: row.get(8)?,
                archived_at: row.get(9)?,
                revision: row.get(10)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let task_details = {
        let mut stmt = tx.prepare(
            "SELECT entity_id, due_date, due_at, scheduled_at, estimate_min,
                    waiting_reason, waiting_until, completed_at
             FROM task_details ORDER BY entity_id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(TaskDetails {
                entity_id: row.get(0)?,
                due_date: row.get(1)?,
                due_at: row.get(2)?,
                scheduled_at: row.get(3)?,
                estimate_min: row.get(4)?,
                waiting_reason: row.get(5)?,
                waiting_until: row.get(6)?,
                completed_at: row.get(7)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let relations = {
        let mut stmt = tx.prepare(
            "SELECT id, source_id, target_id, type, properties_json, created_at
             FROM relations ORDER BY created_at ASC, id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let rel_str: String = row.get(3)?;
            let props_str: String = row.get(4)?;
            Ok(Relation {
                id: row.get(0)?,
                source_id: row.get(1)?,
                target_id: row.get(2)?,
                rel_type: RelationType::parse(&rel_str).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        3,
                        rusqlite::types::Type::Text,
                        Box::new(std::io::Error::new(
                            std::io::ErrorKind::InvalidData,
                            e.to_string(),
                        )),
                    )
                })?,
                properties_json: serde_json::from_str(&props_str).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        4,
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })?,
                created_at: row.get(5)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let documents = query_json_rows(
        &tx,
        "SELECT entity_id, markdown, revision FROM documents ORDER BY entity_id ASC",
        |r| {
            Ok(json!({
                "entity_id": r.get::<_, String>(0)?,
                "markdown": r.get::<_, String>(1)?,
                "revision": r.get::<_, i64>(2)?,
            }))
        },
    )?;

    let attachments = query_json_rows(
        &tx,
        "SELECT id, entity_id, relative_path, original_name, mime, size, sha256 FROM attachments ORDER BY id ASC",
        |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "entity_id": r.get::<_, String>(1)?,
                "relative_path": r.get::<_, String>(2)?,
                "original_name": r.get::<_, String>(3)?,
                "mime": r.get::<_, String>(4)?,
                "size": r.get::<_, i64>(5)?,
                "sha256": r.get::<_, String>(6)?,
            }))
        },
    )?;

    let workspaces = query_json_rows(
        &tx,
        "SELECT id, name, mode, root_entity_id, query_json, viewport_json FROM workspaces ORDER BY id ASC",
        |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "name": r.get::<_, String>(1)?,
                "mode": r.get::<_, String>(2)?,
                "root_entity_id": r.get::<_, Option<String>>(3)?,
                "query_json": serde_json::from_str::<Value>(&r.get::<_, String>(4)?).unwrap_or(json!({})),
                "viewport_json": serde_json::from_str::<Value>(&r.get::<_, String>(5)?).unwrap_or(json!({})),
            }))
        },
    )?;

    let canvas_positions = query_json_rows(
        &tx,
        "SELECT workspace_id, entity_id, x, y, width, height, pinned FROM canvas_positions ORDER BY workspace_id ASC, entity_id ASC",
        |r| {
            Ok(json!({
                "workspace_id": r.get::<_, String>(0)?,
                "entity_id": r.get::<_, String>(1)?,
                "x": r.get::<_, f64>(2)?,
                "y": r.get::<_, f64>(3)?,
                "width": r.get::<_, Option<f64>>(4)?,
                "height": r.get::<_, Option<f64>>(5)?,
                "pinned": r.get::<_, i64>(6)? != 0,
            }))
        },
    )?;

    let change_sets = query_json_rows(
        &tx,
        "SELECT id, actor_type, actor_id, source_ref, timestamp, summary FROM change_sets ORDER BY rowid ASC",
        |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "actor_type": r.get::<_, String>(1)?,
                "actor_id": r.get::<_, String>(2)?,
                "source_ref": r.get::<_, Option<String>>(3)?,
                "timestamp": r.get::<_, String>(4)?,
                "summary": r.get::<_, String>(5)?,
            }))
        },
    )?;

    let change_log = query_json_rows(
        &tx,
        "SELECT id, change_set_id, entity_or_relation_id, operation, before_json, after_json FROM change_log ORDER BY rowid ASC",
        |r| {
            let before = r
                .get::<_, Option<String>>(4)?
                .and_then(|s| serde_json::from_str::<Value>(&s).ok());
            let after = r
                .get::<_, Option<String>>(5)?
                .and_then(|s| serde_json::from_str::<Value>(&s).ok());
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "change_set_id": r.get::<_, String>(1)?,
                "entity_or_relation_id": r.get::<_, String>(2)?,
                "operation": r.get::<_, String>(3)?,
                "before_json": before,
                "after_json": after,
            }))
        },
    )?;

    let proposals = query_json_rows(
        &tx,
        "SELECT id, actor_id, source_ref, operations_json, status, created_at, applied_at FROM proposals ORDER BY created_at ASC, id ASC",
        |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "actor_id": r.get::<_, String>(1)?,
                "source_ref": r.get::<_, Option<String>>(2)?,
                "operations_json": serde_json::from_str::<Value>(&r.get::<_, String>(3)?).unwrap_or(json!([])),
                "status": r.get::<_, String>(4)?,
                "created_at": r.get::<_, String>(5)?,
                "applied_at": r.get::<_, Option<String>>(6)?,
            }))
        },
    )?;

    let settings = query_json_rows(
        &tx,
        "SELECT key, value_json FROM settings ORDER BY key ASC",
        |r| {
            Ok(json!({
                "key": r.get::<_, String>(0)?,
                "value_json": serde_json::from_str::<Value>(&r.get::<_, String>(1)?).unwrap_or(json!(null)),
            }))
        },
    )?;

    let habit_occurrences = query_json_rows(
        &tx,
        "SELECT id, habit_id, occurred_date, status, note, created_at FROM habit_occurrences ORDER BY rowid ASC",
        |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "habit_id": r.get::<_, String>(1)?,
                "occurred_date": r.get::<_, String>(2)?,
                "status": r.get::<_, String>(3)?,
                "note": r.get::<_, Option<String>>(4)?,
                "created_at": r.get::<_, String>(5)?,
            }))
        },
    )?;

    let metric_values = query_json_rows(
        &tx,
        "SELECT id, metric_id, value, recorded_at, source, note FROM metric_values ORDER BY rowid ASC",
        |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "metric_id": r.get::<_, String>(1)?,
                "value": r.get::<_, f64>(2)?,
                "recorded_at": r.get::<_, String>(3)?,
                "source": r.get::<_, String>(4)?,
                "note": r.get::<_, Option<String>>(5)?,
            }))
        },
    )?;

    tx.commit()?;

    Ok(JsonSnapshot {
        format_version: 1,
        exported_at: now_utc_rfc3339(),
        schema_version,
        entities,
        task_details,
        relations,
        documents,
        attachments,
        workspaces,
        canvas_positions,
        change_sets,
        change_log,
        proposals,
        settings,
        habit_occurrences,
        metric_values,
    })
}

fn query_json_rows<F>(conn: &Connection, sql: &str, mapper: F) -> DomainResult<Vec<Value>>
where
    F: FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<Value>,
{
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], mapper)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn backup_sqlite<P: AsRef<Path>>(vault: &Vault, dest_path: P) -> DomainResult<()> {
    let dest = dest_path.as_ref();
    if dest.as_os_str().is_empty() {
        return Err(DomainError::Validation(
            "backup destination path must not be empty".to_string(),
        ));
    }
    if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let src = vault.connect()?;
    let mut dst = Connection::open(dest)?;
    {
        let backup = Backup::new(&src, &mut dst)?;
        backup.run_to_completion(100, Duration::from_millis(10), None)?;
    }
    Ok(())
}

pub fn restore_json_snapshot<P: AsRef<Path>>(
    snapshot: &JsonSnapshot,
    target_dir: P,
) -> DomainResult<VaultInfo> {
    let target = target_dir.as_ref();
    if target.join("nei.db").exists() {
        return Err(DomainError::Conflict(format!(
            "target restore directory already contains nei.db: {}",
            target.display()
        )));
    }

    let vault = Vault::open_or_create(target)?;
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    for ent in &snapshot.entities {
        tx.execute(
            "INSERT INTO entities (id, type, title, description, status, priority, properties_json,
                                   created_at, updated_at, archived_at, revision)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                ent.id,
                ent.entity_type.as_str(),
                ent.title,
                ent.description,
                ent.status,
                ent.priority,
                serde_json::to_string(&ent.properties_json)?,
                ent.created_at,
                ent.updated_at,
                ent.archived_at,
                ent.revision,
            ],
        )?;
    }

    for td in &snapshot.task_details {
        tx.execute(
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

    for rel in &snapshot.relations {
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
    }

    for doc in &snapshot.documents {
        let eid = doc.get("entity_id").and_then(|v| v.as_str()).unwrap_or("");
        let md = doc.get("markdown").and_then(|v| v.as_str()).unwrap_or("");
        let rev = doc.get("revision").and_then(|v| v.as_i64()).unwrap_or(1);
        if !eid.is_empty() {
            tx.execute(
                "INSERT INTO documents (entity_id, markdown, revision) VALUES (?1, ?2, ?3)",
                params![eid, md, rev],
            )?;
        }
    }

    for ws in &snapshot.workspaces {
        let id = ws.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let name = ws.get("name").and_then(|v| v.as_str()).unwrap_or("Board");
        let mode = ws.get("mode").and_then(|v| v.as_str()).unwrap_or("global");
        let root_id = ws.get("root_entity_id").and_then(|v| v.as_str());
        let query_json = serde_json::to_string(ws.get("query_json").unwrap_or(&json!({})))?;
        let viewport_json =
            serde_json::to_string(ws.get("viewport_json").unwrap_or(&json!({})))?;
        if !id.is_empty() {
            tx.execute(
                "INSERT INTO workspaces (id, name, mode, root_entity_id, query_json, viewport_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![id, name, mode, root_id, query_json, viewport_json],
            )?;
        }
    }

    for pos in &snapshot.canvas_positions {
        let wid = pos.get("workspace_id").and_then(|v| v.as_str()).unwrap_or("");
        let eid = pos.get("entity_id").and_then(|v| v.as_str()).unwrap_or("");
        let x = pos.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let y = pos.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let width = pos.get("width").and_then(|v| v.as_f64());
        let height = pos.get("height").and_then(|v| v.as_f64());
        let pinned = if pos.get("pinned").and_then(|v| v.as_bool()).unwrap_or(false) {
            1
        } else {
            0
        };
        if !wid.is_empty() && !eid.is_empty() {
            tx.execute(
                "INSERT INTO canvas_positions (workspace_id, entity_id, x, y, width, height, pinned)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![wid, eid, x, y, width, height, pinned],
            )?;
        }
    }

    for st in &snapshot.settings {
        let key = st.get("key").and_then(|v| v.as_str()).unwrap_or("");
        let val = serde_json::to_string(st.get("value_json").unwrap_or(&json!(null)))?;
        if !key.is_empty() {
            tx.execute(
                "INSERT INTO settings (key, value_json) VALUES (?1, ?2)",
                params![key, val],
            )?;
        }
    }

    for ho in &snapshot.habit_occurrences {
        let id = ho.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let hid = ho.get("habit_id").and_then(|v| v.as_str()).unwrap_or("");
        let od = ho.get("occurred_date").and_then(|v| v.as_str()).unwrap_or("");
        let st = ho.get("status").and_then(|v| v.as_str()).unwrap_or("done");
        let note = ho.get("note").and_then(|v| v.as_str());
        let cat = ho.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
        if !id.is_empty() && !hid.is_empty() {
            tx.execute(
                "INSERT INTO habit_occurrences (id, habit_id, occurred_date, status, note, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![id, hid, od, st, note, cat],
            )?;
        }
    }

    for mv in &snapshot.metric_values {
        let id = mv.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let mid = mv.get("metric_id").and_then(|v| v.as_str()).unwrap_or("");
        let val = mv.get("value").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let rat = mv.get("recorded_at").and_then(|v| v.as_str()).unwrap_or("");
        let src = mv.get("source").and_then(|v| v.as_str()).unwrap_or("manual");
        let note = mv.get("note").and_then(|v| v.as_str());
        if !id.is_empty() && !mid.is_empty() {
            tx.execute(
                "INSERT INTO metric_values (id, metric_id, value, recorded_at, source, note)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![id, mid, val, rat, src, note],
            )?;
        }
    }

    for ent in &snapshot.entities {
        sync_fts_entity(&tx, &ent.id)?;
    }

    tx.commit()?;
    vault.info()
}
