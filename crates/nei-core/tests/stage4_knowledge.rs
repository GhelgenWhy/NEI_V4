use std::fs;

use nei_core::service::{
    attachment, backup, document, entity, history, obsidian_import, search, timeline,
};
use nei_core::{
    Actor, CreateEntityInput, EntityType, ErrorCode, SearchInput, TimelineFilter,
    UpdateEntityInput, Vault,
};
use tempfile::TempDir;

#[test]
fn unicode_fts5_search_and_punctuation_safety_work() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();

    entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Knowledge,
            title: "Архитектура знаний".to_string(),
            description: Some("Локальный граф на SQLite".to_string()),
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: Some("Підтримка української мови та česká diakritika (Příliš žluťoučký kůň) C++20".to_string()),
        },
        &actor,
    )
    .unwrap();

    for q in ["Архитектура", "української", "žluťoučký", "C++20", "foo:bar-baz"] {
        let res = search::search_vault(
            &vault,
            SearchInput {
                query: q.to_string(),
                ..Default::default()
            },
        )
        .unwrap();
        if q != "foo:bar-baz" {
            assert_eq!(res.total, 1, "expected hit for query '{q}'");
        } else {
            assert_eq!(res.total, 0);
        }
    }
}

#[test]
fn attachments_verify_sha256_and_block_path_traversal() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();

    let note = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Note,
            title: "Attachment Note".to_string(),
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

    let src_dir = TempDir::new().unwrap();
    let sample_file = src_dir.path().join("схема (тест).txt");
    fs::write(&sample_file, b"hello attachment bytes").unwrap();

    let rec = attachment::add_attachment(&vault, &note.entity.id, &sample_file, &actor).unwrap();
    assert_eq!(rec.size, 22);
    assert_eq!(rec.sha256.len(), 64);

    let resolved = attachment::resolve_attachment_path(&vault, &rec.relative_path).unwrap();
    assert!(resolved.is_file());

    for bad in ["../nei.db", "..\\nei.db", "/etc/passwd", "C:\\Windows\\win.ini"] {
        let err = attachment::resolve_attachment_path(&vault, bad).unwrap_err();
        assert_eq!(err.code(), ErrorCode::Forbidden);
    }
}

#[test]
fn obsidian_import_is_idempotent_detects_conflicts_and_restores_cleanly() {
    let source_dir = TempDir::new().unwrap();
    let sub = source_dir.path().join("notes");
    fs::create_dir_all(&sub).unwrap();
    fs::write(source_dir.path().join("diagram.png"), b"PNGDATA").unwrap();

    let note_a = "---\ntitle: Заметка Альфа\ntype: knowledge\n---\nСвязь на [[Beta Note]] и [[Missing Link]].\n![[diagram.png]]\n";
    let note_b = "---\ntitle: Beta Note\n---\nОбратная ссылка на [[Заметка Альфа]].\n";
    fs::write(sub.join("alpha.md"), note_a).unwrap();
    fs::write(sub.join("beta.md"), note_b).unwrap();

    let vault_dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(vault_dir.path()).unwrap();
    let actor = Actor::user();

    let preview = obsidian_import::import_obsidian_preview(&vault, source_dir.path()).unwrap();
    assert_eq!(preview.items.len(), 2);
    assert_eq!(preview.conflict_count, 0);
    assert_eq!(preview.unresolved_links.len(), 1);
    assert!(preview.unresolved_links[0].contains("Missing Link"));

    let report1 = obsidian_import::import_obsidian_commit(&vault, source_dir.path(), &actor).unwrap();
    assert_eq!(report1.created, 2);
    assert_eq!(report1.unchanged, 0);
    assert_eq!(report1.attachments_imported, 1);
    assert!(report1.relations_created >= 1);

    // Repeat import -> 0 duplicates, 2 unchanged
    let report2 = obsidian_import::import_obsidian_commit(&vault, source_dir.path(), &actor).unwrap();
    assert_eq!(report2.created, 0);
    assert_eq!(report2.unchanged, 2);

    // Modify alpha.md in source -> preview/commit reports conflict without silent overwrite
    fs::write(
        sub.join("alpha.md"),
        "---\ntitle: Заметка Альфа\ntype: knowledge\n---\nModified externally\n",
    )
    .unwrap();
    let preview2 = obsidian_import::import_obsidian_preview(&vault, source_dir.path()).unwrap();
    assert_eq!(preview2.conflict_count, 1);

    // Export JSON snapshot and restore into fresh directory
    let snapshot = backup::export_json_snapshot(&vault).unwrap();
    let restore_dir = TempDir::new().unwrap();
    let restored_info = backup::restore_json_snapshot(&snapshot, restore_dir.path()).unwrap();
    assert_eq!(
        restored_info.schema_version,
        nei_core::db::migrations::LATEST_SCHEMA_VERSION
    );

    let restored_vault = Vault::open_existing(restore_dir.path()).unwrap();
    let search_hit = search::search_vault(
        &restored_vault,
        SearchInput {
            query: "Альфа".to_string(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(search_hit.total, 2);
    let alpha = search_hit
        .items
        .iter()
        .find(|h| h.entity.title == "Заметка Альфа")
        .unwrap();
    let backlinks = document::list_backlinks(&restored_vault, &alpha.entity.id).unwrap();
    assert!(!backlinks.is_empty());
}

#[test]
fn timeline_distinguishes_logs_from_events_and_undo_blocks_stale_revert() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();

    let log_ent = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Log,
            title: "Completed audit".to_string(),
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

    let event_ent = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Event,
            title: "Upcoming review".to_string(),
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

    let logs_only = timeline::query_timeline(
        &vault,
        TimelineFilter {
            kind: Some("historical_log".to_string()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(logs_only.len(), 1);
    assert_eq!(logs_only[0].entity_id, log_ent.entity.id);

    let events_only = timeline::query_timeline(
        &vault,
        TimelineFilter {
            kind: Some("scheduled_event".to_string()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(events_only.len(), 1);
    assert_eq!(events_only[0].entity_id, event_ent.entity.id);

    // Update -> Update -> try to undo FIRST update -> must fail with Conflict!
    let u1 = entity::update_entity(
        &vault,
        &log_ent.entity.id,
        UpdateEntityInput {
            title: Some("Edit 1".to_string()),
            ..Default::default()
        },
        log_ent.entity.revision,
        &actor,
    )
    .unwrap();

    let hist1 = history::list_history(&vault, Some(&log_ent.entity.id), Some(10)).unwrap();
    let cs_edit1 = hist1[0].id.clone();

    entity::update_entity(
        &vault,
        &log_ent.entity.id,
        UpdateEntityInput {
            title: Some("Edit 2".to_string()),
            ..Default::default()
        },
        u1.entity.revision,
        &actor,
    )
    .unwrap();

    let stale_undo = history::undo_change_set(&vault, &cs_edit1, &actor).unwrap_err();
    assert_eq!(stale_undo.code(), ErrorCode::Conflict);

    // Undo latest (Edit 2) -> succeeds and reverts title to "Edit 1"
    let hist2 = history::list_history(&vault, Some(&log_ent.entity.id), Some(10)).unwrap();
    let cs_edit2 = hist2[0].id.clone();
    history::undo_change_set(&vault, &cs_edit2, &actor).unwrap();

    let current = entity::get_entity(&vault, &log_ent.entity.id).unwrap();
    assert_eq!(current.entity.title, "Edit 1");
}
