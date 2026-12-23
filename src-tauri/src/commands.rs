use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Utc;
use nei_core::service::{
    attachment, backup, calendar, document, entity, extensions, graph, history, obsidian_import,
    proposal, relation, search, settings, task_engine, timeline, today, workspace,
};
use nei_core::{
    Actor, ApiError, AttachmentRecord, AvailableTaskItem, BacklinkItem, BackupManifest,
    CanvasPosition, CanvasPositionInput, ChangeSetRecord, CreateEntityInput, CreateRelationInput,
    CreateWorkspaceInput, DocumentRecord, DomainError, Entity, EntityFilter, EntityWithDetails,
    ErrorCode, GraphQueryInput, GraphQueryResult, HabitOccurrence, ImportPreview, ImportReport,
    JsonSnapshot, MetricValueRecord, ProjectNextAction, ProjectOverview, ProposalOperation,
    ProposalPreview, ProposalRecord, Relation, RelationFilter, ReviewDueItem, SearchInput,
    SearchResult, SkillLevel, SkillOverviewItem, TaskStatus, TaskTransitionResult, TimelineFilter,
    TimelineItem, TodaySummary, UpdateEntityInput, UpdateWorkspaceInput, Vault, VaultInfo,
    Workspace, WorkspaceWithPositions,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct AppConfig {
    pub last_vault_path: Option<String>,
}

pub struct AppState {
    pub vault: Mutex<Option<Vault>>,
    pub config_path: PathBuf,
}

impl AppState {
    pub fn load_config(config_path: &Path) -> AppConfig {
        if let Ok(raw) = fs::read_to_string(config_path) {
            if let Ok(cfg) = serde_json::from_str::<AppConfig>(&raw) {
                return cfg;
            }
        }
        AppConfig::default()
    }

    pub fn save_config(&self, cfg: &AppConfig) -> Result<(), ApiError> {
        if let Some(parent) = self.config_path.parent() {
            fs::create_dir_all(parent).map_err(|e| ApiError {
                code: ErrorCode::Internal,
                message: format!("failed to create config directory: {e}"),
            })?;
        }
        let json = serde_json::to_string_pretty(cfg).map_err(|e| ApiError {
            code: ErrorCode::Internal,
            message: format!("failed to serialize app config: {e}"),
        })?;
        fs::write(&self.config_path, json).map_err(|e| ApiError {
            code: ErrorCode::Internal,
            message: format!("failed to write app config: {e}"),
        })?;
        Ok(())
    }

    fn with_vault<F, T>(&self, f: F) -> Result<T, ApiError>
    where
        F: FnOnce(&Vault) -> Result<T, DomainError>,
    {
        let guard = self.vault.lock().map_err(|_| ApiError {
            code: ErrorCode::Internal,
            message: "vault state lock poisoned".to_string(),
        })?;
        let vault = guard.as_ref().ok_or_else(|| ApiError {
            code: ErrorCode::NotFound,
            message: "no vault is currently open".to_string(),
        })?;
        f(vault).map_err(|e| e.to_api_error())
    }
}

#[tauri::command]
pub fn vault_status(state: State<'_, AppState>) -> Result<Option<VaultInfo>, ApiError> {
    let guard = state.vault.lock().map_err(|_| ApiError {
        code: ErrorCode::Internal,
        message: "vault state lock poisoned".to_string(),
    })?;
    match guard.as_ref() {
        Some(v) => v.info().map(Some).map_err(|e| e.to_api_error()),
        None => Ok(None),
    }
}

#[tauri::command]
pub fn vault_open_or_create(
    state: State<'_, AppState>,
    path: String,
    create_if_missing: Option<bool>,
) -> Result<VaultInfo, ApiError> {
    let vault = if create_if_missing.unwrap_or(true) {
        Vault::open_or_create(&path)
    } else {
        Vault::open_existing(&path)
    }
    .map_err(|e| e.to_api_error())?;

    let info = vault.info().map_err(|e| e.to_api_error())?;
    {
        let mut guard = state.vault.lock().map_err(|_| ApiError {
            code: ErrorCode::Internal,
            message: "vault state lock poisoned".to_string(),
        })?;
        *guard = Some(vault);
    }

    state.save_config(&AppConfig {
        last_vault_path: Some(info.path.clone()),
    })?;

    Ok(info)
}

#[tauri::command]
pub fn entity_create(
    state: State<'_, AppState>,
    input: CreateEntityInput,
) -> Result<EntityWithDetails, ApiError> {
    state.with_vault(|v| entity::create_entity(v, input, &Actor::user()))
}

#[tauri::command]
pub fn entity_get(state: State<'_, AppState>, id: String) -> Result<EntityWithDetails, ApiError> {
    state.with_vault(|v| entity::get_entity(v, &id))
}

#[tauri::command]
pub fn entity_update(
    state: State<'_, AppState>,
    id: String,
    patch: UpdateEntityInput,
    expected_revision: i64,
) -> Result<EntityWithDetails, ApiError> {
    state.with_vault(|v| entity::update_entity(v, &id, patch, expected_revision, &Actor::user()))
}

#[tauri::command]
pub fn entity_archive(
    state: State<'_, AppState>,
    id: String,
    expected_revision: i64,
) -> Result<EntityWithDetails, ApiError> {
    state.with_vault(|v| entity::archive_entity(v, &id, expected_revision, &Actor::user()))
}

#[tauri::command]
pub fn entity_deactivate(
    state: State<'_, AppState>,
    id: String,
    expected_revision: i64,
) -> Result<EntityWithDetails, ApiError> {
    state.with_vault(|v| entity::deactivate_entity(v, &id, expected_revision, &Actor::user()))
}

#[tauri::command]
pub fn entity_activate(
    state: State<'_, AppState>,
    id: String,
    expected_revision: i64,
) -> Result<EntityWithDetails, ApiError> {
    state.with_vault(|v| entity::activate_entity(v, &id, expected_revision, &Actor::user()))
}

#[tauri::command]
pub fn entity_trash(
    state: State<'_, AppState>,
    id: String,
    expected_revision: i64,
) -> Result<EntityWithDetails, ApiError> {
    state.with_vault(|v| entity::trash_entity(v, &id, expected_revision, &Actor::user()))
}

#[tauri::command]
pub fn entity_restore(
    state: State<'_, AppState>,
    id: String,
    expected_revision: i64,
) -> Result<EntityWithDetails, ApiError> {
    state.with_vault(|v| entity::restore_entity(v, &id, expected_revision, &Actor::user()))
}

#[tauri::command]
pub fn entity_delete_permanently(
    state: State<'_, AppState>,
    id: String,
    expected_revision: i64,
) -> Result<(), ApiError> {
    state.with_vault(|v| {
        entity::delete_entity_permanently(v, &id, expected_revision, &Actor::user())
    })
}

#[tauri::command]
pub fn entity_list(
    state: State<'_, AppState>,
    filter: Option<EntityFilter>,
) -> Result<Vec<Entity>, ApiError> {
    state.with_vault(|v| entity::list_entities(v, filter.unwrap_or_default()))
}

#[tauri::command]
pub fn relation_create(
    state: State<'_, AppState>,
    input: CreateRelationInput,
) -> Result<Relation, ApiError> {
    state.with_vault(|v| relation::create_relation(v, input, &Actor::user()))
}

#[tauri::command]
pub fn relation_delete(state: State<'_, AppState>, id: String) -> Result<(), ApiError> {
    state.with_vault(|v| relation::delete_relation(v, &id, &Actor::user()))
}

#[tauri::command]
pub fn relation_list(
    state: State<'_, AppState>,
    filter: Option<RelationFilter>,
) -> Result<Vec<Relation>, ApiError> {
    state.with_vault(|v| relation::list_relations(v, filter.unwrap_or_default()))
}

#[tauri::command]
pub fn task_transition(
    state: State<'_, AppState>,
    id: String,
    status: TaskStatus,
    expected_revision: i64,
) -> Result<TaskTransitionResult, ApiError> {
    state.with_vault(|v| {
        task_engine::transition_task(
            v,
            &id,
            status,
            expected_revision,
            &Actor::user(),
            Utc::now(),
        )
    })
}

#[tauri::command]
pub fn task_available(
    state: State<'_, AppState>,
    filter: Option<EntityFilter>,
) -> Result<Vec<AvailableTaskItem>, ApiError> {
    state.with_vault(|v| {
        task_engine::list_available_tasks(v, filter.unwrap_or_default(), Utc::now())
    })
}

#[tauri::command]
pub fn project_next_action(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<ProjectNextAction, ApiError> {
    state.with_vault(|v| task_engine::compute_project_next_action(v, &project_id, Utc::now()))
}

#[tauri::command]
pub fn export_json_snapshot(state: State<'_, AppState>) -> Result<JsonSnapshot, ApiError> {
    state.with_vault(backup::export_json_snapshot)
}

#[tauri::command]
pub fn backup_sqlite(state: State<'_, AppState>, dest_path: String) -> Result<(), ApiError> {
    state.with_vault(|v| backup::backup_sqlite(v, &dest_path))
}

#[tauri::command]
pub fn db_revision(state: State<'_, AppState>) -> Result<i64, ApiError> {
    state.with_vault(|v| v.db_revision())
}

#[tauri::command]
pub fn graph_query(
    state: State<'_, AppState>,
    input: GraphQueryInput,
) -> Result<GraphQueryResult, ApiError> {
    state.with_vault(|v| graph::query_graph(v, input, Utc::now()))
}

#[tauri::command]
pub fn workspace_list(state: State<'_, AppState>) -> Result<Vec<Workspace>, ApiError> {
    state.with_vault(workspace::list_workspaces)
}

#[tauri::command]
pub fn workspace_get(
    state: State<'_, AppState>,
    id: String,
) -> Result<WorkspaceWithPositions, ApiError> {
    state.with_vault(|v| workspace::get_workspace(v, &id))
}

#[tauri::command]
pub fn workspace_create(
    state: State<'_, AppState>,
    input: CreateWorkspaceInput,
) -> Result<Workspace, ApiError> {
    state.with_vault(|v| workspace::create_workspace(v, input, &Actor::user()))
}

#[tauri::command]
pub fn workspace_update(
    state: State<'_, AppState>,
    id: String,
    patch: UpdateWorkspaceInput,
) -> Result<Workspace, ApiError> {
    state.with_vault(|v| workspace::update_workspace(v, &id, patch, &Actor::user()))
}

#[tauri::command]
pub fn workspace_save_positions(
    state: State<'_, AppState>,
    workspace_id: String,
    positions: Vec<CanvasPositionInput>,
) -> Result<Vec<CanvasPosition>, ApiError> {
    state.with_vault(|v| {
        workspace::save_canvas_positions(v, &workspace_id, positions, &Actor::user())
    })
}

#[tauri::command]
pub fn workspace_remove_position(
    state: State<'_, AppState>,
    workspace_id: String,
    entity_id: String,
) -> Result<(), ApiError> {
    state.with_vault(|v| {
        workspace::remove_canvas_position(v, &workspace_id, &entity_id, &Actor::user())
    })
}

#[tauri::command]
pub fn workspace_delete(state: State<'_, AppState>, id: String) -> Result<(), ApiError> {
    state.with_vault(|v| workspace::delete_workspace(v, &id, &Actor::user()))
}

#[tauri::command]
pub fn demo_seed(state: State<'_, AppState>) -> Result<usize, ApiError> {
    state.with_vault(|v| workspace::seed_demo_data(v, &Actor::user()))
}

#[tauri::command]
pub fn today_summary(
    state: State<'_, AppState>,
    local_date: Option<String>,
) -> Result<TodaySummary, ApiError> {
    state.with_vault(|v| today::get_today_summary(v, Utc::now(), local_date.as_deref()))
}

#[tauri::command]
pub fn projects_overview(state: State<'_, AppState>) -> Result<Vec<ProjectOverview>, ApiError> {
    state.with_vault(|v| today::list_projects_overview(v, Utc::now()))
}

#[tauri::command]
pub fn setting_get(state: State<'_, AppState>, key: String) -> Result<Option<Value>, ApiError> {
    state.with_vault(|v| settings::get_setting(v, &key))
}

#[tauri::command]
pub fn setting_set(
    state: State<'_, AppState>,
    key: String,
    value: Value,
) -> Result<Value, ApiError> {
    state.with_vault(|v| settings::set_setting(v, &key, value, &Actor::user()))
}

#[tauri::command]
pub fn entity_unarchive(
    state: State<'_, AppState>,
    id: String,
    expected_revision: i64,
) -> Result<EntityWithDetails, ApiError> {
    state.with_vault(|v| entity::unarchive_entity(v, &id, expected_revision, &Actor::user()))
}

#[tauri::command]
pub fn document_get(
    state: State<'_, AppState>,
    entity_id: String,
) -> Result<DocumentRecord, ApiError> {
    state.with_vault(|v| document::get_document(v, &entity_id))
}

#[tauri::command]
pub fn document_save(
    state: State<'_, AppState>,
    entity_id: String,
    markdown: String,
    expected_revision: i64,
) -> Result<DocumentRecord, ApiError> {
    state.with_vault(|v| {
        document::save_document(v, &entity_id, markdown, expected_revision, &Actor::user())
    })
}

#[tauri::command]
pub fn backlinks_list(
    state: State<'_, AppState>,
    entity_id: String,
) -> Result<Vec<BacklinkItem>, ApiError> {
    state.with_vault(|v| document::list_backlinks(v, &entity_id))
}

#[tauri::command]
pub fn attachment_add(
    state: State<'_, AppState>,
    entity_id: String,
    source_path: String,
) -> Result<AttachmentRecord, ApiError> {
    state.with_vault(|v| {
        attachment::add_attachment(v, &entity_id, Path::new(&source_path), &Actor::user())
    })
}

#[tauri::command]
pub fn attachment_list(
    state: State<'_, AppState>,
    entity_id: String,
) -> Result<Vec<AttachmentRecord>, ApiError> {
    state.with_vault(|v| attachment::list_attachments(v, &entity_id))
}

#[tauri::command]
pub fn attachment_add_bytes(
    state: State<'_, AppState>,
    entity_id: String,
    original_name: String,
    mime: String,
    bytes: Vec<u8>,
) -> Result<AttachmentRecord, ApiError> {
    state.with_vault(|v| {
        attachment::add_attachment_bytes(v, &entity_id, &original_name, &mime, &bytes, &Actor::user())
    })
}

#[tauri::command]
pub fn attachment_read_data_url(
    state: State<'_, AppState>,
    relative_path: String,
    mime: String,
) -> Result<String, ApiError> {
    state.with_vault(|v| attachment::read_attachment_data_url(v, &relative_path, &mime))
}

#[tauri::command]
pub fn search_vault(
    state: State<'_, AppState>,
    input: SearchInput,
) -> Result<SearchResult, ApiError> {
    state.with_vault(|v| search::search_vault(v, input))
}

#[tauri::command]
pub fn timeline_query(
    state: State<'_, AppState>,
    filter: Option<TimelineFilter>,
) -> Result<Vec<TimelineItem>, ApiError> {
    state.with_vault(|v| timeline::query_timeline(v, filter.unwrap_or_default()))
}

#[tauri::command]
pub fn obsidian_import_preview(
    state: State<'_, AppState>,
    source_dir: String,
) -> Result<ImportPreview, ApiError> {
    state.with_vault(|v| obsidian_import::import_obsidian_preview(v, Path::new(&source_dir)))
}

#[tauri::command]
pub fn obsidian_import_commit(
    state: State<'_, AppState>,
    source_dir: String,
) -> Result<ImportReport, ApiError> {
    state.with_vault(|v| {
        obsidian_import::import_obsidian_commit(v, Path::new(&source_dir), &Actor::user())
    })
}

#[tauri::command]
pub fn history_list(
    state: State<'_, AppState>,
    entity_id: Option<String>,
    limit: Option<u32>,
) -> Result<Vec<ChangeSetRecord>, ApiError> {
    state.with_vault(|v| history::list_history(v, entity_id.as_deref(), limit))
}

#[tauri::command]
pub fn history_undo(
    state: State<'_, AppState>,
    change_set_id: String,
) -> Result<ChangeSetRecord, ApiError> {
    state.with_vault(|v| history::undo_change_set(v, &change_set_id, &Actor::user()))
}

#[tauri::command]
pub fn history_undo_latest(state: State<'_, AppState>) -> Result<ChangeSetRecord, ApiError> {
    state.with_vault(|v| history::undo_latest(v, &Actor::user()))
}

#[tauri::command]
pub fn history_redo(
    state: State<'_, AppState>,
    change_set_id: String,
) -> Result<ChangeSetRecord, ApiError> {
    state.with_vault(|v| history::redo_change_set(v, &change_set_id, &Actor::user()))
}

#[tauri::command]
pub fn history_redo_latest(state: State<'_, AppState>) -> Result<ChangeSetRecord, ApiError> {
    state.with_vault(|v| history::redo_latest(v, &Actor::user()))
}

#[tauri::command]
pub fn restore_json_snapshot(
    snapshot: JsonSnapshot,
    target_dir: String,
) -> Result<VaultInfo, ApiError> {
    backup::restore_json_snapshot(&snapshot, Path::new(&target_dir)).map_err(|e| e.to_api_error())
}

#[tauri::command]
pub fn proposal_create(
    state: State<'_, AppState>,
    actor_id: String,
    source_ref: Option<String>,
    operations: Vec<ProposalOperation>,
) -> Result<ProposalRecord, ApiError> {
    state.with_vault(|v| {
        proposal::create_proposal(v, &actor_id, source_ref.as_deref(), operations)
    })
}

#[tauri::command]
pub fn proposal_list(
    state: State<'_, AppState>,
    status: Option<String>,
) -> Result<Vec<ProposalRecord>, ApiError> {
    state.with_vault(|v| proposal::list_proposals(v, status.as_deref()))
}

#[tauri::command]
pub fn proposal_preview(
    state: State<'_, AppState>,
    proposal_id: String,
) -> Result<ProposalPreview, ApiError> {
    state.with_vault(|v| proposal::preview_proposal(v, &proposal_id))
}

#[tauri::command]
pub fn proposal_apply(
    state: State<'_, AppState>,
    proposal_id: String,
    selected_operation_ids: Option<Vec<String>>,
) -> Result<ProposalRecord, ApiError> {
    state.with_vault(|v| {
        proposal::apply_proposal(v, &proposal_id, selected_operation_ids, &Actor::user())
    })
}

#[tauri::command]
pub fn proposal_reject(
    state: State<'_, AppState>,
    proposal_id: String,
) -> Result<ProposalRecord, ApiError> {
    state.with_vault(|v| proposal::reject_proposal(v, &proposal_id, &Actor::user()))
}

#[tauri::command]
pub fn skills_overview(state: State<'_, AppState>) -> Result<Vec<SkillOverviewItem>, ApiError> {
    state.with_vault(extensions::list_skills_overview)
}

#[tauri::command]
pub fn skill_update_assessment(
    state: State<'_, AppState>,
    skill_id: String,
    level: SkillLevel,
    assessed_at: Option<String>,
    expected_revision: i64,
) -> Result<SkillOverviewItem, ApiError> {
    state.with_vault(|v| {
        extensions::update_skill_assessment(
            v,
            &skill_id,
            level,
            assessed_at.as_deref(),
            expected_revision,
            &Actor::user(),
        )
    })
}

#[tauri::command]
pub fn habit_record_occurrence(
    state: State<'_, AppState>,
    habit_id: String,
    occurred_date: String,
    status: String,
    note: Option<String>,
) -> Result<HabitOccurrence, ApiError> {
    state.with_vault(|v| {
        extensions::record_habit_occurrence(
            v,
            &habit_id,
            &occurred_date,
            &status,
            note.as_deref(),
            &Actor::user(),
        )
    })
}

#[tauri::command]
pub fn habit_list_occurrences(
    state: State<'_, AppState>,
    habit_id: String,
    limit: Option<u32>,
) -> Result<Vec<HabitOccurrence>, ApiError> {
    state.with_vault(|v| extensions::list_habit_occurrences(v, &habit_id, limit))
}

#[tauri::command]
pub fn metric_record_value(
    state: State<'_, AppState>,
    metric_id: String,
    value: f64,
    recorded_at: Option<String>,
    source: Option<String>,
    note: Option<String>,
) -> Result<MetricValueRecord, ApiError> {
    state.with_vault(|v| {
        extensions::record_metric_value(
            v,
            &metric_id,
            value,
            recorded_at.as_deref(),
            source.as_deref(),
            note.as_deref(),
            &Actor::user(),
        )
    })
}

#[tauri::command]
pub fn metric_list_values(
    state: State<'_, AppState>,
    metric_id: String,
    limit: Option<u32>,
) -> Result<Vec<MetricValueRecord>, ApiError> {
    state.with_vault(|v| extensions::list_metric_values(v, &metric_id, limit))
}

#[tauri::command]
pub fn reviews_due(state: State<'_, AppState>) -> Result<Vec<ReviewDueItem>, ApiError> {
    state.with_vault(|v| extensions::list_reviews_due(v, Utc::now()))
}

#[tauri::command]
pub fn backup_create_verified(
    state: State<'_, AppState>,
    backup_dir: String,
) -> Result<BackupManifest, ApiError> {
    state.with_vault(|v| backup::create_verified_backup(v, Path::new(&backup_dir)))
}

#[tauri::command]
pub fn backup_restore_verified(
    backup_dir: String,
    staging_target_dir: String,
) -> Result<VaultInfo, ApiError> {
    backup::verify_and_restore_backup(Path::new(&backup_dir), Path::new(&staging_target_dir))
        .map_err(|e| e.to_api_error())
}

#[tauri::command]
pub fn sync_apply_snapshot(
    state: State<'_, AppState>,
    snapshot: JsonSnapshot,
) -> Result<VaultInfo, ApiError> {
    state.with_vault(|v| backup::apply_json_snapshot_in_place(v, &snapshot))
}

#[tauri::command]
pub fn attachment_list_files(state: State<'_, AppState>) -> Result<Vec<String>, ApiError> {
    state.with_vault(attachment::list_attachment_files)
}

#[tauri::command]
pub fn attachment_read_bytes(
    state: State<'_, AppState>,
    relative_path: String,
) -> Result<Vec<u8>, ApiError> {
    state.with_vault(|v| attachment::read_attachment_raw_bytes(v, &relative_path))
}

#[tauri::command]
pub fn attachment_write_bytes(
    state: State<'_, AppState>,
    relative_path: String,
    bytes: Vec<u8>,
) -> Result<(), ApiError> {
    state.with_vault(|v| attachment::write_attachment_raw_bytes(v, &relative_path, &bytes))
}

#[tauri::command]
pub fn calendar_import_ics(
    state: State<'_, AppState>,
    ics_text: String,
    calendar_name: Option<String>,
) -> Result<calendar::CalendarSyncReport, ApiError> {
    state.with_vault(|v| {
        calendar::import_ics_events(v, &ics_text, calendar_name.as_deref(), &Actor::user())
    })
}

#[tauri::command]
pub async fn calendar_sync_url(
    state: State<'_, AppState>,
    ics_url: String,
    calendar_name: Option<String>,
) -> Result<calendar::CalendarSyncReport, ApiError> {
    let url = ics_url.trim().to_string();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(ApiError {
            code: ErrorCode::Validation,
            message: "Calendar URL must start with https:// or http://".to_string(),
        });
    }
    let resp = reqwest::get(&url).await.map_err(|e| ApiError {
        code: ErrorCode::Internal,
        message: format!("Failed to fetch calendar feed: {e}"),
    })?;
    if !resp.status().is_success() {
        return Err(ApiError {
            code: ErrorCode::Internal,
            message: format!("Calendar server returned HTTP {}", resp.status()),
        });
    }
    let ics_text = resp.text().await.map_err(|e| ApiError {
        code: ErrorCode::Internal,
        message: format!("Failed to read calendar feed: {e}"),
    })?;
    state.with_vault(|v| {
        calendar::import_ics_events(v, &ics_text, calendar_name.as_deref(), &Actor::user())
    })
}

#[tauri::command]
pub fn calendar_export_ics(state: State<'_, AppState>) -> Result<String, ApiError> {
    state.with_vault(calendar::export_ics_calendar)
}

#[cfg(not(mobile))]
#[tauri::command]
pub async fn window_open_new(
    app: tauri::AppHandle,
    section: Option<String>,
    workspace_id: Option<String>,
    title: Option<String>,
) -> Result<String, ApiError> {
    let label = format!("nei-win-{}", uuid::Uuid::new_v4().simple());
    let boot_json = serde_json::json!({
        "section": section.as_deref().map(str::trim).filter(|s| !s.is_empty()),
        "workspaceId": workspace_id.as_deref().map(str::trim).filter(|s| !s.is_empty()),
    });
    let init_script = format!("window.__NEI_BOOT__ = {boot_json};");
    let win_title = title
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| "NEI".to_string());
    tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::App("index.html".into()))
        .title(win_title)
        .inner_size(1180.0, 760.0)
        .min_inner_size(860.0, 560.0)
        .resizable(true)
        .initialization_script(&init_script)
        .build()
        .map_err(|e| ApiError {
            code: ErrorCode::Internal,
            message: format!("failed to open new window: {e}"),
        })?;
    Ok(label)
}

#[cfg(mobile)]
#[tauri::command]
pub async fn window_open_new(
    _app: tauri::AppHandle,
    _section: Option<String>,
    _workspace_id: Option<String>,
    _title: Option<String>,
) -> Result<String, ApiError> {
    Err(ApiError {
        code: ErrorCode::Validation,
        message: "Multiple windows are not supported on mobile".to_string(),
    })
}
