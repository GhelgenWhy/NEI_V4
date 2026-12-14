use chrono::{Duration, Utc};
use nei_core::service::{backup, document, entity, graph, history, relation, settings, task_engine, today, workspace};
use nei_core::{
    Actor, CanvasPositionInput, CreateEntityInput, CreateRelationInput, CreateWorkspaceInput,
    EntityFilter, EntityType, ErrorCode, GraphQueryInput, RelationType, SearchInput,
    TaskAvailabilityState, TaskDetailsInput, TaskStatus, UpdateEntityInput, UpdateWorkspaceInput,
    Vault,
};
use serde_json::json;
use tempfile::TempDir;

fn create_task(vault: &Vault, title: &str, status: Option<&str>, priority: Option<i64>) -> String {
    entity::create_entity(
        vault,
        CreateEntityInput {
            entity_type: EntityType::Task,
            title: title.to_string(),
            description: None,
            status: status.map(|s| s.to_string()),
            priority,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &Actor::user(),
    )
    .expect("create task")
    .entity
    .id
}

#[test]
fn migrations_and_fts5_are_operational() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();

    assert_eq!(
        vault.schema_version().unwrap(),
        nei_core::db::migrations::LATEST_SCHEMA_VERSION
    );

    let created = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Knowledge,
            title: "Rust SQLite WAL".to_string(),
            description: Some("Local-first embedded persistence".to_string()),
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: Some("FTS5 indexes title, description, and markdown body.".to_string()),
        },
        &Actor::user(),
    )
    .unwrap();

    let conn = vault.connect().unwrap();
    let matched_id: String = conn
        .query_row(
            "SELECT entity_id FROM fts_entities WHERE fts_entities MATCH 'persistence'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(matched_id, created.entity.id);
}

#[test]
fn stage1_gate_project_dependent_tasks_persist_and_unlock() {
    let dir = TempDir::new().unwrap();
    let vault_path = dir.path().to_path_buf();
    let actor = Actor::user();

    let (project_id, task_a_id, task_b_id) = {
        let vault = Vault::open_or_create(&vault_path).unwrap();
        let project = entity::create_entity(
            &vault,
            CreateEntityInput {
                entity_type: EntityType::Project,
                title: "Stage 1 Gate Project".to_string(),
                description: Some("Verify persistence and dependencies".to_string()),
                status: None,
                priority: Some(1),
                properties_json: None,
                task_details: None,
                markdown: None,
            },
            &actor,
        )
        .unwrap();

        let task_a = entity::create_entity(
            &vault,
            CreateEntityInput {
                entity_type: EntityType::Task,
                title: "Task A: First step".to_string(),
                description: None,
                status: Some("todo".to_string()),
                priority: Some(2),
                properties_json: None,
                task_details: None,
                markdown: None,
            },
            &actor,
        )
        .unwrap();

        let task_b = entity::create_entity(
            &vault,
            CreateEntityInput {
                entity_type: EntityType::Task,
                title: "Task B: Dependent step".to_string(),
                description: None,
                status: Some("todo".to_string()),
                priority: Some(1),
                properties_json: None,
                task_details: None,
                markdown: None,
            },
            &actor,
        )
        .unwrap();

        relation::create_relation(
            &vault,
            CreateRelationInput {
                source_id: project.entity.id.clone(),
                target_id: task_a.entity.id.clone(),
                rel_type: RelationType::Contains,
                properties_json: None,
            },
            &actor,
        )
        .unwrap();

        relation::create_relation(
            &vault,
            CreateRelationInput {
                source_id: project.entity.id.clone(),
                target_id: task_b.entity.id.clone(),
                rel_type: RelationType::Contains,
                properties_json: None,
            },
            &actor,
        )
        .unwrap();

        // Task B depends_on Task A
        relation::create_relation(
            &vault,
            CreateRelationInput {
                source_id: task_b.entity.id.clone(),
                target_id: task_a.entity.id.clone(),
                rel_type: RelationType::DependsOn,
                properties_json: None,
            },
            &actor,
        )
        .unwrap();

        (project.entity.id, task_a.entity.id, task_b.entity.id)
    };

    // Reopen vault from disk (simulates app restart)
    let reopened = Vault::open_existing(&vault_path).unwrap();
    let now = Utc::now();

    let tasks = task_engine::list_available_tasks(&reopened, EntityFilter::default(), now).unwrap();
    assert_eq!(tasks.len(), 2);

    let a_item = tasks.iter().find(|t| t.entity.id == task_a_id).unwrap();
    let b_item = tasks.iter().find(|t| t.entity.id == task_b_id).unwrap();
    assert_eq!(a_item.availability.state, TaskAvailabilityState::Ready);
    assert_eq!(b_item.availability.state, TaskAvailabilityState::Blocked);
    assert!(!b_item.availability.reasons.is_empty());

    // Complete Task A -> Task B becomes Ready
    let res = task_engine::transition_task(
        &reopened,
        &task_a_id,
        TaskStatus::Done,
        a_item.entity.revision,
        &actor,
        now,
    )
    .unwrap();
    assert_eq!(res.availability.state, TaskAvailabilityState::Done);

    let tasks_after =
        task_engine::list_available_tasks(&reopened, EntityFilter::default(), now).unwrap();
    let b_after = tasks_after
        .iter()
        .find(|t| t.entity.id == task_b_id)
        .unwrap();
    assert_eq!(b_after.availability.state, TaskAvailabilityState::Ready);

    let next_action =
        task_engine::compute_project_next_action(&reopened, &project_id, now).unwrap();
    assert_eq!(
        next_action.task.as_ref().unwrap().entity.id,
        task_b_id
    );
    assert_eq!(next_action.task_counts.done, 1);
    assert_eq!(next_action.task_counts.ready, 1);
}

#[test]
fn cycle_detection_rejects_cycles_without_partial_mutation() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();

    let a = create_task(&vault, "A", None, None);
    let b = create_task(&vault, "B", None, None);
    let c = create_task(&vault, "C", None, None);

    // Self-loop rejected
    let self_err = relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: a.clone(),
            target_id: a.clone(),
            rel_type: RelationType::DependsOn,
            properties_json: None,
        },
        &actor,
    )
    .unwrap_err();
    assert_eq!(self_err.code(), ErrorCode::Cycle);

    // A -> B -> C
    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: a.clone(),
            target_id: b.clone(),
            rel_type: RelationType::DependsOn,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();
    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: b.clone(),
            target_id: c.clone(),
            rel_type: RelationType::DependsOn,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();

    let rev_before = vault.db_revision().unwrap();

    // C -> A creates 3-node cycle -> must fail with Cycle and leave db_revision unchanged
    let cycle_err = relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: c.clone(),
            target_id: a.clone(),
            rel_type: RelationType::DependsOn,
            properties_json: None,
        },
        &actor,
    )
    .unwrap_err();
    assert_eq!(cycle_err.code(), ErrorCode::Cycle);
    assert_eq!(vault.db_revision().unwrap(), rev_before);

    // Contains cycle check across areas/projects
    let p1 = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Area,
            title: "Area 1".to_string(),
            description: None,
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap()
    .entity
    .id;
    let p2 = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Project,
            title: "Project 2".to_string(),
            description: None,
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap()
    .entity
    .id;

    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: p1.clone(),
            target_id: p2.clone(),
            rel_type: RelationType::Contains,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();

    let contains_cycle = relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: p2.clone(),
            target_id: p1.clone(),
            rel_type: RelationType::Contains,
            properties_json: None,
        },
        &actor,
    )
    .unwrap_err();
    assert_eq!(contains_cycle.code(), ErrorCode::Cycle);

    // depends_on on non-task rejected with Validation
    let non_task_err = relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: p2,
            target_id: a,
            rel_type: RelationType::DependsOn,
            properties_json: None,
        },
        &actor,
    )
    .unwrap_err();
    assert_eq!(non_task_err.code(), ErrorCode::Validation);
}

#[test]
fn cancelled_prereq_keeps_blocked_and_reopen_warns_without_cascade() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();
    let now = Utc::now();

    let prereq = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Task,
            title: "Prerequisite".to_string(),
            description: None,
            status: Some("cancelled".to_string()),
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    let dep = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Task,
            title: "Dependent".to_string(),
            description: None,
            status: Some("todo".to_string()),
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: dep.entity.id.clone(),
            target_id: prereq.entity.id.clone(),
            rel_type: RelationType::DependsOn,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();

    // Cancelled prereq does NOT make dependent Ready
    let avail = task_engine::list_available_tasks(&vault, EntityFilter::default(), now).unwrap();
    let dep_item = avail.iter().find(|t| t.entity.id == dep.entity.id).unwrap();
    assert_eq!(dep_item.availability.state, TaskAvailabilityState::Blocked);

    // Mark both Done, then reopen prerequisite -> warning returned, dependent stays Done
    let prereq_done = task_engine::transition_task(
        &vault,
        &prereq.entity.id,
        TaskStatus::Done,
        prereq.entity.revision,
        &actor,
        now,
    )
    .unwrap();
    task_engine::transition_task(
        &vault,
        &dep.entity.id,
        TaskStatus::Done,
        dep.entity.revision,
        &actor,
        now,
    )
    .unwrap();

    let reopened = task_engine::transition_task(
        &vault,
        &prereq.entity.id,
        TaskStatus::Todo,
        prereq_done.entity.entity.revision,
        &actor,
        now,
    )
    .unwrap();

    assert_eq!(reopened.warnings.len(), 1);
    assert_eq!(reopened.warnings[0].entity_id, dep.entity.id);

    let dep_still_done = entity::get_entity(&vault, &dep.entity.id).unwrap();
    assert_eq!(dep_still_done.entity.status, "done");
}

#[test]
fn waiting_and_optimistic_concurrency_and_archive_work() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();
    let now = Utc::now();

    let waiting_task = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Task,
            title: "Wait for reply".to_string(),
            description: None,
            status: Some("waiting".to_string()),
            priority: None,
            properties_json: None,
            task_details: Some(TaskDetailsInput {
                waiting_reason: Some("Email sent".to_string()),
                waiting_until: Some((now - Duration::hours(1)).to_rfc3339()),
                ..Default::default()
            }),
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    let avail = task_engine::list_available_tasks(&vault, EntityFilter::default(), now).unwrap();
    assert_eq!(avail[0].availability.state, TaskAvailabilityState::Waiting);
    assert!(avail[0].availability.waiting_overdue);

    // Stale revision fails with Conflict
    let conflict = entity::update_entity(
        &vault,
        &waiting_task.entity.id,
        UpdateEntityInput {
            title: Some("Updated".to_string()),
            ..Default::default()
        },
        999,
        &actor,
    )
    .unwrap_err();
    assert_eq!(conflict.code(), ErrorCode::Conflict);

    // Archive hides from default list but keeps accessible by get_entity
    let archived = entity::archive_entity(
        &vault,
        &waiting_task.entity.id,
        waiting_task.entity.revision,
        &actor,
    )
    .unwrap();
    assert!(archived.entity.archived_at.is_some());

    let default_list = entity::list_entities(&vault, EntityFilter::default()).unwrap();
    assert!(default_list.is_empty());

    let with_archived = entity::list_entities(
        &vault,
        EntityFilter {
            include_archived: true,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(with_archived.len(), 1);
}

#[test]
fn deterministic_next_action_and_backup_snapshot_work() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();
    let now = Utc::now();

    let project = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Project,
            title: "Next Action Ordering".to_string(),
            description: None,
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    let t_low = create_task(&vault, "Low priority", Some("todo"), Some(3));
    let t_high = create_task(&vault, "High priority", Some("todo"), Some(1));

    for tid in [&t_low, &t_high] {
        relation::create_relation(
            &vault,
            CreateRelationInput {
                source_id: project.entity.id.clone(),
                target_id: tid.clone(),
                rel_type: RelationType::Contains,
                properties_json: None,
            },
            &actor,
        )
        .unwrap();
    }

    let next = task_engine::compute_project_next_action(&vault, &project.entity.id, now).unwrap();
    assert_eq!(next.task.unwrap().entity.id, t_high);
    assert!(next.reason.contains("P1"));

    // Pin t_low explicitly
    entity::update_entity(
        &vault,
        &project.entity.id,
        UpdateEntityInput {
            properties_json: Some(json!({ "next_action_id": t_low })),
            ..Default::default()
        },
        project.entity.revision,
        &actor,
    )
    .unwrap();

    let pinned_next =
        task_engine::compute_project_next_action(&vault, &project.entity.id, now).unwrap();
    assert_eq!(pinned_next.task.unwrap().entity.id, t_low);

    // JSON snapshot export
    let snapshot = backup::export_json_snapshot(&vault).unwrap();
    assert_eq!(
        snapshot.schema_version,
        nei_core::db::migrations::LATEST_SCHEMA_VERSION
    );
    assert_eq!(snapshot.entities.len(), 3);
    assert_eq!(snapshot.relations.len(), 2);

    // Online SQLite backup produces readable independent DB
    let backup_dir = TempDir::new().unwrap();
    let backup_db = backup_dir.path().join("backup.db");
    backup::backup_sqlite(&vault, &backup_db).unwrap();

    let backup_conn = rusqlite::Connection::open(&backup_db).unwrap();
    let count: i64 = backup_conn
        .query_row("SELECT COUNT(*) FROM entities", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 3);
}

#[test]
fn lifecycle_deactivate_trash_delete_and_viewport_revision_work() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();
    let now = Utc::now();

    // 1. Viewport-only workspace update must NOT bump db_revision
    let ws = nei_core::service::workspace::ensure_default_workspace(&vault).unwrap();
    let rev_before_vp = vault.db_revision().unwrap();
    nei_core::service::workspace::update_workspace(
        &vault,
        &ws.id,
        UpdateWorkspaceInput {
            viewport_json: Some(json!({ "x": 120.0, "y": -45.0, "zoom": 0.75 })),
            ..Default::default()
        },
        &actor,
    )
    .unwrap();
    assert_eq!(vault.db_revision().unwrap(), rev_before_vp);

    // 2. Deactivate / Activate excludes task from Today and preserves real status
    let task_id = create_task(&vault, "Deactivatable task", Some("todo"), Some(2));
    let created_task = entity::get_entity(&vault, &task_id).unwrap();

    let deact = entity::deactivate_entity(&vault, &task_id, created_task.entity.revision, &actor)
        .unwrap();
    assert!(entity::is_entity_deactivated(&deact.entity));
    let summary_after_deact = today::get_today_summary(&vault, now, None).unwrap();
    assert!(summary_after_deact
        .ready_tasks
        .iter()
        .all(|t| t.entity.id != task_id));

    let react =
        entity::activate_entity(&vault, &task_id, deact.entity.revision, &actor).unwrap();
    assert!(!entity::is_entity_deactivated(&react.entity));
    let summary_after_react = today::get_today_summary(&vault, now, None).unwrap();
    assert!(summary_after_react
        .ready_tasks
        .iter()
        .any(|t| t.entity.id == task_id));

    // 3. Trash / Restore / Delete Permanently
    let proj = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Project,
            title: "Disposable Project".to_string(),
            description: Some("temporary".to_string()),
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: Some("# Temporary".to_string()),
        },
        &actor,
    )
    .unwrap();
    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: proj.entity.id.clone(),
            target_id: task_id.clone(),
            rel_type: RelationType::Contains,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();

    let trashed =
        entity::trash_entity(&vault, &proj.entity.id, proj.entity.revision, &actor).unwrap();
    assert!(trashed.entity.archived_at.is_some());
    assert!(entity::is_entity_trashed(&trashed.entity));
    let active_projects = entity::list_entities(
        &vault,
        EntityFilter {
            types: Some(vec![EntityType::Project]),
            include_archived: false,
            ..Default::default()
        },
    )
    .unwrap();
    assert!(active_projects.is_empty());

    let restored =
        entity::restore_entity(&vault, &proj.entity.id, trashed.entity.revision, &actor).unwrap();
    assert!(restored.entity.archived_at.is_none());
    assert!(!entity::is_entity_trashed(&restored.entity));

    entity::delete_entity_permanently(&vault, &proj.entity.id, restored.entity.revision, &actor)
        .unwrap();
    let get_err = entity::get_entity(&vault, &proj.entity.id).unwrap_err();
    assert_eq!(get_err.code(), ErrorCode::NotFound);

    // Search must no longer match deleted entity in FTS5
    let hits = nei_core::service::search::search_vault(
        &vault,
        SearchInput {
            query: "Disposable".to_string(),
            include_archived: true,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(hits.total, 0);
}

#[test]
fn workspace_delete_ui_settings_revision_and_undo_redo_latest_work() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();

    // 1. UI settings must not bump db_revision
    workspace::ensure_default_workspace(&vault).unwrap();
    let rev_before = vault.db_revision().unwrap();
    settings::set_setting(
        &vault,
        "view_filters",
        json!({ "todayFilter": "waiting" }),
        &actor,
    )
    .unwrap();
    settings::set_setting(&vault, "appearance_config", json!({ "preset": "midnight" }), &actor)
        .unwrap();
    assert_eq!(vault.db_revision().unwrap(), rev_before);

    // 2. delete_workspace blocks default-global and deletes custom boards
    let del_global_err = workspace::delete_workspace(&vault, "default-global", &actor).unwrap_err();
    assert_eq!(del_global_err.code(), ErrorCode::Validation);

    let custom_ws = workspace::create_workspace(
        &vault,
        CreateWorkspaceInput {
            name: "Scratch Board".to_string(),
            mode: "manual".to_string(),
            root_entity_id: None,
            query_json: None,
            viewport_json: None,
        },
        &actor,
    )
    .unwrap();
    workspace::delete_workspace(&vault, &custom_ws.id, &actor).unwrap();
    let remaining_ws = workspace::list_workspaces(&vault).unwrap();
    assert!(!remaining_ws.iter().any(|w| w.id == custom_ws.id));

    // 3. Quick note returns document_markdown in GraphQueryResult + global Undo/Redo stack
    let note = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Note,
            title: "Quick Card".to_string(),
            description: Some("Short desc".to_string()),
            status: Some("active".to_string()),
            priority: None,
            properties_json: Some(json!({ "quick_note": true })),
            task_details: None,
            markdown: Some("Card body v1".to_string()),
        },
        &actor,
    )
    .unwrap();

    let graph_res = graph::query_graph(
        &vault,
        GraphQueryInput {
            entity_types: Some(vec![EntityType::Note]),
            ..Default::default()
        },
        Utc::now(),
    )
    .unwrap();
    assert_eq!(graph_res.nodes.len(), 1);
    assert_eq!(graph_res.nodes[0].document_markdown.as_deref(), Some("Card body v1"));

    // Save position -> save doc -> update entity -> deactivate
    workspace::save_canvas_positions(
        &vault,
        "default-global",
        vec![CanvasPositionInput {
            entity_id: note.entity.id.clone(),
            x: 240.0,
            y: 160.0,
            width: None,
            height: None,
            pinned: false,
        }],
        &actor,
    )
    .unwrap();
    let saved_doc = document::save_document(&vault, &note.entity.id, "Card body v2".to_string(), 1, &actor).unwrap();
    assert_eq!(saved_doc.markdown, "Card body v2");
    let updated = entity::update_entity(
        &vault,
        &note.entity.id,
        UpdateEntityInput {
            title: Some("Quick Card Renamed".to_string()),
            ..Default::default()
        },
        note.entity.revision,
        &actor,
    )
    .unwrap();
    let deact = entity::deactivate_entity(&vault, &note.entity.id, updated.entity.revision, &actor).unwrap();
    assert!(entity::is_entity_deactivated(&deact.entity));

    // Undo sequence: deactivate -> rename -> document save -> canvas position -> entity.create
    history::undo_latest(&vault, &actor).unwrap();
    let after_u1 = entity::get_entity(&vault, &note.entity.id).unwrap();
    assert!(!entity::is_entity_deactivated(&after_u1.entity));

    history::undo_latest(&vault, &actor).unwrap();
    let after_u2 = entity::get_entity(&vault, &note.entity.id).unwrap();
    assert_eq!(after_u2.entity.title, "Quick Card");

    history::undo_latest(&vault, &actor).unwrap();
    let doc_u3 = document::get_document(&vault, &note.entity.id).unwrap();
    assert_eq!(doc_u3.markdown, "Card body v1");

    history::undo_latest(&vault, &actor).unwrap();
    let ws_after_u4 = workspace::get_workspace(&vault, "default-global").unwrap();
    assert!(ws_after_u4.positions.is_empty());

    history::undo_latest(&vault, &actor).unwrap();
    assert_eq!(
        entity::get_entity(&vault, &note.entity.id).unwrap_err().code(),
        ErrorCode::NotFound
    );

    // Redo sequence back up to deactivated state!
    history::redo_latest(&vault, &actor).unwrap();
    assert_eq!(entity::get_entity(&vault, &note.entity.id).unwrap().entity.title, "Quick Card");
    history::redo_latest(&vault, &actor).unwrap();
    assert_eq!(workspace::get_workspace(&vault, "default-global").unwrap().positions.len(), 1);
    history::redo_latest(&vault, &actor).unwrap();
    assert_eq!(document::get_document(&vault, &note.entity.id).unwrap().markdown, "Card body v2");
    history::redo_latest(&vault, &actor).unwrap();
    let redone_rename = entity::get_entity(&vault, &note.entity.id).unwrap();
    assert_eq!(redone_rename.entity.title, "Quick Card Renamed");
    history::redo_latest(&vault, &actor).unwrap();
    assert!(entity::is_entity_deactivated(&entity::get_entity(&vault, &note.entity.id).unwrap().entity));

    // Nothing left to redo
    let nothing_redo = history::redo_latest(&vault, &actor).unwrap_err();
    assert_eq!(nothing_redo.code(), ErrorCode::NotFound);
}

#[test]
fn cascade_parent_lifecycle_and_closed_project_hides_tasks() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();
    let now = Utc::now();

    let proj1 = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Project,
            title: "Parent Project 1".to_string(),
            description: None,
            status: Some("active".to_string()),
            priority: Some(1),
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();
    let proj2 = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Project,
            title: "Parent Project 2".to_string(),
            description: None,
            status: Some("active".to_string()),
            priority: Some(2),
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    let t_excl = create_task(&vault, "Exclusive Child Task", Some("todo"), Some(1));
    let t_shared = create_task(&vault, "Shared Child Task", Some("todo"), Some(2));

    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: proj1.entity.id.clone(),
            target_id: t_excl.clone(),
            rel_type: RelationType::Contains,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();
    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: proj1.entity.id.clone(),
            target_id: t_shared.clone(),
            rel_type: RelationType::Contains,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();
    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: proj2.entity.id.clone(),
            target_id: t_shared.clone(),
            rel_type: RelationType::Contains,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();

    // 1. Deactivating proj1 cascades to t_excl, leaves t_shared active
    let deact = entity::deactivate_entity(&vault, &proj1.entity.id, proj1.entity.revision, &actor).unwrap();
    assert!(entity::is_entity_deactivated(&entity::get_entity(&vault, &t_excl).unwrap().entity));
    assert!(!entity::is_entity_deactivated(&entity::get_entity(&vault, &t_shared).unwrap().entity));

    let act = entity::activate_entity(&vault, &proj1.entity.id, deact.entity.revision, &actor).unwrap();
    assert!(!entity::is_entity_deactivated(&entity::get_entity(&vault, &t_excl).unwrap().entity));

    // 2. Completed parent project hides exclusive child tasks from active Today/Tasks summary
    let completed = entity::update_entity(
        &vault,
        &proj1.entity.id,
        UpdateEntityInput {
            status: Some("completed".to_string()),
            ..Default::default()
        },
        act.entity.revision,
        &actor,
    )
    .unwrap();
    let summary_closed = today::get_today_summary(&vault, now, None).unwrap();
    assert!(summary_closed.ready_tasks.iter().all(|t| t.entity.id != t_excl));
    assert!(summary_closed.ready_tasks.iter().any(|t| t.entity.id == t_shared));

    let reopened = entity::update_entity(
        &vault,
        &proj1.entity.id,
        UpdateEntityInput {
            status: Some("active".to_string()),
            ..Default::default()
        },
        completed.entity.revision,
        &actor,
    )
    .unwrap();
    let summary_open = today::get_today_summary(&vault, now, None).unwrap();
    assert!(summary_open.ready_tasks.iter().any(|t| t.entity.id == t_excl));

    // 3. Trashing / Restoring proj1 cascades to exclusive child only
    let trashed = entity::trash_entity(&vault, &proj1.entity.id, reopened.entity.revision, &actor).unwrap();
    assert!(entity::is_entity_trashed(&entity::get_entity(&vault, &t_excl).unwrap().entity));
    assert!(!entity::is_entity_trashed(&entity::get_entity(&vault, &t_shared).unwrap().entity));

    let restored = entity::restore_entity(&vault, &proj1.entity.id, trashed.entity.revision, &actor).unwrap();
    assert!(!entity::is_entity_trashed(&entity::get_entity(&vault, &t_excl).unwrap().entity));

    // 4. Permanent delete cascades to exclusive child and protects shared child
    entity::delete_entity_permanently(&vault, &proj1.entity.id, restored.entity.revision, &actor).unwrap();
    assert_eq!(entity::get_entity(&vault, &t_excl).unwrap_err().code(), ErrorCode::NotFound);
    assert!(entity::get_entity(&vault, &t_shared).is_ok());
}
