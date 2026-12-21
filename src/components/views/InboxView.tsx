import { useCallback, useEffect, useState } from "react";
import {
  entityArchive,
  entityDeletePermanently,
  entityList,
  entityTrash,
  entityUpdate,
  formatApiError,
  type Entity,
} from "../../api/tauri";
import { openContextMenu } from "../../state/contextMenuStore";
import { useUiStore } from "../../state/uiStore";
import { EntityTypeBadge } from "../EntityTypeBadge";
import { isPureCanvasVisual } from "../graph/canvasVisuals";

export function InboxView() {
  const dataVersion = useUiStore((s) => s.dataVersion);
  const selectedEntityId = useUiStore((s) => s.selectedEntityId);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const setQuickCaptureOpen = useUiStore((s) => s.setQuickCaptureOpen);
  const setRightOpen = useUiStore((s) => s.setRightOpen);
  const pushFocusGraph = useUiStore((s) => s.pushFocusGraph);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const [items, setItems] = useState<Entity[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErrorMsg(null);
    try {
      const list = await entityList({ statuses: ["inbox"], limit: 300 });
      setItems(list.filter((e) => !isPureCanvasVisual(e)));
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const handleTriage = async (item: Entity, nextStatus: string) => {
    try {
      await entityUpdate(item.id, { status: nextStatus }, item.revision);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const handleArchive = async (item: Entity) => {
    try {
      await entityArchive(item.id, item.revision);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  return (
    <div className="view-stack">
      <div className="view-toolbar">
        <span className="workspace-meta">
          {items.length} item(s) awaiting triage or linking
        </span>
        <button
          type="button"
          className="graph-btn graph-btn-accent"
          onClick={() => setQuickCaptureOpen(true)}
        >
          + Quick Capture (Ctrl+N)
        </button>
      </div>

      {errorMsg && (
        <p className="error-text" role="alert">
          {errorMsg}
        </p>
      )}

      {items.length === 0 ? (
        <p className="workspace-meta">Inbox is empty.</p>
      ) : (
        <ul className="entity-list">
          {items.map((item) => (
            <li
              key={item.id}
              className={`entity-row ${selectedEntityId === item.id ? "is-selected" : ""}`}
              style={{ borderLeftColor: `var(--entity-${item.type})` }}
              onContextMenu={(e) =>
                openContextMenu(
                  e,
                  [
                    {
                      id: "in-inspect",
                      label: "Open in Inspector",
                      onSelect: () => {
                        setSelectedEntityId(item.id);
                        setRightOpen(true);
                      },
                    },
                    {
                      id: "in-triage",
                      label: item.type === "task" ? "Move to Todo" : "Activate",
                      onSelect: () =>
                        handleTriage(item, item.type === "task" ? "todo" : "active"),
                    },
                    {
                      id: "in-graph",
                      label: "Open in Focus Graph",
                      onSelect: () =>
                        pushFocusGraph(item.id, item.title, { x: 0, y: 0, zoom: 1 }),
                    },
                    { id: "in-sep", separator: true },
                    {
                      id: "in-archive",
                      label: "Archive",
                      onSelect: () => handleArchive(item),
                    },
                    {
                      id: "in-trash",
                      label: "Move to Trash",
                      danger: true,
                      onSelect: async () => {
                        await entityTrash(item.id, item.revision);
                        bumpDataVersion();
                      },
                    },
                    {
                      id: "in-delete",
                      label: "Delete Permanently",
                      danger: true,
                      confirmLabel: "Confirm Permanent Delete?",
                      onSelect: async () => {
                        await entityDeletePermanently(item.id, item.revision);
                        if (selectedEntityId === item.id) setSelectedEntityId(null);
                        bumpDataVersion();
                      },
                    },
                  ],
                  item.title,
                )
              }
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
                  <span className="workspace-meta">{item.created_at}</span>
                </div>
              </div>
              <div className="entity-row-actions">
                <button
                  type="button"
                  className="graph-btn"
                  onClick={() =>
                    handleTriage(item, item.type === "task" ? "todo" : "active")
                  }
                >
                  {item.type === "task" ? "Move to Todo" : "Activate"}
                </button>
                <button
                  type="button"
                  className="graph-btn"
                  onClick={() => handleArchive(item)}
                >
                  Archive
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
