import { useCallback, useEffect, useState } from "react";
import {
  entityList,
  entityUnarchive,
  formatApiError,
  type Entity,
} from "../../api/tauri";
import { useUiStore } from "../../state/uiStore";
import { EntityTypeBadge } from "../EntityTypeBadge";

export function ArchiveView() {
  const dataVersion = useUiStore((s) => s.dataVersion);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const [archived, setArchived] = useState<Entity[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErrorMsg(null);
    try {
      const all = await entityList({ include_archived: true, limit: 500 });
      setArchived(all.filter((e) => e.archived_at !== null));
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const handleRestore = async (item: Entity) => {
    try {
      await entityUnarchive(item.id, item.revision);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  return (
    <div className="view-stack">
      <div className="view-toolbar">
        <span className="workspace-meta">
          {archived.length} archived entity/entities
        </span>
      </div>

      {errorMsg && (
        <p className="error-text" role="alert">
          {errorMsg}
        </p>
      )}

      {archived.length === 0 ? (
        <p className="workspace-meta">Archive is empty.</p>
      ) : (
        <ul className="entity-list">
          {archived.map((item) => (
            <li
              key={item.id}
              className="entity-row"
              style={{ borderLeftColor: `var(--entity-${item.type})` }}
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
                  <span className="workspace-meta">archived {item.archived_at}</span>
                </div>
              </div>
              <div className="entity-row-actions">
                <button
                  type="button"
                  className="graph-btn"
                  onClick={() => handleRestore(item)}
                >
                  Restore
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
