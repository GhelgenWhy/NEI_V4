import { useCallback, useEffect, useState } from "react";
import {
  entityArchive,
  entityDeletePermanently,
  entityTrash,
  entityUpdate,
  formatApiError,
  settingSet,
  taskTransition,
  todaySummary,
  type AvailableTaskItem,
  type TaskStatus,
  type TodaySummary,
} from "../../api/tauri";
import { openContextMenu, type ContextMenuItem } from "../../state/contextMenuStore";
import { useUiStore } from "../../state/uiStore";
import { useViewFiltersStore, type TodayFilter } from "../../state/viewFiltersStore";
import { EntityTypeBadge } from "../EntityTypeBadge";

function localDateIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function TodayView() {
  const dataVersion = useUiStore((s) => s.dataVersion);
  const selectedEntityId = useUiStore((s) => s.selectedEntityId);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const setActiveSection = useUiStore((s) => s.setActiveSection);
  const setQuickCaptureOpen = useUiStore((s) => s.setQuickCaptureOpen);
  const setRightOpen = useUiStore((s) => s.setRightOpen);
  const pushFocusGraph = useUiStore((s) => s.pushFocusGraph);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const [summary, setSummary] = useState<TodaySummary | null>(null);
  const filter = useViewFiltersStore((s) => s.filters.todayFilter);
  const setFilter = useViewFiltersStore((s) => s.setTodayFilter);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErrorMsg(null);
    try {
      const res = await todaySummary(localDateIso());
      setSummary(res);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const handleTransition = async (item: AvailableTaskItem, status: TaskStatus) => {
    setErrorMsg(null);
    setWarningMsg(null);
    try {
      const res = await taskTransition(item.entity.id, status, item.entity.revision);
      if (res.warnings.length > 0) {
        setWarningMsg(res.warnings.map((w) => w.message).join(" "));
      }
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const toggleFocus = async (taskId: string) => {
    if (!summary) return;
    const current = summary.focus_tasks.map((t) => t.entity.id);
    const next = current.includes(taskId)
      ? current.filter((id) => id !== taskId)
      : [...current, taskId];
    try {
      await settingSet("today_focus_ids", next);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const renderTaskRow = (item: AvailableTaskItem) => {
    const isFocused = summary?.focus_tasks.some((f) => f.entity.id === item.entity.id) ?? false;
    const isSelected = selectedEntityId === item.entity.id;

    const openTaskMenu = (e: React.MouseEvent) => {
      const ent = item.entity;
      const items: ContextMenuItem[] = [];
      if (ent.status !== "in_progress" && ent.status !== "done") {
        items.push({
          id: "t-start",
          label: "Start (In Progress)",
          onSelect: () => handleTransition(item, "in_progress"),
        });
      }
      if (ent.status !== "done") {
        items.push({
          id: "t-done",
          label: "Mark Done",
          onSelect: () => handleTransition(item, "done"),
        });
      }
      if (ent.status === "done" || ent.status === "waiting") {
        items.push({
          id: "t-reopen",
          label: "Reopen (Todo)",
          onSelect: () => handleTransition(item, "todo"),
        });
      }
      if (ent.status !== "waiting" && ent.status !== "done") {
        items.push({
          id: "t-wait",
          label: "Set Waiting",
          onSelect: () => handleTransition(item, "waiting"),
        });
      }
      items.push(
        {
          id: "t-focus",
          label: isFocused ? "Remove from Focus" : "Pin to Focus",
          onSelect: () => toggleFocus(ent.id),
        },
        {
          id: "t-inspect",
          label: "Open in Inspector",
          onSelect: () => {
            setSelectedEntityId(ent.id);
            setRightOpen(true);
          },
        },
        {
          id: "t-graph",
          label: "Open in Focus Graph",
          onSelect: () => pushFocusGraph(ent.id, ent.title, { x: 0, y: 0, zoom: 1 }),
        },
        { id: "t-sep", separator: true },
        {
          id: "t-archive",
          label: "Archive",
          onSelect: async () => {
            await entityArchive(ent.id, ent.revision);
            bumpDataVersion();
          },
        },
        {
          id: "t-trash",
          label: "Move to Trash",
          danger: true,
          onSelect: async () => {
            await entityTrash(ent.id, ent.revision);
            bumpDataVersion();
          },
        },
        {
          id: "t-delete",
          label: "Delete Permanently",
          danger: true,
          confirmLabel: "Confirm Permanent Delete?",
          onSelect: async () => {
            await entityDeletePermanently(ent.id, ent.revision);
            if (selectedEntityId === ent.id) setSelectedEntityId(null);
            bumpDataVersion();
          },
        },
      );
      openContextMenu(e, items, ent.title);
    };

    return (
      <li
        key={item.entity.id}
        className={`entity-row ${isSelected ? "is-selected" : ""}`}
        style={{ borderLeftColor: `var(--entity-${item.entity.type})` }}
        data-testid={`today-task-${item.entity.id}`}
        onContextMenu={openTaskMenu}
      >
        <div className="entity-row-main">
          <button
            type="button"
            className="entity-title-btn"
            onClick={() => setSelectedEntityId(item.entity.id)}
          >
            {item.entity.title}
          </button>
          <div className="entity-meta-row">
            <EntityTypeBadge type={item.entity.type} compact />
            <span className={`status-badge state-${item.availability.state}`}>
              {item.availability.state}
            </span>
            <span className="workspace-meta">status: {item.entity.status}</span>
            {item.entity.priority !== null && (
              <span className="workspace-meta">P{item.entity.priority}</span>
            )}
            {item.task_details.due_date && (
              <span className="workspace-meta">due {item.task_details.due_date}</span>
            )}
            {item.availability.waiting_overdue && (
              <span className="status-badge state-waiting">review overdue</span>
            )}
          </div>
          {item.availability.reasons.length > 0 && (
            <div className="entity-reasons">
              {item.availability.reasons.join(" · ")}
            </div>
          )}
        </div>

        <div className="entity-row-actions">
          {item.availability.state === "ready" && item.entity.status !== "in_progress" && (
            <button
              type="button"
              className="graph-btn"
              onClick={() => handleTransition(item, "in_progress")}
            >
              Start
            </button>
          )}
          {item.entity.status !== "done" && (
            <button
              type="button"
              className="graph-btn graph-btn-accent"
              onClick={() => handleTransition(item, "done")}
            >
              Done
            </button>
          )}
          {item.entity.status === "done" && (
            <button
              type="button"
              className="graph-btn"
              onClick={() => handleTransition(item, "todo")}
            >
              Reopen
            </button>
          )}
          <button
            type="button"
            className="graph-btn"
            onClick={() => toggleFocus(item.entity.id)}
            aria-pressed={isFocused}
          >
            {isFocused ? "Unfocus" : "Focus"}
          </button>
          <button
            type="button"
            className="graph-btn"
            onClick={() =>
              pushFocusGraph(item.entity.id, item.entity.title, { x: 0, y: 0, zoom: 1 })
            }
          >
            Graph
          </button>
        </div>
      </li>
    );
  };

  if (!summary) {
    return <div className="workspace-meta">{errorMsg ?? "Loading Tasks..."}</div>;
  }

  const totalTasksCount =
    summary.ready_tasks.length +
    summary.waiting_tasks.length +
    summary.blocked_tasks.length +
    summary.scheduled_tasks.length +
    summary.done_recent.length;

  const filterTabs: Array<{ id: TodayFilter; label: string; count: number }> = [
    { id: "overview", label: "Overview", count: summary.ready_tasks.length },
    { id: "all", label: "All", count: totalTasksCount },
    { id: "ready", label: "Ready", count: summary.ready_tasks.length },
    { id: "overdue", label: "Overdue", count: summary.overdue_tasks.length },
    { id: "waiting", label: "Waiting", count: summary.waiting_tasks.length },
    { id: "blocked", label: "Blocked", count: summary.blocked_tasks.length },
    { id: "scheduled", label: "Scheduled", count: summary.scheduled_tasks.length },
    { id: "done", label: "Done", count: summary.done_recent.length },
  ];

  return (
    <div className="view-stack">
      <div className="view-toolbar">
        <div className="filter-tabs" role="tablist" aria-label="Tasks filter">
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              className={`filter-tab ${filter === tab.id ? "is-active" : ""}`}
              onClick={() => setFilter(tab.id)}
            >
              {tab.label} ({tab.count})
            </button>
          ))}
        </div>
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
      {warningMsg && (
        <div className="inspector-warning" role="status">
          {warningMsg}
        </div>
      )}

      {(filter === "overview" || filter === "all" || filter === "ready") && (
        <>
          {(filter === "overview" || filter === "all") && (
            <section className="view-section" aria-label="Selected Focus">
              <h2 className="view-section-title">
                Selected Focus ({summary.focus_tasks.length})
              </h2>
              {summary.focus_tasks.length === 0 ? (
                <p className="workspace-meta">
                  No tasks pinned to today&apos;s focus. Use &quot;Focus&quot; on any task below.
                </p>
              ) : (
                <ul className="entity-list">{summary.focus_tasks.map(renderTaskRow)}</ul>
              )}
            </section>
          )}

          <section className="view-section" aria-label="Ready Tasks">
            <h2 className="view-section-title">
              Ready Actions ({summary.ready_tasks.length})
            </h2>
            {summary.ready_tasks.length === 0 ? (
              <p className="workspace-meta">No ready tasks right now.</p>
            ) : (
              <ul className="entity-list">{summary.ready_tasks.map(renderTaskRow)}</ul>
            )}
          </section>
        </>
      )}

      {(filter === "overview" || filter === "all" || filter === "overdue") && summary.overdue_tasks.length > 0 && (
        <section className="view-section" aria-label="Overdue Tasks">
          <h2 className="view-section-title">
            Overdue ({summary.overdue_tasks.length})
          </h2>
          <ul className="entity-list">{summary.overdue_tasks.map(renderTaskRow)}</ul>
        </section>
      )}

      {(filter === "overview" || filter === "all") && summary.upcoming_deadlines.length > 0 && (
        <section className="view-section" aria-label="Upcoming Deadlines">
          <h2 className="view-section-title">
            Upcoming Deadlines (7d) ({summary.upcoming_deadlines.length})
          </h2>
          <ul className="entity-list">{summary.upcoming_deadlines.map(renderTaskRow)}</ul>
        </section>
      )}

      {(filter === "overview" || filter === "all" || filter === "waiting") && (
        <section className="view-section" aria-label="Waiting Tasks">
          <h2 className="view-section-title">
            Waiting ({summary.waiting_tasks.length})
          </h2>
          {summary.waiting_tasks.length === 0 ? (
            <p className="workspace-meta">Nothing waiting on external responses.</p>
          ) : (
            <ul className="entity-list">{summary.waiting_tasks.map(renderTaskRow)}</ul>
          )}
        </section>
      )}

      {(filter === "overview" || filter === "all" || filter === "blocked") && (
        <section className="view-section" aria-label="Blocked Tasks">
          <h2 className="view-section-title">
            Blocked ({summary.blocked_tasks.length})
          </h2>
          {summary.blocked_tasks.length === 0 ? (
            <p className="workspace-meta">No blocked tasks.</p>
          ) : (
            <ul className="entity-list">{summary.blocked_tasks.map(renderTaskRow)}</ul>
          )}
        </section>
      )}

      {(filter === "scheduled" || filter === "all") && (
        <section className="view-section" aria-label="Scheduled Tasks">
          <h2 className="view-section-title">
            Scheduled ({summary.scheduled_tasks.length})
          </h2>
          {summary.scheduled_tasks.length === 0 ? (
            <p className="workspace-meta">No future-scheduled tasks.</p>
          ) : (
            <ul className="entity-list">{summary.scheduled_tasks.map(renderTaskRow)}</ul>
          )}
        </section>
      )}

      {(filter === "done" || filter === "all") && (
        <section className="view-section" aria-label="Completed Tasks">
          <h2 className="view-section-title">
            Recently Done ({summary.done_recent.length})
          </h2>
          {summary.done_recent.length === 0 ? (
            <p className="workspace-meta">No completed tasks recorded.</p>
          ) : (
            <ul className="entity-list">{summary.done_recent.map(renderTaskRow)}</ul>
          )}
        </section>
      )}

      {filter === "overview" && summary.inbox_items.length > 0 && (
        <section className="view-section" aria-label="Inbox Preview">
          <div className="view-section-header">
            <h2 className="view-section-title">
              Inbox ({summary.inbox_items.length})
            </h2>
            <button
              type="button"
              className="graph-btn"
              onClick={() => setActiveSection("inbox")}
            >
              Open Inbox
            </button>
          </div>
          <ul className="entity-list">
            {summary.inbox_items.slice(0, 5).map((item) => (
              <li
                key={item.id}
                className="entity-row"
                style={{ borderLeftColor: `var(--entity-${item.type})` }}
                onContextMenu={(e) =>
                  openContextMenu(
                    e,
                    [
                      {
                        id: "ti-todo",
                        label: item.type === "task" ? "Move to Todo" : "Activate",
                        onSelect: async () => {
                          await entityUpdate(
                            item.id,
                            { status: item.type === "task" ? "todo" : "active" },
                            item.revision,
                          );
                          bumpDataVersion();
                        },
                      },
                      {
                        id: "ti-inspect",
                        label: "Open in Inspector",
                        onSelect: () => {
                          setSelectedEntityId(item.id);
                          setRightOpen(true);
                        },
                      },
                      { id: "ti-sep", separator: true },
                      {
                        id: "ti-archive",
                        label: "Archive",
                        onSelect: async () => {
                          await entityArchive(item.id, item.revision);
                          bumpDataVersion();
                        },
                      },
                      {
                        id: "ti-trash",
                        label: "Move to Trash",
                        danger: true,
                        onSelect: async () => {
                          await entityTrash(item.id, item.revision);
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
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
