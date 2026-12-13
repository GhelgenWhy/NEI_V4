import { useState } from "react";
import {
  entityActivate,
  entityArchive,
  entityDeactivate,
  entityDeletePermanently,
  entityRestore,
  entityTrash,
  entityUnarchive,
  formatApiError,
  isEntityDeactivated,
  isEntityTrashed,
  workspaceGet,
  workspaceUpdate,
  type Entity,
} from "../api/tauri";

export type LifecycleActionKind =
  | "hide"
  | "deactivate"
  | "activate"
  | "archive"
  | "restore"
  | "trash"
  | "delete";

interface EntityLifecycleActionsProps {
  entity: Entity;
  workspaceId?: string;
  showHide?: boolean;
  compact?: boolean;
  onError?: (message: string) => void;
  onChanged?: (action: LifecycleActionKind) => void;
}

export function EntityLifecycleActions({
  entity,
  workspaceId,
  showHide = false,
  compact = false,
  onError,
  onChanged,
}: EntityLifecycleActionsProps) {
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const deactivated = isEntityDeactivated(entity);
  const trashed = isEntityTrashed(entity);
  const archived = entity.archived_at !== null && !trashed;

  const runAction = async (
    action: LifecycleActionKind,
    fn: () => Promise<unknown>,
  ) => {
    setBusy(true);
    try {
      await fn();
      setConfirmDelete(false);
      onChanged?.(action);
    } catch (err) {
      onError?.(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleHideOnBoard = () =>
    runAction("hide", async () => {
      if (!workspaceId) return;
      const ws = await workspaceGet(workspaceId);
      const existing = Array.isArray(ws.workspace.query_json?.hidden_entity_ids)
        ? (ws.workspace.query_json.hidden_entity_ids as string[])
        : [];
      if (existing.includes(entity.id)) return;
      await workspaceUpdate(workspaceId, {
        query_json: {
          ...(ws.workspace.query_json ?? {}),
          hidden_entity_ids: [...existing, entity.id],
        },
      });
    });

  return (
    <div className={`lifecycle-actions ${compact ? "is-compact" : ""}`}>
      <div className="lifecycle-btn-row">
        {showHide && workspaceId && !trashed && !archived && (
          <button
            type="button"
            className="graph-btn"
            disabled={busy}
            onClick={handleHideOnBoard}
            title="Hide from the active graph board without changing entity state"
          >
            Hide
          </button>
        )}

        {!trashed && !archived && (
          <button
            type="button"
            className="graph-btn"
            disabled={busy}
            onClick={() =>
              runAction(deactivated ? "activate" : "deactivate", () =>
                deactivated
                  ? entityActivate(entity.id, entity.revision)
                  : entityDeactivate(entity.id, entity.revision),
              )
            }
            title={
              deactivated
                ? "Re-activate entity into active views"
                : "Exclude from active tasks and default graph"
            }
          >
            {deactivated ? "Activate" : "Deactivate"}
          </button>
        )}

        {archived || trashed ? (
          <button
            type="button"
            className="graph-btn"
            disabled={busy}
            onClick={() =>
              runAction("restore", () =>
                trashed
                  ? entityRestore(entity.id, entity.revision)
                  : entityUnarchive(entity.id, entity.revision),
              )
            }
          >
            Restore
          </button>
        ) : (
          <button
            type="button"
            className="graph-btn"
            disabled={busy}
            onClick={() =>
              runAction("archive", () =>
                entityArchive(entity.id, entity.revision),
              )
            }
            title="Archive completed entity and keep full history"
          >
            Archive
          </button>
        )}

        {!trashed && (
          <button
            type="button"
            className="graph-btn"
            disabled={busy}
            onClick={() =>
              runAction("trash", () => entityTrash(entity.id, entity.revision))
            }
            title="Move entity to Trash"
          >
            Trash
          </button>
        )}

        {!confirmDelete && (
          <button
            type="button"
            className="graph-btn btn-danger-outline"
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
            title="Delete permanently from database"
          >
            Delete permanently
          </button>
        )}
      </div>

      {confirmDelete && (
        <div className="lifecycle-confirm-box" role="alertdialog" aria-label="Confirm permanent deletion">
          <span className="workspace-meta">
            Delete &ldquo;{entity.title}&rdquo; permanently? Cannot be undone.
          </span>
          <div className="lifecycle-btn-row">
            <button
              type="button"
              className="graph-btn btn-danger-solid"
              disabled={busy}
              onClick={() =>
                runAction("delete", () =>
                  entityDeletePermanently(entity.id, entity.revision),
                )
              }
            >
              Confirm Delete
            </button>
            <button
              type="button"
              className="graph-btn"
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
