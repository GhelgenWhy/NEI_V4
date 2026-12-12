import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../App";
import { useUiStore } from "../state/uiStore";
import * as tauriApi from "../api/tauri";

vi.mock("../api/tauri", async () => {
  const actual = await vi.importActual<typeof import("../api/tauri")>("../api/tauri");
  return {
    ...actual,
    isTauriRuntime: vi.fn(),
    getVaultStatus: vi.fn(),
    dbRevision: vi.fn(),
    todaySummary: vi.fn(),
    proposalList: vi.fn(),
    proposalPreview: vi.fn(),
    proposalApply: vi.fn(),
    proposalReject: vi.fn(),
  };
});

const mocked = vi.mocked(tauriApi);

const pendingProposal: tauriApi.ProposalRecord = {
  id: "prop-1",
  actor_id: "audit-agent",
  source_ref: "daily-audit-1",
  status: "pending",
  created_at: "2026-12-12T10:00:00Z",
  applied_at: null,
  operations: [
    {
      operation_id: "op-1",
      kind: "entity.update",
      reason: "Clarify title",
      payload: { id: "proj-1", expected_revision: 1, title: "New Title" },
    },
  ],
};

describe("Stage 5 Proposals Review and Live Revision Polling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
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
      vaultInfo: {
        path: "D:\\TestVault",
        db_path: "D:\\TestVault\\nei.db",
        schema_version: 1,
        db_revision: 5,
      },
      vaultError: null,
      selectedEntityId: null,
      activeWorkspaceId: "default-global",
      focusRootId: null,
      focusLabel: null,
      graphNavStack: [],
      pendingRestoreViewport: null,
      dataVersion: 0,
    });

    mocked.isTauriRuntime.mockReturnValue(true);
    mocked.getVaultStatus.mockResolvedValue({
      path: "D:\\TestVault",
      db_path: "D:\\TestVault\\nei.db",
      schema_version: 1,
      db_revision: 5,
    });
    mocked.dbRevision.mockResolvedValue(6);
    mocked.todaySummary.mockResolvedValue({
      focus_tasks: [],
      ready_tasks: [],
      overdue_tasks: [],
      upcoming_deadlines: [],
      waiting_tasks: [],
      blocked_tasks: [],
      scheduled_tasks: [],
      done_recent: [],
      inbox_items: [],
    });
    mocked.proposalList.mockResolvedValue([pendingProposal]);
    mocked.proposalPreview.mockResolvedValue({
      proposal_id: "prop-1",
      status: "pending",
      can_apply: true,
      conflict_count: 0,
      items: [
        {
          operation_id: "op-1",
          kind: "entity.update",
          target_id: "proj-1",
          reason: "Clarify title",
          before: { title: "Old Title", revision: 1 },
          after: { title: "New Title", expected_revision: 1 },
          status: "valid",
          message: null,
        },
      ],
    });
    mocked.proposalApply.mockResolvedValue({
      ...pendingProposal,
      status: "applied",
      applied_at: "2026-12-12T10:05:00Z",
    });
    mocked.proposalReject.mockResolvedValue({
      ...pendingProposal,
      status: "rejected",
    });
  });

  it("refreshes dataVersion on external dbRevision bump and applies selected proposal", async () => {
    const user = userEvent.setup();
    render(<App />);

    // Sync runs immediately on mount when Tauri runtime is active and detects rev 5 -> 6
    await waitFor(() => {
      expect(useUiStore.getState().dataVersion).toBeGreaterThanOrEqual(1);
    });

    const propBtn = await screen.findByRole("button", { name: "Review agent proposals" });
    expect(propBtn).toHaveTextContent("Proposals (1)");

    await user.click(propBtn);
    expect(await screen.findByRole("dialog", { name: "Agent proposals review" })).toBeInTheDocument();
    expect(await screen.findByText(/Clarify title/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Apply Selected \(1\)/i }));
    await waitFor(() => {
      expect(mocked.proposalApply).toHaveBeenCalledWith("prop-1", ["op-1"]);
    });
  });
});
