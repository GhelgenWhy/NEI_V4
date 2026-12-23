import { lazy, Suspense, useEffect, useRef } from "react";
import { openNewWindow, formatApiError } from "../api/tauri";
import { NAV_ITEMS, useUiStore, type NavSection } from "../state/uiStore";
import { GraphWorkspace } from "./graph/GraphWorkspace";

const TodayView = lazy(() => import("./views/TodayView").then((m) => ({ default: m.TodayView })));
const QuickPadView = lazy(() => import("./views/QuickPadView").then((m) => ({ default: m.QuickPadView })));
const ProjectsView = lazy(() => import("./views/ProjectsView").then((m) => ({ default: m.ProjectsView })));
const InboxView = lazy(() => import("./views/InboxView").then((m) => ({ default: m.InboxView })));
const ArchiveView = lazy(() => import("./views/ArchiveView").then((m) => ({ default: m.ArchiveView })));
const KnowledgeView = lazy(() => import("./views/KnowledgeView").then((m) => ({ default: m.KnowledgeView })));
const TimelineView = lazy(() => import("./views/TimelineView").then((m) => ({ default: m.TimelineView })));
const SkillsView = lazy(() => import("./views/SkillsView").then((m) => ({ default: m.SkillsView })));
const AppearanceView = lazy(() => import("./views/AppearanceView").then((m) => ({ default: m.AppearanceView })));

function WorkspacePaneContent({
  section,
  paneRole,
}: {
  section: NavSection;
  paneRole: "primary" | "secondary";
}) {
  const vaultInfo = useUiStore((s) => s.vaultInfo);
  const setVaultModalOpen = useUiStore((s) => s.setVaultModalOpen);
  const current = NAV_ITEMS.find((item) => item.id === section) ?? NAV_ITEMS[0];

  if (section === "graph" && vaultInfo) {
    return <GraphWorkspace paneRole={paneRole} />;
  }

  return (
    <div className="workspace-pane-inner">
      <div className="workspace-header">
        <h1 className="workspace-title">{current.label}</h1>
        <span className="workspace-meta">
          {vaultInfo
            ? `Vault: ${vaultInfo.path} · schema v${vaultInfo.schema_version} · rev ${vaultInfo.db_revision}`
            : "Vault: not connected"}
        </span>
      </div>

      <Suspense fallback={<p className="workspace-meta">Loading…</p>}>
        {section === "appearance" ? (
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
        ) : section === "today" ? (
          <TodayView />
        ) : section === "quick" ? (
          <QuickPadView />
        ) : section === "projects" ? (
          <ProjectsView />
        ) : section === "inbox" ? (
          <InboxView />
        ) : section === "timeline" ? (
          <TimelineView />
        ) : section === "knowledge" ? (
          <KnowledgeView />
        ) : section === "skills" ? (
          <SkillsView />
        ) : section === "archive" ? (
          <ArchiveView />
        ) : (
          <section className="empty-state" aria-label="Empty workspace guidance">
            <h2>{current.label}</h2>
            <p>{current.description}</p>
          </section>
        )}
      </Suspense>
    </div>
  );
}

export function MainWorkspace() {
  const activeSection = useUiStore((s) => s.activeSection);
  const activeWorkspaceId = useUiStore((s) => s.activeWorkspaceId);
  const splitOpen = useUiStore((s) => s.splitOpen);
  const splitRatio = useUiStore((s) => s.splitRatio);
  const secondarySection = useUiStore((s) => s.secondarySection);
  const secondaryWorkspaceId = useUiStore((s) => s.secondaryWorkspaceId);
  const vaultInfo = useUiStore((s) => s.vaultInfo);

  const setActiveSection = useUiStore((s) => s.setActiveSection);
  const setSecondarySection = useUiStore((s) => s.setSecondarySection);
  const setSplitOpen = useUiStore((s) => s.setSplitOpen);
  const setSplitRatio = useUiStore((s) => s.setSplitRatio);
  const swapSplitPanes = useUiStore((s) => s.swapSplitPanes);
  const setToastMessage = useUiStore((s) => s.setToastMessage);

  const current = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];
  const splitShellRef = useRef<HTMLElement>(null);
  const draggingSplitRef = useRef(false);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingSplitRef.current || !splitShellRef.current) return;
      const rect = splitShellRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      setSplitRatio((e.clientX - rect.left) / rect.width);
    };
    const onUp = () => {
      draggingSplitRef.current = false;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [setSplitRatio]);

  const handlePopOut = async (section: NavSection, wsId: string) => {
    const label = NAV_ITEMS.find((item) => item.id === section)?.label ?? section;
    try {
      await openNewWindow({
        section,
        workspaceId: wsId,
        title: `NEI — ${label}`,
      });
    } catch (err) {
      setToastMessage(formatApiError(err));
    }
  };

  const isSingleGraph = !splitOpen && activeSection === "graph" && Boolean(vaultInfo);
  const mainAriaLabel = splitOpen
    ? "Split workspace"
    : isSingleGraph
      ? "Graph workspace"
      : `${current.label} workspace`;

  return (
    <main
      ref={splitShellRef}
      className={splitOpen ? "main-workspace main-workspace-split" : "main-workspace"}
      style={isSingleGraph ? { padding: 0, overflow: "hidden" } : undefined}
      aria-label={mainAriaLabel}
    >
      <section
        className={splitOpen ? "split-pane" : "single-pane-shell"}
        style={splitOpen ? { flex: `0 0 ${Math.round(splitRatio * 1000) / 10}%` } : undefined}
        aria-label={splitOpen ? "Primary split pane" : undefined}
      >
        {splitOpen ? (
          <div className="split-pane-header">
            <select
              className="graph-select"
              aria-label="Primary pane view"
              value={activeSection}
              onChange={(e) => setActiveSection(e.target.value as NavSection)}
            >
              {NAV_ITEMS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
            <div className="graph-toolbar-group">
              <button
                type="button"
                className="graph-filter-mini-btn"
                aria-label="Open primary pane in new window"
                onClick={() => void handlePopOut(activeSection, activeWorkspaceId)}
              >
                Pop out
              </button>
            </div>
          </div>
        ) : null}
        <div
          className={
            splitOpen
              ? `split-pane-body${activeSection === "graph" && vaultInfo ? " is-graph" : ""}`
              : "single-pane-body"
          }
        >
          <WorkspacePaneContent section={activeSection} paneRole="primary" />
        </div>
      </section>

      {splitOpen && (
        <>
          <button
            type="button"
            className="split-resize-handle"
            aria-label="Resize split panes"
            onPointerDown={() => {
              draggingSplitRef.current = true;
            }}
          />

          <section
            className="split-pane"
            style={{ flex: 1 }}
            aria-label="Secondary split pane"
          >
            <div className="split-pane-header">
              <select
                className="graph-select"
                aria-label="Secondary pane view"
                value={secondarySection}
                onChange={(e) => setSecondarySection(e.target.value as NavSection)}
              >
                {NAV_ITEMS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <div className="graph-toolbar-group">
                <button
                  type="button"
                  className="graph-filter-mini-btn"
                  onClick={swapSplitPanes}
                  title="Swap left and right panes"
                >
                  Swap
                </button>
                <button
                  type="button"
                  className="graph-filter-mini-btn"
                  aria-label="Open secondary pane in new window"
                  onClick={() => void handlePopOut(secondarySection, secondaryWorkspaceId)}
                >
                  Pop out
                </button>
                <button
                  type="button"
                  className="graph-filter-mini-btn"
                  aria-label="Close split pane"
                  onClick={() => setSplitOpen(false)}
                >
                  Close
                </button>
              </div>
            </div>
            <div
              className={`split-pane-body${secondarySection === "graph" && vaultInfo ? " is-graph" : ""}`}
            >
              <WorkspacePaneContent section={secondarySection} paneRole="secondary" />
            </div>
          </section>
        </>
      )}
    </main>
  );
}
