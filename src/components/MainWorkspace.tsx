import { NAV_ITEMS, useUiStore } from "../state/uiStore";
import { GraphWorkspace } from "./graph/GraphWorkspace";
import { TodayView } from "./views/TodayView";
import { ProjectsView } from "./views/ProjectsView";
import { InboxView } from "./views/InboxView";
import { ArchiveView } from "./views/ArchiveView";
import { KnowledgeView } from "./views/KnowledgeView";
import { TimelineView } from "./views/TimelineView";
import { SkillsView } from "./views/SkillsView";
import { AppearanceView } from "./views/AppearanceView";

export function MainWorkspace() {
  const activeSection = useUiStore((s) => s.activeSection);
  const vaultInfo = useUiStore((s) => s.vaultInfo);
  const setVaultModalOpen = useUiStore((s) => s.setVaultModalOpen);
  const current = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];

  if (activeSection === "graph" && vaultInfo) {
    return (
      <main
        className="main-workspace"
        style={{ padding: 0, overflow: "hidden" }}
        aria-label="Graph workspace"
      >
        <GraphWorkspace />
      </main>
    );
  }

  return (
    <main className="main-workspace" aria-label={`${current.label} workspace`}>
      <div className="workspace-header">
        <h1 className="workspace-title">{current.label}</h1>
        <span className="workspace-meta">
          {vaultInfo
            ? `Vault: ${vaultInfo.path} · schema v${vaultInfo.schema_version} · rev ${vaultInfo.db_revision}`
            : "Vault: not connected"}
        </span>
      </div>

      {activeSection === "appearance" ? (
        <AppearanceView />
      ) : !vaultInfo ? (
        <section className="empty-state" aria-label="Empty workspace guidance">
          <h2>{current.label}</h2>
          <p>{current.description}</p>
          <p>
            Open an existing NEI vault folder or create a new local SQLite vault to store
            entities, relations, and tasks offline.
          </p>
          <button
            type="button"
            className="btn-primary"
            onClick={() => setVaultModalOpen(true)}
          >
            Open / Create Vault
          </button>
        </section>
      ) : activeSection === "today" ? (
        <TodayView />
      ) : activeSection === "projects" ? (
        <ProjectsView />
      ) : activeSection === "inbox" ? (
        <InboxView />
      ) : activeSection === "timeline" ? (
        <TimelineView />
      ) : activeSection === "knowledge" ? (
        <KnowledgeView />
      ) : activeSection === "skills" ? (
        <SkillsView />
      ) : activeSection === "archive" ? (
        <ArchiveView />
      ) : (
        <section className="empty-state" aria-label="Empty workspace guidance">
          <h2>{current.label}</h2>
          <p>{current.description}</p>
          <p>
            Connected to <code>{vaultInfo.db_path}</code>. {current.label} view arrives in Stage 6.
          </p>
        </section>
      )}
    </main>
  );
}
