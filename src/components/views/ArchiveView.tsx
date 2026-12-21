import { useCallback, useEffect, useState } from "react";
import {
  entityActivate,
  entityDeletePermanently,
  entityList,
  entityRestore,
  entityTrash,
  entityUnarchive,
  formatApiError,
  isEntityDeactivated,
  isEntityTrashed,
  type Entity,
} from "../../api/tauri";
import { openContextMenu, type ContextMenuItem } from "../../state/contextMenuStore";
import { useUiStore } from "../../state/uiStore";
import { useViewFiltersStore } from "../../state/viewFiltersStore";
import { EntityTypeBadge } from "../EntityTypeBadge";
import { isStatelessEntityType } from "../graph/canvasVisuals";

export function ArchiveView() {
  const dataVersion = useUiStore((s) => s.dataVersion);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const setRightOpen = useUiStore((s) => s.setRightOpen);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const tab = useViewFiltersStore((s) => s.filters.archiveTab);
  const setTab = useViewFiltersStore((s) => s.setArchiveTab);
  const [archived, setArchived] = useState<Entity[]>([]);
  const [trashed, setTrashed] = useState<Entity[]>([]);
  const [deactivated, setDeactivated] = useState<Entity[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErrorMsg(null);
    try {
      const all = await entityList({ include_archived: true, limit: 500 });
      const archList: Entity[] = [];
      const trashList: Entity[] = [];
      const deactList: Entity[] = [];
      for (const e of all) {
        if (isEntityTrashed(e)) {
          trashList.push(e);
        } else if (e.archived_at !== null) {
          archList.push(e);
        } else if (isEntityDeactivated(e)) {
          deactList.push(e);
        }
      }
      setArchived(archList);
      setTrashed(trashList);
      setDeactivated(deactList);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const handleRestoreArchived = async (item: Entity) => {
    setBusy(true);
    try {
      await entityUnarchive(item.id, item.revision);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreTrash = async (item: Entity) => {
    setBusy(true);
    try {
      await entityRestore(item.id, item.revision);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async (item: Entity) => {
    setBusy(true);
    try {
      await entityActivate(item.id, item.revision);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleMoveToTrash = async (item: Entity) => {
    setBusy(true);
    try {
      await entityTrash(item.id, item.revision);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePermanent = async (item: Entity) => {
    setBusy(true);
    try {
      await entityDeletePermanently(item.id, item.revision);
      setConfirmDeleteId(null);
      setSelectedEntityId(null);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEmptyTrash = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      for (const item of trashed) {
        await entityDeletePermanently(item.id, item.revision);
      }
      setConfirmEmptyTrash(false);
      setSelectedEntityId(null);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const activeItems =
    tab === "archived" ? archived : tab === "trash" ? trashed : deactivated;

  return (
    <div className="view-stack">
      <div className="view-toolbar">
        <div className="filter-tabs" role="tablist" aria-label="Archive and Trash sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "archived"}
            className={`filter-tab ${tab === "archived" ? "is-active" : ""}`}
            onClick={() => setTab("archived")}
          >
            Archived ({archived.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "trash"}
            className={`filter-tab ${tab === "trash" ? "is-active" : ""}`}
            onClick={() => setTab("trash")}
          >
            Trash ({trashed.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "deactivated"}
            className={`filter-tab ${tab === "deactivated" ? "is-active" : ""}`}
            onClick={() => setTab("deactivated")}
          >
            Deactivated ({deactivated.length})
          </button>
        </div>

        {tab === "trash" && trashed.length > 0 && (
          <div className="graph-toolbar-group">
            {!confirmEmptyTrash ? (
              <button
                type="button"
                className="graph-btn btn-danger-outline"
                disabled={busy}
                onClick={() => setConfirmEmptyTrash(true)}
              >
                Empty Trash
              </button>
            ) : (
              <>
                <span className="workspace-meta">Delete all {trashed.length} trashed item(s)?</span>
                <button
                  type="button"
                  className="graph-btn btn-danger-solid"
                  disabled={busy}
                  onClick={handleEmptyTrash}
                >
                  Confirm Empty
                </button>
                <button
                  type="button"
                  className="graph-btn"
                  disabled={busy}
                  onClick={() => setConfirmEmptyTrash(false)}
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {errorMsg && (
        <p className="error-text" role="alert">
          {errorMsg}
        </p>
      )}

      {activeItems.length === 0 ? (
        <p className="workspace-meta">
          {tab === "archived"
            ? "Archive is empty."
            : tab === "trash"
              ? "Trash is empty."
              : "No deactivated entities."}
        </p>
      ) : (
        <ul className="entity-list">
          {activeItems.map((item) => (
            <li
              key={item.id}
              className="entity-row"
              style={{ borderLeftColor: `var(--entity-${item.type})` }}
              onContextMenu={(e) => {
                const items: ContextMenuItem[] = [];
                if (tab === "archived") {
                  items.push(
                    {
                      id: "ar-unarchive",
                      label: "Unarchive",
                      onSelect: () => handleRestoreArchived(item),
                    },
                    {
                      id: "ar-trash",
                      label: "Move to Trash",
                      danger: true,
                      onSelect: () => handleMoveToTrash(item),
                    },
                  );
                } else if (tab === "trash") {
                  items.push({
                    id: "ar-restore-trash",
                    label: "Restore from Trash",
                    onSelect: () => handleRestoreTrash(item),
                  });
                } else {
                  items.push(
                    {
                      id: "ar-activate",
                      label: "Activate",
                      onSelect: () => handleActivate(item),
                    },
                    {
                      id: "ar-trash",
                      label: "Move to Trash",
                      danger: true,
                      onSelect: () => handleMoveToTrash(item),
                    },
                  );
                }
                items.push(
                  {
                    id: "ar-inspect",
                    label: "Open in Inspector",
                    onSelect: () => {
                      setSelectedEntityId(item.id);
                      setRightOpen(true);
                    },
                  },
                  { id: "ar-sep", separator: true },
                  {
                    id: "ar-delete",
                    label: "Delete Permanently",
                    danger: true,
                    confirmLabel: "Confirm Permanent Delete?",
                    onSelect: () => handleDeletePermanent(item),
                  },
                );
                openContextMenu(e, items, item.title);
              }}
            >
              <div className="entity-row-main">
                <button
                  type="button"
                  className="entity-title-btn"
                  onClick={() => setSelectedEntityId(item.id)}
                >
                  {item.title}
                </button>
                <div className="entity-meta-row">
                  <EntityTypeBadge type={item.type} compact />
                  {tab === "archived" && (
                    <span className="workspace-meta">archived {item.archived_at}</span>
                  )}
                  {tab === "trash" && (
                    <span className="workspace-meta">
                      trashed {String(item.properties_json?.trashed_at ?? item.archived_at)}
                    </span>
                  )}
                  {tab === "deactivated" && (
                    <span className="workspace-meta">
                      {isStatelessEntityType(item.type) ? "inactive" : `status: ${item.status} · inactive`}
                    </span>
                  )}
                </div>
              </div>

              <div className="entity-row-actions">
                {tab === "archived" && (
                  <>
                    <button
                      type="button"
                      className="graph-btn"
                      disabled={busy}
                      onClick={() => handleRestoreArchived(item)}
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      className="graph-btn"
                      disabled={busy}
                      onClick={() => handleMoveToTrash(item)}
                    >
                      Trash
                    </button>
                  </>
                )}

                {tab === "trash" && (
                  <button
                    type="button"
                    className="graph-btn"
                    disabled={busy}
                    onClick={() => handleRestoreTrash(item)}
                  >
                    Restore
                  </button>
                )}

                {tab === "deactivated" && (
                  <>
                    <button
                      type="button"
                      className="graph-btn"
                      disabled={busy}
                      onClick={() => handleActivate(item)}
                    >
                      Activate
                    </button>
                    <button
                      type="button"
                      className="graph-btn"
                      disabled={busy}
                      onClick={() => handleMoveToTrash(item)}
                    >
                      Trash
                    </button>
                  </>
                )}

                {confirmDeleteId === item.id ? (
                  <>
                    <button
                      type="button"
                      className="graph-btn btn-danger-solid"
                      disabled={busy}
                      onClick={() => handleDeletePermanent(item)}
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      className="graph-btn"
                      disabled={busy}
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="graph-btn btn-danger-outline"
                    disabled={busy}
                    onClick={() => setConfirmDeleteId(item.id)}
                  >
                    Delete permanently
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
