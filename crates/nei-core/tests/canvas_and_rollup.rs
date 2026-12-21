use chrono::Utc;
use nei_core::db::Vault;
use nei_core::model::{
    Actor, CreateEntityInput, CreateRelationInput, EntityType, GraphQueryInput, RelationType,
    TaskStatus,
};
use nei_core::service::{attachment, entity, graph, relation, task_engine};
use tempfile::TempDir;

#[test]
fn log_defaults_to_recorded_and_accepts_stateless_status() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let log = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Log,
            title: "Server check".to_string(),
            description: Some("All ok".to_string()),
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &Actor::user(),
    )
    .unwrap();
    assert_eq!(log.entity.status, "recorded");
}

#[test]
fn attachment_read_data_url_encodes_bytes_and_blocks_traversal() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let note = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Note,
            title: "Image card".to_string(),
            description: None,
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &Actor::user(),
    )
    .unwrap();
    let rec = attachment::add_attachment_bytes(
        &vault,
        &note.entity.id,
        "pixel.png",
        "image/png",
        b"PNGDATA",
        &Actor::user(),
    )
    .unwrap();

    let url = attachment::read_attachment_data_url(&vault, &rec.relative_path, &rec.mime).unwrap();
    assert!(url.starts_with("data:image/png;base64,"));
    assert_eq!(url, "data:image/png;base64,UE5HREFUQQ==");

    let err = attachment::read_attachment_data_url(&vault, "../secret.txt", "text/plain");
    assert!(err.is_err());
}

#[test]
fn graph_query_computes_child_rollup_from_children() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();

    let proj = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Project,
            title: "Parent project".to_string(),
            description: None,
            status: Some("active".to_string()),
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    let t1 = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Task,
            title: "Done task".to_string(),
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
    let t2 = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Task,
            title: "Active task".to_string(),
            description: None,
            status: Some("in_progress".to_string()),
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
            source_id: proj.entity.id.clone(),
            target_id: t1.entity.id.clone(),
            rel_type: RelationType::Contains,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();
    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: proj.entity.id.clone(),
            target_id: t2.entity.id.clone(),
            rel_type: RelationType::Contains,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();

    task_engine::transition_task(
        &vault,
        &t1.entity.id,
        TaskStatus::Done,
        t1.entity.revision,
        &actor,
        Utc::now(),
    )
    .unwrap();

    let res = graph::query_graph(
        &vault,
        GraphQueryInput {
            root_id: Some(proj.entity.id.clone()),
            entity_ids: None,
            depth: Some(2),
            entity_types: None,
            relation_types: None,
            include_archived: false,
            limit: Some(50),
        },
        Utc::now(),
    )
    .unwrap();

    let proj_node = res
        .nodes
        .iter()
        .find(|n| n.entity.id == proj.entity.id)
        .unwrap();
    let rollup = proj_node.child_rollup.as_ref().expect("expected child_rollup");
    assert_eq!(rollup.total, 2);
    assert_eq!(rollup.done, 1);
    assert_eq!(rollup.in_progress, 1);
    assert_eq!(rollup.derived_status, "in_progress");

    task_engine::transition_task(
        &vault,
        &t2.entity.id,
        TaskStatus::Done,
        t2.entity.revision,
        &actor,
        Utc::now(),
    )
    .unwrap();
    let res2 = graph::query_graph(
        &vault,
        GraphQueryInput {
            root_id: Some(proj.entity.id.clone()),
            entity_ids: None,
            depth: Some(2),
            entity_types: None,
            relation_types: None,
            include_archived: false,
            limit: Some(50),
        },
        Utc::now(),
    )
    .unwrap();
    let proj_node2 = res2
        .nodes
        .iter()
        .find(|n| n.entity.id == proj.entity.id)
        .unwrap();
    let rollup2 = proj_node2.child_rollup.as_ref().unwrap();
    assert_eq!(rollup2.done, 2);
    assert_eq!(rollup2.derived_status, "completed");
}
