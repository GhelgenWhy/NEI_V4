use std::collections::{HashSet, VecDeque};

use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Row};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{
    now_utc_rfc3339, validate_properties_object, Actor, CreateRelationInput, EntityType, Relation,
    RelationFilter, RelationType,
};
use crate::service::audit::{record_change_set, ChangeEntry};
use crate::service::entity::fetch_entity_conn;

fn row_to_relation(row: &Row<'_>) -> rusqlite::Result<Relation> {
    let rel_str: String = row.get(3)?;
    let props_str: String = row.get(4)?;
    let rel_type = RelationType::parse(&rel_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(
            3,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                e.to_string(),
            )),
        )
    })?;
    let properties_json: Value = serde_json::from_str(&props_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(
            4,
            rusqlite::types::Type::Text,
            Box::new(e),
        )
    })?;

    Ok(Relation {
        id: row.get(0)?,
        source_id: row.get(1)?,
        target_id: row.get(2)?,
        rel_type,
        properties_json,
        created_at: row.get(5)?,
    })
}

pub(crate) fn check_reachable(
    conn: &Connection,
    start_id: &str,
    goal_id: &str,
    rel_type: RelationType,
) -> DomainResult<bool> {
    let mut visited = HashSet::new();
    let mut queue = VecDeque::new();
    visited.insert(start_id.to_string());
    queue.push_back(start_id.to_string());

    let mut stmt = conn.prepare_cached(
        "SELECT target_id FROM relations WHERE source_id = ?1 AND type = ?2",
    )?;

    while let Some(current) = queue.pop_front() {
        if current == goal_id {
            return Ok(true);
        }
        let next_ids: Vec<String> = stmt
            .query_map(params![current, rel_type.as_str()], |row| row.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        for next in next_ids {
            if visited.insert(next.clone()) {
                queue.push_back(next);
            }
        }
    }

    Ok(false)
}

pub fn create_relation(
    vault: &Vault,
    input: CreateRelationInput,
    actor: &Actor,
) -> DomainResult<Relation> {
    let properties =
        validate_properties_object(input.properties_json.unwrap_or_else(|| json!({})))?;
    let properties_str = serde_json::to_string(&properties)?;

    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let source = fetch_entity_conn(&tx, &input.source_id)?;
    let target = fetch_entity_conn(&tx, &input.target_id)?;

    if input.rel_type == RelationType::DependsOn
        && (source.entity.entity_type != EntityType::Task
            || target.entity.entity_type != EntityType::Task)
    {
        return Err(DomainError::Validation(
            "depends_on relations are only allowed between task entities".to_string(),
        ));
    }

    if input.rel_type.requires_acyclic() {
        if input.source_id == input.target_id {
            return Err(DomainError::Cycle(format!(
                "self-referential '{}' relation is not allowed",
                input.rel_type.as_str()
            )));
        }
        if check_reachable(&tx, &input.target_id, &input.source_id, input.rel_type)? {
            return Err(DomainError::Cycle(format!(
                "adding '{}' relation from '{}' to '{}' would create a cycle",
                input.rel_type.as_str(),
                input.source_id,
                input.target_id
            )));
        }
    }

    let duplicate_exists: bool = tx
        .query_row(
            "SELECT 1 FROM relations WHERE source_id = ?1 AND target_id = ?2 AND type = ?3",
            params![input.source_id, input.target_id, input.rel_type.as_str()],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false);

    if duplicate_exists {
        return Err(DomainError::Conflict(format!(
            "relation '{}' between '{}' and '{}' already exists",
            input.rel_type.as_str(),
            input.source_id,
            input.target_id
        )));
    }

    let id = Uuid::new_v4().to_string();
    let now = now_utc_rfc3339();

    tx.execute(
        "INSERT INTO relations (id, source_id, target_id, type, properties_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            id,
            input.source_id,
            input.target_id,
            input.rel_type.as_str(),
            properties_str,
            now
        ],
    )?;

    let created = tx.query_row(
        "SELECT id, source_id, target_id, type, properties_json, created_at
         FROM relations WHERE id = ?1",
        [&id],
        row_to_relation,
    )?;

    record_change_set(
        &tx,
        actor,
        None,
        &format!(
            "Created {} relation {} -> {}",
            created.rel_type.as_str(),
            created.source_id,
            created.target_id
        ),
        &[ChangeEntry {
            entity_or_relation_id: id,
            operation: "relation.create".to_string(),
            before_json: None,
            after_json: Some(serde_json::to_value(&created)?),
        }],
    )?;

    tx.commit()?;
    Ok(created)
}

pub fn delete_relation(vault: &Vault, id: &str, actor: &Actor) -> DomainResult<()> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let existing: Relation = tx
        .query_row(
            "SELECT id, source_id, target_id, type, properties_json, created_at
             FROM relations WHERE id = ?1",
            [id],
            row_to_relation,
        )
        .optional()?
        .ok_or_else(|| DomainError::NotFound(format!("relation '{id}' not found")))?;

    tx.execute("DELETE FROM relations WHERE id = ?1", [id])?;

    record_change_set(
        &tx,
        actor,
        None,
        &format!(
            "Deleted {} relation {} -> {}",
            existing.rel_type.as_str(),
            existing.source_id,
            existing.target_id
        ),
        &[ChangeEntry {
            entity_or_relation_id: id.to_string(),
            operation: "relation.delete".to_string(),
            before_json: Some(serde_json::to_value(&existing)?),
            after_json: None,
        }],
    )?;

    tx.commit()?;
    Ok(())
}

pub fn list_relations(vault: &Vault, filter: RelationFilter) -> DomainResult<Vec<Relation>> {
    let conn = vault.connect()?;
    let mut sql = String::from(
        "SELECT id, source_id, target_id, type, properties_json, created_at FROM relations",
    );
    let mut conditions: Vec<String> = Vec::new();
    let mut bind_values: Vec<rusqlite::types::Value> = Vec::new();

    if let Some(ref source_id) = filter.source_id {
        conditions.push("source_id = ?".to_string());
        bind_values.push(source_id.clone().into());
    }
    if let Some(ref target_id) = filter.target_id {
        conditions.push("target_id = ?".to_string());
        bind_values.push(target_id.clone().into());
    }
    if let Some(ref entity_id) = filter.entity_id {
        conditions.push("(source_id = ? OR target_id = ?)".to_string());
        bind_values.push(entity_id.clone().into());
        bind_values.push(entity_id.clone().into());
    }
    if let Some(rel_type) = filter.rel_type {
        conditions.push("type = ?".to_string());
        bind_values.push(rel_type.as_str().to_string().into());
    }

    if !conditions.is_empty() {
        sql.push_str(" WHERE ");
        sql.push_str(&conditions.join(" AND "));
    }

    sql.push_str(" ORDER BY created_at ASC, id ASC");

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(bind_values), row_to_relation)?;
    let mut result = Vec::new();
    for row in rows {
        result.push(row?);
    }
    Ok(result)
}
