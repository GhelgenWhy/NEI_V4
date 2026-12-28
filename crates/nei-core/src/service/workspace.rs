use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{
    validate_properties_object, validate_title, Actor, CanvasPosition, CanvasPositionInput,
    CreateEntityInput, CreateRelationInput, CreateWorkspaceInput, EntityType, RelationType,
    UpdateWorkspaceInput, Workspace, WorkspaceWithPositions,
};
use crate::service::audit::{record_change_set, ChangeEntry};
use crate::service::entity::{create_entity, fetch_entity_conn};
use crate::service::relation::create_relation;

pub const DEFAULT_GLOBAL_WORKSPACE_ID: &str = "default-global";
pub const AI_WORKSPACE_ID: &str = "ai-workspace";

fn validate_workspace_mode(mode: &str) -> DomainResult<()> {
    if matches!(mode, "global" | "focus" | "manual" | "dynamic") {
        Ok(())
    } else {
        Err(DomainError::Validation(format!(
            "invalid workspace mode '{mode}'; expected global, focus, manual, or dynamic"
        )))
    }
}

fn row_to_workspace(row: &Row<'_>) -> rusqlite::Result<Workspace> {
    let query_str: String = row.get(4)?;
    let viewport_str: String = row.get(5)?;
    let query_json: Value = serde_json::from_str(&query_str).unwrap_or_else(|_| json!({}));
    let viewport_json: Value = serde_json::from_str(&viewport_str)
        .unwrap_or_else(|_| json!({ "x": 0.0, "y": 0.0, "zoom": 1.0 }));

    Ok(Workspace {
        id: row.get(0)?,
        name: row.get(1)?,
        mode: row.get(2)?,
        root_entity_id: row.get(3)?,
        query_json,
        viewport_json,
    })
}

fn row_to_position(row: &Row<'_>) -> rusqlite::Result<CanvasPosition> {
    let pinned_int: i64 = row.get(6)?;
    Ok(CanvasPosition {
        workspace_id: row.get(0)?,
        entity_id: row.get(1)?,
        x: row.get(2)?,
        y: row.get(3)?,
        width: row.get(4)?,
        height: row.get(5)?,
        pinned: pinned_int != 0,
    })
}

pub fn ensure_default_workspace(vault: &Vault) -> DomainResult<Workspace> {
    let mut conn = vault.connect()?;
    let existing = conn
        .query_row(
            "SELECT id, name, mode, root_entity_id, query_json, viewport_json
             FROM workspaces WHERE id = ?1",
            [DEFAULT_GLOBAL_WORKSPACE_ID],
            row_to_workspace,
        )
        .optional()?;

    if let Some(ws) = existing {
        return Ok(ws);
    }

    let tx = conn.transaction()?;
    tx.execute(
        "INSERT OR IGNORE INTO workspaces (id, name, mode, root_entity_id, query_json, viewport_json)
         VALUES (?1, 'Global Graph', 'global', NULL, '{}', '{\"x\":0,\"y\":0,\"zoom\":1}')",
        [DEFAULT_GLOBAL_WORKSPACE_ID],
    )?;
    tx.commit()?;

    let ws = conn.query_row(
        "SELECT id, name, mode, root_entity_id, query_json, viewport_json
         FROM workspaces WHERE id = ?1",
        [DEFAULT_GLOBAL_WORKSPACE_ID],
        row_to_workspace,
    )?;
    Ok(ws)
}

pub fn ensure_ai_workspace(vault: &Vault) -> DomainResult<Workspace> {
    let mut conn = vault.connect()?;
    let existing = conn
        .query_row(
            "SELECT id, name, mode, root_entity_id, query_json, viewport_json
             FROM workspaces WHERE id = ?1",
            [AI_WORKSPACE_ID],
            row_to_workspace,
        )
        .optional()?;

    if let Some(ws) = existing {
        return Ok(ws);
    }

    let tx = conn.transaction()?;
    tx.execute(
        "INSERT OR IGNORE INTO workspaces (id, name, mode, root_entity_id, query_json, viewport_json)
         VALUES (?1, 'AI Workspace', 'manual', NULL, '{\"freeform\":true,\"ai_only\":true}', '{\"x\":0,\"y\":0,\"zoom\":1}')",
        [AI_WORKSPACE_ID],
    )?;
    tx.commit()?;

    let ws = conn.query_row(
        "SELECT id, name, mode, root_entity_id, query_json, viewport_json
         FROM workspaces WHERE id = ?1",
        [AI_WORKSPACE_ID],
        row_to_workspace,
    )?;
    Ok(ws)
}

pub fn list_workspaces(vault: &Vault) -> DomainResult<Vec<Workspace>> {
    ensure_default_workspace(vault)?;
    ensure_ai_workspace(vault)?;
    let conn = vault.connect()?;
    let mut stmt = conn.prepare(
        "SELECT id, name, mode, root_entity_id, query_json, viewport_json
         FROM workspaces
         ORDER BY CASE WHEN id = ?1 THEN 0 WHEN id = ?2 THEN 1 ELSE 2 END, name ASC, id ASC",
    )?;
    let rows = stmt.query_map([DEFAULT_GLOBAL_WORKSPACE_ID, AI_WORKSPACE_ID], row_to_workspace)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn get_workspace(vault: &Vault, id: &str) -> DomainResult<WorkspaceWithPositions> {
    if id == DEFAULT_GLOBAL_WORKSPACE_ID {
        ensure_default_workspace(vault)?;
    } else if id == AI_WORKSPACE_ID {
        ensure_ai_workspace(vault)?;
    }
    let conn = vault.connect()?;
    fetch_workspace_conn(&conn, id)
}

fn fetch_workspace_conn(conn: &Connection, id: &str) -> DomainResult<WorkspaceWithPositions> {
    let workspace = conn
        .query_row(
            "SELECT id, name, mode, root_entity_id, query_json, viewport_json
             FROM workspaces WHERE id = ?1",
            [id],
            row_to_workspace,
        )
        .optional()?
        .ok_or_else(|| DomainError::NotFound(format!("workspace '{id}' not found")))?;

    let mut pos_stmt = conn.prepare(
        "SELECT workspace_id, entity_id, x, y, width, height, pinned
         FROM canvas_positions
         WHERE workspace_id = ?1
         ORDER BY entity_id ASC",
    )?;
    let positions = pos_stmt
        .query_map([id], row_to_position)?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(WorkspaceWithPositions {
        workspace,
        positions,
    })
}

pub fn create_workspace(
    vault: &Vault,
    input: CreateWorkspaceInput,
    actor: &Actor,
) -> DomainResult<Workspace> {
    let name = validate_title(&input.name)?;
    validate_workspace_mode(&input.mode)?;
    let query_json =
        validate_properties_object(input.query_json.unwrap_or_else(|| json!({})))?;
    let viewport_json = validate_properties_object(
        input
            .viewport_json
            .unwrap_or_else(|| json!({ "x": 0.0, "y": 0.0, "zoom": 1.0 })),
    )?;

    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    if let Some(ref root_id) = input.root_entity_id {
        fetch_entity_conn(&tx, root_id)?;
    }

    let id = Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO workspaces (id, name, mode, root_entity_id, query_json, viewport_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            id,
            name,
            input.mode,
            input.root_entity_id,
            serde_json::to_string(&query_json)?,
            serde_json::to_string(&viewport_json)?,
        ],
    )?;

    let ws = fetch_workspace_conn(&tx, &id)?.workspace;
    record_change_set(
        &tx,
        actor,
        None,
        &format!("Created workspace '{}'", ws.name),
        &[ChangeEntry {
            entity_or_relation_id: id,
            operation: "workspace.create".to_string(),
            before_json: None,
            after_json: Some(serde_json::to_value(&ws)?),
        }],
    )?;

    tx.commit()?;
    Ok(ws)
}

pub fn update_workspace(
    vault: &Vault,
    id: &str,
    patch: UpdateWorkspaceInput,
    actor: &Actor,
) -> DomainResult<Workspace> {
    if id == DEFAULT_GLOBAL_WORKSPACE_ID {
        ensure_default_workspace(vault)?;
    }

    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before = fetch_workspace_conn(&tx, id)?.workspace;
    let is_viewport_only = patch.name.is_none()
        && patch.mode.is_none()
        && patch.root_entity_id.is_none()
        && patch.query_json.is_none()
        && patch.viewport_json.is_some();

    let new_name = match patch.name {
        Some(n) => validate_title(&n)?,
        None => before.name.clone(),
    };
    let new_mode = match patch.mode {
        Some(m) => {
            validate_workspace_mode(&m)?;
            m
        }
        None => before.mode.clone(),
    };
    let new_root = match patch.root_entity_id {
        Some(maybe_root) => {
            if let Some(ref r_id) = maybe_root {
                fetch_entity_conn(&tx, r_id)?;
            }
            maybe_root
        }
        None => before.root_entity_id.clone(),
    };
    let new_query = match patch.query_json {
        Some(q) => validate_properties_object(q)?,
        None => before.query_json.clone(),
    };
    let new_viewport = match patch.viewport_json {
        Some(v) => validate_properties_object(v)?,
        None => before.viewport_json.clone(),
    };

    tx.execute(
        "UPDATE workspaces
         SET name = ?1, mode = ?2, root_entity_id = ?3, query_json = ?4, viewport_json = ?5
         WHERE id = ?6",
        params![
            new_name,
            new_mode,
            new_root,
            serde_json::to_string(&new_query)?,
            serde_json::to_string(&new_viewport)?,
            id
        ],
    )?;

    let after = fetch_workspace_conn(&tx, id)?.workspace;
    if !is_viewport_only {
        record_change_set(
            &tx,
            actor,
            None,
            &format!("Updated workspace '{}'", after.name),
            &[ChangeEntry {
                entity_or_relation_id: id.to_string(),
                operation: "workspace.update".to_string(),
                before_json: Some(serde_json::to_value(&before)?),
                after_json: Some(serde_json::to_value(&after)?),
            }],
        )?;
    }

    tx.commit()?;
    Ok(after)
}

pub fn delete_workspace(vault: &Vault, id: &str, actor: &Actor) -> DomainResult<()> {
    if id == DEFAULT_GLOBAL_WORKSPACE_ID {
        return Err(DomainError::Validation(
            "cannot delete the default global board".to_string(),
        ));
    }
    if id == AI_WORKSPACE_ID {
        return Err(DomainError::Validation(
            "cannot delete the dedicated AI Workspace board".to_string(),
        ));
    }

    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before = fetch_workspace_conn(&tx, id)?.workspace;
    tx.execute("DELETE FROM workspaces WHERE id = ?1", [id])?;

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Deleted workspace '{}'", before.name),
        &[ChangeEntry {
            entity_or_relation_id: id.to_string(),
            operation: "workspace.delete".to_string(),
            before_json: Some(serde_json::to_value(&before)?),
            after_json: None,
        }],
    )?;

    tx.commit()?;
    Ok(())
}

pub fn save_canvas_positions(
    vault: &Vault,
    workspace_id: &str,
    positions: Vec<CanvasPositionInput>,
    actor: &Actor,
) -> DomainResult<Vec<CanvasPosition>> {
    if workspace_id == DEFAULT_GLOBAL_WORKSPACE_ID {
        ensure_default_workspace(vault)?;
    }

    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    fetch_workspace_conn(&tx, workspace_id)?;

    let mut before_positions: Vec<Option<CanvasPosition>> = Vec::with_capacity(positions.len());
    for pos in &positions {
        if !pos.x.is_finite() || !pos.y.is_finite() {
            return Err(DomainError::Validation(
                "canvas coordinates must be finite numbers".to_string(),
            ));
        }
        fetch_entity_conn(&tx, &pos.entity_id)?;
        let prev = tx
            .query_row(
                "SELECT workspace_id, entity_id, x, y, width, height, pinned
                 FROM canvas_positions
                 WHERE workspace_id = ?1 AND entity_id = ?2",
                params![workspace_id, pos.entity_id],
                row_to_position,
            )
            .optional()?;
        before_positions.push(prev);

        tx.execute(
            "INSERT INTO canvas_positions (workspace_id, entity_id, x, y, width, height, pinned)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(workspace_id, entity_id) DO UPDATE SET
                x = excluded.x,
                y = excluded.y,
                width = excluded.width,
                height = excluded.height,
                pinned = excluded.pinned",
            params![
                workspace_id,
                pos.entity_id,
                pos.x,
                pos.y,
                pos.width,
                pos.height,
                if pos.pinned { 1 } else { 0 },
            ],
        )?;
    }

    let mut after_positions: Vec<CanvasPosition> = Vec::with_capacity(positions.len());
    for pos in &positions {
        let cur = tx.query_row(
            "SELECT workspace_id, entity_id, x, y, width, height, pinned
             FROM canvas_positions
             WHERE workspace_id = ?1 AND entity_id = ?2",
            params![workspace_id, pos.entity_id],
            row_to_position,
        )?;
        after_positions.push(cur);
    }

    let updated = fetch_workspace_conn(&tx, workspace_id)?.positions;
    record_change_set(
        &tx,
        actor,
        None,
        &format!(
            "Saved {} canvas position(s) in workspace '{}'",
            positions.len(),
            workspace_id
        ),
        &[ChangeEntry {
            entity_or_relation_id: workspace_id.to_string(),
            operation: "workspace.save_positions".to_string(),
            before_json: Some(json!({
                "workspace_id": workspace_id,
                "positions": before_positions,
                "target_entity_ids": positions.iter().map(|p| p.entity_id.as_str()).collect::<Vec<_>>(),
            })),
            after_json: Some(json!({
                "workspace_id": workspace_id,
                "positions": after_positions,
            })),
        }],
    )?;

    tx.commit()?;
    Ok(updated)
}

pub fn remove_canvas_position(
    vault: &Vault,
    workspace_id: &str,
    entity_id: &str,
    actor: &Actor,
) -> DomainResult<()> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    tx.execute(
        "DELETE FROM canvas_positions WHERE workspace_id = ?1 AND entity_id = ?2",
        params![workspace_id, entity_id],
    )?;

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Removed node '{entity_id}' from board '{workspace_id}'"),
        &[ChangeEntry {
            entity_or_relation_id: workspace_id.to_string(),
            operation: "workspace.remove_position".to_string(),
            before_json: Some(json!({ "workspace_id": workspace_id, "entity_id": entity_id })),
            after_json: None,
        }],
    )?;

    tx.commit()?;
    Ok(())
}

/// Seeds the optional demo graph from AGENTS.md §8 into an empty vault.
pub fn seed_demo_data(vault: &Vault, actor: &Actor) -> DomainResult<usize> {
    let conn = vault.connect()?;
    let existing_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM entities", [], |r| r.get(0))?;
    if existing_count > 0 {
        return Err(DomainError::Conflict(
            "demo seed can only be loaded into an empty vault".to_string(),
        ));
    }
    drop(conn);

    ensure_default_workspace(vault)?;

    let mk = |entity_type: EntityType, title: &str, status: Option<&str>, priority: Option<i64>| {
        create_entity(
            vault,
            CreateEntityInput {
                entity_type,
                title: title.to_string(),
                description: None,
                status: status.map(|s| s.to_string()),
                priority,
                properties_json: None,
                task_details: None,
                markdown: None,
            },
            actor,
        )
        .map(|e| e.entity.id)
    };

    let link = |source_id: &str, target_id: &str, rel_type: RelationType| {
        create_relation(
            vault,
            CreateRelationInput {
                source_id: source_id.to_string(),
                target_id: target_id.to_string(),
                rel_type,
                properties_json: None,
            },
            actor,
        )
    };

    // Area: Education
    let area_edu = mk(EntityType::Area, "Education", Some("active"), None)?;
    let goal_training = mk(EntityType::Goal, "Complete training", Some("active"), None)?;
    let proj_intern = mk(
        EntityType::Project,
        "Internship paperwork",
        Some("active"),
        Some(1),
    )?;
    let task_a = mk(EntityType::Task, "Task A: Complete course", Some("done"), None)?;
    let task_b = mk(EntityType::Task, "Task B: Prepare report", Some("done"), None)?;
    let task_c = mk(EntityType::Task, "Task C: Address feedback", Some("todo"), Some(1))?;
    let task_d = mk(EntityType::Task, "Task D: Submit documents", Some("todo"), Some(2))?;
    let task_e = mk(EntityType::Task, "Task E: Obtain signature", Some("todo"), Some(2))?;
    let log_fb = mk(EntityType::Log, "Feedback received", Some("active"), None)?;

    link(&area_edu, &goal_training, RelationType::Contains)?;
    link(&goal_training, &proj_intern, RelationType::Contains)?;
    link(&proj_intern, &goal_training, RelationType::ContributesTo)?;
    for tid in [&task_a, &task_b, &task_c, &task_d, &task_e, &log_fb] {
        link(&proj_intern, tid, RelationType::Contains)?;
    }
    link(&task_d, &task_c, RelationType::DependsOn)?;
    link(&task_e, &task_d, RelationType::DependsOn)?;

    // Area: Career
    let area_career = mk(EntityType::Area, "Career", Some("active"), None)?;
    let proj_react = mk(
        EntityType::Project,
        "React competency map",
        Some("active"),
        Some(2),
    )?;
    let skill_state = mk(EntityType::Skill, "State management", Some("active"), None)?;
    let skill_effects = mk(EntityType::Skill, "Effects", Some("active"), None)?;
    let task_comp = mk(EntityType::Task, "Implement a component", Some("todo"), Some(2))?;
    let res_docs = mk(
        EntityType::Resource,
        "Official React documentation",
        Some("active"),
        None,
    )?;

    link(&area_career, &proj_react, RelationType::Contains)?;
    link(&proj_react, &skill_state, RelationType::Requires)?;
    link(&proj_react, &skill_effects, RelationType::Requires)?;
    link(&proj_react, &task_comp, RelationType::Contains)?;
    link(&proj_react, &res_docs, RelationType::Uses)?;

    // Area: Languages
    let area_lang = mk(EntityType::Area, "Languages", Some("active"), None)?;
    let proj_vocab = mk(
        EntityType::Project,
        "Active vocabulary",
        Some("active"),
        Some(3),
    )?;
    let task_sentences = mk(EntityType::Task, "Write ten sentences", Some("todo"), Some(3))?;

    link(&area_lang, &proj_vocab, RelationType::Contains)?;
    link(&proj_vocab, &task_sentences, RelationType::Contains)?;

    Ok(18)
}
