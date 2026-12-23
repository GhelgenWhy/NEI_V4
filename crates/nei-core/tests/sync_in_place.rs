use nei_core::db::Vault;
use nei_core::model::{Actor, CreateEntityInput, EntityType};
use nei_core::service::{attachment, backup, entity};
use tempfile::TempDir;

#[test]
fn apply_json_snapshot_in_place_replaces_data_and_preserves_local_settings() {
    let dir_a = TempDir::new().unwrap();
    let dir_b = TempDir::new().unwrap();
    let vault_a = Vault::open_or_create(dir_a.path()).unwrap();
    let vault_b = Vault::open_or_create(dir_b.path()).unwrap();

    entity::create_entity(
        &vault_a,
        CreateEntityInput {
            entity_type: EntityType::Project,
            title: "Synced Project".to_string(),
            description: Some("From device A".to_string()),
            status: Some("active".to_string()),
            priority: Some(1),
            properties_json: None,
            task_details: None,
            markdown: Some("# Hello from A".to_string()),
        },
        &Actor::user(),
    )
    .unwrap();

    {
        let conn_b = vault_b.connect().unwrap();
        conn_b
            .execute(
                "INSERT INTO settings (key, value_json) VALUES ('sync.local.cursor', '42')",
                [],
            )
            .unwrap();
    }

    let snap = backup::export_json_snapshot(&vault_a).unwrap();
    let info = backup::apply_json_snapshot_in_place(&vault_b, &snap).unwrap();
    assert!(info.db_revision >= 1);

    let list_b = entity::list_entities(&vault_b, Default::default()).unwrap();
    assert_eq!(list_b.len(), 1);
    assert_eq!(list_b[0].title, "Synced Project");

    let local_cursor: String = vault_b
        .connect()
        .unwrap()
        .query_row(
            "SELECT value_json FROM settings WHERE key = 'sync.local.cursor'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(local_cursor, "42");
}

#[test]
fn raw_attachment_roundtrip_and_traversal_block() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();

    attachment::write_attachment_raw_bytes(&vault, "abc_test.png", b"HELLO_PNG").unwrap();
    let files = attachment::list_attachment_files(&vault).unwrap();
    assert_eq!(files, vec!["abc_test.png".to_string()]);
    let read_back = attachment::read_attachment_raw_bytes(&vault, "abc_test.png").unwrap();
    assert_eq!(read_back, b"HELLO_PNG");

    assert!(attachment::write_attachment_raw_bytes(&vault, "../evil.png", b"X").is_err());
    assert!(attachment::write_attachment_raw_bytes(&vault, "sub/evil.png", b"X").is_err());
}
