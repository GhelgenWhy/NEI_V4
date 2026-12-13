import { useCallback, useEffect, useState } from "react";
import {
  entityCreate,
  formatApiError,
  projectsOverview,
  relationCreate,
  type ProjectOverview,
} from "../../api/tauri";
import { useUiStore } from "../../state/uiStore";
import { EntityTypeBadge } from "../EntityTypeBadge";

export function ProjectsView() {
  const dataVersion = useUiStore((s) => s.dataVersion);
  const selectedEntityId = useUiStore((s) => s.selectedEntityId);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const pushFocusGraph = useUiStore((s) => s.pushFocusGraph);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const [projects, setProjects] = useState<ProjectOverview[]>([]);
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

  return (
    <div className="view-stack">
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

      {projects.length === 0 ? (
        <p className="workspace-meta">No projects yet. Create one above or in Graph.</p>
      ) : (
        <ul className="entity-list">
          {projects.map(({ project, next_action }) => (
            <li
              key={project.id}
              className={`entity-row ${selectedEntityId === project.id ? "is-selected" : ""}`}
              style={{ borderLeftColor: `var(--entity-${project.type})` }}
            >
              <div className="entity-row-main">
                <button
                  type="button"
                  className="entity-title-btn"
                  onClick={() => setSelectedEntityId(project.id)}
                >
                  {project.title}
                </button>
                <div className="entity-meta-row">
                  <EntityTypeBadge type={project.type} compact />
                  <span className="status-badge">{project.status}</span>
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
                  onClick={() =>
                    pushFocusGraph(project.id, project.title, { x: 0, y: 0, zoom: 1 })
                  }
                >
                  Focus Graph
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
