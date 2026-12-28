import { invoke } from "@tauri-apps/api/core";

export type EntityType =
  | "area"
  | "goal"
  | "project"
  | "task"
  | "skill"
  | "knowledge"
  | "note"
  | "resource"
  | "event"
  | "log"
  | "decision"
  | "person"
  | "habit"
  | "metric"
  | "constraint";

export type RelationType =
  | "contains"
  | "contributes_to"
  | "depends_on"
  | "relates_to"
  | "requires"
  | "uses"
  | "evidence_for"
  | "recorded_in"
  | "decided_by"
  | "constrained_by";

export type TaskStatus =
  | "inbox"
  | "todo"
  | "in_progress"
  | "waiting"
  | "done"
  | "cancelled";

export type TaskAvailabilityState =
  | "ready"
  | "blocked"
  | "waiting"
  | "scheduled_future"
  | "done"
  | "cancelled"
  | "inbox"
  | "archived";

export interface VaultInfo {
  path: string;
  db_path: string;
  schema_version: number;
  db_revision: number;
}

export interface ApiError {
  code: string;
  message: string;
}

export interface Entity {
  id: string;
  type: EntityType;
  title: string;
  description: string;
  status: string;
  priority: number | null;
  properties_json: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  revision: number;
}

export interface TaskDetails {
  entity_id: string;
  due_date: string | null;
  due_at: string | null;
  scheduled_at: string | null;
  estimate_min: number | null;
  waiting_reason: string | null;
  waiting_until: string | null;
  completed_at: string | null;
}

export interface EntityWithDetails extends Entity {
  task_details: TaskDetails | null;
}

export interface TaskAvailability {
  state: TaskAvailabilityState;
  reasons: string[];
  waiting_overdue: boolean;
}

export interface Relation {
  id: string;
  source_id: string;
  target_id: string;
  type: RelationType;
  properties_json: Record<string, unknown>;
  created_at: string;
}

export interface ChildRollup {
  total: number;
  done: number;
  in_progress: number;
  waiting: number;
  blocked: number;
  ready: number;
  derived_status: string;
}

export interface GraphNodeDto {
  entity: Entity;
  open_task_count: number;
  availability: TaskAvailability | null;
  document_markdown?: string | null;
  child_rollup?: ChildRollup | null;
  created_by_type?: string | null;
}

export interface GraphQueryInput {
  root_id?: string | null;
  entity_ids?: string[] | null;
  depth?: number | null;
  entity_types?: EntityType[] | null;
  relation_types?: RelationType[] | null;
  include_archived?: boolean;
  limit?: number | null;
}

export interface GraphQueryResult {
  nodes: GraphNodeDto[];
  edges: Relation[];
  truncated: boolean;
}

export interface ViewportJson {
  x: number;
  y: number;
  zoom: number;
}

export interface Workspace {
  id: string;
  name: string;
  mode: "global" | "focus" | "manual" | "dynamic";
  root_entity_id: string | null;
  query_json: Record<string, unknown>;
  viewport_json: ViewportJson;
}

export interface CanvasPosition {
  workspace_id: string;
  entity_id: string;
  x: number;
  y: number;
  width: number | null;
  height: number | null;
  pinned: boolean;
}

export interface CanvasPositionInput {
  entity_id: string;
  x: number;
  y: number;
  width?: number | null;
  height?: number | null;
  pinned?: boolean;
}

export interface WorkspaceWithPositions {
  workspace: Workspace;
  positions: CanvasPosition[];
}

export interface TransitionWarning {
  entity_id: string;
  title: string;
  message: string;
}

export interface TaskTransitionResult {
  entity: EntityWithDetails;
  availability: TaskAvailability;
  warnings: TransitionWarning[];
}

export interface ProjectNextAction {
  project_id: string;
  task: EntityWithDetails | null;
  reason: string;
  task_counts: {
    total: number;
    done: number;
    ready: number;
    blocked: number;
    waiting: number;
  };
}

export interface AvailableTaskItem {
  entity: Entity;
  task_details: TaskDetails;
  availability: TaskAvailability;
}

export interface TodaySummary {
  focus_tasks: AvailableTaskItem[];
  ready_tasks: AvailableTaskItem[];
  overdue_tasks: AvailableTaskItem[];
  upcoming_deadlines: AvailableTaskItem[];
  waiting_tasks: AvailableTaskItem[];
  blocked_tasks: AvailableTaskItem[];
  scheduled_tasks: AvailableTaskItem[];
  done_recent: AvailableTaskItem[];
  inbox_items: Entity[];
}

export interface ProjectOverview {
  project: Entity;
  next_action: ProjectNextAction;
}

export interface DocumentRecord {
  entity_id: string;
  markdown: string;
  revision: number;
}

export interface AttachmentRecord {
  id: string;
  entity_id: string;
  relative_path: string;
  original_name: string;
  mime: string;
  size: number;
  sha256: string;
}

export interface BacklinkItem {
  entity: Entity;
  via: string;
}

export interface SearchHit {
  entity: Entity;
  snippet: string;
  rank: number;
}

export interface SearchResult {
  items: SearchHit[];
  total: number;
  next_offset: number | null;
}

export interface TimelineItem {
  id: string;
  entity_id: string;
  entity_type: EntityType;
  title: string;
  status: string;
  timestamp: string;
  kind: "historical_log" | "scheduled_event";
  detail: string | null;
}

export interface ImportPreviewItem {
  relative_path: string;
  title: string;
  action: "create" | "unchanged" | "conflict";
  reason: string | null;
  wikilinks: string[];
  attachments: string[];
}

export interface ImportPreview {
  source_dir: string;
  items: ImportPreviewItem[];
  unresolved_links: string[];
  attachment_count: number;
  conflict_count: number;
}

export interface ImportReport {
  created: number;
  unchanged: number;
  conflicts: number;
  attachments_imported: number;
  relations_created: number;
  unresolved_links: string[];
}

export interface ChangeLogEntry {
  id: string;
  change_set_id: string;
  entity_or_relation_id: string;
  operation: string;
  before_json: unknown;
  after_json: unknown;
}

export interface ChangeSetRecord {
  id: string;
  actor_type: string;
  actor_id: string;
  source_ref: string | null;
  timestamp: string;
  summary: string;
  entries: ChangeLogEntry[];
}

export interface ProposalOperation {
  operation_id: string;
  kind: string;
  payload: Record<string, unknown>;
  reason: string | null;
}

export interface ProposalRecord {
  id: string;
  actor_id: string;
  source_ref: string | null;
  operations: ProposalOperation[];
  status: string;
  created_at: string;
  applied_at: string | null;
}

export interface ProposalDiffItem {
  operation_id: string;
  kind: string;
  target_id: string | null;
  reason: string | null;
  before: unknown;
  after: unknown;
  status: "valid" | "conflict" | "duplicate" | "invalid";
  message: string | null;
}

export interface ProposalPreview {
  proposal_id: string;
  status: string;
  items: ProposalDiffItem[];
  can_apply: boolean;
  conflict_count: number;
}

export type SkillLevel =
  | "unknown"
  | "familiar"
  | "understood"
  | "applied"
  | "independent";

export interface SkillOverviewItem {
  skill: Entity;
  level: SkillLevel;
  assessed_at: string | null;
  evidence: Entity[];
}

export interface HabitOccurrence {
  id: string;
  habit_id: string;
  occurred_date: string;
  status: string;
  note: string | null;
  created_at: string;
}

export interface MetricValueRecord {
  id: string;
  metric_id: string;
  value: number;
  recorded_at: string;
  source: string;
  note: string | null;
}

export interface ReviewDueItem {
  entity: Entity;
  review_at: string | null;
  valid_until: string | null;
  source: string | null;
}

export interface BackupManifest {
  format_version: number;
  created_at: string;
  schema_version: number;
  db_sha256: string;
  db_size: number;
  files: Array<{ relative_path: string; sha256: string; size: number }>;
}

export interface CreateEntityInput {
  type: EntityType;
  title: string;
  description?: string;
  status?: string;
  priority?: number | null;
  properties_json?: Record<string, unknown>;
  task_details?: {
    due_date?: string | null;
    waiting_reason?: string | null;
  };
  markdown?: string;
}

export interface UpdateEntityInput {
  type?: EntityType;
  title?: string;
  description?: string;
  status?: string;
  priority?: number | null;
  properties_json?: Record<string, unknown>;
  task_details?: {
    due_date?: string | null;
    waiting_reason?: string | null;
  };
  markdown?: string;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function formatApiError(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    const e = err as { code?: unknown; message?: unknown };
    return e.code ? `[${String(e.code)}] ${String(e.message)}` : String(e.message);
  }
  return String(err);
}

function requireTauri() {
  if (!isTauriRuntime()) {
    throw new Error("Vault persistence requires the Tauri desktop runtime.");
  }
}

export async function getVaultStatus(): Promise<VaultInfo | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<VaultInfo | null>("vault_status");
}

export async function openOrCreateVault(
  path: string,
  createIfMissing = true,
): Promise<VaultInfo> {
  requireTauri();
  return invoke<VaultInfo>("vault_open_or_create", {
    path,
    createIfMissing,
  });
}

export async function entityCreate(input: CreateEntityInput): Promise<EntityWithDetails> {
  requireTauri();
  return invoke<EntityWithDetails>("entity_create", { input });
}

export async function entityGet(id: string): Promise<EntityWithDetails> {
  requireTauri();
  return invoke<EntityWithDetails>("entity_get", { id });
}

export async function entityUpdate(
  id: string,
  patch: UpdateEntityInput,
  expectedRevision: number,
): Promise<EntityWithDetails> {
  requireTauri();
  return invoke<EntityWithDetails>("entity_update", {
    id,
    patch,
    expectedRevision,
  });
}

export function isEntityDeactivated(entity: Pick<Entity, "properties_json">): boolean {
  return entity.properties_json?.deactivated === true;
}

export function isEntityTrashed(entity: Pick<Entity, "properties_json">): boolean {
  return typeof entity.properties_json?.trashed_at === "string";
}

export async function entityArchive(
  id: string,
  expectedRevision: number,
): Promise<EntityWithDetails> {
  requireTauri();
  return invoke<EntityWithDetails>("entity_archive", { id, expectedRevision });
}

export async function entityDeactivate(
  id: string,
  expectedRevision: number,
): Promise<EntityWithDetails> {
  requireTauri();
  return invoke<EntityWithDetails>("entity_deactivate", { id, expectedRevision });
}

export async function entityActivate(
  id: string,
  expectedRevision: number,
): Promise<EntityWithDetails> {
  requireTauri();
  return invoke<EntityWithDetails>("entity_activate", { id, expectedRevision });
}

export async function entityTrash(
  id: string,
  expectedRevision: number,
): Promise<EntityWithDetails> {
  requireTauri();
  return invoke<EntityWithDetails>("entity_trash", { id, expectedRevision });
}

export async function entityRestore(
  id: string,
  expectedRevision: number,
): Promise<EntityWithDetails> {
  requireTauri();
  return invoke<EntityWithDetails>("entity_restore", { id, expectedRevision });
}

export async function entityDeletePermanently(
  id: string,
  expectedRevision: number,
): Promise<void> {
  requireTauri();
  return invoke<void>("entity_delete_permanently", { id, expectedRevision });
}

export async function entityList(filter?: {
  types?: EntityType[];
  statuses?: string[];
  include_archived?: boolean;
  parent_id?: string;
  limit?: number;
}): Promise<Entity[]> {
  requireTauri();
  return invoke<Entity[]>("entity_list", { filter: filter ?? null });
}

export async function relationCreate(input: {
  source_id: string;
  target_id: string;
  type: RelationType;
}): Promise<Relation> {
  requireTauri();
  return invoke<Relation>("relation_create", { input });
}

export async function relationDelete(id: string): Promise<void> {
  requireTauri();
  return invoke<void>("relation_delete", { id });
}

export async function relationList(filter?: {
  source_id?: string;
  target_id?: string;
  entity_id?: string;
  rel_type?: RelationType;
}): Promise<Relation[]> {
  requireTauri();
  return invoke<Relation[]>("relation_list", { filter: filter ?? null });
}

export async function taskTransition(
  id: string,
  status: TaskStatus,
  expectedRevision: number,
): Promise<TaskTransitionResult> {
  requireTauri();
  return invoke<TaskTransitionResult>("task_transition", {
    id,
    status,
    expectedRevision,
  });
}

export async function projectNextAction(projectId: string): Promise<ProjectNextAction> {
  requireTauri();
  return invoke<ProjectNextAction>("project_next_action", { projectId });
}

export async function graphQuery(input: GraphQueryInput): Promise<GraphQueryResult> {
  requireTauri();
  return invoke<GraphQueryResult>("graph_query", { input });
}

export async function workspaceList(): Promise<Workspace[]> {
  requireTauri();
  return invoke<Workspace[]>("workspace_list");
}

export async function workspaceGet(id: string): Promise<WorkspaceWithPositions> {
  requireTauri();
  return invoke<WorkspaceWithPositions>("workspace_get", { id });
}

export async function workspaceCreate(input: {
  name: string;
  mode: "global" | "focus" | "manual" | "dynamic";
  root_entity_id?: string | null;
  query_json?: Record<string, unknown>;
  viewport_json?: ViewportJson;
}): Promise<Workspace> {
  requireTauri();
  return invoke<Workspace>("workspace_create", { input });
}

export async function workspaceUpdate(
  id: string,
  patch: {
    name?: string;
    mode?: "global" | "focus" | "manual" | "dynamic";
    root_entity_id?: string | null;
    query_json?: Record<string, unknown>;
    viewport_json?: ViewportJson;
  },
): Promise<Workspace> {
  requireTauri();
  return invoke<Workspace>("workspace_update", { id, patch });
}

export async function workspaceSavePositions(
  workspaceId: string,
  positions: CanvasPositionInput[],
): Promise<CanvasPosition[]> {
  requireTauri();
  return invoke<CanvasPosition[]>("workspace_save_positions", {
    workspaceId,
    positions,
  });
}

export async function workspaceRemovePosition(
  workspaceId: string,
  entityId: string,
): Promise<void> {
  requireTauri();
  return invoke<void>("workspace_remove_position", { workspaceId, entityId });
}

export async function workspaceDelete(id: string): Promise<void> {
  requireTauri();
  return invoke<void>("workspace_delete", { id });
}

export async function demoSeed(): Promise<number> {
  requireTauri();
  return invoke<number>("demo_seed");
}

export async function todaySummary(localDate?: string): Promise<TodaySummary> {
  requireTauri();
  return invoke<TodaySummary>("today_summary", {
    localDate: localDate ?? null,
  });
}

export async function projectsOverview(): Promise<ProjectOverview[]> {
  requireTauri();
  return invoke<ProjectOverview[]>("projects_overview");
}

export async function settingGet(key: string): Promise<unknown> {
  requireTauri();
  return invoke<unknown>("setting_get", { key });
}

export async function settingSet(key: string, value: unknown): Promise<unknown> {
  requireTauri();
  return invoke<unknown>("setting_set", { key, value });
}

export async function entityUnarchive(
  id: string,
  expectedRevision: number,
): Promise<EntityWithDetails> {
  requireTauri();
  return invoke<EntityWithDetails>("entity_unarchive", { id, expectedRevision });
}

export async function documentGet(entityId: string): Promise<DocumentRecord> {
  requireTauri();
  return invoke<DocumentRecord>("document_get", { entityId });
}

export async function documentSave(
  entityId: string,
  markdown: string,
  expectedRevision: number,
): Promise<DocumentRecord> {
  requireTauri();
  return invoke<DocumentRecord>("document_save", {
    entityId,
    markdown,
    expectedRevision,
  });
}

export async function backlinksList(entityId: string): Promise<BacklinkItem[]> {
  requireTauri();
  return invoke<BacklinkItem[]>("backlinks_list", { entityId });
}

export async function attachmentAdd(
  entityId: string,
  sourcePath: string,
): Promise<AttachmentRecord> {
  requireTauri();
  return invoke<AttachmentRecord>("attachment_add", { entityId, sourcePath });
}

export async function attachmentList(entityId: string): Promise<AttachmentRecord[]> {
  requireTauri();
  return invoke<AttachmentRecord[]>("attachment_list", { entityId });
}

export async function searchVault(input: {
  query: string;
  entity_types?: EntityType[];
  include_archived?: boolean;
  limit?: number;
  offset?: number;
}): Promise<SearchResult> {
  requireTauri();
  return invoke<SearchResult>("search_vault", { input });
}

export async function timelineQuery(filter?: {
  from?: string;
  to?: string;
  kind?: string;
  entity_id?: string;
  limit?: number;
}): Promise<TimelineItem[]> {
  requireTauri();
  return invoke<TimelineItem[]>("timeline_query", { filter: filter ?? null });
}

export async function obsidianImportPreview(sourceDir: string): Promise<ImportPreview> {
  requireTauri();
  return invoke<ImportPreview>("obsidian_import_preview", { sourceDir });
}

export async function obsidianImportCommit(sourceDir: string): Promise<ImportReport> {
  requireTauri();
  return invoke<ImportReport>("obsidian_import_commit", { sourceDir });
}

export async function historyList(
  entityId?: string,
  limit?: number,
): Promise<ChangeSetRecord[]> {
  requireTauri();
  return invoke<ChangeSetRecord[]>("history_list", {
    entityId: entityId ?? null,
    limit: limit ?? null,
  });
}

export async function historyUndo(changeSetId: string): Promise<ChangeSetRecord> {
  requireTauri();
  return invoke<ChangeSetRecord>("history_undo", { changeSetId });
}

export async function historyUndoLatest(): Promise<ChangeSetRecord> {
  requireTauri();
  return invoke<ChangeSetRecord>("history_undo_latest");
}

export async function historyRedo(changeSetId: string): Promise<ChangeSetRecord> {
  requireTauri();
  return invoke<ChangeSetRecord>("history_redo", { changeSetId });
}

export async function historyRedoLatest(): Promise<ChangeSetRecord> {
  requireTauri();
  return invoke<ChangeSetRecord>("history_redo_latest");
}

export async function dbRevision(): Promise<number> {
  requireTauri();
  return invoke<number>("db_revision");
}

export async function proposalList(status?: string): Promise<ProposalRecord[]> {
  requireTauri();
  return invoke<ProposalRecord[]>("proposal_list", { status: status ?? null });
}

export async function proposalPreview(proposalId: string): Promise<ProposalPreview> {
  requireTauri();
  return invoke<ProposalPreview>("proposal_preview", { proposalId });
}

export async function proposalApply(
  proposalId: string,
  selectedOperationIds?: string[],
): Promise<ProposalRecord> {
  requireTauri();
  return invoke<ProposalRecord>("proposal_apply", {
    proposalId,
    selectedOperationIds: selectedOperationIds ?? null,
  });
}

export async function proposalReject(proposalId: string): Promise<ProposalRecord> {
  requireTauri();
  return invoke<ProposalRecord>("proposal_reject", { proposalId });
}

export async function skillsOverview(): Promise<SkillOverviewItem[]> {
  requireTauri();
  return invoke<SkillOverviewItem[]>("skills_overview");
}

export async function skillUpdateAssessment(
  skillId: string,
  level: SkillLevel,
  expectedRevision: number,
  assessedAt?: string,
): Promise<SkillOverviewItem> {
  requireTauri();
  return invoke<SkillOverviewItem>("skill_update_assessment", {
    skillId,
    level,
    assessedAt: assessedAt ?? null,
    expectedRevision,
  });
}

export async function habitRecordOccurrence(
  habitId: string,
  occurredDate: string,
  status: "done" | "skipped",
  note?: string,
): Promise<HabitOccurrence> {
  requireTauri();
  return invoke<HabitOccurrence>("habit_record_occurrence", {
    habitId,
    occurredDate,
    status,
    note: note ?? null,
  });
}

export async function habitListOccurrences(
  habitId: string,
  limit?: number,
): Promise<HabitOccurrence[]> {
  requireTauri();
  return invoke<HabitOccurrence[]>("habit_list_occurrences", {
    habitId,
    limit: limit ?? null,
  });
}

export async function metricRecordValue(
  metricId: string,
  value: number,
  source?: string,
  note?: string,
): Promise<MetricValueRecord> {
  requireTauri();
  return invoke<MetricValueRecord>("metric_record_value", {
    metricId,
    value,
    recordedAt: null,
    source: source ?? null,
    note: note ?? null,
  });
}

export async function metricListValues(
  metricId: string,
  limit?: number,
): Promise<MetricValueRecord[]> {
  requireTauri();
  return invoke<MetricValueRecord[]>("metric_list_values", {
    metricId,
    limit: limit ?? null,
  });
}

export async function reviewsDue(): Promise<ReviewDueItem[]> {
  requireTauri();
  return invoke<ReviewDueItem[]>("reviews_due");
}

export async function attachmentAddBytes(
  entityId: string,
  originalName: string,
  mime: string,
  bytes: number[],
): Promise<AttachmentRecord> {
  requireTauri();
  return invoke<AttachmentRecord>("attachment_add_bytes", {
    entityId,
    originalName,
    mime,
    bytes,
  });
}

export async function attachmentReadDataUrl(
  relativePath: string,
  mime: string,
): Promise<string> {
  requireTauri();
  return invoke<string>("attachment_read_data_url", {
    relativePath,
    mime,
  });
}

export async function backupCreateVerified(backupDir: string): Promise<BackupManifest> {
  requireTauri();
  return invoke<BackupManifest>("backup_create_verified", { backupDir });
}

export interface JsonSnapshot {
  format_version: number;
  exported_at: string;
  schema_version: number;
  entities: Entity[];
  task_details: TaskDetails[];
  relations: Relation[];
  documents: Array<Record<string, unknown>>;
  attachments: Array<Record<string, unknown>>;
  workspaces: Array<Record<string, unknown>>;
  canvas_positions: Array<Record<string, unknown>>;
  change_sets: Array<Record<string, unknown>>;
  change_log: Array<Record<string, unknown>>;
  proposals: Array<Record<string, unknown>>;
  settings: Array<Record<string, unknown>>;
  habit_occurrences: Array<Record<string, unknown>>;
  metric_values: Array<Record<string, unknown>>;
}

export async function exportJsonSnapshot(): Promise<JsonSnapshot> {
  requireTauri();
  return invoke<JsonSnapshot>("export_json_snapshot");
}

export async function syncApplySnapshot(snapshot: JsonSnapshot): Promise<VaultInfo> {
  requireTauri();
  return invoke<VaultInfo>("sync_apply_snapshot", { snapshot });
}

export async function attachmentListFiles(): Promise<string[]> {
  requireTauri();
  return invoke<string[]>("attachment_list_files");
}

export async function attachmentReadBytes(relativePath: string): Promise<number[]> {
  requireTauri();
  return invoke<number[]>("attachment_read_bytes", { relativePath });
}

export async function attachmentWriteBytes(
  relativePath: string,
  bytes: number[],
): Promise<void> {
  requireTauri();
  return invoke<void>("attachment_write_bytes", { relativePath, bytes });
}

export interface CalendarSyncReport {
  parsed: number;
  created: number;
  updated: number;
  skipped: number;
}

export async function calendarImportIcs(
  icsText: string,
  calendarName?: string,
): Promise<CalendarSyncReport> {
  requireTauri();
  return invoke<CalendarSyncReport>("calendar_import_ics", {
    icsText,
    calendarName: calendarName ?? null,
  });
}

export async function calendarSyncUrl(
  icsUrl: string,
  calendarName?: string,
): Promise<CalendarSyncReport> {
  requireTauri();
  return invoke<CalendarSyncReport>("calendar_sync_url", {
    icsUrl,
    calendarName: calendarName ?? null,
  });
}

export async function calendarExportIcs(): Promise<string> {
  requireTauri();
  return invoke<string>("calendar_export_ics");
}

export async function openNewWindow(options?: {
  section?: string;
  workspaceId?: string;
  title?: string;
}): Promise<string> {
  requireTauri();
  return invoke<string>("window_open_new", {
    section: options?.section ?? null,
    workspaceId: options?.workspaceId ?? null,
    title: options?.title ?? null,
  });
}
