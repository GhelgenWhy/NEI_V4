import { useEffect, useRef, useState } from "react";
import {
  entityCreate,
  entityList,
  formatApiError,
  relationCreate,
  type Entity,
  type EntityType,
} from "../api/tauri";
import { useUiStore } from "../state/uiStore";

const CAPTURE_TYPES: EntityType[] = [
  "task",
  "note",
  "project",
  "knowledge",
  "event",
  "log",
];

export function QuickCaptureModal() {
  const open = useUiStore((s) => s.quickCaptureOpen);
  const vaultInfo = useUiStore((s) => s.vaultInfo);
  const setOpen = useUiStore((s) => s.setQuickCaptureOpen);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState("");
  const [entityType, setEntityType] = useState<EntityType>("task");
  const [status, setStatus] = useState("inbox");
  const [dueDate, setDueDate] = useState("");
  const [parentId, setParentId] = useState("");
  const [projects, setProjects] = useState<Entity[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setDescription("");
    setContent("");
    setDueDate("");
    setErrorMsg(null);
    inputRef.current?.focus();
    if (vaultInfo) {
      void entityList({ types: ["project", "area", "goal"], limit: 200 })
        .then(setProjects)
        .catch(() => {});
    }
  }, [open, vaultInfo]);

  if (!open) {
    return null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setErrorMsg("Enter a title.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await entityCreate({
        type: entityType,
        title: trimmed,
        description: description.trim() || undefined,
        markdown: content.trim() ? content : undefined,
        status,
        task_details:
          entityType === "task" && dueDate.trim()
            ? { due_date: dueDate.trim() }
            : undefined,
      });

      if (parentId) {
        await relationCreate({
          source_id: parentId,
          target_id: created.id,
          type: "contains",
        });
      }

      setSelectedEntityId(created.id);
      setOpen(false);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => setOpen(false)}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Quick capture"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title">Quick Capture</h2>
          <button
            type="button"
            className="icon-button"
            onClick={() => setOpen(false)}
            aria-label="Close quick capture"
          >
            Esc
          </button>
        </div>

        <form className="modal-body" onSubmit={handleSubmit}>
          <label className="field-label" htmlFor="qc-title">
            Title
          </label>
          <input
            ref={inputRef}
            id="qc-title"
            className="text-input"
            placeholder="Capture a task, note, or project..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          <div className="field-row">
            <select
              className="inspector-select"
              value={entityType}
              onChange={(e) => {
                const nextType = e.target.value as EntityType;
                setEntityType(nextType);
                if (nextType === "project") setStatus("active");
                else if (status === "active") setStatus("inbox");
              }}
              aria-label="Capture entity type"
            >
              {CAPTURE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <select
              className="inspector-select"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              aria-label="Capture initial status"
            >
              <option value="inbox">inbox</option>
              {entityType === "task" ? (
                <option value="todo">todo</option>
              ) : (
                <option value="active">active</option>
              )}
            </select>
          </div>

          {projects.length > 0 && (
            <>
              <label className="field-label" htmlFor="qc-parent">
                Parent Project / Area (optional)
              </label>
              <select
                id="qc-parent"
                className="inspector-select"
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
              >
                <option value="">None (standalone)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.type}] {p.title}
                  </option>
                ))}
              </select>
            </>
          )}

          {entityType === "task" && (
            <>
              <label className="field-label" htmlFor="qc-due">
                Due Date (optional, YYYY-MM-DD)
              </label>
              <input
                id="qc-due"
                className="text-input"
                placeholder="2026-12-31"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </>
          )}

          <label className="field-label" htmlFor="qc-desc">
            Description (optional)
          </label>
          <input
            id="qc-desc"
            className="text-input"
            placeholder="Short summary..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />

          <label className="field-label" htmlFor="qc-content">
            Content (optional, Markdown)
          </label>
          <textarea
            id="qc-content"
            className="inspector-textarea"
            style={{ minHeight: 72 }}
            placeholder="Full text, notes, context..."
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />

          {errorMsg && (
            <p className="error-text" role="alert">
              {errorMsg}
            </p>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={busy || !vaultInfo}>
              {busy ? "Saving..." : "Capture"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
