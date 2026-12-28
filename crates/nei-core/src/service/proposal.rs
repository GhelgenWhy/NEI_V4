use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{
    now_utc_rfc3339, validate_date_only, validate_priority, validate_properties_object,
    validate_title, validate_utc_timestamp, Actor, CreateEntityInput, CreateRelationInput,
    EntityType, ProposalDiffItem, ProposalOperation, ProposalPreview, ProposalRecord, Relation,
    RelationType, TaskDetails, TaskStatus, UpdateEntityInput,
};
use crate::service::audit::{record_change_set, ChangeEntry};
use crate::service::entity::{fetch_entity_conn, sync_fts_entity};
use crate::service::relation::check_reachable;

const SUPPORTED_OPS: &[&str] = &[
    "entity.create",
    "entity.update",
    "entity.archive",
    "task.transition",
    "relation.create",
    "relation.delete",
];

fn validate_operations(ops: &[ProposalOperation]) -> DomainResult<()> {
    if ops.is_empty() {
        return Err(DomainError::Validation(
            "proposal must contain at least one operation".to_string(),
        ));
    }
    let mut seen_ids = HashSet::new();
    for op in ops {
        if op.operation_id.trim().is_empty() {
            return Err(DomainError::Validation(
                "operation_id must not be empty".to_string(),
            ));
        }
        if !seen_ids.insert(op.operation_id.as_str()) {
            return Err(DomainError::Validation(format!(
                "duplicate operation_id '{}' inside proposal",
                op.operation_id
            )));
        }
        if !SUPPORTED_OPS.contains(&op.kind.as_str()) {
            return Err(DomainError::Validation(format!(
                "unsupported proposal operation kind '{}'",
                op.kind
            )));
        }
    }
    Ok(())
}

fn is_op_already_applied(conn: &Connection, operation_id: &str) -> DomainResult<bool> {
    let key = format!("applied_op:{operation_id}");
    let exists: bool = conn
        .query_row("SELECT 1 FROM settings WHERE key = ?1 LIMIT 1", [key], |_| {
            Ok(true)
        })
        .optional()?
        .unwrap_or(false);
    Ok(exists)
}

fn fetch_proposal_conn(conn: &Connection, proposal_id: &str) -> DomainResult<ProposalRecord> {
    let row: Option<(String, String, Option<String>, String, String, String, Option<String>)> =
        conn.query_row(
            "SELECT id, actor_id, source_ref, operations_json, status, created_at, applied_at
             FROM proposals WHERE id = ?1",
            [proposal_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .optional()?;

    let (id, actor_id, source_ref, ops_str, status, created_at, applied_at) =
        row.ok_or_else(|| DomainError::NotFound(format!("proposal '{proposal_id}' not found")))?;

    let operations: Vec<ProposalOperation> = serde_json::from_str(&ops_str)?;
    Ok(ProposalRecord {
        id,
        actor_id,
        source_ref,
        operations,
        status,
        created_at,
        applied_at,
    })
}

pub fn create_proposal(
    vault: &Vault,
    actor_id: &str,
    source_ref: Option<&str>,
    operations: Vec<ProposalOperation>,
) -> DomainResult<ProposalRecord> {
    let actor_id = validate_title(actor_id)?;
    validate_operations(&operations)?;

    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let id = Uuid::new_v4().to_string();
    let now = now_utc_rfc3339();
    let ops_json = serde_json::to_string(&operations)?;

    tx.execute(
        "INSERT INTO proposals (id, actor_id, source_ref, operations_json, status, created_at, applied_at)
         VALUES (?1, ?2, ?3, ?4, 'pending', ?5, NULL)",
        params![id, actor_id, source_ref, ops_json, now],
    )?;

    let created = fetch_proposal_conn(&tx, &id)?;
    record_change_set(
        &tx,
        &Actor {
            actor_type: "agent".to_string(),
            actor_id,
        },
        source_ref,
        &format!("Created proposal '{id}' with {} operation(s)", created.operations.len()),
        &[ChangeEntry {
            entity_or_relation_id: id,
            operation: "proposal.create".to_string(),
            before_json: None,
            after_json: Some(serde_json::to_value(&created)?),
        }],
    )?;

    tx.commit()?;
    Ok(created)
}

pub fn list_proposals(
    vault: &Vault,
    status_filter: Option<&str>,
) -> DomainResult<Vec<ProposalRecord>> {
    let conn = vault.connect()?;
    let mut sql = String::from(
        "SELECT id, actor_id, source_ref, operations_json, status, created_at, applied_at
         FROM proposals",
    );
    if status_filter.is_some() {
        sql.push_str(" WHERE status = ?1");
    }
    sql.push_str(" ORDER BY created_at DESC, rowid DESC LIMIT 200");

    let mut stmt = conn.prepare(&sql)?;
    let rows = if let Some(st) = status_filter {
        stmt.query_map([st], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, Option<String>>(6)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?
    } else {
        stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, Option<String>>(6)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?
    };

    let mut out = Vec::with_capacity(rows.len());
    for (id, actor_id, source_ref, ops_str, status, created_at, applied_at) in rows {
        let operations: Vec<ProposalOperation> = serde_json::from_str(&ops_str)?;
        out.push(ProposalRecord {
            id,
            actor_id,
            source_ref,
            operations,
            status,
            created_at,
            applied_at,
        });
    }
    Ok(out)
}

pub fn preview_proposal(vault: &Vault, proposal_id: &str) -> DomainResult<ProposalPreview> {
    let conn = vault.connect()?;
    let proposal = fetch_proposal_conn(&conn, proposal_id)?;

    let mut items = Vec::with_capacity(proposal.operations.len());
    let mut pending_creates: HashMap<String, EntityType> = HashMap::new();
    let mut conflict_count = 0usize;
    let mut invalid_count = 0usize;
    let mut valid_count = 0usize;

    for op in &proposal.operations {
        if is_op_already_applied(&conn, &op.operation_id)? {
            items.push(ProposalDiffItem {
                operation_id: op.operation_id.clone(),
                kind: op.kind.clone(),
                target_id: op
                    .payload
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
                reason: op.reason.clone(),
                before: None,
                after: None,
                status: "duplicate".to_string(),
                message: Some("operation_id already applied (idempotent skip)".to_string()),
            });
            continue;
        }

        let diff = preview_single_op(&conn, op, &mut pending_creates);
        match diff.status.as_str() {
            "conflict" => conflict_count += 1,
            "invalid" => invalid_count += 1,
            "valid" => valid_count += 1,
            _ => {}
        }
        items.push(diff);
    }

    let can_apply =
        proposal.status == "pending" && valid_count > 0 && conflict_count == 0 && invalid_count == 0;

    Ok(ProposalPreview {
        proposal_id: proposal.id,
        status: proposal.status,
        items,
        can_apply,
        conflict_count,
    })
}

fn preview_single_op(
    conn: &Connection,
    op: &ProposalOperation,
    pending_creates: &mut HashMap<String, EntityType>,
) -> ProposalDiffItem {
    let target_id = op
        .payload
        .get("id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    match op.kind.as_str() {
        "entity.create" => match serde_json::from_value::<CreateEntityInput>(op.payload.clone()) {
            Ok(input) => {
                if let Err(e) = validate_title(&input.title)
                    .and_then(|_| validate_priority(input.priority))
                    .and_then(|_| {
                        let st = input
                            .status
                            .as_deref()
                            .unwrap_or_else(|| input.entity_type.default_status());
                        input.entity_type.validate_status(st)
                    })
                {
                    return ProposalDiffItem {
                        operation_id: op.operation_id.clone(),
                        kind: op.kind.clone(),
                        target_id: None,
                        reason: op.reason.clone(),
                        before: None,
                        after: Some(op.payload.clone()),
                        status: "invalid".to_string(),
                        message: Some(e.to_string()),
                    };
                }
                pending_creates.insert(op.operation_id.clone(), input.entity_type);
                ProposalDiffItem {
                    operation_id: op.operation_id.clone(),
                    kind: op.kind.clone(),
                    target_id: None,
                    reason: op.reason.clone(),
                    before: None,
                    after: Some(op.payload.clone()),
                    status: "valid".to_string(),
                    message: None,
                }
            }
            Err(e) => ProposalDiffItem {
                operation_id: op.operation_id.clone(),
                kind: op.kind.clone(),
                target_id: None,
                reason: op.reason.clone(),
                before: None,
                after: None,
                status: "invalid".to_string(),
                message: Some(format!("invalid entity.create payload: {e}")),
            },
        },
        "entity.update" => {
            let Some(id) = op.payload.get("id").and_then(|v| v.as_str()) else {
                return invalid_diff(op, None, "missing 'id'");
            };
            let Some(exp_rev) = op.payload.get("expected_revision").and_then(|v| v.as_i64()) else {
                return invalid_diff(op, Some(id.to_string()), "missing 'expected_revision'");
            };
            let before = match fetch_entity_conn(conn, id) {
                Ok(e) => e,
                Err(e) => return invalid_diff(op, Some(id.to_string()), &e.to_string()),
            };
            let before_val = serde_json::to_value(&before).ok();
            if before.entity.revision != exp_rev {
                return ProposalDiffItem {
                    operation_id: op.operation_id.clone(),
                    kind: op.kind.clone(),
                    target_id: Some(id.to_string()),
                    reason: op.reason.clone(),
                    before: before_val,
                    after: Some(op.payload.clone()),
                    status: "conflict".to_string(),
                    message: Some(format!(
                        "stale revision: expected {exp_rev}, current {}",
                        before.entity.revision
                    )),
                };
            }
            ProposalDiffItem {
                operation_id: op.operation_id.clone(),
                kind: op.kind.clone(),
                target_id: Some(id.to_string()),
                reason: op.reason.clone(),
                before: before_val,
                after: Some(op.payload.clone()),
                status: "valid".to_string(),
                message: None,
            }
        }
        "entity.archive" => {
            let Some(id) = op.payload.get("id").and_then(|v| v.as_str()) else {
                return invalid_diff(op, None, "missing 'id'");
            };
            let Some(exp_rev) = op.payload.get("expected_revision").and_then(|v| v.as_i64()) else {
                return invalid_diff(op, Some(id.to_string()), "missing 'expected_revision'");
            };
            let before = match fetch_entity_conn(conn, id) {
                Ok(e) => e,
                Err(e) => return invalid_diff(op, Some(id.to_string()), &e.to_string()),
            };
            let before_val = serde_json::to_value(&before).ok();
            if before.entity.revision != exp_rev {
                return ProposalDiffItem {
                    operation_id: op.operation_id.clone(),
                    kind: op.kind.clone(),
                    target_id: Some(id.to_string()),
                    reason: op.reason.clone(),
                    before: before_val,
                    after: Some(json!({ "archived": true })),
                    status: "conflict".to_string(),
                    message: Some(format!(
                        "stale revision: expected {exp_rev}, current {}",
                        before.entity.revision
                    )),
                };
            }
            ProposalDiffItem {
                operation_id: op.operation_id.clone(),
                kind: op.kind.clone(),
                target_id: Some(id.to_string()),
                reason: op.reason.clone(),
                before: before_val,
                after: Some(json!({ "archived": true })),
                status: "valid".to_string(),
                message: None,
            }
        }
        "task.transition" => {
            let Some(id) = op.payload.get("id").and_then(|v| v.as_str()) else {
                return invalid_diff(op, None, "missing 'id'");
            };
            let Some(exp_rev) = op.payload.get("expected_revision").and_then(|v| v.as_i64()) else {
                return invalid_diff(op, Some(id.to_string()), "missing 'expected_revision'");
            };
            let Some(st_str) = op.payload.get("status").and_then(|v| v.as_str()) else {
                return invalid_diff(op, Some(id.to_string()), "missing 'status'");
            };
            if let Err(e) = TaskStatus::parse(st_str) {
                return invalid_diff(op, Some(id.to_string()), &e.to_string());
            }
            let before = match fetch_entity_conn(conn, id) {
                Ok(e) => e,
                Err(e) => return invalid_diff(op, Some(id.to_string()), &e.to_string()),
            };
            let before_val = serde_json::to_value(&before).ok();
            if before.entity.entity_type != EntityType::Task {
                return invalid_diff(op, Some(id.to_string()), "target entity is not a task");
            }
            if before.entity.revision != exp_rev {
                return ProposalDiffItem {
                    operation_id: op.operation_id.clone(),
                    kind: op.kind.clone(),
                    target_id: Some(id.to_string()),
                    reason: op.reason.clone(),
                    before: before_val,
                    after: Some(json!({ "status": st_str })),
                    status: "conflict".to_string(),
                    message: Some(format!(
                        "stale revision: expected {exp_rev}, current {}",
                        before.entity.revision
                    )),
                };
            }
            ProposalDiffItem {
                operation_id: op.operation_id.clone(),
                kind: op.kind.clone(),
                target_id: Some(id.to_string()),
                reason: op.reason.clone(),
                before: before_val,
                after: Some(json!({ "status": st_str })),
                status: "valid".to_string(),
                message: None,
            }
        }
        "relation.create" => match serde_json::from_value::<CreateRelationInput>(op.payload.clone())
        {
            Ok(input) => {
                let src_ref = input.source_id.strip_prefix("$ref:");
                let dst_ref = input.target_id.strip_prefix("$ref:");

                let src_type = if let Some(ref_id) = src_ref {
                    match pending_creates.get(ref_id) {
                        Some(t) => *t,
                        None => {
                            return invalid_diff(
                                op,
                                None,
                                &format!("unresolved $ref:{ref_id} in source_id"),
                            );
                        }
                    }
                } else {
                    match fetch_entity_conn(conn, &input.source_id) {
                        Ok(s) => s.entity.entity_type,
                        Err(e) => return invalid_diff(op, None, &e.to_string()),
                    }
                };

                let dst_type = if let Some(ref_id) = dst_ref {
                    match pending_creates.get(ref_id) {
                        Some(t) => *t,
                        None => {
                            return invalid_diff(
                                op,
                                None,
                                &format!("unresolved $ref:{ref_id} in target_id"),
                            );
                        }
                    }
                } else {
                    match fetch_entity_conn(conn, &input.target_id) {
                        Ok(t) => t.entity.entity_type,
                        Err(e) => return invalid_diff(op, None, &e.to_string()),
                    }
                };

                if input.rel_type == RelationType::DependsOn
                    && (src_type != EntityType::Task || dst_type != EntityType::Task)
                {
                    return invalid_diff(op, None, "depends_on requires task entities");
                }
                if input.rel_type.requires_acyclic() {
                    if input.source_id == input.target_id {
                        return invalid_diff(op, None, "relation would create a cycle");
                    }
                    if src_ref.is_none()
                        && dst_ref.is_none()
                        && check_reachable(
                            conn,
                            &input.target_id,
                            &input.source_id,
                            input.rel_type,
                        )
                        .unwrap_or(false)
                    {
                        return invalid_diff(op, None, "relation would create a cycle");
                    }
                }
                ProposalDiffItem {
                    operation_id: op.operation_id.clone(),
                    kind: op.kind.clone(),
                    target_id: None,
                    reason: op.reason.clone(),
                    before: None,
                    after: Some(op.payload.clone()),
                    status: "valid".to_string(),
                    message: None,
                }
            }
            Err(e) => invalid_diff(op, None, &format!("invalid relation.create payload: {e}")),
        },
        "relation.delete" => {
            let Some(id) = op.payload.get("id").and_then(|v| v.as_str()) else {
                return invalid_diff(op, None, "missing 'id'");
            };
            let exists: Option<String> = conn
                .query_row("SELECT id FROM relations WHERE id = ?1", [id], |r| r.get(0))
                .optional()
                .ok()
                .flatten();
            if exists.is_none() {
                return invalid_diff(op, Some(id.to_string()), "relation not found");
            }
            ProposalDiffItem {
                operation_id: op.operation_id.clone(),
                kind: op.kind.clone(),
                target_id: Some(id.to_string()),
                reason: op.reason.clone(),
                before: Some(json!({ "id": id })),
                after: None,
                status: "valid".to_string(),
                message: None,
            }
        }
        _ => invalid_diff(op, target_id, "unsupported operation kind"),
    }
}

fn invalid_diff(op: &ProposalOperation, target_id: Option<String>, msg: &str) -> ProposalDiffItem {
    ProposalDiffItem {
        operation_id: op.operation_id.clone(),
        kind: op.kind.clone(),
        target_id,
        reason: op.reason.clone(),
        before: None,
        after: Some(op.payload.clone()),
        status: "invalid".to_string(),
        message: Some(msg.to_string()),
    }
}

pub fn apply_proposal(
    vault: &Vault,
    proposal_id: &str,
    selected_operation_ids: Option<Vec<String>>,
    approver: &Actor,
) -> DomainResult<ProposalRecord> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let proposal = fetch_proposal_conn(&tx, proposal_id)?;
    if proposal.status != "pending" {
        return Err(DomainError::Conflict(format!(
            "proposal '{proposal_id}' has status '{}' and cannot be applied",
            proposal.status
        )));
    }

    let selected_set: Option<HashSet<String>> =
        selected_operation_ids.map(|list| list.into_iter().collect());

    let now = now_utc_rfc3339();
    let mut change_entries = Vec::new();
    let mut created_ids: HashMap<String, String> = HashMap::new();

    for op in &proposal.operations {
        if let Some(ref set) = selected_set {
            if !set.contains(&op.operation_id) {
                continue;
            }
        }

        if is_op_already_applied(&tx, &op.operation_id)? {
            continue;
        }

        let entry = apply_single_op_tx(&tx, op, &now, &proposal.actor_id, &mut created_ids)?;
        change_entries.push(entry);

        let key = format!("applied_op:{}", op.operation_id);
        tx.execute(
            "INSERT INTO settings (key, value_json) VALUES (?1, ?2)",
            params![key, serde_json::to_string(&json!({ "proposal_id": proposal_id, "applied_at": now }))?],
        )?;
    }

    tx.execute(
        "UPDATE proposals SET status = 'applied', applied_at = ?1 WHERE id = ?2",
        params![now, proposal_id],
    )?;

    let source_ref = format!("proposal:{proposal_id}");
    record_change_set(
        &tx,
        &Actor {
            actor_type: "agent_proposal".to_string(),
            actor_id: proposal.actor_id.clone(),
        },
        Some(&source_ref),
        &format!(
            "Applied proposal '{proposal_id}' ({} op(s), approved by {})",
            change_entries.len(),
            approver.actor_id
        ),
        &change_entries,
    )?;

    let updated = fetch_proposal_conn(&tx, proposal_id)?;
    tx.commit()?;
    Ok(updated)
}

fn resolve_entity_ref(raw: &str, created_ids: &HashMap<String, String>) -> DomainResult<String> {
    if let Some(op_id) = raw.strip_prefix("$ref:") {
        created_ids.get(op_id).cloned().ok_or_else(|| {
            DomainError::Validation(format!(
                "unresolved '$ref:{op_id}': referenced entity.create operation was not applied in this proposal"
            ))
        })
    } else {
        Ok(raw.to_string())
    }
}

fn apply_single_op_tx(
    tx: &Connection,
    op: &ProposalOperation,
    now: &str,
    actor_id: &str,
    created_ids: &mut HashMap<String, String>,
) -> DomainResult<ChangeEntry> {
    match op.kind.as_str() {
        "entity.create" => {
            let input: CreateEntityInput = serde_json::from_value(op.payload.clone())?;
            let title = validate_title(&input.title)?;
            validate_priority(input.priority)?;
            let status = input
                .status
                .unwrap_or_else(|| input.entity_type.default_status().to_string());
            input.entity_type.validate_status(&status)?;
            let mut props =
                validate_properties_object(input.properties_json.unwrap_or_else(|| json!({})))?;
            if let Value::Object(ref mut map) = props {
                map.entry("created_by_type".to_string())
                    .or_insert_with(|| json!("agent"));
                map.entry("created_by_id".to_string())
                    .or_insert_with(|| json!(actor_id));
            }
            let id = Uuid::new_v4().to_string();
            let desc = input.description.unwrap_or_default();

            tx.execute(
                "INSERT INTO entities (id, type, title, description, status, priority, properties_json,
                                       created_at, updated_at, archived_at, revision)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, 1)",
                params![
                    id,
                    input.entity_type.as_str(),
                    title,
                    desc,
                    status,
                    input.priority,
                    serde_json::to_string(&props)?,
                    now,
                    now
                ],
            )?;

            // Auto-place AI-created entities onto the dedicated AI Workspace board.
            tx.execute(
                "INSERT OR IGNORE INTO workspaces (id, name, mode, root_entity_id, query_json, viewport_json)
                 VALUES ('ai-workspace', 'AI Workspace', 'manual', NULL, '{\"freeform\":true,\"ai_only\":true}', '{\"x\":0,\"y\":0,\"zoom\":1}')",
                [],
            )?;
            let existing_count: i64 = tx.query_row(
                "SELECT COUNT(*) FROM canvas_positions WHERE workspace_id = 'ai-workspace'",
                [],
                |r| r.get(0),
            )?;
            let col = (existing_count % 4) as f64;
            let row = (existing_count / 4) as f64;
            tx.execute(
                "INSERT OR IGNORE INTO canvas_positions (workspace_id, entity_id, x, y, width, height, pinned)
                 VALUES ('ai-workspace', ?1, ?2, ?3, NULL, NULL, 0)",
                params![id, 80.0 + col * 300.0, 80.0 + row * 170.0],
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
                let completed_at = if status == "done" { Some(now) } else { None };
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

            if let Some(md) = input.markdown {
                tx.execute(
                    "INSERT INTO documents (entity_id, markdown, revision) VALUES (?1, ?2, 1)",
                    params![id, md],
                )?;
            }

            sync_fts_entity(tx, &id)?;
            let created = fetch_entity_conn(tx, &id)?;
            created_ids.insert(op.operation_id.clone(), id.clone());
            Ok(ChangeEntry {
                entity_or_relation_id: id,
                operation: "entity.create".to_string(),
                before_json: None,
                after_json: Some(serde_json::to_value(&created)?),
            })
        }
        "entity.update" => {
            let id = op
                .payload
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| DomainError::Validation("missing 'id'".to_string()))?;
            let exp_rev = op
                .payload
                .get("expected_revision")
                .and_then(|v| v.as_i64())
                .ok_or_else(|| {
                    DomainError::Validation("missing 'expected_revision'".to_string())
                })?;
            let patch: UpdateEntityInput = serde_json::from_value(op.payload.clone())?;
            let before = fetch_entity_conn(tx, id)?;
            if before.entity.revision != exp_rev {
                return Err(DomainError::Conflict(format!(
                    "revision mismatch for entity '{id}': expected {exp_rev}, actual {}",
                    before.entity.revision
                )));
            }
            let target_type = patch.entity_type.unwrap_or(before.entity.entity_type);
            let new_title = match patch.title {
                Some(t) => validate_title(&t)?,
                None => before.entity.title.clone(),
            };
            let new_desc = patch
                .description
                .unwrap_or_else(|| before.entity.description.clone());
            let new_status = match patch.status {
                Some(s) => {
                    target_type.validate_status(&s)?;
                    s
                }
                None => before.entity.status.clone(),
            };
            let new_priority = match patch.priority {
                Some(p) => {
                    validate_priority(p)?;
                    p
                }
                None => before.entity.priority,
            };
            let new_props = match patch.properties_json {
                Some(v) => validate_properties_object(v)?,
                None => before.entity.properties_json.clone(),
            };
            let next_rev = before.entity.revision + 1;

            tx.execute(
                "UPDATE entities
                 SET type = ?1, title = ?2, description = ?3, status = ?4, priority = ?5,
                     properties_json = ?6, updated_at = ?7, revision = ?8
                 WHERE id = ?9",
                params![
                    target_type.as_str(),
                    new_title,
                    new_desc,
                    new_status,
                    new_priority,
                    serde_json::to_string(&new_props)?,
                    now,
                    next_rev,
                    id
                ],
            )?;

            if target_type == EntityType::Task {
                let mut td = before.task_details.clone().unwrap_or_else(|| TaskDetails {
                    entity_id: id.to_string(),
                    ..Default::default()
                });
                if let Some(tp) = patch.task_details {
                    if let Some(dd) = tp.due_date {
                        td.due_date = dd.as_deref().map(validate_date_only).transpose()?;
                    }
                    if let Some(wr) = tp.waiting_reason {
                        td.waiting_reason = wr;
                    }
                }
                if before.entity.status != new_status {
                    if new_status == "done" {
                        td.completed_at = Some(now.to_string());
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
                        waiting_reason = excluded.waiting_reason,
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

            sync_fts_entity(tx, id)?;
            let after = fetch_entity_conn(tx, id)?;
            Ok(ChangeEntry {
                entity_or_relation_id: id.to_string(),
                operation: "entity.update".to_string(),
                before_json: Some(serde_json::to_value(&before)?),
                after_json: Some(serde_json::to_value(&after)?),
            })
        }
        "entity.archive" => {
            let id = op
                .payload
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| DomainError::Validation("missing 'id'".to_string()))?;
            let exp_rev = op
                .payload
                .get("expected_revision")
                .and_then(|v| v.as_i64())
                .ok_or_else(|| {
                    DomainError::Validation("missing 'expected_revision'".to_string())
                })?;
            let before = fetch_entity_conn(tx, id)?;
            if before.entity.revision != exp_rev {
                return Err(DomainError::Conflict(format!(
                    "revision mismatch for entity '{id}': expected {exp_rev}, actual {}",
                    before.entity.revision
                )));
            }
            let next_rev = before.entity.revision + 1;
            tx.execute(
                "UPDATE entities SET archived_at = ?1, updated_at = ?2, revision = ?3 WHERE id = ?4",
                params![now, now, next_rev, id],
            )?;
            let after = fetch_entity_conn(tx, id)?;
            Ok(ChangeEntry {
                entity_or_relation_id: id.to_string(),
                operation: "entity.archive".to_string(),
                before_json: Some(serde_json::to_value(&before)?),
                after_json: Some(serde_json::to_value(&after)?),
            })
        }
        "task.transition" => {
            let id = op
                .payload
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| DomainError::Validation("missing 'id'".to_string()))?;
            let exp_rev = op
                .payload
                .get("expected_revision")
                .and_then(|v| v.as_i64())
                .ok_or_else(|| {
                    DomainError::Validation("missing 'expected_revision'".to_string())
                })?;
            let status_str = op
                .payload
                .get("status")
                .and_then(|v| v.as_str())
                .ok_or_else(|| DomainError::Validation("missing 'status'".to_string()))?;
            let new_status = TaskStatus::parse(status_str)?;
            let before = fetch_entity_conn(tx, id)?;
            if before.entity.entity_type != EntityType::Task {
                return Err(DomainError::Validation(
                    "task.transition only applies to task entities".to_string(),
                ));
            }
            if before.entity.revision != exp_rev {
                return Err(DomainError::Conflict(format!(
                    "revision mismatch for task '{id}': expected {exp_rev}, actual {}",
                    before.entity.revision
                )));
            }
            let next_rev = before.entity.revision + 1;
            let completed_at = if new_status == TaskStatus::Done {
                Some(now)
            } else {
                None
            };
            tx.execute(
                "UPDATE entities SET status = ?1, updated_at = ?2, revision = ?3 WHERE id = ?4",
                params![new_status.as_str(), now, next_rev, id],
            )?;
            tx.execute(
                "INSERT INTO task_details (entity_id, completed_at) VALUES (?1, ?2)
                 ON CONFLICT(entity_id) DO UPDATE SET completed_at = excluded.completed_at",
                params![id, completed_at],
            )?;
            let after = fetch_entity_conn(tx, id)?;
            Ok(ChangeEntry {
                entity_or_relation_id: id.to_string(),
                operation: "task.transition".to_string(),
                before_json: Some(serde_json::to_value(&before)?),
                after_json: Some(serde_json::to_value(&after)?),
            })
        }
        "relation.create" => {
            let input: CreateRelationInput = serde_json::from_value(op.payload.clone())?;
            let source_id = resolve_entity_ref(&input.source_id, created_ids)?;
            let target_id = resolve_entity_ref(&input.target_id, created_ids)?;
            let props =
                validate_properties_object(input.properties_json.unwrap_or_else(|| json!({})))?;
            let src = fetch_entity_conn(tx, &source_id)?;
            let dst = fetch_entity_conn(tx, &target_id)?;
            if input.rel_type == RelationType::DependsOn
                && (src.entity.entity_type != EntityType::Task
                    || dst.entity.entity_type != EntityType::Task)
            {
                return Err(DomainError::Validation(
                    "depends_on relations are only allowed between task entities".to_string(),
                ));
            }
            if input.rel_type.requires_acyclic() {
                if source_id == target_id
                    || check_reachable(tx, &target_id, &source_id, input.rel_type)?
                {
                    return Err(DomainError::Cycle(
                        "adding relation would create a cycle".to_string(),
                    ));
                }
            }
            let dup: bool = tx
                .query_row(
                    "SELECT 1 FROM relations WHERE source_id = ?1 AND target_id = ?2 AND type = ?3",
                    params![source_id, target_id, input.rel_type.as_str()],
                    |_| Ok(true),
                )
                .optional()?
                .unwrap_or(false);
            if dup {
                return Err(DomainError::Conflict("relation already exists".to_string()));
            }
            let id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO relations (id, source_id, target_id, type, properties_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    id,
                    source_id,
                    target_id,
                    input.rel_type.as_str(),
                    serde_json::to_string(&props)?,
                    now
                ],
            )?;
            let rel = Relation {
                id: id.clone(),
                source_id,
                target_id,
                rel_type: input.rel_type,
                properties_json: props,
                created_at: now.to_string(),
            };
            Ok(ChangeEntry {
                entity_or_relation_id: id,
                operation: "relation.create".to_string(),
                before_json: None,
                after_json: Some(serde_json::to_value(&rel)?),
            })
        }
        "relation.delete" => {
            let id = op
                .payload
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| DomainError::Validation("missing 'id'".to_string()))?;
            let existing: Option<(String, String, String, String, String, String)> = tx
                .query_row(
                    "SELECT id, source_id, target_id, type, properties_json, created_at
                     FROM relations WHERE id = ?1",
                    [id],
                    |r| {
                        Ok((
                            r.get(0)?,
                            r.get(1)?,
                            r.get(2)?,
                            r.get(3)?,
                            r.get(4)?,
                            r.get(5)?,
                        ))
                    },
                )
                .optional()?;
            let (rid, src, dst, rt, pj, cat) = existing
                .ok_or_else(|| DomainError::NotFound(format!("relation '{id}' not found")))?;
            tx.execute("DELETE FROM relations WHERE id = ?1", [id])?;
            Ok(ChangeEntry {
                entity_or_relation_id: rid.clone(),
                operation: "relation.delete".to_string(),
                before_json: Some(json!({
                    "id": rid,
                    "source_id": src,
                    "target_id": dst,
                    "type": rt,
                    "properties_json": serde_json::from_str::<Value>(&pj).unwrap_or(json!({})),
                    "created_at": cat,
                })),
                after_json: None,
            })
        }
        other => Err(DomainError::Validation(format!(
            "unsupported proposal operation kind '{other}'"
        ))),
    }
}

pub fn reject_proposal(
    vault: &Vault,
    proposal_id: &str,
    actor: &Actor,
) -> DomainResult<ProposalRecord> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before = fetch_proposal_conn(&tx, proposal_id)?;
    if before.status != "pending" {
        return Err(DomainError::Conflict(format!(
            "proposal '{proposal_id}' is '{}', not pending",
            before.status
        )));
    }

    tx.execute(
        "UPDATE proposals SET status = 'rejected' WHERE id = ?1",
        [proposal_id],
    )?;

    let after = fetch_proposal_conn(&tx, proposal_id)?;
    record_change_set(
        &tx,
        actor,
        Some(&format!("proposal:{proposal_id}")),
        &format!("Rejected proposal '{proposal_id}'"),
        &[ChangeEntry {
            entity_or_relation_id: proposal_id.to_string(),
            operation: "proposal.reject".to_string(),
            before_json: Some(serde_json::to_value(&before)?),
            after_json: Some(serde_json::to_value(&after)?),
        }],
    )?;

    tx.commit()?;
    Ok(after)
}
