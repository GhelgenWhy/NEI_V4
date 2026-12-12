use chrono::{Duration, Utc};
use nei_core::service::{entity, relation, settings, task_engine, today};
use nei_core::{
    Actor, CreateEntityInput, CreateRelationInput, EntityType, RelationType, TaskDetailsInput,
    TaskStatus, Vault,
};
use serde_json::json;
use tempfile::TempDir;

#[test]
fn today_summary_separates_ready_blocked_waiting_overdue_scheduled_done_and_inbox() {
    let dir = TempDir::new().unwrap();
    let vault_path = dir.path().to_path_buf();
    let actor = Actor::user();
    let now = Utc::now();
    let today_str = now.date_naive().format("%Y-%m-%d").to_string();
    let yesterday_str = (now - Duration::days(1))
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let tomorrow_str = (now + Duration::days(1))
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();

    let (ready_id, blocked_id, waiting_id, scheduled_id, done_id, inbox_id) = {
        let vault = Vault::open_or_create(&vault_path).unwrap();

        let proj = entity::create_entity(
            &vault,
            CreateEntityInput {
                entity_type: EntityType::Project,
                title: "Execution Project".to_string(),
                description: None,
                status: None,
                priority: Some(1),
                properties_json: None,
                task_details: None,
                markdown: None,
            },
            &actor,
        )
        .unwrap();

        let ready = entity::create_entity(
            &vault,
            CreateEntityInput {
                entity_type: EntityType::Task,
                title: "Ready overdue task".to_string(),
                description: None,
                status: Some("todo".to_string()),
                priority: Some(1),
                properties_json: None,
                task_details: Some(TaskDetailsInput {
                    due_date: Some(yesterday_str),
                    ..Default::default()
                }),
                markdown: None,
            },
            &actor,
        )
        .unwrap();

        let blocked = entity::create_entity(
            &vault,
            CreateEntityInput {
                entity_type: EntityType::Task,
                title: "Blocked task".to_string(),
                description: None,
                status: Some("todo".to_string()),
                priority: Some(2),
                properties_json: None,
                task_details: Some(TaskDetailsInput {
                    due_date: Some(tomorrow_str),
                    ..Default::default()
                }),
                markdown: None,
            },
            &actor,
        )
        .unwrap();

        relation::create_relation(
            &vault,
            CreateRelationInput {
                source_id: blocked.entity.id.clone(),
                target_id: ready.entity.id.clone(),
                rel_type: RelationType::DependsOn,
                properties_json: None,
            },
            &actor,
        )
        .unwrap();

        let waiting = entity::create_entity(
            &vault,
            CreateEntityInput {
                entity_type: EntityType::Task,
                title: "Waiting on vendor".to_string(),
                description: None,
                status: Some("waiting".to_string()),
                priority: None,
                properties_json: None,
                task_details: Some(TaskDetailsInput {
                    waiting_reason: Some("Invoice requested".to_string()),
                    waiting_until: Some((now - Duration::hours(2)).to_rfc3339()),
                    ..Default::default()
                }),
                markdown: None,
            },
            &actor,
        )
        .unwrap();

        let scheduled = entity::create_entity(
            &vault,
            CreateEntityInput {
                entity_type: EntityType::Task,
                title: "Future task".to_string(),
                description: None,
                status: Some("todo".to_string()),
                priority: None,
                properties_json: None,
                task_details: Some(TaskDetailsInput {
                    scheduled_at: Some((now + Duration::days(3)).to_rfc3339()),
                    ..Default::default()
                }),
                markdown: None,
            },
            &actor,
        )
        .unwrap();

        let done = entity::create_entity(
            &vault,
            CreateEntityInput {
                entity_type: EntityType::Task,
                title: "Already done".to_string(),
                description: None,
                status: Some("done".to_string()),
                priority: None,
                properties_json: None,
                task_details: None,
                markdown: None,
            },
            &actor,
        )
        .unwrap();

        let inbox_note = entity::create_entity(
            &vault,
            CreateEntityInput {
                entity_type: EntityType::Note,
                title: "Unprocessed note".to_string(),
                description: None,
                status: Some("inbox".to_string()),
                priority: None,
                properties_json: None,
                task_details: None,
                markdown: None,
            },
            &actor,
        )
        .unwrap();

        for tid in [&ready.entity.id, &blocked.entity.id] {
            relation::create_relation(
                &vault,
                CreateRelationInput {
                    source_id: proj.entity.id.clone(),
                    target_id: tid.clone(),
                    rel_type: RelationType::Contains,
                    properties_json: None,
                },
                &actor,
            )
            .unwrap();
        }

        settings::set_setting(&vault, "today_focus_ids", json!([ready.entity.id]), &actor)
            .unwrap();

        (
            ready.entity.id,
            blocked.entity.id,
            waiting.entity.id,
            scheduled.entity.id,
            done.entity.id,
            inbox_note.entity.id,
        )
    };

    // Reopen vault from disk
    let reopened = Vault::open_existing(&vault_path).unwrap();
    let summary = today::get_today_summary(&reopened, now, Some(&today_str)).unwrap();

    assert_eq!(summary.focus_tasks.len(), 1);
    assert_eq!(summary.focus_tasks[0].entity.id, ready_id);
    assert_eq!(summary.ready_tasks.len(), 1);
    assert_eq!(summary.ready_tasks[0].entity.id, ready_id);
    assert_eq!(summary.overdue_tasks.len(), 1);
    assert_eq!(summary.overdue_tasks[0].entity.id, ready_id);
    assert_eq!(summary.upcoming_deadlines.len(), 1);
    assert_eq!(summary.upcoming_deadlines[0].entity.id, blocked_id);
    assert_eq!(summary.blocked_tasks.len(), 1);
    assert!(!summary.blocked_tasks[0].availability.reasons.is_empty());
    assert_eq!(summary.waiting_tasks.len(), 1);
    assert_eq!(summary.waiting_tasks[0].entity.id, waiting_id);
    assert!(summary.waiting_tasks[0].availability.waiting_overdue);
    assert_eq!(summary.scheduled_tasks.len(), 1);
    assert_eq!(summary.scheduled_tasks[0].entity.id, scheduled_id);
    assert_eq!(summary.done_recent.len(), 1);
    assert_eq!(summary.done_recent[0].entity.id, done_id);
    assert_eq!(summary.inbox_items.len(), 1);
    assert_eq!(summary.inbox_items[0].id, inbox_id);

    // Complete ready task -> blocked task immediately becomes ready in recalculated Today summary
    let ready_ent = entity::get_entity(&reopened, &ready_id).unwrap();
    task_engine::transition_task(
        &reopened,
        &ready_id,
        TaskStatus::Done,
        ready_ent.entity.revision,
        &actor,
        now,
    )
    .unwrap();

    let after_done = today::get_today_summary(&reopened, now, Some(&today_str)).unwrap();
    assert_eq!(after_done.ready_tasks.len(), 1);
    assert_eq!(after_done.ready_tasks[0].entity.id, blocked_id);
    assert!(after_done.blocked_tasks.is_empty());

    // Projects overview reflects recalculation
    let projects = today::list_projects_overview(&reopened, now).unwrap();
    assert_eq!(projects.len(), 1);
    assert_eq!(
        projects[0].next_action.task.as_ref().unwrap().entity.id,
        blocked_id
    );

    // Archive blocked task -> disappears from Today summary & restores cleanly
    let blocked_ent = entity::get_entity(&reopened, &blocked_id).unwrap();
    let archived = entity::archive_entity(
        &reopened,
        &blocked_id,
        blocked_ent.entity.revision,
        &actor,
    )
    .unwrap();
    let after_archive = today::get_today_summary(&reopened, now, Some(&today_str)).unwrap();
    assert!(after_archive.ready_tasks.is_empty());

    entity::unarchive_entity(&reopened, &blocked_id, archived.entity.revision, &actor).unwrap();
    let after_restore = today::get_today_summary(&reopened, now, Some(&today_str)).unwrap();
    assert_eq!(after_restore.ready_tasks.len(), 1);
}
