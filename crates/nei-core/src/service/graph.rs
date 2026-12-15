use std::collections::{HashSet, VecDeque};

use chrono::{DateTime, Utc};
use rusqlite::{params_from_iter, Connection, OptionalExtension};
use serde_json::Value;

use crate::db::Vault;
use crate::error::DomainResult;
use crate::model::{
    Entity, EntityFilter, EntityType, GraphNode, GraphQueryInput, GraphQueryResult, Relation,
    RelationType,
};
use crate::service::entity::{fetch_entity_conn, list_entities_conn};
use crate::service::task_engine::compute_task_availability_conn;

fn is_quick_pad(entity: &Entity) -> bool {
    entity.properties_json.get("quick_pad") == Some(&Value::Bool(true))
}

pub fn query_graph(
    vault: &Vault,
    input: GraphQueryInput,
    now: DateTime<Utc>,
) -> DomainResult<GraphQueryResult> {
    let conn = vault.connect()?;
    let limit = input.limit.unwrap_or(200).clamp(1, 500) as usize;
    let allowed_rel_types: Option<HashSet<RelationType>> = input
        .relation_types
        .as_ref()
        .map(|list| list.iter().copied().collect());
    let allowed_entity_types: Option<HashSet<EntityType>> = input
        .entity_types
        .as_ref()
        .map(|list| list.iter().copied().collect());

    let mut truncated = false;
    let selected_entities: Vec<Entity> = if let Some(ref entity_ids) = input.entity_ids {
        let mut out = Vec::new();
        for id in entity_ids.iter().take(limit) {
            if let Ok(with_details) = fetch_entity_conn(&conn, id) {
                if !input.include_archived && with_details.entity.archived_at.is_some() {
                    continue;
                }
                if let Some(ref allowed) = allowed_entity_types {
                    if !allowed.contains(&with_details.entity.entity_type) {
                        continue;
                    }
                }
                out.push(with_details.entity);
            }
        }
        if entity_ids.len() > limit {
            truncated = true;
        }
        out
    } else if let Some(ref root_id) = input.root_id {
        let root = fetch_entity_conn(&conn, root_id)?.entity;
        let max_depth = input.depth.unwrap_or(2).min(5);

        let mut visited: HashSet<String> = HashSet::new();
        let mut queue: VecDeque<(String, u32)> = VecDeque::new();
        let mut collected: Vec<Entity> = Vec::new();

        visited.insert(root.id.clone());
        queue.push_back((root.id.clone(), 0));
        collected.push(root);

        while let Some((current_id, depth)) = queue.pop_front() {
            if depth >= max_depth || collected.len() >= limit {
                if collected.len() >= limit {
                    truncated = true;
                }
                continue;
            }

            let neighbors = fetch_neighbors_conn(&conn, &current_id, allowed_rel_types.as_ref())?;
            for neighbor_id in neighbors {
                if !visited.insert(neighbor_id.clone()) {
                    continue;
                }
                if collected.len() >= limit {
                    truncated = true;
                    break;
                }
                let neighbor = fetch_entity_conn(&conn, &neighbor_id)?.entity;
                if !input.include_archived && neighbor.archived_at.is_some() {
                    continue;
                }
                if let Some(ref allowed) = allowed_entity_types {
                    if !allowed.contains(&neighbor.entity_type) {
                        continue;
                    }
                }
                collected.push(neighbor);
                queue.push_back((neighbor_id, depth + 1));
            }
        }
        collected
    } else {
        let types = input.entity_types.clone().unwrap_or_else(|| {
            vec![EntityType::Area, EntityType::Goal, EntityType::Project]
        });
        let fetched = list_entities_conn(
            &conn,
            EntityFilter {
                types: Some(types),
                statuses: None,
                include_archived: input.include_archived,
                parent_id: None,
                limit: Some(1000),
                offset: Some(0),
            },
        )?;
        let filtered: Vec<Entity> = fetched
            .into_iter()
            .filter(|e| !is_quick_pad(e))
            .collect();
        if filtered.len() > limit {
            truncated = true;
        }
        filtered.into_iter().take(limit).collect()
    };

    let node_ids: HashSet<String> = selected_entities.iter().map(|e| e.id.clone()).collect();
    let mut nodes = Vec::with_capacity(selected_entities.len());

    for ent in selected_entities {
        let open_task_count = if matches!(
            ent.entity_type,
            EntityType::Area | EntityType::Goal | EntityType::Project
        ) {
            count_open_child_tasks(&conn, &ent.id)?
        } else {
            0
        };

        let availability = if ent.entity_type == EntityType::Task {
            let details = fetch_entity_conn(&conn, &ent.id)?;
            Some(compute_task_availability_conn(&conn, &details, now)?)
        } else {
            None
        };

        let is_quick_note = ent.entity_type == EntityType::Note
            || ent.properties_json.get("quick_note") == Some(&Value::Bool(true));
        let document_markdown = if is_quick_note {
            conn.query_row(
                "SELECT markdown FROM documents WHERE entity_id = ?1",
                [&ent.id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
        } else {
            None
        };

        nodes.push(GraphNode {
            entity: ent,
            open_task_count,
            availability,
            document_markdown,
        });
    }

    let edges = fetch_edges_between(&conn, &node_ids, allowed_rel_types.as_ref())?;

    Ok(GraphQueryResult {
        nodes,
        edges,
        truncated,
    })
}

fn fetch_neighbors_conn(
    conn: &Connection,
    entity_id: &str,
    allowed_rel_types: Option<&HashSet<RelationType>>,
) -> DomainResult<Vec<String>> {
    let mut stmt = conn.prepare_cached(
        "SELECT source_id, target_id, type FROM relations
         WHERE source_id = ?1 OR target_id = ?1
         ORDER BY created_at ASC, id ASC",
    )?;
    let rows = stmt.query_map([entity_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
        ))
    })?;

    let mut out = Vec::new();
    for r in rows {
        let (src, dst, rel_str) = r?;
        let rel_type = RelationType::parse(&rel_str)?;
        if let Some(allowed) = allowed_rel_types {
            if !allowed.contains(&rel_type) {
                continue;
            }
        }
        if src == entity_id {
            out.push(dst);
        } else {
            out.push(src);
        }
    }
    Ok(out)
}

fn count_open_child_tasks(conn: &Connection, parent_id: &str) -> DomainResult<usize> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*)
         FROM relations r
         INNER JOIN entities e ON e.id = r.target_id
         WHERE r.source_id = ?1 AND r.type = 'contains'
           AND e.type = 'task'
           AND e.archived_at IS NULL
           AND e.status NOT IN ('done', 'cancelled')",
        [parent_id],
        |row| row.get(0),
    )?;
    Ok(count.max(0) as usize)
}

fn fetch_edges_between(
    conn: &Connection,
    node_ids: &HashSet<String>,
    allowed_rel_types: Option<&HashSet<RelationType>>,
) -> DomainResult<Vec<Relation>> {
    if node_ids.is_empty() {
        return Ok(Vec::new());
    }

    let placeholders = vec!["?"; node_ids.len()].join(", ");
    let sql = format!(
        "SELECT id, source_id, target_id, type, properties_json, created_at
         FROM relations
         WHERE source_id IN ({placeholders}) AND target_id IN ({placeholders})
         ORDER BY created_at ASC, id ASC"
    );

    let mut bind_values: Vec<rusqlite::types::Value> = Vec::with_capacity(node_ids.len() * 2);
    for id in node_ids {
        bind_values.push(id.clone().into());
    }
    for id in node_ids {
        bind_values.push(id.clone().into());
    }

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(bind_values), |row| {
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
        let properties_json = serde_json::from_str(&props_str).map_err(|e| {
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
    })?;

    let mut edges = Vec::new();
    for r in rows {
        let edge = r?;
        if let Some(allowed) = allowed_rel_types {
            if !allowed.contains(&edge.rel_type) {
                continue;
            }
        }
        edges.push(edge);
    }
    Ok(edges)
}
