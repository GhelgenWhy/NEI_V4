mod commands;

use std::sync::Mutex;

use nei_core::Vault;
use tauri::Manager;

use commands::AppState;

#[tauri::command]
fn app_info() -> serde_json::Value {
    serde_json::json!({
        "name": "NEI",
        "version": env!("CARGO_PKG_VERSION"),
        "core_version": nei_core::core_version(),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("nei-v4"));
            let config_path = config_dir.join("settings.json");
            let cfg = AppState::load_config(&config_path);

            let initial_vault = cfg
                .last_vault_path
                .as_deref()
                .and_then(|p| Vault::open_existing(p).ok());

            #[cfg(mobile)]
            let (initial_vault, pending_save_cfg) = match initial_vault {
                Some(v) => (Some(v), None),
                None => {
                    let data_dir = app
                        .path()
                        .app_data_dir()
                        .unwrap_or_else(|_| config_dir.clone());
                    let default_vault = data_dir.join("vault");
                    if let Ok(v) = Vault::open_or_create(&default_vault) {
                        let mut next_cfg = AppState::load_config(&config_path);
                        next_cfg.last_vault_path =
                            Some(default_vault.to_string_lossy().to_string());
                        (Some(v), Some(next_cfg))
                    } else {
                        (None, None)
                    }
                }
            };

            let app_state = AppState {
                vault: Mutex::new(initial_vault),
                config_path,
            };

            #[cfg(mobile)]
            if let Some(ref next_cfg) = pending_save_cfg {
                let _ = app_state.save_config(next_cfg);
            }

            app.manage(app_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            commands::vault_status,
            commands::vault_open_or_create,
            commands::entity_create,
            commands::entity_get,
            commands::entity_update,
            commands::entity_archive,
            commands::entity_deactivate,
            commands::entity_activate,
            commands::entity_trash,
            commands::entity_restore,
            commands::entity_delete_permanently,
            commands::entity_list,
            commands::relation_create,
            commands::relation_delete,
            commands::relation_list,
            commands::task_transition,
            commands::task_available,
            commands::project_next_action,
            commands::export_json_snapshot,
            commands::backup_sqlite,
            commands::db_revision,
            commands::graph_query,
            commands::workspace_list,
            commands::workspace_get,
            commands::workspace_create,
            commands::workspace_update,
            commands::workspace_save_positions,
            commands::workspace_remove_position,
            commands::workspace_delete,
            commands::demo_seed,
            commands::today_summary,
            commands::projects_overview,
            commands::setting_get,
            commands::setting_set,
            commands::entity_unarchive,
            commands::document_get,
            commands::document_save,
            commands::backlinks_list,
            commands::attachment_add,
            commands::attachment_list,
            commands::attachment_add_bytes,
            commands::attachment_read_data_url,
            commands::search_vault,
            commands::timeline_query,
            commands::obsidian_import_preview,
            commands::obsidian_import_commit,
            commands::history_list,
            commands::history_undo,
            commands::history_undo_latest,
            commands::history_redo,
            commands::history_redo_latest,
            commands::restore_json_snapshot,
            commands::proposal_create,
            commands::proposal_list,
            commands::proposal_preview,
            commands::proposal_apply,
            commands::proposal_reject,
            commands::skills_overview,
            commands::skill_update_assessment,
            commands::habit_record_occurrence,
            commands::habit_list_occurrences,
            commands::metric_record_value,
            commands::metric_list_values,
            commands::reviews_due,
            commands::backup_create_verified,
            commands::backup_restore_verified,
            commands::sync_apply_snapshot,
            commands::attachment_list_files,
            commands::attachment_read_bytes,
            commands::attachment_write_bytes,
            commands::calendar_import_ics,
            commands::calendar_sync_url,
            commands::calendar_export_ics,
            commands::window_open_new,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NEI desktop application");
}
