use std::collections::{HashSet, VecDeque};

use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Row};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{
    now_utc_rfc3339, validate_date_only, validate_priority, validate_properties_object,
    validate_title, validate_utc_timestamp, Actor, CreateEntityInput, Entity, EntityFilter,
    EntityType, EntityWithDetails, TaskDetails, UpdateEntityInput,
};
use crate::service::audit::{record_change_set, ChangeEntry};

pub(crate) fn row_to_entity(row: &Row<'_>) -> rusqlite::Result<Entity> {
    let type_str: String = row.get(1)?;
    let props_str: String = row.get(6)?;
    let entity_type = EntityType::parse(&type_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(
            1,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                e.to_string(),
            )),
        )
    })?;
    let properties_json: Value = serde_json::from_str(&props_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(
            6,
            rusqlite::types::Type::Text,
            Box::new(e),
        )
    })?;

    Ok(Entity {
        id: row.get(0)?,
        entity_type,
        title: row.get(2)?,
        description: row.get(3)?,
        status: row.get(4)?,
        priority: row.get(5)?,
        properties_json,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
        archived_at: row.get(9)?,
        revision: row.get(10)?,
    })
}

fn row_to_task_details(row: &Row<'_>) -> rusqlite::Result<TaskDetails> {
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
}

pub(crate) fn fetch_entity_conn(conn: &Connection, id: &str) -> DomainResult<EntityWithDetails> {
    let entity: Entity = conn
        .query_row(
            "SELECT id, type, title, description, status, priority, properties_json,
                    created_at, updated_at, archived_at, revision
             FROM entities WHERE id = ?1",
            [id],
            row_to_entity,
        )
        .optional()?
        .ok_or_else(|| DomainError::NotFound(format!("entity '{id}' not found")))?;

    let task_details = if entity.entity_type == EntityType::Task {
        conn.query_row(
            "SELECT entity_id, due_date, due_at, scheduled_at, estimate_min,
                    waiting_reason, waiting_until, completed_at
             FROM task_details WHERE entity_id = ?1",
            [id],
            row_to_task_details,
        )
        .optional()?
    } else {
        None
    };

    Ok(EntityWithDetails {
        entity,
        task_details,
    })
}

pub(crate) fn sync_fts_entity(conn: &Connection, entity_id: &str) -> DomainResult<()> {
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT e.title, e.description
             FROM entities e WHERE e.id = ?1",
            [entity_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;

    conn.execute("DELETE FROM fts_entities WHERE entity_id = ?1", [entity_id])?;

    if let Some((title, description)) = row {
        let markdown: String = conn
            .query_row(
                "SELECT markdown FROM documents WHERE entity_id = ?1",
                [entity_id],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or_default();

        conn.execute(
            "INSERT INTO fts_entities (entity_id, title, description, markdown) VALUES (?1, ?2, ?3, ?4)",
            params![entity_id, title, description, markdown],
        )?;
    }

    Ok(())
}

pub fn create_entity(
    vault: &Vault,
    input: CreateEntityInput,
    actor: &Actor,
) -> DomainResult<EntityWithDetails> {
    let title = validate_title(&input.title)?;
    validate_priority(input.priority)?;

    let status = input
        .status
        .unwrap_or_else(|| input.entity_type.default_status().to_string());
    input.entity_type.validate_status(&status)?;

    let mut properties =
        validate_properties_object(input.properties_json.unwrap_or_else(|| json!({})))?;
    if let Value::Object(ref mut map) = properties {
        if !map.contains_key("created_by_type") {
            let author_type = if actor.actor_type == "user" {
                "user"
            } else {
                "agent"
            };
            map.insert("created_by_type".to_string(), json!(author_type));
            if author_type == "agent" && !map.contains_key("created_by_id") {
                map.insert("created_by_id".to_string(), json!(actor.actor_id));
            }
        }
    }
    let properties_str = serde_json::to_string(&properties)?;

    if input.entity_type != EntityType::Task && input.task_details.is_some() {
        return Err(DomainError::Validation(
            "task_details can only be provided for task entities".to_string(),
        ));
    }

    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let id = Uuid::new_v4().to_string();
    let now = now_utc_rfc3339();
    let description = input.description.unwrap_or_default();

    tx.execute(
        "INSERT INTO entities (id, type, title, description, status, priority, properties_json,
                               created_at, updated_at, archived_at, revision)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, 1)",
        params![
            id,
            input.entity_type.as_str(),
            title,
            description,
            status,
            input.priority,
            properties_str,
            now,
            now
        ],
    )?;

    if input.entity_type == EntityType::Task {
        let td = input.task_details.unwrap_or_default();
        let due_date = td.due_date.as_deref().map(validate_date_only).transpose()?;
        let due_at = td.due_at.as_deref().map(validate_utc_timestamp).transpose()?;
        let scheduled_at = td
            .scheduled_at
            .as_deref()
            .map(validate_utc_timestamp)
            .transpose()?;
        let waiting_until = td
            .waiting_until
            .as_deref()
            .map(validate_utc_timestamp)
            .transpose()?;

        if let Some(est) = td.estimate_min {
            if est < 0 {
                return Err(DomainError::Validation(
                    "estimate_min must be non-negative".to_string(),
                ));
            }
        }

        let completed_at = if status == "done" {
            Some(now.clone())
        } else {
            None
        };

        tx.execute(
            "INSERT INTO task_details (entity_id, due_date, due_at, scheduled_at, estimate_min,
                                       waiting_reason, waiting_until, completed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                id,
                due_date,
                due_at,
                scheduled_at,
                td.estimate_min,
                td.waiting_reason,
                waiting_until,
                completed_at
            ],
        )?;
    }

    if let Some(markdown) = input.markdown {
        tx.execute(
            "INSERT INTO documents (entity_id, markdown, revision) VALUES (?1, ?2, 1)",
            params![id, markdown],
        )?;
    }

    sync_fts_entity(&tx, &id)?;
    let created = fetch_entity_conn(&tx, &id)?;

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Created {} '{}'", created.entity.entity_type.as_str(), created.entity.title),
        &[ChangeEntry {
            entity_or_relation_id: id.clone(),
            operation: "entity.create".to_string(),
            before_json: None,
            after_json: Some(serde_json::to_value(&created)?),
        }],
    )?;

    tx.commit()?;
    Ok(created)
}

pub fn get_entity(vault: &Vault, id: &str) -> DomainResult<EntityWithDetails> {
    let conn = vault.connect()?;
    fetch_entity_conn(&conn, id)
}

pub fn update_entity(
    vault: &Vault,
    id: &str,
    patch: UpdateEntityInput,
    expected_revision: i64,
    actor: &Actor,
) -> DomainResult<EntityWithDetails> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before = fetch_entity_conn(&tx, id)?;
    if before.entity.revision != expected_revision {
        return Err(DomainError::Conflict(format!(
            "revision mismatch for entity '{id}': expected {expected_revision}, actual {}",
            before.entity.revision
        )));
    }

    let target_type = patch.entity_type.unwrap_or(before.entity.entity_type);

    if before.entity.entity_type == EntityType::Task && target_type != EntityType::Task {
        let has_depends_on: bool = tx
            .query_row(
                "SELECT 1 FROM relations WHERE type = 'depends_on' AND (source_id = ?1 OR target_id = ?1) LIMIT 1",
                [id],
                |_| Ok(true),
            )
            .optional()?
            .unwrap_or(false);
        if has_depends_on {
            return Err(DomainError::Validation(
                "cannot change type from task while depends_on relations exist".to_string(),
            ));
        }
    }

    if target_type != EntityType::Task && patch.task_details.is_some() {
        return Err(DomainError::Validation(
            "task_details can only be updated on task entities".to_string(),
        ));
    }

    let new_title = match patch.title {
        Some(t) => validate_title(&t)?,
        None => before.entity.title.clone(),
    };
    let new_description = patch
        .description
        .unwrap_or_else(|| before.entity.description.clone());
    let new_status = match patch.status {
        Some(s) => {
            target_type.validate_status(&s)?;
            s
        }
        None => {
            if target_type.validate_status(&before.entity.status).is_ok() {
                before.entity.status.clone()
            } else {
                target_type.default_status().to_string()
            }
        }
    };
    let new_priority = match patch.priority {
        Some(p) => {
            validate_priority(p)?;
            p
        }
        None => before.entity.priority,
    };
    let new_properties = match patch.properties_json {
        Some(v) => validate_properties_object(v)?,
        None => before.entity.properties_json.clone(),
    };
    let new_properties_str = serde_json::to_string(&new_properties)?;
    let now = now_utc_rfc3339();
    let new_revision = before.entity.revision + 1;

    tx.execute(
        "UPDATE entities
         SET type = ?1, title = ?2, description = ?3, status = ?4, priority = ?5,
             properties_json = ?6, updated_at = ?7, revision = ?8
         WHERE id = ?9",
        params![
            target_type.as_str(),
            new_title,
            new_description,
            new_status,
            new_priority,
            new_properties_str,
            now,
            new_revision,
            id
        ],
    )?;

    if target_type == EntityType::Task {
        let mut td = before.task_details.clone().unwrap_or_else(|| TaskDetails {
            entity_id: id.to_string(),
            ..Default::default()
        });

        if let Some(td_patch) = patch.task_details {
            if let Some(due_date) = td_patch.due_date {
                td.due_date = due_date.as_deref().map(validate_date_only).transpose()?;
            }
            if let Some(due_at) = td_patch.due_at {
                td.due_at = due_at
                    .as_deref()
                    .map(validate_utc_timestamp)
                    .transpose()?;
            }
            if let Some(scheduled_at) = td_patch.scheduled_at {
                td.scheduled_at = scheduled_at
                    .as_deref()
                    .map(validate_utc_timestamp)
                    .transpose()?;
            }
            if let Some(est) = td_patch.estimate_min {
                if let Some(v) = est {
                    if v < 0 {
                        return Err(DomainError::Validation(
                            "estimate_min must be non-negative".to_string(),
                        ));
                    }
                }
                td.estimate_min = est;
            }
            if let Some(waiting_reason) = td_patch.waiting_reason {
                td.waiting_reason = waiting_reason;
            }
            if let Some(waiting_until) = td_patch.waiting_until {
                td.waiting_until = waiting_until
                    .as_deref()
                    .map(validate_utc_timestamp)
                    .transpose()?;
            }
        }

        if before.entity.status != new_status {
            if new_status == "done" {
                td.completed_at = Some(now.clone());
            } else if before.entity.status == "done" {
                td.completed_at = None;
            }
        }

        tx.execute(
            "INSERT INTO task_details (entity_id, due_date, due_at, scheduled_at, estimate_min,
                                       waiting_reason, waiting_until, completed_at)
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
                id,
                td.due_date,
                td.due_at,
                td.scheduled_at,
                td.estimate_min,
                td.waiting_reason,
                td.waiting_until,
                td.completed_at
            ],
        )?;
    }

    sync_fts_entity(&tx, id)?;
    let after = fetch_entity_conn(&tx, id)?;

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Updated {} '{}'", after.entity.entity_type.as_str(), after.entity.title),
        &[ChangeEntry {
            entity_or_relation_id: id.to_string(),
            operation: "entity.update".to_string(),
            before_json: Some(serde_json::to_value(&before)?),
            after_json: Some(serde_json::to_value(&after)?),
        }],
    )?;

    tx.commit()?;
    Ok(after)
}

pub fn is_entity_deactivated(entity: &Entity) -> bool {
    entity
        .properties_json
        .get("deactivated")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
}

pub fn is_entity_trashed(entity: &Entity) -> bool {
    entity
        .properties_json
        .get("trashed_at")
        .and_then(|v| v.as_str())
        .is_some()
}

pub fn archive_entity(
    vault: &Vault,
    id: &str,
    expected_revision: i64,
    actor: &Actor,
) -> DomainResult<EntityWithDetails> {
    set_archived_state(vault, id, true, expected_revision, actor)
}

pub fn unarchive_entity(
    vault: &Vault,
    id: &str,
    expected_revision: i64,
    actor: &Actor,
) -> DomainResult<EntityWithDetails> {
    set_archived_state(vault, id, false, expected_revision, actor)
}

fn collect_exclusive_descendants_conn(conn: &Connection, root_id: &str) -> DomainResult<Vec<String>> {
    let mut cascade_set: HashSet<String> = HashSet::from([root_id.to_string()]);
    let mut ordered: Vec<String> = Vec::new();
    let mut queue: VecDeque<String> = VecDeque::new();

    let mut child_stmt = conn.prepare_cached(
        "SELECT target_id FROM relations WHERE source_id = ?1 AND type = 'contains' ORDER BY created_at ASC, id ASC",
    )?;
    let mut parent_stmt = conn.prepare_cached(
        "SELECT source_id FROM relations WHERE target_id = ?1 AND type = 'contains'",
    )?;

    for row in child_stmt.query_map([root_id], |r| r.get::<_, String>(0))? {
        queue.push_back(row?);
    }

    while let Some(child_id) = queue.pop_front() {
        if cascade_set.contains(&child_id) {
            continue;
        }
        let parents: Vec<String> = parent_stmt
            .query_map([&child_id], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        if !parents.is_empty() && parents.iter().all(|p| cascade_set.contains(p)) {
            cascade_set.insert(child_id.clone());
            ordered.push(child_id.clone());
            for next_row in child_stmt.query_map([&child_id], |r| r.get::<_, String>(0))? {
                queue.push_back(next_row?);
            }
        }
    }

    Ok(ordered)
}

fn collect_all_descendants_conn(conn: &Connection, root_id: &str) -> DomainResult<Vec<String>> {
    let mut visited: HashSet<String> = HashSet::from([root_id.to_string()]);
    let mut ordered: Vec<String> = Vec::new();
    let mut queue: VecDeque<String> = VecDeque::new();

    let mut child_stmt = conn.prepare_cached(
        "SELECT target_id FROM relations WHERE source_id = ?1 AND type = 'contains' ORDER BY created_at ASC, id ASC",
    )?;
    for row in child_stmt.query_map([root_id], |r| r.get::<_, String>(0))? {
        queue.push_back(row?);
    }

    while let Some(child_id) = queue.pop_front() {
        if !visited.insert(child_id.clone()) {
            continue;
        }
        ordered.push(child_id.clone());
        for next_row in child_stmt.query_map([&child_id], |r| r.get::<_, String>(0))? {
            queue.push_back(next_row?);
        }
    }

    Ok(ordered)
}

pub fn deactivate_entity(
    vault: &Vault,
    id: &str,
    expected_revision: i64,
    actor: &Actor,
) -> DomainResult<EntityWithDetails> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before = fetch_entity_conn(&tx, id)?;
    if before.entity.revision != expected_revision {
        return Err(DomainError::Conflict(format!(
            "revision mismatch for entity '{id}': expected {expected_revision}, actual {}",
            before.entity.revision
        )));
    }

    let descendants = collect_exclusive_descendants_conn(&tx, id)?;
    let now = now_utc_rfc3339();
    let mut entries = Vec::new();

    let apply_deactivate = |conn: &Connection,
                            target: &EntityWithDetails,
                            cascaded_root: Option<&str>|
     -> DomainResult<EntityWithDetails> {
        let mut props = target
            .entity
            .properties_json
            .as_object()
            .cloned()
            .unwrap_or_default();
        props.insert("deactivated".to_string(), Value::Bool(true));
        if let Some(root) = cascaded_root {
            props.insert("cascaded_from".to_string(), Value::String(root.to_string()));
        }
        let next_status = if target.entity.entity_type != EntityType::Task
            && target.entity.status == "active"
        {
            "on_hold".to_string()
        } else {
            target.entity.status.clone()
        };
        let new_revision = target.entity.revision + 1;
        let props_str = serde_json::to_string(&Value::Object(props))?;
        conn.execute(
            "UPDATE entities
             SET status = ?1, properties_json = ?2, updated_at = ?3, revision = ?4
             WHERE id = ?5",
            params![next_status, props_str, now, new_revision, target.entity.id],
        )?;
        fetch_entity_conn(conn, &target.entity.id)
    };

    let after = apply_deactivate(&tx, &before, None)?;
    entries.push(ChangeEntry {
        entity_or_relation_id: id.to_string(),
        operation: "entity.deactivate".to_string(),
        before_json: Some(serde_json::to_value(&before)?),
        after_json: Some(serde_json::to_value(&after)?),
    });

    for desc_id in descendants {
        if let Ok(desc_before) = fetch_entity_conn(&tx, &desc_id) {
            if !is_entity_deactivated(&desc_before.entity) {
                let desc_after = apply_deactivate(&tx, &desc_before, Some(id))?;
                entries.push(ChangeEntry {
                    entity_or_relation_id: desc_id,
                    operation: "entity.deactivate".to_string(),
                    before_json: Some(serde_json::to_value(&desc_before)?),
                    after_json: Some(serde_json::to_value(&desc_after)?),
                });
            }
        }
    }

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Deactivated {} '{}'", after.entity.entity_type.as_str(), after.entity.title),
        &entries,
    )?;

    tx.commit()?;
    Ok(after)
}

pub fn activate_entity(
    vault: &Vault,
    id: &str,
    expected_revision: i64,
    actor: &Actor,
) -> DomainResult<EntityWithDetails> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before = fetch_entity_conn(&tx, id)?;
    if before.entity.revision != expected_revision {
        return Err(DomainError::Conflict(format!(
            "revision mismatch for entity '{id}': expected {expected_revision}, actual {}",
            before.entity.revision
        )));
    }

    let descendants = collect_all_descendants_conn(&tx, id)?;
    let now = now_utc_rfc3339();
    let mut entries = Vec::new();

    let apply_activate = |conn: &Connection,
                          target: &EntityWithDetails|
     -> DomainResult<EntityWithDetails> {
        let mut props = target
            .entity
            .properties_json
            .as_object()
            .cloned()
            .unwrap_or_default();
        props.remove("deactivated");
        props.remove("cascaded_from");
        let next_status = if target.entity.entity_type != EntityType::Task
            && matches!(target.entity.status.as_str(), "on_hold" | "archived")
        {
            "active".to_string()
        } else {
            target.entity.status.clone()
        };
        let new_revision = target.entity.revision + 1;
        let props_str = serde_json::to_string(&Value::Object(props))?;
        conn.execute(
            "UPDATE entities
             SET status = ?1, properties_json = ?2, updated_at = ?3, revision = ?4
             WHERE id = ?5",
            params![next_status, props_str, now, new_revision, target.entity.id],
        )?;
        fetch_entity_conn(conn, &target.entity.id)
    };

    let after = apply_activate(&tx, &before)?;
    entries.push(ChangeEntry {
        entity_or_relation_id: id.to_string(),
        operation: "entity.activate".to_string(),
        before_json: Some(serde_json::to_value(&before)?),
        after_json: Some(serde_json::to_value(&after)?),
    });

    for desc_id in descendants {
        if let Ok(desc_before) = fetch_entity_conn(&tx, &desc_id) {
            let cascaded_from = desc_before
                .entity
                .properties_json
                .get("cascaded_from")
                .and_then(|v| v.as_str());
            if is_entity_deactivated(&desc_before.entity) && cascaded_from == Some(id) {
                let desc_after = apply_activate(&tx, &desc_before)?;
                entries.push(ChangeEntry {
                    entity_or_relation_id: desc_id,
                    operation: "entity.activate".to_string(),
                    before_json: Some(serde_json::to_value(&desc_before)?),
                    after_json: Some(serde_json::to_value(&desc_after)?),
                });
            }
        }
    }

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Activated {} '{}'", after.entity.entity_type.as_str(), after.entity.title),
        &entries,
    )?;

    tx.commit()?;
    Ok(after)
}

pub fn trash_entity(
    vault: &Vault,
    id: &str,
    expected_revision: i64,
    actor: &Actor,
) -> DomainResult<EntityWithDetails> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before = fetch_entity_conn(&tx, id)?;
    if before.entity.revision != expected_revision {
        return Err(DomainError::Conflict(format!(
            "revision mismatch for entity '{id}': expected {expected_revision}, actual {}",
            before.entity.revision
        )));
    }

    let descendants = collect_exclusive_descendants_conn(&tx, id)?;
    let now = now_utc_rfc3339();
    let mut entries = Vec::new();

    let apply_trash = |conn: &Connection,
                       target: &EntityWithDetails,
                       cascaded_root: Option<&str>|
     -> DomainResult<EntityWithDetails> {
        let mut props = target
            .entity
            .properties_json
            .as_object()
            .cloned()
            .unwrap_or_default();
        props.insert("trashed_at".to_string(), Value::String(now.clone()));
        if let Some(root) = cascaded_root {
            props.insert("cascaded_from".to_string(), Value::String(root.to_string()));
        }
        let new_revision = target.entity.revision + 1;
        let props_str = serde_json::to_string(&Value::Object(props))?;
        conn.execute(
            "UPDATE entities
             SET archived_at = ?1, properties_json = ?2, updated_at = ?3, revision = ?4
             WHERE id = ?5",
            params![now, props_str, now, new_revision, target.entity.id],
        )?;
        fetch_entity_conn(conn, &target.entity.id)
    };

    let after = apply_trash(&tx, &before, None)?;
    entries.push(ChangeEntry {
        entity_or_relation_id: id.to_string(),
        operation: "entity.trash".to_string(),
        before_json: Some(serde_json::to_value(&before)?),
        after_json: Some(serde_json::to_value(&after)?),
    });

    for desc_id in descendants {
        if let Ok(desc_before) = fetch_entity_conn(&tx, &desc_id) {
            if !is_entity_trashed(&desc_before.entity) {
                let desc_after = apply_trash(&tx, &desc_before, Some(id))?;
                entries.push(ChangeEntry {
                    entity_or_relation_id: desc_id,
                    operation: "entity.trash".to_string(),
                    before_json: Some(serde_json::to_value(&desc_before)?),
                    after_json: Some(serde_json::to_value(&desc_after)?),
                });
            }
        }
    }

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Trashed {} '{}'", after.entity.entity_type.as_str(), after.entity.title),
        &entries,
    )?;

    tx.commit()?;
    Ok(after)
}

pub fn restore_entity(
    vault: &Vault,
    id: &str,
    expected_revision: i64,
    actor: &Actor,
) -> DomainResult<EntityWithDetails> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before = fetch_entity_conn(&tx, id)?;
    if before.entity.revision != expected_revision {
        return Err(DomainError::Conflict(format!(
            "revision mismatch for entity '{id}': expected {expected_revision}, actual {}",
            before.entity.revision
        )));
    }

    let descendants = collect_all_descendants_conn(&tx, id)?;
    let now = now_utc_rfc3339();
    let mut entries = Vec::new();

    let apply_restore = |conn: &Connection,
                         target: &EntityWithDetails|
     -> DomainResult<EntityWithDetails> {
        let mut props = target
            .entity
            .properties_json
            .as_object()
            .cloned()
            .unwrap_or_default();
        props.remove("trashed_at");
        props.remove("deactivated");
        props.remove("cascaded_from");
        let next_status = if target.entity.entity_type != EntityType::Task
            && matches!(target.entity.status.as_str(), "archived" | "on_hold")
        {
            "active".to_string()
        } else {
            target.entity.status.clone()
        };
        let new_revision = target.entity.revision + 1;
        let props_str = serde_json::to_string(&Value::Object(props))?;
        conn.execute(
            "UPDATE entities
             SET archived_at = NULL, status = ?1, properties_json = ?2, updated_at = ?3, revision = ?4
             WHERE id = ?5",
            params![next_status, props_str, now, new_revision, target.entity.id],
        )?;
        sync_fts_entity(conn, &target.entity.id)?;
        fetch_entity_conn(conn, &target.entity.id)
    };

    let after = apply_restore(&tx, &before)?;
    entries.push(ChangeEntry {
        entity_or_relation_id: id.to_string(),
        operation: "entity.restore".to_string(),
        before_json: Some(serde_json::to_value(&before)?),
        after_json: Some(serde_json::to_value(&after)?),
    });

    for desc_id in descendants {
        if let Ok(desc_before) = fetch_entity_conn(&tx, &desc_id) {
            let cascaded_from = desc_before
                .entity
                .properties_json
                .get("cascaded_from")
                .and_then(|v| v.as_str());
            if is_entity_trashed(&desc_before.entity) && cascaded_from == Some(id) {
                let desc_after = apply_restore(&tx, &desc_before)?;
                entries.push(ChangeEntry {
                    entity_or_relation_id: desc_id,
                    operation: "entity.restore".to_string(),
                    before_json: Some(serde_json::to_value(&desc_before)?),
                    after_json: Some(serde_json::to_value(&desc_after)?),
                });
            }
        }
    }

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Restored {} '{}'", after.entity.entity_type.as_str(), after.entity.title),
        &entries,
    )?;

    tx.commit()?;
    Ok(after)
}

pub fn delete_entity_permanently(
    vault: &Vault,
    id: &str,
    expected_revision: i64,
    actor: &Actor,
) -> DomainResult<()> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before = fetch_entity_conn(&tx, id)?;
    if before.entity.revision != expected_revision {
        return Err(DomainError::Conflict(format!(
            "revision mismatch for entity '{id}': expected {expected_revision}, actual {}",
            before.entity.revision
        )));
    }

    let mut descendants = collect_exclusive_descendants_conn(&tx, id)?;
    descendants.reverse();
    let mut entries = Vec::new();

    for desc_id in descendants {
        if let Ok(desc_before) = fetch_entity_conn(&tx, &desc_id) {
            tx.execute("DELETE FROM fts_entities WHERE entity_id = ?1", [&desc_id])?;
            tx.execute("DELETE FROM entities WHERE id = ?1", [&desc_id])?;
            entries.push(ChangeEntry {
                entity_or_relation_id: desc_id,
                operation: "entity.delete_permanent".to_string(),
                before_json: Some(serde_json::to_value(&desc_before)?),
                after_json: None,
            });
        }
    }

    tx.execute("DELETE FROM fts_entities WHERE entity_id = ?1", [id])?;
    tx.execute("DELETE FROM entities WHERE id = ?1", [id])?;
    entries.push(ChangeEntry {
        entity_or_relation_id: id.to_string(),
        operation: "entity.delete_permanent".to_string(),
        before_json: Some(serde_json::to_value(&before)?),
        after_json: None,
    });

    record_change_set(
        &tx,
        actor,
        None,
        &format!(
            "Permanently deleted {} '{}'",
            before.entity.entity_type.as_str(),
            before.entity.title
        ),
        &entries,
    )?;

    tx.commit()?;
    Ok(())
}

fn set_archived_state(
    vault: &Vault,
    id: &str,
    archived: bool,
    expected_revision: i64,
    actor: &Actor,
) -> DomainResult<EntityWithDetails> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before = fetch_entity_conn(&tx, id)?;
    if before.entity.revision != expected_revision {
        return Err(DomainError::Conflict(format!(
            "revision mismatch for entity '{id}': expected {expected_revision}, actual {}",
            before.entity.revision
        )));
    }

    let descendants = if archived {
        collect_exclusive_descendants_conn(&tx, id)?
    } else {
        collect_all_descendants_conn(&tx, id)?
    };
    let now = now_utc_rfc3339();
    let op = if archived {
        "entity.archive"
    } else {
        "entity.unarchive"
    };
    let mut entries = Vec::new();

    let apply_archive = |conn: &Connection,
                         target: &EntityWithDetails,
                         cascaded_root: Option<&str>|
     -> DomainResult<EntityWithDetails> {
        let mut props = target
            .entity
            .properties_json
            .as_object()
            .cloned()
            .unwrap_or_default();
        if archived {
            if let Some(root) = cascaded_root {
                props.insert("cascaded_from".to_string(), Value::String(root.to_string()));
            }
        } else {
            props.remove("cascaded_from");
        }
        let archived_at = if archived { Some(now.clone()) } else { None };
        let new_revision = target.entity.revision + 1;
        let props_str = serde_json::to_string(&Value::Object(props))?;
        conn.execute(
            "UPDATE entities SET archived_at = ?1, properties_json = ?2, updated_at = ?3, revision = ?4 WHERE id = ?5",
            params![archived_at, props_str, now, new_revision, target.entity.id],
        )?;
        if !archived {
            sync_fts_entity(conn, &target.entity.id)?;
        }
        fetch_entity_conn(conn, &target.entity.id)
    };

    let after = apply_archive(&tx, &before, None)?;
    entries.push(ChangeEntry {
        entity_or_relation_id: id.to_string(),
        operation: op.to_string(),
        before_json: Some(serde_json::to_value(&before)?),
        after_json: Some(serde_json::to_value(&after)?),
    });

    for desc_id in descendants {
        if let Ok(desc_before) = fetch_entity_conn(&tx, &desc_id) {
            if archived {
                if desc_before.entity.archived_at.is_none() {
                    let desc_after = apply_archive(&tx, &desc_before, Some(id))?;
                    entries.push(ChangeEntry {
                        entity_or_relation_id: desc_id,
                        operation: op.to_string(),
                        before_json: Some(serde_json::to_value(&desc_before)?),
                        after_json: Some(serde_json::to_value(&desc_after)?),
                    });
                }
            } else {
                let cascaded_from = desc_before
                    .entity
                    .properties_json
                    .get("cascaded_from")
                    .and_then(|v| v.as_str());
                if desc_before.entity.archived_at.is_some()
                    && !is_entity_trashed(&desc_before.entity)
                    && cascaded_from == Some(id)
                {
                    let desc_after = apply_archive(&tx, &desc_before, None)?;
                    entries.push(ChangeEntry {
                        entity_or_relation_id: desc_id,
                        operation: op.to_string(),
                        before_json: Some(serde_json::to_value(&desc_before)?),
                        after_json: Some(serde_json::to_value(&desc_after)?),
                    });
                }
            }
        }
    }

    record_change_set(
        &tx,
        actor,
        None,
        &format!(
            "{} {} '{}'",
            if archived { "Archived" } else { "Unarchived" },
            after.entity.entity_type.as_str(),
            after.entity.title
        ),
        &entries,
    )?;

    tx.commit()?;
    Ok(after)
}

pub fn list_entities(vault: &Vault, filter: EntityFilter) -> DomainResult<Vec<Entity>> {
    let conn = vault.connect()?;
    list_entities_conn(&conn, filter)
}

pub(crate) fn list_entities_conn(
    conn: &Connection,
    filter: EntityFilter,
) -> DomainResult<Vec<Entity>> {
    let mut sql = String::from(
        "SELECT e.id, e.type, e.title, e.description, e.status, e.priority,
                e.properties_json, e.created_at, e.updated_at, e.archived_at, e.revision
         FROM entities e",
    );
    let mut conditions: Vec<String> = Vec::new();
    let mut bind_values: Vec<rusqlite::types::Value> = Vec::new();

    if let Some(ref parent_id) = filter.parent_id {
        sql.push_str(
            " INNER JOIN relations r ON r.target_id = e.id AND r.type = 'contains' AND r.source_id = ?",
        );
        bind_values.push(parent_id.clone().into());
    }

    if !filter.include_archived {
        conditions.push("e.archived_at IS NULL".to_string());
    }

    if let Some(ref types) = filter.types {
        if types.is_empty() {
            return Ok(Vec::new());
        }
        let placeholders = vec!["?"; types.len()].join(", ");
        conditions.push(format!("e.type IN ({placeholders})"));
        for t in types {
            bind_values.push(t.as_str().to_string().into());
        }
    }

    if let Some(ref statuses) = filter.statuses {
        if statuses.is_empty() {
            return Ok(Vec::new());
        }
        let placeholders = vec!["?"; statuses.len()].join(", ");
        conditions.push(format!("e.status IN ({placeholders})"));
        for s in statuses {
            bind_values.push(s.clone().into());
        }
    }

    if !conditions.is_empty() {
        sql.push_str(" WHERE ");
        sql.push_str(&conditions.join(" AND "));
    }

    let limit = filter.limit.unwrap_or(200).min(1000) as i64;
    let offset = filter.offset.unwrap_or(0) as i64;
    sql.push_str(" ORDER BY e.created_at ASC, e.id ASC LIMIT ? OFFSET ?");
    bind_values.push(limit.into());
    bind_values.push(offset.into());

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(bind_values), row_to_entity)?;
    let mut result = Vec::new();
    for row in rows {
        result.push(row?);
    }
    Ok(result)
}
