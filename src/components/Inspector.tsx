import { useCallback, useEffect, useState } from "react";
import {
  entityCreate,
  entityGet,
  entityList,
  entityUpdate,
  formatApiError,
  historyList,
  historyUndo,
  projectNextAction,
  relationCreate,
  relationDelete,
  relationList,
  taskTransition,
  workspaceGet,
  workspaceSavePositions,
  type ChangeSetRecord,
  type Entity,
  type EntityType,
  type EntityWithDetails,
  type ProjectNextAction,
  type Relation,
  type RelationType,
  type TaskStatus,
  type TransitionWarning,
} from "../api/tauri";
import { PanelRightClose } from "lucide-react";
import { useUiStore } from "../state/uiStore";
import { EntityLifecycleActions } from "./EntityLifecycleActions";
import { EntityTypeBadge } from "./EntityTypeBadge";

const ENTITY_TYPES: EntityType[] = [
  "area",
  "goal",
  "project",
  "task",
  "skill",
  "knowledge",
  "note",
  "resource",
  "event",
  "log",
  "decision",
  "person",
  "habit",
  "metric",
  "constraint",
];

const TASK_STATUSES: TaskStatus[] = [
  "inbox",
  "todo",
  "in_progress",
  "waiting",
  "done",
  "cancelled",
];

const PROJECT_STATUSES = [
  "active",
  "on_hold",
  "waiting",
  "completed",
  "cancelled",
  "archived",
];

const GENERIC_STATUSES = [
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

const RELATION_TYPES: RelationType[] = [
  "contains",
  "contributes_to",
  "depends_on",
  "relates_to",
  "requires",
  "uses",
  "evidence_for",
  "recorded_in",
  "decided_by",
  "constrained_by",
];

const INSPECTOR_PLACEHOLDER_SECTIONS = [
  { label: "Title", value: "No entity selected" },
  { label: "Type / Status", value: "Select a node or item to view its type, status, and availability." },
  { label: "Next action", value: "Project next actions and task blockers appear here." },
  { label: "Relations", value: "Incoming and outgoing graph edges." },
  { label: "Notes", value: "Linked Markdown document and local attachments." },
  { label: "History", value: "Revision log and actor audit trail." },
];

export function Inspector() {
  const rightOpen = useUiStore((s) => s.rightOpen);
  const rightWidth = useUiStore((s) => s.rightWidth);
  const vaultInfo = useUiStore((s) => s.vaultInfo);
  const activeSection = useUiStore((s) => s.activeSection);
  const selectedEntityId = useUiStore((s) => s.selectedEntityId);
  const activeWorkspaceId = useUiStore((s) => s.activeWorkspaceId);
  const dataVersion = useUiStore((s) => s.dataVersion);

  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const pushFocusGraph = useUiStore((s) => s.pushFocusGraph);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);
  const toggleRight = useUiStore((s) => s.toggleRight);

  const [details, setDetails] = useState<EntityWithDetails | null>(null);
  const [relations, setRelations] = useState<Relation[]>([]);
  const [allEntities, setAllEntities] = useState<Entity[]>([]);
  const [nextAction, setNextAction] = useState<ProjectNextAction | null>(null);
  const [historyItems, setHistoryItems] = useState<ChangeSetRecord[]>([]);
  const [isPinned, setIsPinned] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [entityType, setEntityType] = useState<EntityType>("task");
  const [status, setStatus] = useState("todo");
  const [priority, setPriority] = useState<string>("");
  const [dueDate, setDueDate] = useState("");
  const [waitingReason, setWaitingReason] = useState("");

  const [newRelType, setNewRelType] = useState<RelationType>("relates_to");
  const [newRelTarget, setNewRelTarget] = useState("");
  const [quickTaskTitle, setQuickTaskTitle] = useState("");

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<TransitionWarning[]>([]);
  const [busy, setBusy] = useState(false);

  const loadSelected = useCallback(async () => {
    if (!vaultInfo || !selectedEntityId) {
      setDetails(null);
      setRelations([]);
      setNextAction(null);
      return;
    }

    setErrorMsg(null);
    try {
      const [ent, rels, list, ws, hist] = await Promise.all([
        entityGet(selectedEntityId),
        relationList({ entity_id: selectedEntityId }),
        entityList({ limit: 300 }),
        workspaceGet(activeWorkspaceId).catch(() => null),
        historyList(selectedEntityId, 10).catch(() => []),
      ]);

      setDetails(ent);
      setRelations(rels);
      setAllEntities(list);
      setHistoryItems(hist);
      setTitle(ent.title);
      setDescription(ent.description);
      setEntityType(ent.type);
      setStatus(ent.status);
      setPriority(ent.priority === null ? "" : String(ent.priority));
      setDueDate(ent.task_details?.due_date ?? "");
      setWaitingReason(ent.task_details?.waiting_reason ?? "");

      const pos = ws?.positions.find((p) => p.entity_id === ent.id);
      setIsPinned(pos?.pinned ?? false);

      const other = list.find((item) => item.id !== ent.id);
      setNewRelTarget(other?.id ?? "");

      if (ent.type === "project") {
        const na = await projectNextAction(ent.id);
        setNextAction(na);
      } else {
        setNextAction(null);
      }
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, [vaultInfo, selectedEntityId, activeWorkspaceId]);

  useEffect(() => {
    setWarnings([]);
    void loadSelected();
  }, [loadSelected, dataVersion]);

  if (!rightOpen) {
    return null;
  }

  if (!vaultInfo || !selectedEntityId || !details) {
    return (
      <aside
        className="inspector"
        style={{ width: `${rightWidth}px` }}
        aria-label="Entity inspector"
      >
        <div className="inspector-header">
          <h2 className="inspector-title">Inspector</h2>
          <button
            type="button"
            className="icon-button"
            style={{ height: 22, minWidth: 22, padding: "0 4px" }}
            onClick={toggleRight}
            aria-label="Hide inspector"
            title="Collapse inspector (Ctrl+.)"
          >
            <PanelRightClose size={13} aria-hidden="true" />
          </button>
        </div>

        {INSPECTOR_PLACEHOLDER_SECTIONS.map((section) => (
          <div key={section.label} className="inspector-section">
            <span className="inspector-label">{section.label}</span>
            <span className="inspector-value">{section.value}</span>
          </div>
        ))}
      </aside>
    );
  }

  const statusOptions =
    entityType === "task"
      ? TASK_STATUSES
      : entityType === "project"
        ? PROJECT_STATUSES
        : GENERIC_STATUSES;

  const entityNameById = new Map(allEntities.map((e) => [e.id, e.title]));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setWarnings([]);
    try {
      let currentRevision = details.revision;
      if (details.type === "task" && entityType === "task" && status !== details.status) {
        const tr = await taskTransition(details.id, status as TaskStatus, currentRevision);
        currentRevision = tr.entity.revision;
        setWarnings(tr.warnings);
      }

      await entityUpdate(
        details.id,
        {
          type: entityType !== details.type ? entityType : undefined,
          title,
          description,
          status:
            details.type === "task" && entityType === "task" && status !== details.status
              ? undefined
              : status,
          priority: priority === "" ? null : Number(priority),
          task_details:
            entityType === "task"
              ? {
                  due_date: dueDate.trim() === "" ? null : dueDate.trim(),
                  waiting_reason:
                    waitingReason.trim() === "" ? null : waitingReason.trim(),
                }
              : undefined,
        },
        currentRevision,
      );

      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePin = async () => {
    try {
      const ws = await workspaceGet(activeWorkspaceId);
      const existing = ws.positions.find((p) => p.entity_id === details.id);
      await workspaceSavePositions(activeWorkspaceId, [
        {
          entity_id: details.id,
          x: existing?.x ?? 100,
          y: existing?.y ?? 100,
          pinned: !isPinned,
        },
      ]);
      setIsPinned(!isPinned);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const handleAddRelation = async () => {
    if (!newRelTarget) return;
    setErrorMsg(null);
    try {
      await relationCreate({
        source_id: details.id,
        target_id: newRelTarget,
        type: newRelType,
      });
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const handleDeleteRelation = async (relId: string) => {
    setErrorMsg(null);
    try {
      await relationDelete(relId);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const handleCreateLinkedTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = quickTaskTitle.trim();
    if (!t) return;
    setErrorMsg(null);
    try {
      const created = await entityCreate({ type: "task", title: t });
      await relationCreate({
        source_id: details.id,
        target_id: created.id,
        type: "contains",
      });
      setQuickTaskTitle("");
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  return (
    <aside
      className="inspector"
      style={{ width: `${rightWidth}px` }}
      aria-label="Entity inspector"
    >
      <div className="inspector-header">
        <div className="inspector-row">
          <h2 className="inspector-title">Inspector</h2>
          <EntityTypeBadge type={details.type} compact />
        </div>
        <div className="inspector-row">
          <button
            type="button"
            className="graph-btn"
            onClick={() =>
              pushFocusGraph(details.id, details.title, { x: 0, y: 0, zoom: 1 })
            }
          >
            Focus
          </button>
          <button
            type="button"
            className="graph-btn"
            onClick={handleTogglePin}
            aria-pressed={isPinned}
          >
            {isPinned ? "Pinned" : "Pin"}
          </button>
          <button
            type="button"
            className="icon-button"
            style={{ height: 22, minWidth: 22, padding: "0 4px" }}
            onClick={toggleRight}
            aria-label="Hide inspector"
            title="Collapse inspector (Ctrl+.)"
          >
            <PanelRightClose size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      {errorMsg && (
        <p className="error-text" role="alert">
          {errorMsg}
        </p>
      )}

      {warnings.map((w) => (
        <div key={w.entity_id} className="inspector-warning" role="status">
          {w.message}
        </div>
      ))}

      <form className="inspector-form" onSubmit={handleSave}>
        <div className="inspector-section">
          <label className="inspector-label" htmlFor="insp-title">
            Title
          </label>
          <input
            id="insp-title"
            className="inspector-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="inspector-section">
          <label className="inspector-label" htmlFor="insp-type">
            Type / Status
          </label>
          <div className="inspector-row">
            <select
              id="insp-type"
              className="inspector-select"
              value={entityType}
              onChange={(e) => setEntityType(e.target.value as EntityType)}
              aria-label="Entity type"
            >
              {ENTITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select
              className="inspector-select"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              aria-label="Entity status"
            >
              {statusOptions.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="inspector-section">
          <label className="inspector-label" htmlFor="insp-priority">
            Priority
          </label>
          <select
            id="insp-priority"
            className="inspector-select"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
          >
            <option value="">None</option>
            <option value="1">P1 (Highest)</option>
            <option value="2">P2 (High)</option>
            <option value="3">P3 (Medium)</option>
            <option value="4">P4 (Low)</option>
          </select>
        </div>

        {entityType === "task" && (
          <div className="inspector-section">
            <label className="inspector-label" htmlFor="insp-due">
              Due Date (YYYY-MM-DD)
            </label>
            <input
              id="insp-due"
              className="inspector-input"
              placeholder="2026-12-31"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
            <label className="inspector-label" htmlFor="insp-wait">
              Waiting Reason
            </label>
            <input
              id="insp-wait"
              className="inspector-input"
              placeholder="Optional waiting reason..."
              value={waitingReason}
              onChange={(e) => setWaitingReason(e.target.value)}
            />
          </div>
        )}

        <div className="inspector-section">
          <label className="inspector-label" htmlFor="insp-desc">
            Description
          </label>
          <textarea
            id="insp-desc"
            className="inspector-textarea"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className="inspector-row">
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </form>

      <div className="inspector-section">
        <span className="inspector-label">Lifecycle &amp; visibility</span>
        <EntityLifecycleActions
          entity={details}
          workspaceId={activeWorkspaceId}
          showHide={activeSection === "graph"}
          onError={setErrorMsg}
          onChanged={(action) => {
            if (
              action === "delete" ||
              action === "trash" ||
              action === "archive" ||
              action === "hide"
            ) {
              setSelectedEntityId(null);
            }
            bumpDataVersion();
          }}
        />
      </div>

      {details.type === "project" && (
        <div className="inspector-section">
          <span className="inspector-label">Next action</span>
          {nextAction ? (
            <>
              <span className="inspector-value">
                {nextAction.task
                  ? `${nextAction.task.title} — ${nextAction.reason}`
                  : nextAction.reason}
              </span>
              <span className="workspace-meta">
                Tasks: {nextAction.task_counts.done}/{nextAction.task_counts.total} done ·{" "}
                {nextAction.task_counts.ready} ready · {nextAction.task_counts.blocked} blocked
              </span>
            </>
          ) : (
            <span className="inspector-value">Loading...</span>
          )}

          <form className="inspector-row" onSubmit={handleCreateLinkedTask}>
            <input
              className="inspector-input"
              placeholder="New task in project..."
              value={quickTaskTitle}
              onChange={(e) => setQuickTaskTitle(e.target.value)}
              aria-label="New task in project"
            />
            <button type="submit" className="graph-btn">
              Add
            </button>
          </form>
        </div>
      )}

      <div className="inspector-section">
        <span className="inspector-label">Relations ({relations.length})</span>
        <ul className="inspector-list">
          {relations.map((r) => {
            const isOutgoing = r.source_id === details.id;
            const otherId = isOutgoing ? r.target_id : r.source_id;
            const otherName = entityNameById.get(otherId) ?? otherId;
            return (
              <li key={r.id} className="inspector-list-item">
                <span>
                  {isOutgoing ? `→ ${r.type}` : `← ${r.type}`} ·{" "}
                  <button
                    type="button"
                    className="icon-button"
                    style={{ padding: "0 4px", height: "auto" }}
                    onClick={() => setSelectedEntityId(otherId)}
                  >
                    {otherName}
                  </button>
                </span>
                <button
                  type="button"
                  className="graph-btn"
                  onClick={() => handleDeleteRelation(r.id)}
                  aria-label={`Remove relation ${r.type}`}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ul>

        {allEntities.length > 1 && (
          <div className="inspector-row">
            <select
              className="inspector-select"
              value={newRelType}
              onChange={(e) => setNewRelType(e.target.value as RelationType)}
              aria-label="New relation type"
            >
              {RELATION_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>
            <select
              className="inspector-select"
              value={newRelTarget}
              onChange={(e) => setNewRelTarget(e.target.value)}
              aria-label="New relation target"
            >
              {allEntities
                .filter((e) => e.id !== details.id)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    [{e.type}] {e.title}
                  </option>
                ))}
            </select>
            <button type="button" className="graph-btn" onClick={handleAddRelation}>
              Link
            </button>
          </div>
        )}
      </div>

      <div className="inspector-section">
        <span className="inspector-label">History (rev {details.revision})</span>
        {historyItems.length === 0 ? (
          <span className="workspace-meta">updated {details.updated_at}</span>
        ) : (
          <ul className="inspector-list">
            {historyItems.map((cs, idx) => (
              <li key={cs.id} className="inspector-list-item">
                <span>
                  {cs.summary} ({cs.actor_type})
                </span>
                {idx === 0 && !cs.source_ref?.startsWith("undo:") && (
                  <button
                    type="button"
                    className="graph-btn"
                    onClick={async () => {
                      setErrorMsg(null);
                      try {
                        await historyUndo(cs.id);
                        bumpDataVersion();
                      } catch (err) {
                        setErrorMsg(formatApiError(err));
                      }
                    }}
                  >
                    Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
