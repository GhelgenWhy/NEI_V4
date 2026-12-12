import { NAV_ITEMS, useUiStore } from "../state/uiStore";

export function MainWorkspace() {
  const activeSection = useUiStore((s) => s.activeSection);
  const current = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];

  return (
    <main className="main-workspace" aria-label={`${current.label} workspace`}>
      <div className="workspace-header">
        <h1 className="workspace-title">{current.label}</h1>
        <span className="workspace-meta">Vault: not connected yet (Stage 1)</span>
      </div>

      <section className="empty-state" aria-label="Empty workspace guidance">
        <h2>{current.label} is ready</h2>
        <p>{current.description}</p>
        <p>
          No vault is opened yet. In Stage 1, SQLite persistence and vault creation/opening will
          connect here so entities, relations, and tasks persist across restarts without cloud
          dependencies.
        </p>
      </section>
    </main>
  );
}
