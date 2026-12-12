use nei_core::service::{entity, proposal};
use nei_core::{Actor, CreateEntityInput, EntityType, ErrorCode, ProposalOperation, UpdateEntityInput, Vault};
use serde_json::json;
use tempfile::TempDir;

#[test]
fn proposal_preview_apply_stale_revision_and_idempotency_work() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();

    let proj = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Project,
            title: "Agent Target Project".to_string(),
            description: None,
            status: None,
            priority: Some(2),
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    // Proposal with 2 ops: update existing project + create linked task
    let prop = proposal::create_proposal(
        &vault,
        "audit-agent",
        Some("daily-audit-1"),
        vec![
            ProposalOperation {
                operation_id: "op-1".to_string(),
                kind: "entity.update".to_string(),
                reason: Some("Clarify scope".to_string()),
                payload: json!({
                    "id": proj.entity.id,
                    "expected_revision": proj.entity.revision,
                    "title": "Clarified Project Title"
                }),
            },
            ProposalOperation {
                operation_id: "op-2".to_string(),
                kind: "entity.create".to_string(),
                reason: Some("Add follow-up".to_string()),
                payload: json!({
                    "type": "task",
                    "title": "Follow-up from audit",
                    "status": "todo"
                }),
            },
        ],
    )
    .unwrap();

    let prev = proposal::preview_proposal(&vault, &prop.id).unwrap();
    assert!(prev.can_apply);
    assert_eq!(prev.conflict_count, 0);

    // Concurrent manual edit bumps revision -> proposal preview must flag conflict, and apply must rollback atomically
    let manual = entity::update_entity(
        &vault,
        &proj.entity.id,
        UpdateEntityInput {
            title: Some("Manual Override".to_string()),
            ..Default::default()
        },
        proj.entity.revision,
        &actor,
    )
    .unwrap();

    let stale_prev = proposal::preview_proposal(&vault, &prop.id).unwrap();
    assert!(!stale_prev.can_apply);
    assert_eq!(stale_prev.conflict_count, 1);
    assert_eq!(stale_prev.items[0].status, "conflict");

    let apply_err = proposal::apply_proposal(&vault, &prop.id, None, &actor).unwrap_err();
    assert_eq!(apply_err.code(), ErrorCode::Conflict);

    // Ensure op-2 was NOT partially applied when op-1 conflicted
    let all_tasks = entity::list_entities(
        &vault,
        nei_core::EntityFilter {
            types: Some(vec![EntityType::Task]),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(all_tasks.is_empty());

    // Create fresh proposal with current revision and apply
    let prop2 = proposal::create_proposal(
        &vault,
        "audit-agent",
        Some("daily-audit-2"),
        vec![
            ProposalOperation {
                operation_id: "op-1-fresh".to_string(),
                kind: "entity.update".to_string(),
                reason: Some("Update on fresh revision".to_string()),
                payload: json!({
                    "id": proj.entity.id,
                    "expected_revision": manual.entity.revision,
                    "title": "Agent Applied Title"
                }),
            },
            ProposalOperation {
                operation_id: "op-2".to_string(),
                kind: "entity.create".to_string(),
                reason: Some("Create task".to_string()),
                payload: json!({
                    "type": "task",
                    "title": "Follow-up from audit",
                    "status": "todo"
                }),
            },
        ],
    )
    .unwrap();

    let applied = proposal::apply_proposal(&vault, &prop2.id, None, &actor).unwrap();
    assert_eq!(applied.status, "applied");
    assert_eq!(
        entity::get_entity(&vault, &proj.entity.id)
            .unwrap()
            .entity
            .title,
        "Agent Applied Title"
    );

    // Repeating same operation_id in a third proposal is idempotently detected as duplicate
    let prop3 = proposal::create_proposal(
        &vault,
        "audit-agent",
        Some("daily-audit-3"),
        vec![ProposalOperation {
            operation_id: "op-2".to_string(),
            kind: "entity.create".to_string(),
            reason: None,
            payload: json!({
                "type": "task",
                "title": "Follow-up from audit",
                "status": "todo"
            }),
        }],
    )
    .unwrap();
    let dup_prev = proposal::preview_proposal(&vault, &prop3.id).unwrap();
    assert_eq!(dup_prev.items[0].status, "duplicate");
    assert!(!dup_prev.can_apply);

    // Applying prop3 does not create a second task
    proposal::apply_proposal(&vault, &prop3.id, None, &actor).unwrap();
    let tasks_after = entity::list_entities(
        &vault,
        nei_core::EntityFilter {
            types: Some(vec![EntityType::Task]),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(tasks_after.len(), 1);
}
