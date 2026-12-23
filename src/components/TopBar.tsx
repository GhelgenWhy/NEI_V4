import {
  Bell,
  Columns2,
  ExternalLink,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Redo2,
  RefreshCw,
  Search,
  Sun,
  Moon,
  Undo2,
} from "lucide-react";
import {
  formatApiError,
  historyRedoLatest,
  historyUndoLatest,
  openNewWindow,
} from "../api/tauri";
import { formatCountdown, useRemindersStore } from "../state/remindersStore";
import { useSyncStore } from "../state/syncStore";
import { NAV_ITEMS, useUiStore } from "../state/uiStore";

export function TopBar() {
  const activeSection = useUiStore((s) => s.activeSection);
  const activeWorkspaceId = useUiStore((s) => s.activeWorkspaceId);
  const splitOpen = useUiStore((s) => s.splitOpen);
  const theme = useUiStore((s) => s.theme);
  const leftOpen = useUiStore((s) => s.leftOpen);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const vaultInfo = useUiStore((s) => s.vaultInfo);
  const pendingProposalsCount = useUiStore((s) => s.pendingProposalsCount);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const toggleLeft = useUiStore((s) => s.toggleLeft);
  const toggleRight = useUiStore((s) => s.toggleRight);
  const toggleSplit = useUiStore((s) => s.toggleSplit);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setVaultModalOpen = useUiStore((s) => s.setVaultModalOpen);
  const setProposalsModalOpen = useUiStore((s) => s.setProposalsModalOpen);
  const setActiveSection = useUiStore((s) => s.setActiveSection);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);
  const setToastMessage = useUiStore((s) => s.setToastMessage);
  const syncStatus = useSyncStore((s) => s.status);
  const setSyncModalOpen = useSyncStore((s) => s.setModalOpen);
  const setRemindersModalOpen = useRemindersStore((s) => s.setModalOpen);
  const runningTimer = useRemindersStore((s) => s.timers.find((t) => t.running));
  const pendingRemCount = useRemindersStore((s) => s.reminders.filter((r) => !r.fired).length);

  const handleOpenNewWindow = async () => {
    const label = NAV_ITEMS.find((item) => item.id === activeSection)?.label ?? activeSection;
    try {
      await openNewWindow({
        section: activeSection,
        workspaceId: activeWorkspaceId,
        title: `NEI — ${label}`,
      });
    } catch (err) {
      setToastMessage(formatApiError(err));
    }
  };

  const handleGlobalUndo = async () => {
    try {
      const cs = await historyUndoLatest();
      bumpDataVersion();
      setToastMessage(cs.summary);
    } catch (err) {
      setToastMessage(formatApiError(err));
    }
  };

  const handleGlobalRedo = async () => {
    try {
      const cs = await historyRedoLatest();
      bumpDataVersion();
      setToastMessage(cs.summary);
    } catch (err) {
      setToastMessage(formatApiError(err));
    }
  };

  const currentNav = NAV_ITEMS.find((item) => item.id === activeSection);
  const vaultName = vaultInfo
    ? vaultInfo.path.split(/[\\/]/).filter(Boolean).pop() ?? vaultInfo.path
    : "No vault";

  return (
    <header className="topbar" aria-label="Application bar">
      <div className="topbar-left">
        <button
          type="button"
          className="icon-button"
          onClick={toggleLeft}
          aria-label={leftOpen ? "Collapse navigation sidebar" : "Expand navigation sidebar"}
          aria-pressed={leftOpen}
          title={leftOpen ? "Collapse sidebar" : "Expand sidebar"}
        >
          {leftOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
        </button>

        <span className="brand-mark">NEI</span>

        <nav className="breadcrumb" aria-label="Breadcrumb">
          <span>Workspace</span>
          <span aria-hidden="true">/</span>
          <span className="breadcrumb-current">{currentNav?.label ?? activeSection}</span>
        </nav>
      </div>

      <div className="topbar-center">
        <button
          type="button"
          className="search-trigger"
          onClick={() => setCommandPaletteOpen(true)}
          aria-label="Open command palette and search"
          title="Command Palette (Ctrl+K)"
        >
          <Search size={14} aria-hidden="true" />
          <span>Search or jump...</span>
          <kbd className="search-shortcut">Ctrl+K</kbd>
        </button>
      </div>

      <div className="topbar-right">
        {vaultInfo && (
          <>
            <button
              type="button"
              className="icon-button desktop-only"
              onClick={() => void handleGlobalUndo()}
              aria-label="Undo last action"
              title="Undo (Ctrl+Z)"
            >
              <Undo2 size={14} aria-hidden="true" />
              <span>Undo</span>
            </button>
            <button
              type="button"
              className="icon-button desktop-only"
              onClick={() => void handleGlobalRedo()}
              aria-label="Redo last action"
              title="Redo (Ctrl+Y)"
            >
              <Redo2 size={14} aria-hidden="true" />
              <span>Redo</span>
            </button>
          </>
        )}

        {vaultInfo && (
          <button
            type="button"
            className="icon-button desktop-only"
            onClick={() => setProposalsModalOpen(true)}
            aria-label="Review agent proposals"
            title="Review external agent proposals"
          >
            Proposals{pendingProposalsCount > 0 ? ` (${pendingProposalsCount})` : ""}
          </button>
        )}

        <button
          type="button"
          className="icon-button desktop-only"
          onClick={() => setVaultModalOpen(true)}
          aria-label="Open or create vault"
          title={vaultInfo ? `Active vault: ${vaultInfo.path}` : "Open or create a vault"}
        >
          Vault: {vaultName}
        </button>

        <button
          type="button"
          className="icon-button"
          onClick={() => setRemindersModalOpen(true)}
          aria-label="Timers and reminders"
          title="Timers and reminders"
        >
          <Bell size={14} aria-hidden="true" />
          {runningTimer ? (
            <span style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatCountdown(runningTimer.remainingSec)}
            </span>
          ) : pendingRemCount > 0 ? (
            <span>{pendingRemCount}</span>
          ) : null}
        </button>

        <button
          type="button"
          className={`icon-button desktop-only ${syncStatus === "error" ? "is-danger" : ""}`}
          onClick={() => setSyncModalOpen(true)}
          aria-label="Tailscale sync"
          title={`Sync status: ${syncStatus}`}
        >
          <RefreshCw size={14} className={syncStatus === "syncing" ? "spin" : ""} aria-hidden="true" />
          <span>
            {syncStatus === "syncing"
              ? "Syncing…"
              : syncStatus === "synced"
                ? "Synced"
                : syncStatus === "error"
                  ? "Sync !"
                  : "Sync"}
          </span>
        </button>

        <button
          type="button"
          className="icon-button desktop-only"
          onClick={toggleSplit}
          aria-pressed={splitOpen}
          aria-label="Toggle split view"
          title="Open two boards or views side by side"
        >
          <Columns2 size={14} aria-hidden="true" />
          <span>Split</span>
        </button>

        <button
          type="button"
          className="icon-button desktop-only"
          onClick={() => void handleOpenNewWindow()}
          aria-label="Open new window"
          title="Open another independent NEI window"
        >
          <ExternalLink size={14} aria-hidden="true" />
          <span>Window</span>
        </button>

        <button
          type="button"
          className="icon-button desktop-only"
          onClick={() => setActiveSection("appearance")}
          aria-pressed={activeSection === "appearance"}
          aria-label="Theme studio"
          title="Customize theme and layout"
        >
          <Palette size={15} aria-hidden="true" />
          <span>Theme</span>
        </button>

        <button
          type="button"
          className="icon-button"
          onClick={toggleTheme}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          title={theme === "dark" ? "Light theme" : "Dark theme"}
        >
          {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
        </button>

        <button
          type="button"
          className="icon-button"
          onClick={toggleRight}
          aria-label={rightOpen ? "Collapse inspector panel" : "Expand inspector panel"}
          aria-pressed={rightOpen}
          title={rightOpen ? "Collapse inspector" : "Expand inspector"}
        >
          {rightOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
        </button>
      </div>
    </header>
  );
}
