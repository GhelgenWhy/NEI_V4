import { NAV_ITEMS, useUiStore } from "../state/uiStore";

export function MainWorkspace() {
  const activeSection = useUiStore((s) => s.activeSection);
  const vaultInfo = useUiStore((s) => s.vaultInfo);
  const setVaultModalOpen = useUiStore((s) => s.setVaultModalOpen);
  const current = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];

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
            Connected to <code>{vaultInfo.db_path}</code>. Graph canvas, execution views, and
            knowledge editors will populate this workspace in Stages 2–4.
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
