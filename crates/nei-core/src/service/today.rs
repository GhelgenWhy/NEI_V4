use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Duration, NaiveDate, Utc};

use crate::db::Vault;
use crate::error::DomainResult;
use crate::model::{
    validate_date_only, AvailableTaskItem, Entity, EntityFilter, EntityType, ProjectOverview,
    RelationFilter, RelationType, TaskAvailabilityState, TodaySummary,
};
use crate::service::entity::{is_entity_deactivated, list_entities};
use crate::service::relation::list_relations;
use crate::service::settings::get_setting;
use crate::service::task_engine::{
    compute_project_next_action, effective_deadline_sort_key, list_available_tasks,
};

fn compare_available_tasks(a: &AvailableTaskItem, b: &AvailableTaskItem) -> std::cmp::Ordering {
    let pa = a.entity.priority.unwrap_or(i64::MAX);
    let pb = b.entity.priority.unwrap_or(i64::MAX);
    let da = effective_deadline_sort_key(Some(&a.task_details)).unwrap_or(i64::MAX);
    let db = effective_deadline_sort_key(Some(&b.task_details)).unwrap_or(i64::MAX);
    (pa, da, &a.entity.created_at, &a.entity.id).cmp(&(
        pb,
        db,
        &b.entity.created_at,
        &b.entity.id,
    ))
}

fn is_overdue(item: &AvailableTaskItem, now: DateTime<Utc>, local_today: NaiveDate) -> bool {
    if matches!(
        item.availability.state,
        TaskAvailabilityState::Done
            | TaskAvailabilityState::Cancelled
            | TaskAvailabilityState::Archived
    ) {
        return false;
    }

    if let Some(ref due_at) = item.task_details.due_at {
        if let Ok(dt) = DateTime::parse_from_rfc3339(due_at) {
            return dt.with_timezone(&Utc) < now;
        }
    }
    if let Some(ref due_date) = item.task_details.due_date {
        if let Ok(d) = NaiveDate::parse_from_str(due_date, "%Y-%m-%d") {
            return d < local_today;
        }
    }
    false
}

fn is_upcoming_within_7d(
    item: &AvailableTaskItem,
    now: DateTime<Utc>,
    local_today: NaiveDate,
) -> bool {
    if is_overdue(item, now, local_today) {
        return false;
    }
    if matches!(
        item.availability.state,
        TaskAvailabilityState::Done
            | TaskAvailabilityState::Cancelled
            | TaskAvailabilityState::Archived
    ) {
        return false;
    }
    let window_end = local_today + Duration::days(7);

    if let Some(ref due_at) = item.task_details.due_at {
        if let Ok(dt) = DateTime::parse_from_rfc3339(due_at) {
            let utc_dt = dt.with_timezone(&Utc);
            return utc_dt >= now && utc_dt <= now + Duration::days(7);
        }
    }
    if let Some(ref due_date) = item.task_details.due_date {
        if let Ok(d) = NaiveDate::parse_from_str(due_date, "%Y-%m-%d") {
            return d >= local_today && d <= window_end;
        }
    }
    false
}

fn is_parent_closed_or_inactive(ent: &Entity) -> bool {
    ent.archived_at.is_some()
        || is_entity_deactivated(ent)
        || matches!(
            ent.status.as_str(),
            "completed" | "cancelled" | "on_hold" | "archived"
        )
}

fn has_only_closed_parents(
    entity_id: &str,
    contains_parents: &HashMap<String, Vec<String>>,
    entities_by_id: &HashMap<String, Entity>,
    visited: &mut HashSet<String>,
) -> bool {
    let Some(parents) = contains_parents.get(entity_id) else {
        return false;
    };
    if parents.is_empty() {
        return false;
    }
    if !visited.insert(entity_id.to_string()) {
        return false;
    }
    let all_closed = parents.iter().all(|pid| {
        if let Some(parent) = entities_by_id.get(pid) {
            is_parent_closed_or_inactive(parent)
                || has_only_closed_parents(pid, contains_parents, entities_by_id, visited)
        } else {
            false
        }
    });
    visited.remove(entity_id);
    all_closed
}

pub fn get_today_summary(
    vault: &Vault,
    now: DateTime<Utc>,
    local_date_str: Option<&str>,
) -> DomainResult<TodaySummary> {
    let local_today = match local_date_str {
        Some(s) => {
            let valid = validate_date_only(s)?;
            NaiveDate::parse_from_str(&valid, "%Y-%m-%d").unwrap_or_else(|_| now.date_naive())
        }
        None => now.date_naive(),
    };

    let focus_ids: HashSet<String> = get_setting(vault, "today_focus_ids")?
        .and_then(|v| v.as_array().cloned())
        .map(|arr| {
            arr.into_iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    let all_tasks = list_available_tasks(
        vault,
        EntityFilter {
            include_archived: false,
            limit: Some(1000),
            ..Default::default()
        },
        now,
    )?;

    let all_entities = list_entities(
        vault,
        EntityFilter {
            include_archived: true,
            limit: Some(5000),
            ..Default::default()
        },
    )?;
    let entities_by_id: HashMap<String, Entity> =
        all_entities.into_iter().map(|e| (e.id.clone(), e)).collect();
    let contains_rels = list_relations(
        vault,
        RelationFilter {
            rel_type: Some(RelationType::Contains),
            ..Default::default()
        },
    )?;
    let mut contains_parents: HashMap<String, Vec<String>> = HashMap::new();
    for rel in contains_rels {
        contains_parents
            .entry(rel.target_id)
            .or_default()
            .push(rel.source_id);
    }

    let mut summary = TodaySummary::default();

    for item in all_tasks {
        if is_entity_deactivated(&item.entity) {
            continue;
        }
        let mut visited = HashSet::new();
        let closed_parent = has_only_closed_parents(
            &item.entity.id,
            &contains_parents,
            &entities_by_id,
            &mut visited,
        );
        if closed_parent {
            if item.availability.state == TaskAvailabilityState::Done {
                summary.done_recent.push(item);
            }
            continue;
        }

        if focus_ids.contains(&item.entity.id) {
            summary.focus_tasks.push(item.clone());
        }

        if is_overdue(&item, now, local_today) {
            summary.overdue_tasks.push(item.clone());
        } else if is_upcoming_within_7d(&item, now, local_today) {
            summary.upcoming_deadlines.push(item.clone());
        }

        match item.availability.state {
            TaskAvailabilityState::Ready => summary.ready_tasks.push(item),
            TaskAvailabilityState::Waiting => summary.waiting_tasks.push(item),
            TaskAvailabilityState::Blocked => summary.blocked_tasks.push(item),
            TaskAvailabilityState::ScheduledFuture => summary.scheduled_tasks.push(item),
            TaskAvailabilityState::Done => summary.done_recent.push(item),
            _ => {}
        }
    }

    summary.focus_tasks.sort_by(compare_available_tasks);
    summary.ready_tasks.sort_by(compare_available_tasks);
    summary.overdue_tasks.sort_by(compare_available_tasks);
    summary.upcoming_deadlines.sort_by(compare_available_tasks);
    summary.waiting_tasks.sort_by(compare_available_tasks);
    summary.blocked_tasks.sort_by(compare_available_tasks);
    summary.scheduled_tasks.sort_by(compare_available_tasks);

    summary.done_recent.sort_by(|a, b| {
        let ca = a
            .task_details
            .completed_at
            .as_deref()
            .unwrap_or(&a.entity.updated_at);
        let cb = b
            .task_details
            .completed_at
            .as_deref()
            .unwrap_or(&b.entity.updated_at);
        cb.cmp(ca).then_with(|| a.entity.id.cmp(&b.entity.id))
    });
    summary.done_recent.truncate(20);

    summary.inbox_items = list_entities(
        vault,
        EntityFilter {
            statuses: Some(vec!["inbox".to_string()]),
            include_archived: false,
            limit: Some(200),
            ..Default::default()
        },
    )?
    .into_iter()
    .filter(|e| {
        if is_entity_deactivated(e) {
            return false;
        }
        let mut visited = HashSet::new();
        !has_only_closed_parents(&e.id, &contains_parents, &entities_by_id, &mut visited)
    })
    .collect();

    Ok(summary)
}

pub fn list_projects_overview(
    vault: &Vault,
    now: DateTime<Utc>,
) -> DomainResult<Vec<ProjectOverview>> {
    let projects = list_entities(
        vault,
        EntityFilter {
            types: Some(vec![EntityType::Project]),
            include_archived: false,
            limit: Some(500),
            ..Default::default()
        },
    )?;

    let mut out = Vec::with_capacity(projects.len());
    for project in projects {
        let next_action = compute_project_next_action(vault, &project.id, now)?;
        out.push(ProjectOverview {
            project,
            next_action,
        });
    }
    Ok(out)
}
