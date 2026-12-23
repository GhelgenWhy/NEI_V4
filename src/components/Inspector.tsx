import { useCallback, useEffect, useRef, useState } from "react";
import {
  documentGet,
  documentSave,
  entityCreate,
  entityGet,
  entityList,
  entityUpdate,
  formatApiError,
  historyList,
  historyRedo,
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
import { isPureCanvasVisual, isStatelessEntityType } from "./graph/canvasVisuals";
import { useRemindersStore } from "../state/remindersStore";
import { EntityTypeBadge } from "./EntityTypeBadge";
import { sanitizeMarkdownHtml } from "./MarkdownEditor";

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
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [docRevision, setDocRevision] = useState(0);
  const [contentMode, setContentMode] = useState<"edit" | "preview">("edit");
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
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");

  const loadedEntityIdRef = useRef<string | null>(null);
  const detailsRef = useRef<EntityWithDetails | null>(null);
  detailsRef.current = details;
  const savedContentRef = useRef(savedContent);
  savedContentRef.current = savedContent;
  const docRevisionRef = useRef(docRevision);
  docRevisionRef.current = docRevision;
  const saveInFlightRef = useRef(false);
  const pendingSaveRef = useRef(false);
  const draftRef = useRef({
    title,
    description,
    content,
    entityType,
    status,
    priority,
    dueDate,
    waitingReason,
  });
  draftRef.current = {
    title,
    description,
    content,
    entityType,
    status,
    priority,
    dueDate,
    waitingReason,
  };

  const hasUnsavedChanges = (ent: EntityWithDetails | null, savedMd: string) => {
    if (!ent) return false;
    const d = draftRef.current;
    const curPriority = ent.priority === null ? "" : String(ent.priority);
    const curDue = ent.task_details?.due_date ?? "";
    const curWait = ent.task_details?.waiting_reason ?? "";
    return (
      d.title !== ent.title ||
      d.description !== ent.description ||
      d.content !== savedMd ||
      d.entityType !== ent.type ||
      d.status !== ent.status ||
      d.priority !== curPriority ||
      d.dueDate !== curDue ||
      d.waitingReason !== curWait
    );
  };

  const loadSelected = useCallback(async () => {
    if (!vaultInfo || !selectedEntityId) {
      loadedEntityIdRef.current = null;
      setDetails(null);
      setRelations([]);
      setNextAction(null);
      setContent("");
      setSavedContent("");
      setDocRevision(0);
      return;
    }

    const isSameEntity = loadedEntityIdRef.current === selectedEntityId;
    setErrorMsg(null);
    try {
      const [ent, docRec, rels, list, ws, hist] = await Promise.all([
        entityGet(selectedEntityId),
        documentGet(selectedEntityId).catch(() => null),
        relationList({ entity_id: selectedEntityId }),
        entityList({ limit: 300 }),
        workspaceGet(activeWorkspaceId).catch(() => null),
        historyList(selectedEntityId, 10).catch(() => []),
      ]);

      setRelations(rels);
      setAllEntities(list);
      setHistoryItems(hist);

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

      if (isSameEntity && hasUnsavedChanges(detailsRef.current, savedContentRef.current)) {
        return;
      }

      loadedEntityIdRef.current = selectedEntityId;
      setDetails(ent);
      detailsRef.current = ent;
      setTitle(ent.title);
      setDescription(ent.description);
      const md = docRec?.markdown ?? "";
      setContent(md);
      setSavedContent(md);
      savedContentRef.current = md;
      const dRev = docRec?.revision ?? 0;
      setDocRevision(dRev);
      docRevisionRef.current = dRev;
      setEntityType(ent.type);
      setStatus(ent.status);
      setPriority(ent.priority === null ? "" : String(ent.priority));
      setDueDate(ent.task_details?.due_date ?? "");
      setWaitingReason(ent.task_details?.waiting_reason ?? "");
      setSaveState("idle");
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, [vaultInfo, selectedEntityId, activeWorkspaceId]);

  useEffect(() => {
    setWarnings([]);
    void loadSelected();
  }, [loadSelected, dataVersion]);

  const persistDraftChanges = useCallback(
    async (override?: Partial<typeof draftRef.current>) => {
      const curDetails = detailsRef.current;
      if (!curDetails) return;
      if (override) {
        draftRef.current = { ...draftRef.current, ...override };
      }

      if (saveInFlightRef.current) {
        pendingSaveRef.current = true;
        return;
      }

      const d = draftRef.current;
      const curPriority = curDetails.priority === null ? "" : String(curDetails.priority);
      const curDue = curDetails.task_details?.due_date ?? "";
      const curWait = curDetails.task_details?.waiting_reason ?? "";
      const nextTitle = d.title.trim();

      const entityFieldChanged =
        (nextTitle.length > 0 && nextTitle !== curDetails.title) ||
        d.description !== curDetails.description ||
        d.entityType !== curDetails.type ||
        d.status !== curDetails.status ||
        d.priority !== curPriority ||
        (d.entityType === "task" && (d.dueDate !== curDue || d.waitingReason !== curWait));
      const contentChanged = d.content !== savedContentRef.current;

      if (!entityFieldChanged && !contentChanged) {
        return;
      }

      saveInFlightRef.current = true;
      setBusy(true);
      setSaveState("saving");
      setErrorMsg(null);
      setWarnings([]);
      try {
        let updatedEntity = curDetails;
        if (entityFieldChanged) {
          let currentRevision = curDetails.revision;
          if (
            curDetails.type === "task" &&
            d.entityType === "task" &&
            d.status !== curDetails.status
          ) {
            const tr = await taskTransition(
              curDetails.id,
              d.status as TaskStatus,
              currentRevision,
            );
            currentRevision = tr.entity.revision;
            updatedEntity = tr.entity;
            setWarnings(tr.warnings);
          }

          updatedEntity = await entityUpdate(
            curDetails.id,
            {
              type: d.entityType !== curDetails.type ? d.entityType : undefined,
              title: nextTitle.length > 0 ? nextTitle : curDetails.title,
              description: d.description,
              status:
                curDetails.type === "task" &&
                d.entityType === "task" &&
                d.status !== curDetails.status
                  ? undefined
                  : d.status,
              priority: d.priority === "" ? null : Number(d.priority),
              task_details:
                d.entityType === "task"
                  ? {
                      due_date: d.dueDate.trim() === "" ? null : d.dueDate.trim(),
                      waiting_reason:
                        d.waitingReason.trim() === "" ? null : d.waitingReason.trim(),
                    }
                  : undefined,
            },
            currentRevision,
          );
          detailsRef.current = updatedEntity;
          setDetails(updatedEntity);
        }

        if (contentChanged) {
          const savedDoc = await documentSave(
            curDetails.id,
            d.content,
            docRevisionRef.current,
          );
          setSavedContent(savedDoc.markdown);
          savedContentRef.current = savedDoc.markdown;
          setDocRevision(savedDoc.revision);
          docRevisionRef.current = savedDoc.revision;
        }

        setSaveState("saved");
        bumpDataVersion();
      } catch (err) {
        setSaveState("idle");
        setErrorMsg(formatApiError(err));
      } finally {
        saveInFlightRef.current = false;
        setBusy(false);
        if (pendingSaveRef.current) {
          pendingSaveRef.current = false;
          void persistDraftChanges();
        }
      }
    },
    [bumpDataVersion],
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistDraftChanges();
  };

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
  const entityById = new Map(allEntities.map((e) => [e.id, e]));

  const childRollup = (() => {
    const kids = relations
      .filter((r) => r.type === "contains" && r.source_id === details.id)
      .map((r) => entityById.get(r.target_id))
      .filter(
        (e): e is Entity =>
          Boolean(e) &&
          !e!.archived_at &&
          e!.properties_json?.deactivated !== true &&
          e!.properties_json?.trashed !== true &&
          !isPureCanvasVisual(e!) &&
          (e!.type === "task" || e!.type === "project" || e!.type === "goal" || e!.type === "habit"),
      );
    if (kids.length === 0) return null;
    const done = kids.filter((k) => k.status === "done" || k.status === "completed" || k.status === "cancelled").length;
    const inProgress = kids.filter((k) => k.status === "in_progress").length;
    const waiting = kids.filter((k) => k.status === "waiting" || k.status === "on_hold").length;
    const derived =
      done === kids.length
        ? "completed"
        : inProgress > 0
          ? "in_progress"
          : waiting === kids.length
            ? "waiting"
            : "ready";
    return { total: kids.length, done, inProgress, waiting, derived };
  })();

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
            onChange={(e) => {
              setTitle(e.target.value);
              setSaveState("idle");
            }}
            onBlur={() => void persistDraftChanges()}
          />
        </div>

        <div className="inspector-section">
          <label className="inspector-label" htmlFor="insp-type">
            {isStatelessEntityType(entityType) ? "Type" : "Type / Status"}
          </label>
          <div className="inspector-row">
            <select
              id="insp-type"
              className="inspector-select"
              value={entityType}
              onChange={(e) => {
                const nextType = e.target.value as EntityType;
                setEntityType(nextType);
                const nextStatus =
                  nextType === "log"
                    ? "recorded"
                    : nextType === "task" && !TASK_STATUSES.includes(status as TaskStatus)
                      ? "todo"
                      : nextType === "project" && !PROJECT_STATUSES.includes(status)
                        ? "active"
                        : status;
                setStatus(nextStatus);
                void persistDraftChanges({ entityType: nextType, status: nextStatus });
              }}
              aria-label="Entity type"
            >
              {ENTITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            {isStatelessEntityType(entityType) ? (
              <span className="workspace-meta" style={{ alignSelf: "center" }}>
                Factual record (no status)
              </span>
            ) : (
              <select
                className="inspector-select"
                value={status}
                onChange={(e) => {
                  const nextStatus = e.target.value;
                  setStatus(nextStatus);
                  void persistDraftChanges({ status: nextStatus });
                }}
                aria-label="Entity status"
              >
                {statusOptions.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            )}
          </div>
          {childRollup && (
            <div className="workspace-meta" style={{ marginTop: 6 }}>
              Children rollup: <strong>{childRollup.derived}</strong> ({childRollup.done}/{childRollup.total} done
              {childRollup.inProgress > 0 ? ` · ${childRollup.inProgress} active` : ""}
              {childRollup.waiting > 0 ? ` · ${childRollup.waiting} waiting` : ""})
            </div>
          )}
        </div>

        <div className="inspector-section">
          <label className="inspector-label" htmlFor="insp-priority">
            Priority
          </label>
          <select
            id="insp-priority"
            className="inspector-select"
            value={priority}
            onChange={(e) => {
              const nextP = e.target.value;
              setPriority(nextP);
              void persistDraftChanges({ priority: nextP });
            }}
          >
            <option value="">None</option>
            <option value="1">P1 (Highest)</option>
            <option value="2">P2 (High)</option>
            <option value="3">P3 (Medium)</option>
            <option value="4">P4 (Low)</option>
          </select>
        </div>

        <div className="inspector-section">
          <span className="inspector-label">Quick Reminder &amp; Timer</span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="graph-btn"
              onClick={() =>
                useRemindersStore
                  .getState()
                  .addReminder(details.title, new Date(Date.now() + 15 * 60_000).toISOString(), details.id)
              }
            >
              +15m
            </button>
            <button
              type="button"
              className="graph-btn"
              onClick={() =>
                useRemindersStore
                  .getState()
                  .addReminder(details.title, new Date(Date.now() + 60 * 60_000).toISOString(), details.id)
              }
            >
              +1h
            </button>
            <button
              type="button"
              className="graph-btn"
              onClick={() => {
                const tmrw = new Date();
                tmrw.setDate(tmrw.getDate() + 1);
                tmrw.setHours(9, 0, 0, 0);
                useRemindersStore.getState().addReminder(details.title, tmrw.toISOString(), details.id);
              }}
            >
              Tomorrow 9:00
            </button>
            <button
              type="button"
              className="graph-btn"
              onClick={() => {
                useRemindersStore.getState().addTimer(details.title, 25 * 60, true, details.id);
                useRemindersStore.getState().setModalOpen(true);
              }}
            >
              25m Focus
            </button>
          </div>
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
              onChange={(e) => {
                setDueDate(e.target.value);
                setSaveState("idle");
              }}
              onBlur={() => void persistDraftChanges()}
            />
            <label className="inspector-label" htmlFor="insp-wait">
              Waiting Reason
            </label>
            <input
              id="insp-wait"
              className="inspector-input"
              placeholder="Optional waiting reason..."
              value={waitingReason}
              onChange={(e) => {
                setWaitingReason(e.target.value);
                setSaveState("idle");
              }}
              onBlur={() => void persistDraftChanges()}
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
            placeholder="Short summary..."
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setSaveState("idle");
            }}
            onBlur={() => void persistDraftChanges()}
          />
        </div>

        <div className="inspector-section">
          <div className="inspector-row" style={{ justifyContent: "space-between" }}>
            <label className="inspector-label" htmlFor="insp-content">
              Content (Markdown)
            </label>
            <button
              type="button"
              className="graph-filter-mini-btn"
              onClick={() => setContentMode((m) => (m === "edit" ? "preview" : "edit"))}
            >
              {contentMode === "edit" ? "Preview" : "Edit"}
            </button>
          </div>
          {contentMode === "edit" ? (
            <textarea
              id="insp-content"
              className="inspector-textarea"
              style={{ minHeight: 110 }}
              placeholder="Full body content, notes, details..."
              value={content}
              onChange={(e) => {
                setContent(e.target.value);
                setSaveState("idle");
              }}
              onBlur={() => void persistDraftChanges()}
            />
          ) : (
            <div
              className="md-preview"
              style={{ minHeight: 110, padding: "8px 10px" }}
              dangerouslySetInnerHTML={{
                __html: sanitizeMarkdownHtml(content || "_No content yet_"),
              }}
            />
          )}
        </div>

        <div className="inspector-row">
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? "Saving..." : "Save Changes"}
          </button>
          {saveState === "saved" && !busy && (
            <span className="workspace-meta">Saved</span>
          )}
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
                {idx === 0 && cs.source_ref?.startsWith("undo:") ? (
                  <button
                    type="button"
                    className="graph-btn"
                    onClick={async () => {
                      setErrorMsg(null);
                      try {
                        await historyRedo(cs.id);
                        bumpDataVersion();
                      } catch (err) {
                        setErrorMsg(formatApiError(err));
                      }
                    }}
                  >
                    Redo
                  </button>
                ) : (
                  idx === 0 && (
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
                  )
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
