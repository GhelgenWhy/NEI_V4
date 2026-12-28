use chrono::Utc;
use nei_core::db::Vault;
use nei_core::model::{Actor, CreateEntityInput, EntityType, GraphQueryInput};
use nei_core::service::{entity, graph, workspace};
use tempfile::TempDir;

#[test]
fn ai_workspace_is_ensured_and_protected_from_deletion() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();

    let list = workspace::list_workspaces(&vault).unwrap();
    let ai_ws = list
        .iter()
        .find(|w| w.id == workspace::AI_WORKSPACE_ID)
        .expect("ai-workspace must exist");
    assert_eq!(ai_ws.name, "AI Workspace");
    assert_eq!(ai_ws.query_json.get("ai_only").and_then(|v| v.as_bool()), Some(true));
    assert_eq!(ai_ws.query_json.get("freeform").and_then(|v| v.as_bool()), Some(true));

    let err = workspace::delete_workspace(&vault, workspace::AI_WORKSPACE_ID, &Actor::user());
    assert!(err.is_err());
}

#[test]
fn entity_creator_is_tagged_and_queried_in_graph() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();

    let user_ent = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Project,
            title: "Human Project".to_string(),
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

    let ai_ent = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Project,
            title: "AI Log Project".to_string(),
            description: None,
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &Actor {
            actor_type: "agent".to_string(),
            actor_id: "dsh".to_string(),
        },
    )
    .unwrap();

    let res = graph::query_graph(
        &vault,
        GraphQueryInput {
            root_id: None,
            entity_ids: Some(vec![user_ent.entity.id.clone(), ai_ent.entity.id.clone()]),
            depth: None,
            entity_types: None,
            relation_types: None,
            include_archived: false,
            limit: Some(20),
        },
        Utc::now(),
    )
    .unwrap();

    let u = res.nodes.iter().find(|n| n.entity.id == user_ent.entity.id).unwrap();
    let a = res.nodes.iter().find(|n| n.entity.id == ai_ent.entity.id).unwrap();
    assert_eq!(u.created_by_type.as_deref(), Some("user"));
    assert_eq!(a.created_by_type.as_deref(), Some("agent"));
}
