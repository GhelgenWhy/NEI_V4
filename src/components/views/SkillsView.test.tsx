import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../../App";
import { useUiStore } from "../../state/uiStore";
import { useViewFiltersStore } from "../../state/viewFiltersStore";
import * as tauriApi from "../../api/tauri";

vi.mock("../../api/tauri", async () => {
  const actual = await vi.importActual<typeof import("../../api/tauri")>("../../api/tauri");
  return {
    ...actual,
    getVaultStatus: vi.fn(),
    documentGet: vi.fn(),
    documentSave: vi.fn(),
    entityUpdate: vi.fn(),
    skillsOverview: vi.fn(),
    skillUpdateAssessment: vi.fn(),
    entityList: vi.fn(),
    habitListOccurrences: vi.fn(),
    habitRecordOccurrence: vi.fn(),
    metricListValues: vi.fn(),
    metricRecordValue: vi.fn(),
    reviewsDue: vi.fn(),
  };
});

const mocked = vi.mocked(tauriApi);

describe("Stage 6 Skills and Personal KB Extensions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useViewFiltersStore.getState().resetDefaults();
    useUiStore.setState({
      activeSection: "skills",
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
        schema_version: 2,
        db_revision: 10,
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

    mocked.getVaultStatus.mockResolvedValue({
      path: "D:\\TestVault",
      db_path: "D:\\TestVault\\nei.db",
      schema_version: 2,
      db_revision: 10,
    });
    mocked.skillsOverview.mockResolvedValue([
      {
        skill: {
          id: "sk-1",
          type: "skill",
          title: "State management",
          description: "",
          status: "active",
          priority: null,
          properties_json: { level: "familiar" },
          created_at: "2026-12-12T00:00:00Z",
          updated_at: "2026-12-12T00:00:00Z",
          archived_at: null,
          revision: 1,
        },
        level: "familiar",
        assessed_at: "2026-12-12T00:00:00Z",
        evidence: [
          {
            id: "log-1",
            type: "log",
            title: "Built Zustand store",
            description: "",
            status: "active",
            priority: null,
            properties_json: {},
            created_at: "2026-12-12T00:00:00Z",
            updated_at: "2026-12-12T00:00:00Z",
            archived_at: null,
            revision: 1,
          },
        ],
      },
    ]);
    mocked.skillUpdateAssessment.mockResolvedValue({
      skill: {
        id: "sk-1",
        type: "skill",
        title: "State management",
        description: "",
        status: "active",
        priority: null,
        properties_json: { level: "applied" },
        created_at: "2026-12-12T00:00:00Z",
        updated_at: "2026-12-12T01:00:00Z",
        archived_at: null,
        revision: 2,
      },
      level: "applied",
      assessed_at: "2026-12-12T01:00:00Z",
      evidence: [],
    });
    mocked.documentGet.mockResolvedValue({
      entity_id: "dec-1",
      markdown: "Initial decision body",
      revision: 1,
    });
    mocked.documentSave.mockResolvedValue({
      entity_id: "dec-1",
      markdown: "Updated decision body",
      revision: 2,
    });
    let decState: tauriApi.Entity = {
      id: "dec-1",
      type: "decision",
      title: "Use SQLite",
      description: "Old summary",
      status: "draft",
      priority: null,
      properties_json: {},
      created_at: "2026-12-12T00:00:00Z",
      updated_at: "2026-12-12T00:00:00Z",
      archived_at: null,
      revision: 1,
    };
    mocked.entityUpdate.mockImplementation(async (_id, patch) => {
      decState = {
        ...decState,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        revision: decState.revision + 1,
      };
      return { ...decState, task_details: null };
    });
    mocked.entityList.mockImplementation(async (filter) => {
      if (filter?.types?.includes("decision")) {
        return [decState];
      }
      return [];
    });
    mocked.habitListOccurrences.mockResolvedValue([]);
    mocked.metricListValues.mockResolvedValue([]);
    mocked.reviewsDue.mockResolvedValue([]);
  });

  it("renders skills with evidence links and updates assessment level", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("State management")).toBeInTheDocument();
    expect(screen.getByText(/Built Zustand store/)).toBeInTheDocument();

    const select = screen.getByLabelText("Skill level for State management");
    await user.selectOptions(select, "applied");

    await waitFor(() => {
      expect(mocked.skillUpdateAssessment).toHaveBeenCalledWith("sk-1", "applied", 1);
    });
  });

  it("allows inline editing of decisions (title, status, description, content) in Decisions & Constraints tab", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("tab", { name: /Decisions & Constraints/i }));
    expect(await screen.findByText("Use SQLite")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Edit" }));
    const titleInput = await screen.findByLabelText("Edit title");
    const descInput = screen.getByLabelText("Edit description");
    const contentInput = screen.getByLabelText("Edit content");

    await user.clear(titleInput);
    await user.type(titleInput, "Use SQLite WAL");
    await user.clear(descInput);
    await user.type(descInput, "Chosen for local-first concurrency");
    await user.clear(contentInput);
    await user.type(contentInput, "Updated decision body");
    await user.selectOptions(screen.getByLabelText("Edit status"), "resolved");

    await waitFor(() => {
      expect(mocked.entityUpdate).toHaveBeenLastCalledWith(
        "dec-1",
        expect.objectContaining({
          title: "Use SQLite WAL",
          status: "resolved",
          description: "Chosen for local-first concurrency",
        }),
        expect.any(Number),
      );
      expect(mocked.documentSave).toHaveBeenCalledWith("dec-1", "Updated decision body", 1);
    });
  });
});
