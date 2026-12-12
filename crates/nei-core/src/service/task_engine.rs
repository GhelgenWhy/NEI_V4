use chrono::{DateTime, NaiveDate, Utc};
use rusqlite::{params, Connection};

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{
    Actor, AvailableTaskItem, EntityFilter, EntityType, EntityWithDetails, ProjectNextAction,
    ProjectTaskCounts, TaskAvailability, TaskAvailabilityState, TaskDetails, TaskStatus,
    TaskTransitionResult, TransitionWarning,
};
use crate::service::audit::{record_change_set, ChangeEntry};
use crate::service::entity::{fetch_entity_conn, list_entities_conn};

pub(crate) fn compute_task_availability_conn(
    conn: &Connection,
    task: &EntityWithDetails,
    now: DateTime<Utc>,
) -> DomainResult<TaskAvailability> {
    if task.entity.entity_type != EntityType::Task {
        return Err(DomainError::Validation(format!(
            "entity '{}' is '{}', expected 'task'",
            task.entity.id,
            task.entity.entity_type.as_str()
        )));
    }

    if task.entity.archived_at.is_some() {
        return Ok(TaskAvailability {
            state: TaskAvailabilityState::Archived,
            reasons: vec!["Task is archived".to_string()],
            waiting_overdue: false,
        });
    }

    let status = TaskStatus::parse(&task.entity.status)?;
    let td = task.task_details.as_ref();

    match status {
        TaskStatus::Done => {
            return Ok(TaskAvailability {
                state: TaskAvailabilityState::Done,
                reasons: Vec::new(),
                waiting_overdue: false,
            })
        }
        TaskStatus::Cancelled => {
            return Ok(TaskAvailability {
                state: TaskAvailabilityState::Cancelled,
                reasons: Vec::new(),
                waiting_overdue: false,
            })
        }
        TaskStatus::Inbox => {
            return Ok(TaskAvailability {
                state: TaskAvailabilityState::Inbox,
                reasons: vec!["Task is in inbox and needs triage".to_string()],
                waiting_overdue: false,
            })
        }
        TaskStatus::Waiting => {
            let mut reasons = Vec::new();
            if let Some(reason) = td.and_then(|d| d.waiting_reason.as_ref()) {
                reasons.push(format!("Waiting: {reason}"));
            } else {
                reasons.push("Task status is waiting".to_string());
            }

            let waiting_overdue = td
                .and_then(|d| d.waiting_until.as_deref())
                .and_then(|ts| DateTime::parse_from_rfc3339(ts).ok())
                .map(|dt| dt.with_timezone(&Utc) <= now)
                .unwrap_or(false);

            if waiting_overdue {
                reasons.push("waiting_until elapsed — review required".to_string());
            }

            return Ok(TaskAvailability {
                state: TaskAvailabilityState::Waiting,
                reasons,
                waiting_overdue,
            });
        }
        TaskStatus::Todo | TaskStatus::InProgress => {}
    }

    let mut blocking_reasons = Vec::new();

    let mut dep_stmt = conn.prepare_cached(
        "SELECT e.id, e.title, e.status, e.archived_at
         FROM relations r
         INNER JOIN entities e ON e.id = r.target_id
         WHERE r.source_id = ?1 AND r.type = 'depends_on'
         ORDER BY e.created_at ASC, e.id ASC",
    )?;
    let prereqs: Vec<(String, String, String, Option<String>)> = dep_stmt
        .query_map([&task.entity.id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    for (_pid, ptitle, pstatus, parched) in prereqs {
        if parched.is_some() {
            blocking_reasons.push(format!(
                "Prerequisite '{ptitle}' is archived (resolve or remove dependency)"
            ));
        } else if pstatus == "cancelled" {
            blocking_reasons.push(format!(
                "Prerequisite '{ptitle}' was cancelled (remove or replace dependency)"
            ));
        } else if pstatus != "done" {
            blocking_reasons.push(format!(
                "Waiting on prerequisite '{ptitle}' ({pstatus})"
            ));
        }
    }

    let mut con_stmt = conn.prepare_cached(
        "SELECT e.title, e.status, e.archived_at
         FROM relations r
         INNER JOIN entities e ON e.id = r.target_id
         WHERE r.source_id = ?1 AND r.type = 'constrained_by'
         ORDER BY e.created_at ASC, e.id ASC",
    )?;
    let constraints: Vec<(String, String, Option<String>)> = con_stmt
        .query_map([&task.entity.id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect::<Result<Vec<_>, _>>()?;

    for (ctitle, cstatus, carched) in constraints {
        if carched.is_none()
            && !matches!(
                cstatus.as_str(),
                "done" | "completed" | "cancelled" | "resolved"
            )
        {
            blocking_reasons.push(format!("Constrained by '{ctitle}' ({cstatus})"));
        }
    }

    if !blocking_reasons.is_empty() {
        return Ok(TaskAvailability {
            state: TaskAvailabilityState::Blocked,
            reasons: blocking_reasons,
            waiting_overdue: false,
        });
    }

    if let Some(sched_str) = td.and_then(|d| d.scheduled_at.as_deref()) {
        if let Ok(sched_dt) = DateTime::parse_from_rfc3339(sched_str) {
            if sched_dt.with_timezone(&Utc) > now {
                return Ok(TaskAvailability {
                    state: TaskAvailabilityState::ScheduledFuture,
                    reasons: vec![format!("Scheduled for {sched_str}")],
                    waiting_overdue: false,
                });
            }
        }
    }

    Ok(TaskAvailability {
        state: TaskAvailabilityState::Ready,
        reasons: Vec::new(),
        waiting_overdue: false,
    })
}

pub fn list_available_tasks(
    vault: &Vault,
    mut filter: EntityFilter,
    now: DateTime<Utc>,
) -> DomainResult<Vec<AvailableTaskItem>> {
    let conn = vault.connect()?;
    filter.types = Some(vec![EntityType::Task]);
    let entities = list_entities_conn(&conn, filter)?;

    let mut out = Vec::with_capacity(entities.len());
    for e in entities {
        let with_details = fetch_entity_conn(&conn, &e.id)?;
        let availability = compute_task_availability_conn(&conn, &with_details, now)?;
        let task_details = with_details.task_details.unwrap_or_else(|| TaskDetails {
            entity_id: with_details.entity.id.clone(),
            ..Default::default()
        });
        out.push(AvailableTaskItem {
            entity: with_details.entity,
            task_details,
            availability,
        });
    }
    Ok(out)
}

pub fn transition_task(
    vault: &Vault,
    task_id: &str,
    new_status: TaskStatus,
    expected_revision: i64,
    actor: &Actor,
    now: DateTime<Utc>,
) -> DomainResult<TaskTransitionResult> {
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before = fetch_entity_conn(&tx, task_id)?;
    if before.entity.entity_type != EntityType::Task {
        return Err(DomainError::Validation(format!(
            "entity '{task_id}' is '{}', expected 'task'",
            before.entity.entity_type.as_str()
        )));
    }
    if before.entity.revision != expected_revision {
        return Err(DomainError::Conflict(format!(
            "revision mismatch for task '{task_id}': expected {expected_revision}, actual {}",
            before.entity.revision
        )));
    }

    let mut warnings = Vec::new();
    let old_status = TaskStatus::parse(&before.entity.status)?;

    if old_status == TaskStatus::Done && new_status != TaskStatus::Done {
        let mut dep_stmt = tx.prepare(
            "SELECT e.id, e.title
             FROM relations r
             INNER JOIN entities e ON e.id = r.source_id
             WHERE r.target_id = ?1 AND r.type = 'depends_on'
               AND e.archived_at IS NULL AND e.status = 'done'
             ORDER BY e.created_at ASC, e.id ASC",
        )?;
        let done_dependents: Vec<(String, String)> = dep_stmt
            .query_map([task_id], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;

        for (dep_id, dep_title) in done_dependents {
            warnings.push(TransitionWarning {
                entity_id: dep_id,
                title: dep_title.clone(),
                message: format!(
                    "Dependent task '{dep_title}' is already 'done' and was NOT reopened automatically."
                ),
            });
        }
    }

    let now_str = now.to_rfc3339();
    let new_revision = before.entity.revision + 1;
    let completed_at = if new_status == TaskStatus::Done {
        Some(now_str.clone())
    } else {
        None
    };

    tx.execute(
        "UPDATE entities SET status = ?1, updated_at = ?2, revision = ?3 WHERE id = ?4",
        params![new_status.as_str(), now_str, new_revision, task_id],
    )?;

    tx.execute(
        "INSERT INTO task_details (entity_id, completed_at) VALUES (?1, ?2)
         ON CONFLICT(entity_id) DO UPDATE SET completed_at = excluded.completed_at",
        params![task_id, completed_at],
    )?;

    let after = fetch_entity_conn(&tx, task_id)?;
    let availability = compute_task_availability_conn(&tx, &after, now)?;

    record_change_set(
        &tx,
        actor,
        None,
        &format!(
            "Transitioned task '{}' from {} to {}",
            after.entity.title,
            old_status.as_str(),
            new_status.as_str()
        ),
        &[ChangeEntry {
            entity_or_relation_id: task_id.to_string(),
            operation: "task.transition".to_string(),
            before_json: Some(serde_json::to_value(&before)?),
            after_json: Some(serde_json::to_value(&after)?),
        }],
    )?;

    tx.commit()?;
    Ok(TaskTransitionResult {
        entity: after,
        availability,
        warnings,
    })
}

pub(crate) fn effective_deadline_sort_key(td: Option<&TaskDetails>) -> Option<i64> {
    let td = td?;
    if let Some(ref due_at) = td.due_at {
        if let Ok(dt) = DateTime::parse_from_rfc3339(due_at) {
            return Some(dt.timestamp());
        }
    }
    if let Some(ref due_date) = td.due_date {
        if let Ok(d) = NaiveDate::parse_from_str(due_date, "%Y-%m-%d") {
            if let Some(dt) = d.and_hms_opt(23, 59, 59) {
                return Some(dt.and_utc().timestamp());
            }
        }
    }
    None
}

pub fn compute_project_next_action(
    vault: &Vault,
    project_id: &str,
    now: DateTime<Utc>,
) -> DomainResult<ProjectNextAction> {
    let conn = vault.connect()?;
    let project = fetch_entity_conn(&conn, project_id)?;
    if project.entity.entity_type != EntityType::Project {
        return Err(DomainError::Validation(format!(
            "entity '{project_id}' is '{}', expected 'project'",
            project.entity.entity_type.as_str()
        )));
    }

    let child_tasks = list_entities_conn(
        &conn,
        EntityFilter {
            types: Some(vec![EntityType::Task]),
            statuses: None,
            include_archived: false,
            parent_id: Some(project_id.to_string()),
            limit: Some(1000),
            offset: Some(0),
        },
    )?;

    let mut counts = ProjectTaskCounts::default();
    let mut ready_candidates: Vec<EntityWithDetails> = Vec::new();

    for t in child_tasks {
        let details = fetch_entity_conn(&conn, &t.id)?;
        let avail = compute_task_availability_conn(&conn, &details, now)?;
        counts.total += 1;
        match avail.state {
            TaskAvailabilityState::Done => counts.done += 1,
            TaskAvailabilityState::Ready => {
                counts.ready += 1;
                ready_candidates.push(details);
            }
            TaskAvailabilityState::Blocked => counts.blocked += 1,
            TaskAvailabilityState::Waiting => counts.waiting += 1,
            _ => {}
        }
    }

    if let Some(pinned_id) = project
        .entity
        .properties_json
        .get("next_action_id")
        .and_then(|v| v.as_str())
    {
        if let Some(pinned_task) = ready_candidates
            .iter()
            .find(|c| c.entity.id == pinned_id)
            .cloned()
        {
            return Ok(ProjectNextAction {
                project_id: project_id.to_string(),
                task: Some(pinned_task),
                reason: "Selected explicitly by project next_action_id".to_string(),
                task_counts: counts,
            });
        }
    }

    if ready_candidates.is_empty() {
        let reason = if counts.total == 0 {
            "Project has no tasks".to_string()
        } else if counts.done == counts.total {
            "All project tasks are done".to_string()
        } else {
            format!(
                "No ready tasks ({} blocked, {} waiting)",
                counts.blocked, counts.waiting
            )
        };
        return Ok(ProjectNextAction {
            project_id: project_id.to_string(),
            task: None,
            reason,
            task_counts: counts,
        });
    }

    ready_candidates.sort_by(|a, b| {
        let pa = a.entity.priority.unwrap_or(i64::MAX);
        let pb = b.entity.priority.unwrap_or(i64::MAX);
        let da = effective_deadline_sort_key(a.task_details.as_ref()).unwrap_or(i64::MAX);
        let db = effective_deadline_sort_key(b.task_details.as_ref()).unwrap_or(i64::MAX);
        (pa, da, &a.entity.created_at, &a.entity.id).cmp(&(
            pb,
            db,
            &b.entity.created_at,
            &b.entity.id,
        ))
    });

    let chosen = ready_candidates.remove(0);
    let reason = if let Some(p) = chosen.entity.priority {
        format!("Selected from ready tasks by priority P{p}")
    } else if let Some(due) = chosen
        .task_details
        .as_ref()
        .and_then(|td| td.due_at.as_ref().or(td.due_date.as_ref()))
    {
        format!("Selected from ready tasks by earliest deadline ({due})")
    } else {
        "Selected from ready tasks by creation order".to_string()
    };

    Ok(ProjectNextAction {
        project_id: project_id.to_string(),
        task: Some(chosen),
        reason,
        task_counts: counts,
    })
}
