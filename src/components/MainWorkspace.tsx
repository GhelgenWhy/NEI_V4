import { NAV_ITEMS, useUiStore } from "../state/uiStore";
import { GraphWorkspace } from "./graph/GraphWorkspace";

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

      <section className="empty-state" aria-label="Empty workspace guidance">
        <h2>{current.label}</h2>
        <p>{current.description}</p>
        {vaultInfo ? (
          <p>
            Connected to <code>{vaultInfo.db_path}</code>. Switch to <strong>Graph</strong> in
            the sidebar to organize areas, projects, tasks, and relations on the infinite canvas.
            Execution views (Today, Projects, Inbox) arrive in Stage 3.
          </p>
        ) : (
          <div>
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
          </div>
        )}
      </section>
    </main>
  );
}
