use chrono::Utc;
use nei_core::service::{entity, graph, relation, workspace};
use nei_core::{
    Actor, CanvasPositionInput, CreateEntityInput, CreateRelationInput, CreateWorkspaceInput,
    EntityType, GraphQueryInput, RelationType, UpdateEntityInput, UpdateWorkspaceInput, Vault,
};
use serde_json::json;
use tempfile::TempDir;

#[test]
fn global_and_focus_graph_queries_respect_defaults_depth_and_cycles() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();

    let count = workspace::seed_demo_data(&vault, &actor).unwrap();
    assert_eq!(count, 18);

    // Global graph defaults to areas, goals, projects only (not tasks/logs/skills/resources)
    let global = graph::query_graph(&vault, GraphQueryInput::default(), Utc::now()).unwrap();
    assert_eq!(global.nodes.len(), 7); // 3 areas + 1 goal + 3 projects
    for node in &global.nodes {
        assert!(matches!(
            node.entity.entity_type,
            EntityType::Area | EntityType::Goal | EntityType::Project
        ));
    }

    let proj = global
        .nodes
        .iter()
        .find(|n| n.entity.title == "Internship paperwork")
        .unwrap();
    assert_eq!(proj.open_task_count, 3); // C, D, E are todo (A and B are done)

    // Add a cyclic relates_to loop between two tasks and verify Focus BFS terminates safely
    let focus = graph::query_graph(
        &vault,
        GraphQueryInput {
            root_id: Some(proj.entity.id.clone()),
            depth: Some(1),
            ..Default::default()
        },
        Utc::now(),
    )
    .unwrap();
    assert!(focus.nodes.len() >= 7); // project + goal + 5 tasks + log

    let task_c = focus
        .nodes
        .iter()
        .find(|n| n.entity.title.contains("Task C"))
        .unwrap();
    let task_d = focus
        .nodes
        .iter()
        .find(|n| n.entity.title.contains("Task D"))
        .unwrap();

    // Bidirectional relates_to cycle
    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: task_c.entity.id.clone(),
            target_id: task_d.entity.id.clone(),
            rel_type: RelationType::RelatesTo,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();
    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: task_d.entity.id.clone(),
            target_id: task_c.entity.id.clone(),
            rel_type: RelationType::RelatesTo,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();

    let focus_after = graph::query_graph(
        &vault,
        GraphQueryInput {
            root_id: Some(task_c.entity.id.clone()),
            depth: Some(3),
            ..Default::default()
        },
        Utc::now(),
    )
    .unwrap();
    assert!(!focus_after.nodes.is_empty());
}

#[test]
fn multi_board_positions_are_independent_while_entity_state_is_shared() {
    let dir = TempDir::new().unwrap();
    let vault_path = dir.path().to_path_buf();
    let actor = Actor::user();

    let (proj_id, board_a_id, board_b_id) = {
        let vault = Vault::open_or_create(&vault_path).unwrap();
        let proj = entity::create_entity(
            &vault,
            CreateEntityInput {
                entity_type: EntityType::Project,
                title: "Shared Project".to_string(),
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

        let board_a = workspace::create_workspace(
            &vault,
            CreateWorkspaceInput {
                name: "Board A".to_string(),
                mode: "manual".to_string(),
                root_entity_id: None,
                query_json: None,
                viewport_json: Some(json!({ "x": 10.0, "y": 20.0, "zoom": 1.1 })),
            },
            &actor,
        )
        .unwrap();

        let board_b = workspace::create_workspace(
            &vault,
            CreateWorkspaceInput {
                name: "Board B".to_string(),
                mode: "manual".to_string(),
                root_entity_id: None,
                query_json: None,
                viewport_json: None,
            },
            &actor,
        )
        .unwrap();

        workspace::save_canvas_positions(
            &vault,
            &board_a.id,
            vec![CanvasPositionInput {
                entity_id: proj.entity.id.clone(),
                x: 100.0,
                y: 200.0,
                width: None,
                height: None,
                pinned: true,
            }],
            &actor,
        )
        .unwrap();

        workspace::save_canvas_positions(
            &vault,
            &board_b.id,
            vec![CanvasPositionInput {
                entity_id: proj.entity.id.clone(),
                x: 650.0,
                y: 420.0,
                width: None,
                height: None,
                pinned: false,
            }],
            &actor,
        )
        .unwrap();

        entity::update_entity(
            &vault,
            &proj.entity.id,
            UpdateEntityInput {
                title: Some("Renamed Shared Project".to_string()),
                ..Default::default()
            },
            proj.entity.revision,
            &actor,
        )
        .unwrap();

        workspace::update_workspace(
            &vault,
            &board_b.id,
            UpdateWorkspaceInput {
                viewport_json: Some(json!({ "x": -50.0, "y": 80.0, "zoom": 0.8 })),
                ..Default::default()
            },
            &actor,
        )
        .unwrap();

        (proj.entity.id, board_a.id, board_b.id)
    };

    // Reopen vault and verify independent coordinates + shared entity state
    let reopened = Vault::open_existing(&vault_path).unwrap();
    let ws_a = workspace::get_workspace(&reopened, &board_a_id).unwrap();
    let ws_b = workspace::get_workspace(&reopened, &board_b_id).unwrap();

    assert_eq!(ws_a.positions[0].x, 100.0);
    assert_eq!(ws_a.positions[0].y, 200.0);
    assert!(ws_a.positions[0].pinned);

    assert_eq!(ws_b.positions[0].x, 650.0);
    assert_eq!(ws_b.positions[0].y, 420.0);
    assert!(!ws_b.positions[0].pinned);
    assert_eq!(ws_b.workspace.viewport_json["zoom"], 0.8);

    let graph_a = graph::query_graph(
        &reopened,
        GraphQueryInput {
            entity_ids: Some(vec![proj_id.clone()]),
            ..Default::default()
        },
        Utc::now(),
    )
    .unwrap();
    assert_eq!(graph_a.nodes[0].entity.title, "Renamed Shared Project");

    // Removing from Board A keeps entity intact in Board B
    workspace::remove_canvas_position(&reopened, &board_a_id, &proj_id, &actor).unwrap();
    assert!(workspace::get_workspace(&reopened, &board_a_id)
        .unwrap()
        .positions
        .is_empty());
    assert_eq!(
        entity::get_entity(&reopened, &proj_id)
            .unwrap()
            .entity
            .title,
        "Renamed Shared Project"
    );
}

#[test]
fn global_graph_excludes_quick_pad_notes() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();

    let regular = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Note,
            title: "Regular Note".to_string(),
            description: None,
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: Some("Visible on note filter".to_string()),
        },
        &actor,
    )
    .unwrap();

    let quick_pad = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Note,
            title: "Quick Scratchpad".to_string(),
            description: None,
            status: None,
            priority: None,
            properties_json: Some(json!({ "quick_pad": true })),
            task_details: None,
            markdown: Some("- [ ] Call mom".to_string()),
        },
        &actor,
    )
    .unwrap();

    let global_notes = graph::query_graph(
        &vault,
        GraphQueryInput {
            entity_types: Some(vec![EntityType::Note]),
            ..Default::default()
        },
        Utc::now(),
    )
    .unwrap();
    assert_eq!(global_notes.nodes.len(), 1);
    assert_eq!(global_notes.nodes[0].entity.id, regular.entity.id);

    // Quick pad remains accessible via entity_list and explicit entity_ids
    let all_notes = entity::list_entities(
        &vault,
        nei_core::EntityFilter {
            types: Some(vec![EntityType::Note]),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(all_notes.iter().any(|e| e.id == quick_pad.entity.id));
}
