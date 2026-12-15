import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import { NAV_ITEMS, useUiStore } from "./state/uiStore";
import { useViewFiltersStore } from "./state/viewFiltersStore";
import * as tauriApi from "./api/tauri";

describe("NEI v4 Desktop Shell", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useViewFiltersStore.getState().resetDefaults();
    useUiStore.setState({
      activeSection: "today",
      theme: "dark",
      leftOpen: true,
      leftWidth: 220,
      rightOpen: true,
      rightWidth: 320,
      commandPaletteOpen: false,
      quickCaptureOpen: false,
      proposalsModalOpen: false,
      pendingProposalsCount: 0,
      vaultModalOpen: false,
      vaultInfo: null,
      vaultError: null,
      selectedEntityId: null,
      activeWorkspaceId: "default-global",
      focusRootId: null,
      focusLabel: null,
      graphNavStack: [],
      pendingRestoreViewport: null,
      splitOpen: false,
      splitRatio: 0.5,
      secondarySection: "quick",
      secondaryWorkspaceId: "default-global",
      secondaryFocusRootId: null,
      secondaryFocusLabel: null,
      secondaryGraphNavStack: [],
      secondaryPendingRestoreViewport: null,
      dataVersion: 0,
    });
  });

  it("renders all 8 navigation sections and switches active workspace and breadcrumb", async () => {
    const user = userEvent.setup();
    render(<App />);

    for (const item of NAV_ITEMS) {
      expect(screen.getByRole("button", { name: new RegExp(item.label, "i") })).toBeInTheDocument();
    }

    expect(screen.getByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Projects/i }));

    expect(screen.getByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(breadcrumb).toHaveTextContent("Projects");
  });

  it("toggles dark and light themes via TopBar control", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(document.documentElement).toHaveAttribute("data-theme", "dark");

    await user.click(screen.getByRole("button", { name: /Switch to light theme/i }));
    expect(document.documentElement).toHaveAttribute("data-theme", "light");

    await user.click(screen.getByRole("button", { name: /Switch to dark theme/i }));
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
  });

  it("collapses and expands sidebar and inspector panels", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole("complementary", { name: "Primary navigation" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Entity inspector" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Collapse navigation sidebar/i }));
    expect(screen.queryByRole("complementary", { name: "Primary navigation" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Collapse inspector panel/i }));
    expect(screen.queryByRole("complementary", { name: "Entity inspector" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Expand navigation sidebar/i }));
    expect(screen.getByRole("complementary", { name: "Primary navigation" })).toBeInTheDocument();
  });

  it("opens command palette with Ctrl+K and closes it with Esc", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.queryByRole("dialog", { name: "Command palette" })).not.toBeInTheDocument();

    await user.keyboard("{Control>}k{/Control}");
    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Command palette" })).not.toBeInTheDocument();
  });

  it("opens and closes the vault selector dialog", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Open or create vault" }));
    expect(screen.getByRole("dialog", { name: "Open or create vault" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Open or create vault" })).not.toBeInTheDocument();
  });

  it("triggers global Undo and Redo from TopBar buttons when vault is active", async () => {
    const undoSpy = vi.spyOn(tauriApi, "historyUndoLatest").mockResolvedValue({
      id: "cs-u1",
      actor_type: "user",
      actor_id: "user",
      source_ref: "undo:cs-1",
      timestamp: "2026-12-14T00:00:00Z",
      summary: "Undo: Update entity",
      entries: [],
    });
    const redoSpy = vi.spyOn(tauriApi, "historyRedoLatest").mockResolvedValue({
      id: "cs-r1",
      actor_type: "user",
      actor_id: "user",
      source_ref: "redo:cs-u1",
      timestamp: "2026-12-14T00:00:01Z",
      summary: "Redo: Update entity",
      entries: [],
    });

    useUiStore.setState({
      vaultInfo: {
        path: "D:\\TestVault",
        db_path: "D:\\TestVault\\nei.db",
        schema_version: 2,
        db_revision: 1,
      },
    });

    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Undo last action" }));
    await waitFor(() => expect(undoSpy).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: "Redo last action" }));
    await waitFor(() => expect(redoSpy).toHaveBeenCalledTimes(1));

    undoSpy.mockRestore();
    redoSpy.mockRestore();
  });

  it("toggles Split View with independent panes and invokes openNewWindow", async () => {
    const winSpy = vi.spyOn(tauriApi, "openNewWindow").mockResolvedValue("nei-win-test");
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Toggle split view" }));
    expect(screen.getByRole("region", { name: "Primary split pane" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Secondary split pane" })).toBeInTheDocument();

    const secondarySelect = screen.getByLabelText("Secondary pane view");
    expect(secondarySelect).toHaveValue("quick");
    await user.selectOptions(secondarySelect, "knowledge");
    expect(secondarySelect).toHaveValue("knowledge");

    await user.click(screen.getByRole("button", { name: "Open new window" }));
    await waitFor(() => expect(winSpy).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: "Close split pane" }));
    expect(screen.queryByRole("region", { name: "Secondary split pane" })).not.toBeInTheDocument();

    winSpy.mockRestore();
  });
});
