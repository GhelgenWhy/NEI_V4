use std::fs;
use std::time::Instant;

use chrono::Utc;
use nei_core::service::{attachment, backup, entity, graph, obsidian_import, proposal, search, today};
use nei_core::{
    Actor, CreateEntityInput, EntityType, ErrorCode, GraphQueryInput, ProposalOperation,
    SearchInput, Vault,
};
use rusqlite::params;
use serde_json::json;
use tempfile::TempDir;

#[test]
fn verified_backup_detects_tampering_and_restores_cleanly() {
    let vault_dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(vault_dir.path()).unwrap();
    let actor = Actor::user();

    let note = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Knowledge,
            title: "Verified Backup Note".to_string(),
            description: Some("Must survive backup/restore".to_string()),
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: Some("Important markdown payload".to_string()),
        },
        &actor,
    )
    .unwrap();

    let src_file_dir = TempDir::new().unwrap();
    let att_path = src_file_dir.path().join("diagram.bin");
    fs::write(&att_path, b"BINARY_ATTACHMENT_DATA").unwrap();
    attachment::add_attachment(&vault, &note.entity.id, &att_path, &actor).unwrap();

    let backup_dir = TempDir::new().unwrap();
    let manifest = backup::create_verified_backup(&vault, backup_dir.path()).unwrap();
    assert_eq!(manifest.files.len(), 1);

    // Staged clean restore into separate directory
    let restore_dir = TempDir::new().unwrap();
    let restored_info =
        backup::verify_and_restore_backup(backup_dir.path(), restore_dir.path()).unwrap();
    assert_eq!(restored_info.schema_version, manifest.schema_version);

    let restored_vault = Vault::open_existing(restore_dir.path()).unwrap();
    let restored_note = entity::get_entity(&restored_vault, &note.entity.id).unwrap();
    assert_eq!(restored_note.entity.title, "Verified Backup Note");
    let atts = attachment::list_attachments(&restored_vault, &note.entity.id).unwrap();
    assert_eq!(atts.len(), 1);

    // Tamper 1 byte in backup nei.db -> staged restore must fail with Validation
    let backup_db = backup_dir.path().join("nei.db");
    let mut bytes = fs::read(&backup_db).unwrap();
    bytes[0] ^= 0xff;
    fs::write(&backup_db, bytes).unwrap();

    let tampered_restore_dir = TempDir::new().unwrap();
    let err =
        backup::verify_and_restore_backup(backup_dir.path(), tampered_restore_dir.path())
            .unwrap_err();
    assert_eq!(err.code(), ErrorCode::Validation);
}

#[test]
fn malformed_obsidian_import_and_transaction_rollback_are_safe() {
    let source_dir = TempDir::new().unwrap();
    // Broken frontmatter + invalid UTF-8 bytes + path traversal attachment ref
    let mut broken_bytes = b"---\ntitle: Broken Note\nno closing delimiter\n![[../../escape.txt]]\n".to_vec();
    broken_bytes.extend_from_slice(&[0xff, 0xfe, 0x0a]);
    fs::write(source_dir.path().join("broken.md"), broken_bytes).unwrap();

    let vault_dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(vault_dir.path()).unwrap();
    let actor = Actor::user();

    let preview = obsidian_import::import_obsidian_preview(&vault, source_dir.path()).unwrap();
    assert_eq!(preview.items.len(), 1);
    let report = obsidian_import::import_obsidian_commit(&vault, source_dir.path(), &actor).unwrap();
    assert_eq!(report.created, 1);
    assert_eq!(report.attachments_imported, 0);
    assert_eq!(report.unresolved_links.len(), 1);

    // Multi-op proposal where op-2 fails -> op-1 must roll back cleanly
    let rev_before = vault.db_revision().unwrap();
    let prop = proposal::create_proposal(
        &vault,
        "test-agent",
        None,
        vec![
            ProposalOperation {
                operation_id: "rollback-op-1".to_string(),
                kind: "entity.create".to_string(),
                reason: None,
                payload: json!({ "type": "task", "title": "Should Rollback" }),
            },
            ProposalOperation {
                operation_id: "rollback-op-2".to_string(),
                kind: "entity.update".to_string(),
                reason: None,
                payload: json!({ "id": "non-existent", "expected_revision": 1, "title": "Fail" }),
            },
        ],
    )
    .unwrap();
    let rev_after_prop = vault.db_revision().unwrap();
    assert!(rev_after_prop > rev_before);

    let apply_err = proposal::apply_proposal(&vault, &prop.id, None, &actor).unwrap_err();
    assert_eq!(apply_err.code(), ErrorCode::NotFound);
    assert_eq!(vault.db_revision().unwrap(), rev_after_prop);

    let tasks = entity::list_entities(
        &vault,
        nei_core::EntityFilter {
            types: Some(vec![EntityType::Task]),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(tasks.is_empty());
}

#[test]
fn synthetic_benchmark_10k_entities_30k_relations() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();

    let setup_start = Instant::now();
    let mut conn = vault.connect().unwrap();
    let tx = conn.transaction().unwrap();
    let now_str = Utc::now().to_rfc3339();

    let mut ids = Vec::with_capacity(10_000);
    {
        let mut ent_stmt = tx
            .prepare(
                "INSERT INTO entities (id, type, title, description, status, priority, properties_json,
                                       created_at, updated_at, archived_at, revision)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, '{}', ?7, ?7, NULL, 1)",
            )
            .unwrap();
        let mut td_stmt = tx
            .prepare("INSERT INTO task_details (entity_id) VALUES (?1)")
            .unwrap();
        let mut fts_stmt = tx
            .prepare(
                "INSERT INTO fts_entities (entity_id, title, description, markdown)
                 VALUES (?1, ?2, ?3, '')",
            )
            .unwrap();

        for i in 0..10_000usize {
            let id = format!("ent-{i:05}");
            let (etype, status) = if i < 20 {
                ("area", "active")
            } else if i < 500 {
                ("project", "active")
            } else if i < 6_000 {
                ("task", if i % 4 == 0 { "done" } else { "todo" })
            } else {
                ("knowledge", "active")
            };
            let title = if i == 4242 {
                "Target Benchmark Needle Rust".to_string()
            } else {
                format!("Synthetic {etype} node {i}")
            };
            let desc = format!("Benchmark item {i} description");
            let prio = if i % 3 == 0 { Some(1i64) } else { Some(2i64) };

            ent_stmt
                .execute(params![id, etype, title, desc, status, prio, now_str])
                .unwrap();
            if etype == "task" {
                td_stmt.execute(params![id]).unwrap();
            }
            fts_stmt.execute(params![id, title, desc]).unwrap();
            ids.push(id);
        }
    }

    {
        let mut rel_stmt = tx
            .prepare(
                "INSERT OR IGNORE INTO relations (id, source_id, target_id, type, properties_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, '{}', ?5)",
            )
            .unwrap();

        for j in 0..30_000usize {
            let src_idx = j % 9_999;
            let dst_idx = (src_idx + 1 + (j / 9_999) * 7) % 10_000;
            let (src, dst) = if src_idx < dst_idx {
                (&ids[src_idx], &ids[dst_idx])
            } else {
                (&ids[dst_idx], &ids[src_idx])
            };
            let rel_type = match j % 3 {
                0 => "contains",
                1 => "relates_to",
                _ => "uses",
            };
            let rid = format!("rel-{j:05}");
            rel_stmt
                .execute(params![rid, src, dst, rel_type, now_str])
                .unwrap();
        }
    }
    tx.commit().unwrap();
    drop(conn);
    let setup_ms = setup_start.elapsed().as_millis();

    // 1. Bounded Global Graph query (200 nodes max, never renders all 10k)
    let t_global = Instant::now();
    let global = graph::query_graph(
        &vault,
        GraphQueryInput {
            limit: Some(200),
            ..Default::default()
        },
        Utc::now(),
    )
    .unwrap();
    let global_ms = t_global.elapsed().as_millis();
    assert_eq!(global.nodes.len(), 200);
    assert!(global.truncated);

    // 2. Focus Graph query (depth 2, bounded at 200)
    let t_focus = Instant::now();
    let focus = graph::query_graph(
        &vault,
        GraphQueryInput {
            root_id: Some("ent-00025".to_string()),
            depth: Some(2),
            limit: Some(200),
            ..Default::default()
        },
        Utc::now(),
    )
    .unwrap();
    let focus_ms = t_focus.elapsed().as_millis();
    assert!(!focus.nodes.is_empty());
    assert!(focus.nodes.len() <= 200);

    // 3. FTS5 search
    let t_search = Instant::now();
    let hits = search::search_vault(
        &vault,
        SearchInput {
            query: "Benchmark Needle Rust".to_string(),
            limit: Some(50),
            ..Default::default()
        },
    )
    .unwrap();
    let search_ms = t_search.elapsed().as_millis();
    assert_eq!(hits.total, 1);

    // 4. Today summary
    let t_today = Instant::now();
    let today_res = today::get_today_summary(&vault, Utc::now(), None).unwrap();
    let today_ms = t_today.elapsed().as_millis();
    assert!(!today_res.ready_tasks.is_empty());

    println!(
        "BENCHMARK_10K_30K setup_ms={setup_ms} global_200_ms={global_ms} focus_200_ms={focus_ms} fts_search_ms={search_ms} today_ms={today_ms}"
    );
}
