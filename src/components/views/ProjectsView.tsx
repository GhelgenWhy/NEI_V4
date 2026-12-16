import { useCallback, useEffect, useMemo, useState } from "react";
import {
  entityActivate,
  entityArchive,
  entityCreate,
  entityDeactivate,
  entityDeletePermanently,
  entityTrash,
  entityUpdate,
  formatApiError,
  isEntityDeactivated,
  projectsOverview,
  relationCreate,
  type ProjectOverview,
} from "../../api/tauri";
import { openContextMenu, type ContextMenuItem } from "../../state/contextMenuStore";
import { useUiStore } from "../../state/uiStore";
import { useViewFiltersStore } from "../../state/viewFiltersStore";
import { EntityTypeBadge } from "../EntityTypeBadge";

export function ProjectsView() {
  const dataVersion = useUiStore((s) => s.dataVersion);
  const selectedEntityId = useUiStore((s) => s.selectedEntityId);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const setRightOpen = useUiStore((s) => s.setRightOpen);
  const pushFocusGraph = useUiStore((s) => s.pushFocusGraph);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const [projects, setProjects] = useState<ProjectOverview[]>([]);
  const filterTab = useViewFiltersStore((s) => s.filters.projectsFilterTab);
  const setFilterTab = useViewFiltersStore((s) => s.setProjectsFilterTab);
  const [newProjectTitle, setNewProjectTitle] = useState("");
  const [taskInputs, setTaskInputs] = useState<Record<string, string>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErrorMsg(null);
    try {
      const list = await projectsOverview();
      setProjects(list);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const counts = useMemo(() => {
    let active = 0;
    let inactive = 0;
    let completed = 0;
    for (const { project } of projects) {
      if (isEntityDeactivated(project) || project.status === "on_hold") {
        inactive += 1;
      } else if (project.status === "completed" || project.status === "cancelled") {
        completed += 1;
      } else {
        active += 1;
      }
    }
    return { active, inactive, completed, all: projects.length };
  }, [projects]);

  const filteredProjects = useMemo(() => {
    return projects.filter(({ project }) => {
      const deact = isEntityDeactivated(project);
      if (filterTab === "inactive") {
        return deact || project.status === "on_hold";
      }
      if (filterTab === "completed") {
        return project.status === "completed" || project.status === "cancelled";
      }
      if (filterTab === "active") {
        return !deact && project.status !== "on_hold" && project.status !== "completed" && project.status !== "cancelled";
      }
      return true;
    });
  }, [projects, filterTab]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newProjectTitle.trim();
    if (!title) return;
    try {
      const created = await entityCreate({ type: "project", title });
      setNewProjectTitle("");
      setSelectedEntityId(created.id);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const handleAddTask = async (projectId: string, e: React.FormEvent) => {
    e.preventDefault();
    const title = (taskInputs[projectId] ?? "").trim();
    if (!title) return;
    try {
      const created = await entityCreate({ type: "task", title, status: "todo" });
      await relationCreate({
        source_id: projectId,
        target_id: created.id,
        type: "contains",
      });
      setTaskInputs((prev) => ({ ...prev, [projectId]: "" }));
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const openProjectGraph = (id: string, title: string) => {
    setSelectedEntityId(id);
    pushFocusGraph(id, title, { x: 0, y: 0, zoom: 1 });
  };

  return (
    <div className="view-stack">
      <div className="view-toolbar">
        <div className="filter-tabs" role="tablist" aria-label="Project status filter">
          <button
            type="button"
            role="tab"
            aria-selected={filterTab === "active"}
            className={`filter-tab ${filterTab === "active" ? "is-active" : ""}`}
            onClick={() => setFilterTab("active")}
          >
            Active ({counts.active})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterTab === "inactive"}
            className={`filter-tab ${filterTab === "inactive" ? "is-active" : ""}`}
            onClick={() => setFilterTab("inactive")}
          >
            Inactive / On Hold ({counts.inactive})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterTab === "completed"}
            className={`filter-tab ${filterTab === "completed" ? "is-active" : ""}`}
            onClick={() => setFilterTab("completed")}
          >
            Completed ({counts.completed})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterTab === "all"}
            className={`filter-tab ${filterTab === "all" ? "is-active" : ""}`}
            onClick={() => setFilterTab("all")}
          >
            All ({counts.all})
          </button>
        </div>
      </div>

      <form className="field-row" onSubmit={handleCreateProject}>
        <input
          className="text-input"
          placeholder="New project title..."
          value={newProjectTitle}
          onChange={(e) => setNewProjectTitle(e.target.value)}
          aria-label="New project title"
        />
        <button type="submit" className="btn-primary">
          + Create Project
        </button>
      </form>

      {errorMsg && (
        <p className="error-text" role="alert">
          {errorMsg}
        </p>
      )}

      {filteredProjects.length === 0 ? (
        <p className="workspace-meta">
          {projects.length === 0
            ? "No projects yet. Create one above or in Graph."
            : "No projects in this filter tab."}
        </p>
      ) : (
        <ul className="entity-list">
          {filteredProjects.map(({ project, next_action }) => {
            const deact = isEntityDeactivated(project);
            const handleCloseProject = async () => {
              try {
                await entityUpdate(project.id, { status: "completed" }, project.revision);
                const todayStr = new Date().toISOString().slice(0, 10);
                const ev = await entityCreate({
                  type: "event",
                  title: `Closed project: ${project.title}`,
                  status: "completed",
                  description: `Project completed on ${todayStr}`,
                  properties_json: {
                    event_kind: "project_closed",
                    project_id: project.id,
                    closed_date: todayStr,
                  },
                });
                await relationCreate({
                  source_id: project.id,
                  target_id: ev.id,
                  type: "recorded_in",
                });
                bumpDataVersion();
              } catch (err) {
                setErrorMsg(formatApiError(err));
              }
            };
            const openProjMenu = (e: React.MouseEvent) => {
              const items: ContextMenuItem[] = [
                {
                  id: "p-graph",
                  label: "Open Focus Graph",
                  onSelect: () => openProjectGraph(project.id, project.title),
                },
                {
                  id: "p-inspect",
                  label: "Open in Inspector",
                  onSelect: () => {
                    setSelectedEntityId(project.id);
                    setRightOpen(true);
                  },
                },
              ];
              if (project.status !== "completed") {
                items.push({
                  id: "p-close",
                  label: "Close Project (Complete)",
                  onSelect: handleCloseProject,
                });
              }
              items.push(
                { id: "p-sep", separator: true },
                {
                  id: "p-deact",
                  label: deact ? "Activate" : "Deactivate",
                  onSelect: async () => {
                    if (deact) {
                      await entityActivate(project.id, project.revision);
                    } else {
                      await entityDeactivate(project.id, project.revision);
                    }
                    bumpDataVersion();
                  },
                },
                {
                  id: "p-archive",
                  label: "Archive",
                  onSelect: async () => {
                    await entityArchive(project.id, project.revision);
                    bumpDataVersion();
                  },
                },
                {
                  id: "p-trash",
                  label: "Move to Trash",
                  danger: true,
                  onSelect: async () => {
                    await entityTrash(project.id, project.revision);
                    bumpDataVersion();
                  },
                },
                {
                  id: "p-delete",
                  label: "Delete Permanently",
                  danger: true,
                  confirmLabel: "Confirm Permanent Delete?",
                  onSelect: async () => {
                    await entityDeletePermanently(project.id, project.revision);
                    if (selectedEntityId === project.id) setSelectedEntityId(null);
                    bumpDataVersion();
                  },
                },
              );
              openContextMenu(e, items, project.title);
            };
            return (
              <li
                key={project.id}
                className={`entity-row ${selectedEntityId === project.id ? "is-selected" : ""}`}
                style={{ borderLeftColor: `var(--entity-${project.type})` }}
                onContextMenu={openProjMenu}
              >
                <div className="entity-row-main">
                  <button
                    type="button"
                    className="entity-title-btn"
                    title="Open project in Focus Graph"
                    onClick={() => openProjectGraph(project.id, project.title)}
                  >
                    {project.title}
                  </button>
                  <div className="entity-meta-row">
                    <EntityTypeBadge type={project.type} compact />
                    <span
                      className={`status-badge state-${deact ? "inactive" : project.status}`}
                    >
                      {deact ? "inactive" : project.status}
                    </span>
                    <span className="workspace-meta">
                      {next_action.task_counts.done}/{next_action.task_counts.total} done ·{" "}
                      {next_action.task_counts.ready} ready · {next_action.task_counts.blocked}{" "}
                      blocked · {next_action.task_counts.waiting} waiting
                    </span>
                  </div>
                  <div className="entity-reasons">
                    Next:{" "}
                    {next_action.task
                      ? `${next_action.task.title} (${next_action.reason})`
                      : next_action.reason}
                  </div>
                  <form
                    className="field-row"
                    style={{ marginTop: "6px" }}
                    onSubmit={(e) => handleAddTask(project.id, e)}
                  >
                    <input
                      className="graph-input"
                      style={{ flex: 1 }}
                      placeholder={`Add task to ${project.title}...`}
                      value={taskInputs[project.id] ?? ""}
                      onChange={(e) =>
                        setTaskInputs((prev) => ({
                          ...prev,
                          [project.id]: e.target.value,
                        }))
                      }
                    />
                    <button type="submit" className="graph-btn">
                      + Task
                    </button>
                  </form>
                </div>
                <div className="entity-row-actions">
                  <button
                    type="button"
                    className="graph-btn"
                    onClick={() => setSelectedEntityId(project.id)}
                  >
                    Inspect
                  </button>
                  <button
                    type="button"
                    className="graph-btn"
                    onClick={() => openProjectGraph(project.id, project.title)}
                  >
                    Focus Graph
                  </button>
                  {project.status !== "completed" && (
                    <button
                      type="button"
                      className="graph-btn graph-btn-accent"
                      title="Mark project completed and log milestone event"
                      onClick={async () => {
                        try {
                          await entityUpdate(
                            project.id,
                            { status: "completed" },
                            project.revision,
                          );
                          const todayStr = new Date().toISOString().slice(0, 10);
                          const ev = await entityCreate({
                            type: "event",
                            title: `Closed project: ${project.title}`,
                            status: "completed",
                            description: `Project completed on ${todayStr}`,
                            properties_json: {
                              event_kind: "project_closed",
                              project_id: project.id,
                              closed_date: todayStr,
                            },
                          });
                          await relationCreate({
                            source_id: project.id,
                            target_id: ev.id,
                            type: "recorded_in",
                          });
                          bumpDataVersion();
                        } catch (err) {
                          setErrorMsg(formatApiError(err));
                        }
                      }}
                    >
                      Close
                    </button>
                  )}
                  <button
                    type="button"
                    className="graph-btn"
                    onClick={async () => {
                      try {
                        if (deact) {
                          await entityActivate(project.id, project.revision);
                        } else {
                          await entityDeactivate(project.id, project.revision);
                        }
                        bumpDataVersion();
                      } catch (err) {
                        setErrorMsg(formatApiError(err));
                      }
                    }}
                  >
                    {deact ? "Activate" : "Deactivate"}
                  </button>
                  <button
                    type="button"
                    className="graph-btn"
                    onClick={async () => {
                      try {
                        await entityArchive(project.id, project.revision);
                        bumpDataVersion();
                      } catch (err) {
                        setErrorMsg(formatApiError(err));
                      }
                    }}
                  >
                    Archive
                  </button>
                  <button
                    type="button"
                    className="graph-btn"
                    onClick={async () => {
                      try {
                        await entityTrash(project.id, project.revision);
                        bumpDataVersion();
                      } catch (err) {
                        setErrorMsg(formatApiError(err));
                      }
                    }}
                  >
                    Trash
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
