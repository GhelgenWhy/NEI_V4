import {
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Sun,
  Moon,
} from "lucide-react";
import { NAV_ITEMS, useUiStore } from "../state/uiStore";

export function TopBar() {
  const activeSection = useUiStore((s) => s.activeSection);
  const theme = useUiStore((s) => s.theme);
  const leftOpen = useUiStore((s) => s.leftOpen);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const vaultInfo = useUiStore((s) => s.vaultInfo);
  const pendingProposalsCount = useUiStore((s) => s.pendingProposalsCount);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const toggleLeft = useUiStore((s) => s.toggleLeft);
  const toggleRight = useUiStore((s) => s.toggleRight);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setVaultModalOpen = useUiStore((s) => s.setVaultModalOpen);
  const setProposalsModalOpen = useUiStore((s) => s.setProposalsModalOpen);
  const setActiveSection = useUiStore((s) => s.setActiveSection);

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
          <button
            type="button"
            className="icon-button"
            onClick={() => setProposalsModalOpen(true)}
            aria-label="Review agent proposals"
            title="Review external agent proposals"
          >
            Proposals{pendingProposalsCount > 0 ? ` (${pendingProposalsCount})` : ""}
          </button>
        )}

        <button
          type="button"
          className="icon-button"
          onClick={() => setVaultModalOpen(true)}
          aria-label="Open or create vault"
          title={vaultInfo ? `Active vault: ${vaultInfo.path}` : "Open or create a vault"}
        >
          Vault: {vaultName}
        </button>

        <button
          type="button"
          className="icon-button"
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
