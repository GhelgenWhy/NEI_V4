import { useCallback, useEffect, useState } from "react";
import { formatApiError, timelineQuery, type TimelineItem } from "../../api/tauri";
import { useUiStore } from "../../state/uiStore";
import { useViewFiltersStore } from "../../state/viewFiltersStore";
import { EntityTypeBadge } from "../EntityTypeBadge";

export function TimelineView() {
  const dataVersion = useUiStore((s) => s.dataVersion);
  const selectedEntityId = useUiStore((s) => s.selectedEntityId);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);

  const timelineFilters = useViewFiltersStore((s) => s.filters.timeline);
  const setTimelineFilters = useViewFiltersStore((s) => s.setTimelineFilters);
  const { kindFilter, fromDate, toDate } = timelineFilters;
  const setKindFilter = (kf: typeof kindFilter) => setTimelineFilters({ kindFilter: kf });
  const setFromDate = (val: string) => setTimelineFilters({ fromDate: val });
  const setToDate = (val: string) => setTimelineFilters({ toDate: val });
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErrorMsg(null);
    try {
      const res = await timelineQuery({
        kind: kindFilter === "all" ? undefined : kindFilter,
        from: fromDate.trim() ? `${fromDate.trim()}T00:00:00Z` : undefined,
        to: toDate.trim() ? `${toDate.trim()}T23:59:59Z` : undefined,
        limit: 200,
      });
      setItems(res);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, [kindFilter, fromDate, toDate]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  return (
    <div className="view-stack">
      <div className="view-toolbar">
        <div className="filter-tabs" role="tablist" aria-label="Timeline kind filter">
          {(
            [
              { id: "all", label: "All" },
              { id: "historical_log", label: "Historical Logs" },
              { id: "scheduled_event", label: "Scheduled Events & Deadlines" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={kindFilter === tab.id}
              className={`filter-tab ${kindFilter === tab.id ? "is-active" : ""}`}
              onClick={() => setKindFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="graph-toolbar-group">
          <input
            type="text"
            className="graph-input"
            placeholder="From YYYY-MM-DD"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="Timeline from date"
          />
          <input
            type="text"
            className="graph-input"
            placeholder="To YYYY-MM-DD"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="Timeline to date"
          />
        </div>
      </div>

      {errorMsg && (
        <p className="error-text" role="alert">
          {errorMsg}
        </p>
      )}

      {items.length === 0 ? (
        <p className="workspace-meta">No timeline entries match the current filter.</p>
      ) : (
        <ul className="entity-list">
          {items.map((item) => (
            <li
              key={item.id}
              className={`entity-row ${selectedEntityId === item.entity_id ? "is-selected" : ""}`}
              style={{ borderLeftColor: `var(--entity-${item.entity_type})` }}
            >
              <div className="entity-row-main">
                <button
                  type="button"
                  className="entity-title-btn"
                  onClick={() => setSelectedEntityId(item.entity_id)}
                >
                  {item.title}
                </button>
                <div className="entity-meta-row">
                  <EntityTypeBadge type={item.entity_type} compact />
                  <span
                    className={`status-badge ${
                      item.kind === "historical_log" ? "state-ready" : "state-waiting"
                    }`}
                  >
                    {item.kind === "historical_log" ? "Historical Log" : "Scheduled / Deadline"}
                  </span>
                  <span className="workspace-meta">{item.timestamp}</span>
                  {item.detail && <span className="workspace-meta">{item.detail}</span>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
