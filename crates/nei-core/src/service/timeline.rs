use std::collections::HashSet;

use crate::db::Vault;
use crate::error::DomainResult;
use crate::model::{EntityFilter, EntityType, TimelineFilter, TimelineItem};
use crate::service::entity::list_entities_conn;
use crate::service::relation::list_relations;
use crate::model::RelationFilter;

pub fn query_timeline(vault: &Vault, filter: TimelineFilter) -> DomainResult<Vec<TimelineItem>> {
    let conn = vault.connect()?;
    let entities = list_entities_conn(
        &conn,
        EntityFilter {
            types: filter.types.clone(),
            include_archived: false,
            limit: Some(1000),
            ..Default::default()
        },
    )?;

    let related_ids: Option<HashSet<String>> = if let Some(ref target_entity) = filter.entity_id {
        let rels = list_relations(
            vault,
            RelationFilter {
                entity_id: Some(target_entity.clone()),
                ..Default::default()
            },
        )?;
        let mut set = HashSet::new();
        set.insert(target_entity.clone());
        for r in rels {
            set.insert(r.source_id);
            set.insert(r.target_id);
        }
        Some(set)
    } else {
        None
    };

    let mut task_dates_stmt = conn.prepare(
        "SELECT entity_id, due_date, due_at, scheduled_at, completed_at FROM task_details",
    )?;
    let mut task_dates = std::collections::HashMap::new();
    let rows = task_dates_stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<String>>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, Option<String>>(3)?,
            row.get::<_, Option<String>>(4)?,
        ))
    })?;
    for r in rows {
        let (eid, dd, da, sa, ca) = r?;
        task_dates.insert(eid, (dd, da, sa, ca));
    }

    let mut items = Vec::new();
    for ent in entities {
        if let Some(ref rel_set) = related_ids {
            if !rel_set.contains(&ent.id) {
                continue;
            }
        }

        match ent.entity_type {
            EntityType::Log => {
                let ts = ent
                    .properties_json
                    .get("event_at")
                    .and_then(|v| v.as_str())
                    .unwrap_or(&ent.created_at)
                    .to_string();
                items.push(TimelineItem {
                    id: format!("log:{}", ent.id),
                    entity_id: ent.id,
                    entity_type: ent.entity_type,
                    title: ent.title,
                    status: ent.status,
                    timestamp: ts,
                    kind: "historical_log".to_string(),
                    detail: if ent.description.is_empty() {
                        None
                    } else {
                        Some(ent.description)
                    },
                });
            }
            EntityType::Event => {
                let ts = ent
                    .properties_json
                    .get("start_at")
                    .or_else(|| ent.properties_json.get("event_at"))
                    .and_then(|v| v.as_str())
                    .unwrap_or(&ent.created_at)
                    .to_string();
                items.push(TimelineItem {
                    id: format!("event:{}", ent.id),
                    entity_id: ent.id,
                    entity_type: ent.entity_type,
                    title: ent.title,
                    status: ent.status,
                    timestamp: ts,
                    kind: "scheduled_event".to_string(),
                    detail: if ent.description.is_empty() {
                        None
                    } else {
                        Some(ent.description)
                    },
                });
            }
            EntityType::Task => {
                if let Some((due_date, due_at, scheduled_at, completed_at)) =
                    task_dates.get(&ent.id)
                {
                    if let Some(comp) = completed_at {
                        items.push(TimelineItem {
                            id: format!("task-done:{}", ent.id),
                            entity_id: ent.id.clone(),
                            entity_type: ent.entity_type,
                            title: ent.title.clone(),
                            status: ent.status.clone(),
                            timestamp: comp.clone(),
                            kind: "historical_log".to_string(),
                            detail: Some("Completed task".to_string()),
                        });
                    } else if let Some(sched) = scheduled_at {
                        items.push(TimelineItem {
                            id: format!("task-sched:{}", ent.id),
                            entity_id: ent.id.clone(),
                            entity_type: ent.entity_type,
                            title: ent.title.clone(),
                            status: ent.status.clone(),
                            timestamp: sched.clone(),
                            kind: "scheduled_event".to_string(),
                            detail: Some("Scheduled task".to_string()),
                        });
                    } else if let Some(due) = due_at.clone().or_else(|| {
                        due_date.as_ref().map(|d| format!("{d}T00:00:00Z"))
                    }) {
                        items.push(TimelineItem {
                            id: format!("task-due:{}", ent.id),
                            entity_id: ent.id,
                            entity_type: ent.entity_type,
                            title: ent.title,
                            status: ent.status,
                            timestamp: due,
                            kind: "scheduled_event".to_string(),
                            detail: Some("Task deadline".to_string()),
                        });
                    }
                }
            }
            _ => {}
        }
    }

    items.retain(|item| {
        if let Some(ref kind) = filter.kind {
            if &item.kind != kind {
                return false;
            }
        }
        if let Some(ref from) = filter.from {
            if item.timestamp.as_str() < from.as_str() {
                return false;
            }
        }
        if let Some(ref to) = filter.to {
            if item.timestamp.as_str() > to.as_str() {
                return false;
            }
        }
        true
    });

    items.sort_by(|a, b| b.timestamp.cmp(&a.timestamp).then_with(|| a.id.cmp(&b.id)));
    let limit = filter.limit.unwrap_or(200).clamp(1, 1000) as usize;
    items.truncate(limit);
    Ok(items)
}
