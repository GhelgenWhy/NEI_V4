use std::fs;
use std::path::Path;
use std::time::Duration;

use rusqlite::backup::Backup;
use rusqlite::{Connection, TransactionBehavior};
use serde_json::{json, Value};

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{
    now_utc_rfc3339, Entity, EntityType, JsonSnapshot, Relation, RelationType, TaskDetails,
};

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
