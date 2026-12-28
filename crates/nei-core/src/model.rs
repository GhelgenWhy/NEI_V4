use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{DomainError, DomainResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntityType {
    Area,
    Goal,
    Project,
    Task,
    Skill,
    Knowledge,
    Note,
    Resource,
    Event,
    Log,
    Decision,
    Person,
    Habit,
    Metric,
    Constraint,
}

impl EntityType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Area => "area",
            Self::Goal => "goal",
            Self::Project => "project",
            Self::Task => "task",
            Self::Skill => "skill",
            Self::Knowledge => "knowledge",
            Self::Note => "note",
            Self::Resource => "resource",
            Self::Event => "event",
            Self::Log => "log",
            Self::Decision => "decision",
            Self::Person => "person",
            Self::Habit => "habit",
            Self::Metric => "metric",
            Self::Constraint => "constraint",
        }
    }

    pub fn parse(s: &str) -> DomainResult<Self> {
        match s {
            "area" => Ok(Self::Area),
            "goal" => Ok(Self::Goal),
            "project" => Ok(Self::Project),
            "task" => Ok(Self::Task),
            "skill" => Ok(Self::Skill),
            "knowledge" => Ok(Self::Knowledge),
            "note" => Ok(Self::Note),
            "resource" => Ok(Self::Resource),
            "event" => Ok(Self::Event),
            "log" => Ok(Self::Log),
            "decision" => Ok(Self::Decision),
            "person" => Ok(Self::Person),
            "habit" => Ok(Self::Habit),
            "metric" => Ok(Self::Metric),
            "constraint" => Ok(Self::Constraint),
            _ => Err(DomainError::Validation(format!("unknown entity type: {s}"))),
        }
    }

    pub fn default_status(&self) -> &'static str {
        match self {
            Self::Task => "todo",
            Self::Project => "active",
            Self::Note => "inbox",
            Self::Log => "recorded",
            _ => "active",
        }
    }

    pub fn validate_status(&self, status: &str) -> DomainResult<()> {
        match self {
            Self::Task => {
                TaskStatus::parse(status)?;
                Ok(())
            }
            Self::Project => {
                ProjectStatus::parse(status)?;
                Ok(())
            }
            _ => {
                const ALLOWED: &[&str] = &[
                    "",
                    "recorded",
                    "inbox",
                    "active",
                    "on_hold",
                    "waiting",
                    "done",
                    "completed",
                    "cancelled",
                    "archived",
                    "resolved",
                    "draft",
                ];
                if ALLOWED.contains(&status) {
                    Ok(())
                } else {
                    Err(DomainError::Validation(format!(
                        "invalid status '{status}' for entity type '{}'",
                        self.as_str()
                    )))
                }
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    Inbox,
    Todo,
    InProgress,
    Waiting,
    Done,
    Cancelled,
}

impl TaskStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Inbox => "inbox",
            Self::Todo => "todo",
            Self::InProgress => "in_progress",
            Self::Waiting => "waiting",
            Self::Done => "done",
            Self::Cancelled => "cancelled",
        }
    }

    pub fn parse(s: &str) -> DomainResult<Self> {
        match s {
            "inbox" => Ok(Self::Inbox),
            "todo" => Ok(Self::Todo),
            "in_progress" => Ok(Self::InProgress),
            "waiting" => Ok(Self::Waiting),
            "done" => Ok(Self::Done),
            "cancelled" => Ok(Self::Cancelled),
            _ => Err(DomainError::Validation(format!("invalid task status: {s}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectStatus {
    Active,
    OnHold,
    Waiting,
    Completed,
    Cancelled,
    Archived,
}

impl ProjectStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::OnHold => "on_hold",
            Self::Waiting => "waiting",
            Self::Completed => "completed",
            Self::Cancelled => "cancelled",
            Self::Archived => "archived",
        }
    }

    pub fn parse(s: &str) -> DomainResult<Self> {
        match s {
            "active" => Ok(Self::Active),
            "on_hold" => Ok(Self::OnHold),
            "waiting" => Ok(Self::Waiting),
            "completed" => Ok(Self::Completed),
            "cancelled" => Ok(Self::Cancelled),
            "archived" => Ok(Self::Archived),
            _ => Err(DomainError::Validation(format!(
                "invalid project status: {s}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RelationType {
    Contains,
    ContributesTo,
    DependsOn,
    RelatesTo,
    Requires,
    Uses,
    EvidenceFor,
    RecordedIn,
    DecidedBy,
    ConstrainedBy,
}

impl RelationType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Contains => "contains",
            Self::ContributesTo => "contributes_to",
            Self::DependsOn => "depends_on",
            Self::RelatesTo => "relates_to",
            Self::Requires => "requires",
            Self::Uses => "uses",
            Self::EvidenceFor => "evidence_for",
            Self::RecordedIn => "recorded_in",
            Self::DecidedBy => "decided_by",
            Self::ConstrainedBy => "constrained_by",
        }
    }

    pub fn parse(s: &str) -> DomainResult<Self> {
        match s {
            "contains" => Ok(Self::Contains),
            "contributes_to" => Ok(Self::ContributesTo),
            "depends_on" => Ok(Self::DependsOn),
            "relates_to" => Ok(Self::RelatesTo),
            "requires" => Ok(Self::Requires),
            "uses" => Ok(Self::Uses),
            "evidence_for" => Ok(Self::EvidenceFor),
            "recorded_in" => Ok(Self::RecordedIn),
            "decided_by" => Ok(Self::DecidedBy),
            "constrained_by" => Ok(Self::ConstrainedBy),
            _ => Err(DomainError::Validation(format!("unknown relation type: {s}"))),
        }
    }

    pub fn requires_acyclic(&self) -> bool {
        matches!(self, Self::Contains | Self::DependsOn)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Actor {
    pub actor_type: String,
    pub actor_id: String,
}

impl Actor {
    pub fn user() -> Self {
        Self {
            actor_type: "user".to_string(),
            actor_id: "local".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entity {
    pub id: String,
    #[serde(rename = "type")]
    pub entity_type: EntityType,
    pub title: String,
    pub description: String,
    pub status: String,
    pub priority: Option<i64>,
    pub properties_json: Value,
    pub created_at: String,
    pub updated_at: String,
    pub archived_at: Option<String>,
    pub revision: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TaskDetails {
    pub entity_id: String,
    pub due_date: Option<String>,
    pub due_at: Option<String>,
    pub scheduled_at: Option<String>,
    pub estimate_min: Option<i64>,
    pub waiting_reason: Option<String>,
    pub waiting_until: Option<String>,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntityWithDetails {
    #[serde(flatten)]
    pub entity: Entity,
    pub task_details: Option<TaskDetails>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TaskDetailsInput {
    pub due_date: Option<String>,
    pub due_at: Option<String>,
    pub scheduled_at: Option<String>,
    pub estimate_min: Option<i64>,
    pub waiting_reason: Option<String>,
    pub waiting_until: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateEntityInput {
    #[serde(rename = "type")]
    pub entity_type: EntityType,
    pub title: String,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<i64>,
    pub properties_json: Option<Value>,
    pub task_details: Option<TaskDetailsInput>,
    pub markdown: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UpdateEntityInput {
    #[serde(rename = "type")]
    pub entity_type: Option<EntityType>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<Option<i64>>,
    pub properties_json: Option<Value>,
    pub task_details: Option<TaskDetailsPatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TaskDetailsPatch {
    pub due_date: Option<Option<String>>,
    pub due_at: Option<Option<String>>,
    pub scheduled_at: Option<Option<String>>,
    pub estimate_min: Option<Option<i64>>,
    pub waiting_reason: Option<Option<String>>,
    pub waiting_until: Option<Option<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EntityFilter {
    pub types: Option<Vec<EntityType>>,
    pub statuses: Option<Vec<String>>,
    #[serde(default)]
    pub include_archived: bool,
    pub parent_id: Option<String>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Relation {
    pub id: String,
    pub source_id: String,
    pub target_id: String,
    #[serde(rename = "type")]
    pub rel_type: RelationType,
    pub properties_json: Value,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateRelationInput {
    pub source_id: String,
    pub target_id: String,
    #[serde(rename = "type")]
    pub rel_type: RelationType,
    pub properties_json: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RelationFilter {
    pub source_id: Option<String>,
    pub target_id: Option<String>,
    pub entity_id: Option<String>,
    pub rel_type: Option<RelationType>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskAvailabilityState {
    Ready,
    Blocked,
    Waiting,
    ScheduledFuture,
    Done,
    Cancelled,
    Inbox,
    Archived,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskAvailability {
    pub state: TaskAvailabilityState,
    pub reasons: Vec<String>,
    pub waiting_overdue: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AvailableTaskItem {
    pub entity: Entity,
    pub task_details: TaskDetails,
    pub availability: TaskAvailability,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransitionWarning {
    pub entity_id: String,
    pub title: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskTransitionResult {
    pub entity: EntityWithDetails,
    pub availability: TaskAvailability,
    pub warnings: Vec<TransitionWarning>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProjectTaskCounts {
    pub total: usize,
    pub done: usize,
    pub ready: usize,
    pub blocked: usize,
    pub waiting: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectNextAction {
    pub project_id: String,
    pub task: Option<EntityWithDetails>,
    pub reason: String,
    pub task_counts: ProjectTaskCounts,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultInfo {
    pub path: String,
    pub db_path: String,
    pub schema_version: i64,
    pub db_revision: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JsonSnapshot {
    pub format_version: u32,
    pub exported_at: String,
    pub schema_version: i64,
    pub entities: Vec<Entity>,
    pub task_details: Vec<TaskDetails>,
    pub relations: Vec<Relation>,
    pub documents: Vec<Value>,
    pub attachments: Vec<Value>,
    pub workspaces: Vec<Value>,
    pub canvas_positions: Vec<Value>,
    pub change_sets: Vec<Value>,
    pub change_log: Vec<Value>,
    pub proposals: Vec<Value>,
    pub settings: Vec<Value>,
    #[serde(default)]
    pub habit_occurrences: Vec<Value>,
    #[serde(default)]
    pub metric_values: Vec<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GraphQueryInput {
    pub root_id: Option<String>,
    pub entity_ids: Option<Vec<String>>,
    pub depth: Option<u32>,
    pub entity_types: Option<Vec<EntityType>>,
    pub relation_types: Option<Vec<RelationType>>,
    #[serde(default)]
    pub include_archived: bool,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChildRollup {
    pub total: usize,
    pub done: usize,
    pub in_progress: usize,
    pub waiting: usize,
    pub blocked: usize,
    pub ready: usize,
    pub derived_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphNode {
    pub entity: Entity,
    pub open_task_count: usize,
    pub availability: Option<TaskAvailability>,
    #[serde(default)]
    pub document_markdown: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub child_rollup: Option<ChildRollup>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_by_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphQueryResult {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<Relation>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub mode: String,
    pub root_entity_id: Option<String>,
    pub query_json: Value,
    pub viewport_json: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateWorkspaceInput {
    pub name: String,
    pub mode: String,
    pub root_entity_id: Option<String>,
    pub query_json: Option<Value>,
    pub viewport_json: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UpdateWorkspaceInput {
    pub name: Option<String>,
    pub mode: Option<String>,
    pub root_entity_id: Option<Option<String>>,
    pub query_json: Option<Value>,
    pub viewport_json: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CanvasPosition {
    pub workspace_id: String,
    pub entity_id: String,
    pub x: f64,
    pub y: f64,
    pub width: Option<f64>,
    pub height: Option<f64>,
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CanvasPositionInput {
    pub entity_id: String,
    pub x: f64,
    pub y: f64,
    pub width: Option<f64>,
    pub height: Option<f64>,
    #[serde(default)]
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceWithPositions {
    pub workspace: Workspace,
    pub positions: Vec<CanvasPosition>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TodaySummary {
    pub focus_tasks: Vec<AvailableTaskItem>,
    pub ready_tasks: Vec<AvailableTaskItem>,
    pub overdue_tasks: Vec<AvailableTaskItem>,
    pub upcoming_deadlines: Vec<AvailableTaskItem>,
    pub waiting_tasks: Vec<AvailableTaskItem>,
    pub blocked_tasks: Vec<AvailableTaskItem>,
    pub scheduled_tasks: Vec<AvailableTaskItem>,
    pub done_recent: Vec<AvailableTaskItem>,
    pub inbox_items: Vec<Entity>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectOverview {
    pub project: Entity,
    pub next_action: ProjectNextAction,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocumentRecord {
    pub entity_id: String,
    pub markdown: String,
    pub revision: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AttachmentRecord {
    pub id: String,
    pub entity_id: String,
    pub relative_path: String,
    pub original_name: String,
    pub mime: String,
    pub size: i64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacklinkItem {
    pub entity: Entity,
    pub via: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SearchInput {
    pub query: String,
    pub entity_types: Option<Vec<EntityType>>,
    pub statuses: Option<Vec<String>>,
    #[serde(default)]
    pub include_archived: bool,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub entity: Entity,
    pub snippet: String,
    pub rank: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResult {
    pub items: Vec<SearchHit>,
    pub total: usize,
    pub next_offset: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TimelineFilter {
    pub from: Option<String>,
    pub to: Option<String>,
    pub types: Option<Vec<EntityType>>,
    pub entity_id: Option<String>,
    pub kind: Option<String>,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TimelineItem {
    pub id: String,
    pub entity_id: String,
    pub entity_type: EntityType,
    pub title: String,
    pub status: String,
    pub timestamp: String,
    pub kind: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportPreviewItem {
    pub relative_path: String,
    pub title: String,
    pub action: String,
    pub reason: Option<String>,
    pub wikilinks: Vec<String>,
    pub attachments: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportPreview {
    pub source_dir: String,
    pub items: Vec<ImportPreviewItem>,
    pub unresolved_links: Vec<String>,
    pub attachment_count: usize,
    pub conflict_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportReport {
    pub created: usize,
    pub unchanged: usize,
    pub conflicts: usize,
    pub attachments_imported: usize,
    pub relations_created: usize,
    pub unresolved_links: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangeLogEntry {
    pub id: String,
    pub change_set_id: String,
    pub entity_or_relation_id: String,
    pub operation: String,
    pub before_json: Option<Value>,
    pub after_json: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangeSetRecord {
    pub id: String,
    pub actor_type: String,
    pub actor_id: String,
    pub source_ref: Option<String>,
    pub timestamp: String,
    pub summary: String,
    pub entries: Vec<ChangeLogEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProposalOperation {
    pub operation_id: String,
    pub kind: String,
    pub payload: Value,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProposalRecord {
    pub id: String,
    pub actor_id: String,
    pub source_ref: Option<String>,
    pub operations: Vec<ProposalOperation>,
    pub status: String,
    pub created_at: String,
    pub applied_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProposalDiffItem {
    pub operation_id: String,
    pub kind: String,
    pub target_id: Option<String>,
    pub reason: Option<String>,
    pub before: Option<Value>,
    pub after: Option<Value>,
    pub status: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProposalPreview {
    pub proposal_id: String,
    pub status: String,
    pub items: Vec<ProposalDiffItem>,
    pub can_apply: bool,
    pub conflict_count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SkillLevel {
    Unknown,
    Familiar,
    Understood,
    Applied,
    Independent,
}

impl SkillLevel {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Unknown => "unknown",
            Self::Familiar => "familiar",
            Self::Understood => "understood",
            Self::Applied => "applied",
            Self::Independent => "independent",
        }
    }

    pub fn parse(s: &str) -> DomainResult<Self> {
        match s {
            "unknown" => Ok(Self::Unknown),
            "familiar" => Ok(Self::Familiar),
            "understood" => Ok(Self::Understood),
            "applied" => Ok(Self::Applied),
            "independent" => Ok(Self::Independent),
            _ => Err(DomainError::Validation(format!(
                "invalid skill level '{s}'; expected unknown, familiar, understood, applied, or independent"
            ))),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillOverviewItem {
    pub skill: Entity,
    pub level: SkillLevel,
    pub assessed_at: Option<String>,
    pub evidence: Vec<Entity>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HabitOccurrence {
    pub id: String,
    pub habit_id: String,
    pub occurred_date: String,
    pub status: String,
    pub note: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetricValueRecord {
    pub id: String,
    pub metric_id: String,
    pub value: f64,
    pub recorded_at: String,
    pub source: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReviewDueItem {
    pub entity: Entity,
    pub review_at: Option<String>,
    pub valid_until: Option<String>,
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupFileEntry {
    pub relative_path: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupManifest {
    pub format_version: u32,
    pub created_at: String,
    pub schema_version: i64,
    pub db_sha256: String,
    pub db_size: u64,
    pub files: Vec<BackupFileEntry>,
}

pub fn validate_title(title: &str) -> DomainResult<String> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err(DomainError::Validation("title must not be empty".to_string()));
    }
    Ok(trimmed.to_string())
}

pub fn validate_priority(priority: Option<i64>) -> DomainResult<()> {
    if let Some(p) = priority {
        if !(1..=4).contains(&p) {
            return Err(DomainError::Validation(format!(
                "priority must be between 1 and 4, got {p}"
            )));
        }
    }
    Ok(())
}

pub fn validate_properties_object(value: Value) -> DomainResult<Value> {
    if !value.is_object() {
        return Err(DomainError::Validation(
            "properties_json must be a JSON object".to_string(),
        ));
    }
    Ok(value)
}

pub fn validate_date_only(date_str: &str) -> DomainResult<String> {
    let parsed = NaiveDate::parse_from_str(date_str, "%Y-%m-%d").map_err(|e| {
        DomainError::Validation(format!("invalid date '{date_str}' (expected YYYY-MM-DD): {e}"))
    })?;
    Ok(parsed.format("%Y-%m-%d").to_string())
}

pub fn validate_utc_timestamp(ts: &str) -> DomainResult<String> {
    let parsed = DateTime::parse_from_rfc3339(ts).map_err(|e| {
        DomainError::Validation(format!("invalid RFC3339 timestamp '{ts}': {e}"))
    })?;
    Ok(parsed.with_timezone(&Utc).to_rfc3339())
}

pub fn now_utc_rfc3339() -> String {
    Utc::now().to_rfc3339()
}
