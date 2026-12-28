import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../../App";
import { useAppearanceStore } from "../../state/appearanceStore";
import { useUiStore } from "../../state/uiStore";
import { useViewFiltersStore } from "../../state/viewFiltersStore";
import * as tauriApi from "../../api/tauri";

vi.mock("../../api/tauri", async () => {
  const actual = await vi.importActual<typeof import("../../api/tauri")>("../../api/tauri");
  return {
    ...actual,
    getVaultStatus: vi.fn(),
    attachmentAddBytes: vi.fn(),
    attachmentReadDataUrl: vi.fn(),
    documentGet: vi.fn(),
    documentSave: vi.fn(),
    workspaceList: vi.fn(),
    workspaceGet: vi.fn(),
    workspaceUpdate: vi.fn(),
    workspaceDelete: vi.fn(),
    workspaceSavePositions: vi.fn(),
    graphQuery: vi.fn(),
    entityGet: vi.fn(),
    entityList: vi.fn(),
    entityCreate: vi.fn(),
    entityUpdate: vi.fn(),
    entityArchive: vi.fn(),
    entityDeactivate: vi.fn(),
    entityActivate: vi.fn(),
    entityTrash: vi.fn(),
    entityRestore: vi.fn(),
    entityDeletePermanently: vi.fn(),
    relationCreate: vi.fn(),
    relationList: vi.fn(),
    historyList: vi.fn(),
    historyUndo: vi.fn(),
    historyRedo: vi.fn(),
    projectNextAction: vi.fn(),
    demoSeed: vi.fn(),
  };
});

const mocked = vi.mocked(tauriApi);

const sampleProject: tauriApi.Entity = {
  id: "proj-1",
  type: "project",
  title: "Internship paperwork",
  description: "Finish documents",
  status: "active",
  priority: 1,
  properties_json: {},
  created_at: "2026-12-12T00:00:00Z",
  updated_at: "2026-12-12T00:00:00Z",
  archived_at: null,
  revision: 1,
};

const sampleTask: tauriApi.Entity = {
  id: "task-1",
  type: "task",
  title: "Address feedback",
  description: "",
  status: "todo",
  priority: 1,
  properties_json: {},
  created_at: "2026-12-12T00:01:00Z",
  updated_at: "2026-12-12T00:01:00Z",
  archived_at: null,
  revision: 1,
};

describe("GraphWorkspace and Live Inspector", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useAppearanceStore.getState().resetAllDefaults();
    useViewFiltersStore.getState().resetDefaults();
    useUiStore.setState({
      activeSection: "graph",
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
        db_revision: 3,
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
      schema_version: 1,
      db_revision: 3,
    });
    mocked.workspaceList.mockResolvedValue([
      {
        id: "default-global",
        name: "Global Graph",
        mode: "global",
        root_entity_id: null,
        query_json: {},
        viewport_json: { x: 0, y: 0, zoom: 1 },
      },
    ]);
    let currentWorkspace: tauriApi.Workspace = {
      id: "default-global",
      name: "Global Graph",
      mode: "global",
      root_entity_id: null,
      query_json: {},
      viewport_json: { x: 0, y: 0, zoom: 1 },
    };
    mocked.workspaceGet.mockImplementation(async () => ({
      workspace: currentWorkspace,
      positions: [
        {
          workspace_id: "default-global",
          entity_id: "proj-1",
          x: 120,
          y: 140,
          width: null,
          height: null,
          pinned: true,
        },
      ],
    }));
    mocked.graphQuery.mockResolvedValue({
      nodes: [
        {
          entity: sampleProject,
          open_task_count: 1,
          availability: null,
        },
        {
          entity: sampleTask,
          open_task_count: 0,
          availability: {
            state: "ready",
            reasons: [],
            waiting_overdue: false,
          },
        },
      ],
      edges: [
        {
          id: "rel-1",
          source_id: "proj-1",
          target_id: "task-1",
          type: "contains",
          properties_json: {},
          created_at: "2026-12-12T00:02:00Z",
        },
      ],
      truncated: false,
    });
    mocked.documentGet.mockResolvedValue({
      entity_id: "proj-1",
      markdown: "Initial doc content",
      revision: 1,
    });
    mocked.documentSave.mockResolvedValue({
      entity_id: "proj-1",
      markdown: "Updated doc content",
      revision: 2,
    });
    mocked.workspaceDelete.mockResolvedValue(undefined);
    mocked.relationCreate.mockResolvedValue({
      id: "rel-new",
      source_id: "proj-1",
      target_id: "qn-1",
      type: "contains",
      properties_json: {},
      created_at: "2026-12-14T00:00:00Z",
    });
    mocked.entityCreate.mockResolvedValue({
      id: "qn-1",
      type: "note",
      title: "Quick Note",
      description: "",
      status: "active",
      priority: null,
      properties_json: { quick_note: true },
      created_at: "2026-12-14T00:00:00Z",
      updated_at: "2026-12-14T00:00:00Z",
      archived_at: null,
      revision: 1,
      task_details: null,
    });
    mocked.entityGet.mockResolvedValue({
      ...sampleProject,
      task_details: null,
    });
    mocked.relationList.mockResolvedValue([
      {
        id: "rel-1",
        source_id: "proj-1",
        target_id: "task-1",
        type: "contains",
        properties_json: {},
        created_at: "2026-12-12T00:02:00Z",
      },
    ]);
    mocked.entityList.mockResolvedValue([sampleProject, sampleTask]);
    mocked.historyList.mockResolvedValue([]);
    mocked.projectNextAction.mockResolvedValue({
      project_id: "proj-1",
      task: { ...sampleTask, task_details: null },
      reason: "Selected from ready tasks by priority P1",
      task_counts: { total: 1, done: 0, ready: 1, blocked: 0, waiting: 0 },
    });
    mocked.entityUpdate.mockResolvedValue({
      ...sampleProject,
      title: "Updated Paperwork",
      revision: 2,
      task_details: null,
    });
    mocked.workspaceSavePositions.mockResolvedValue([]);
    mocked.workspaceUpdate.mockImplementation(async (_id, patch) => {
      currentWorkspace = {
        ...currentWorkspace,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.query_json !== undefined ? { query_json: patch.query_json } : {}),
        ...(patch.viewport_json !== undefined ? { viewport_json: patch.viewport_json } : {}),
      };
      return currentWorkspace;
    });
    mocked.demoSeed.mockResolvedValue(18);
  });

  it("renders graph nodes, opens live inspector on node click, and saves entity updates", async () => {
    const user = userEvent.setup();
    render(<App />);

    const nodeEl = await screen.findByTestId("graph-node-proj-1");
    expect(nodeEl).toHaveTextContent("Internship paperwork");

    fireEvent.click(nodeEl);

    const titleInput = await screen.findByLabelText("Title");
    expect(titleInput).toHaveValue("Internship paperwork");
    expect(screen.getByText(/Address feedback — Selected from ready tasks by priority P1/)).toBeInTheDocument();

    await user.clear(titleInput);
    await user.type(titleInput, "Updated Paperwork");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(mocked.entityUpdate).toHaveBeenCalledWith(
        "proj-1",
        expect.objectContaining({ title: "Updated Paperwork" }),
        1,
      );
    });
  });

  it("runs ELK auto-layout preserving pinned coordinates and supports undo layout", async () => {
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId("graph-node-proj-1");

    await user.click(screen.getByRole("button", { name: "Auto Layout" }));

    await waitFor(() => {
      expect(mocked.workspaceSavePositions).toHaveBeenCalled();
    });

    const savedArgs = mocked.workspaceSavePositions.mock.calls[0];
    expect(savedArgs[0]).toBe("default-global");
    const pinnedPoint = savedArgs[1].find((p) => p.entity_id === "proj-1");
    expect(pinnedPoint).toMatchObject({ entity_id: "proj-1", x: 120, y: 140, pinned: true });

    const undoBtn = await screen.findByRole("button", { name: "Undo Layout" });
    await user.click(undoBtn);

    await waitFor(() => {
      expect(mocked.workspaceSavePositions).toHaveBeenCalledTimes(2);
    });
  });

  it("allows opt-in demo graph loading when vault is empty", async () => {
    mocked.graphQuery.mockResolvedValue({
      nodes: [],
      edges: [],
      truncated: false,
    });

    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(mocked.graphQuery).toHaveBeenCalled();
    });
    const loadDemoBtn = await screen.findByRole("button", { name: "Load Demo Graph" });
    await user.click(loadDemoBtn);

    await waitFor(() => {
      expect(mocked.demoSeed).toHaveBeenCalledTimes(1);
    });
  });

  it("renders 4-side handles, filters relations, collapses groups, switches edge routing, and supports vertical auto-layout", async () => {
    const user = userEvent.setup();
    render(<App />);

    const projNode = await screen.findByTestId("graph-node-proj-1");
    expect(await screen.findByTestId("graph-node-task-1")).toBeInTheDocument();

    // 4-side handles on node
    const handleIds = Array.from(projNode.querySelectorAll(".react-flow__handle")).map(
      (el) => el.getAttribute("data-handleid"),
    );
    expect(handleIds).toEqual(expect.arrayContaining(["top", "right", "bottom", "left"]));

    // Switch edge style and layout direction in toolbar
    const edgeStyleSelect = screen.getByLabelText("Edge style");
    await user.selectOptions(edgeStyleSelect, "orthogonal");
    expect(useAppearanceStore.getState().config.edge.style).toBe("orthogonal");

    const layoutDirSelect = screen.getByLabelText("Layout direction");
    await user.selectOptions(layoutDirSelect, "vertical");
    expect(useAppearanceStore.getState().config.graph.layoutDirection).toBe("vertical");

    await user.click(screen.getByRole("button", { name: "Auto Layout" }));
    await waitFor(() => {
      expect(mocked.workspaceSavePositions).toHaveBeenCalled();
    });
    const verticalPositions = mocked.workspaceSavePositions.mock.calls[0][1];
    const savedTask = verticalPositions.find((p) => p.entity_id === "task-1");
    expect(savedTask).toBeDefined();

    // Relation filtering
    await user.click(screen.getByRole("button", { name: "Filter" }));
    const filterBar = screen.getByLabelText("Graph filters");
    const containsCheckbox = Array.from(filterBar.querySelectorAll("label"))
      .find((lbl) => lbl.textContent?.trim() === "contains")
      ?.querySelector("input") as HTMLInputElement;
    expect(containsCheckbox).toBeTruthy();
    expect(containsCheckbox.checked).toBe(true);
    await user.click(containsCheckbox);
    expect(containsCheckbox.checked).toBe(false);
    await user.click(containsCheckbox);
    expect(containsCheckbox.checked).toBe(true);

    // Collapsible node group (proj-1 contains task-1)
    const collapseBtn = projNode.querySelector(
      'button[aria-label="Collapse group"]',
    ) as HTMLButtonElement;
    expect(collapseBtn).toBeTruthy();
    await user.click(collapseBtn);

    await waitFor(() => {
      expect(screen.queryByTestId("graph-node-task-1")).not.toBeInTheDocument();
    });

    const expandAllBtn = screen.getByRole("button", { name: /Expand All \(1\)/i });
    await user.click(expandAllBtn);

    expect(await screen.findByTestId("graph-node-task-1")).toBeInTheDocument();
  });

  it("applies canvas zoom-tier attribute without node remount and supports board-scoped Hide / Show", async () => {
    const user = userEvent.setup();
    render(<App />);

    const projNode = await screen.findByTestId("graph-node-proj-1");
    const canvasWrap = projNode.closest(".graph-canvas-wrap");
    expect(canvasWrap).toHaveAttribute("data-zoom-tier", "medium");

    // Clicking a node selects it in Inspector and supports board-scoped Hide
    fireEvent.click(projNode);
    const hideBtn = await screen.findByRole("button", { name: "Hide" });
    await user.click(hideBtn);

    await waitFor(() => {
      expect(mocked.workspaceUpdate).toHaveBeenCalledWith(
        "default-global",
        expect.objectContaining({
          query_json: expect.objectContaining({
            hidden_entity_ids: ["proj-1"],
          }),
        }),
      );
    });

    // Node is hidden from canvas and Hidden (1) drawer allows restoring it
    await waitFor(() => {
      expect(screen.queryByTestId("graph-node-proj-1")).not.toBeInTheDocument();
    });
    const hiddenBtn = screen.getByRole("button", { name: /Hidden \(1\)/i });
    await user.click(hiddenBtn);
    await user.click(screen.getByRole("button", { name: "Show" }));

    await waitFor(() => {
      expect(mocked.workspaceUpdate).toHaveBeenLastCalledWith(
        "default-global",
        expect.objectContaining({
          query_json: expect.objectContaining({
            hidden_entity_ids: [],
          }),
        }),
      );
    });
  });

  it("persists graph entity, relation, and deactivated filters across unmount and workspace query_json", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App />);

    await screen.findByTestId("graph-node-proj-1");

    await user.click(screen.getByRole("button", { name: "Filter" }));
    const filterBar = screen.getByLabelText("Graph filters");

    const taskCheckbox = Array.from(filterBar.querySelectorAll("label"))
      .find((lbl) => lbl.textContent?.trim() === "task")
      ?.querySelector("input") as HTMLInputElement;
    const deactivatedCheckbox = Array.from(filterBar.querySelectorAll("label"))
      .find((lbl) => lbl.textContent?.trim() === "Show deactivated")
      ?.querySelector("input") as HTMLInputElement;
    const containsCheckbox = Array.from(filterBar.querySelectorAll("label"))
      .find((lbl) => lbl.textContent?.trim() === "contains")
      ?.querySelector("input") as HTMLInputElement;

    expect(taskCheckbox.checked).toBe(false);
    expect(deactivatedCheckbox.checked).toBe(false);
    expect(containsCheckbox.checked).toBe(true);

    await user.click(taskCheckbox);
    await user.click(deactivatedCheckbox);
    await user.click(containsCheckbox);

    await waitFor(() => {
      expect(mocked.workspaceUpdate).toHaveBeenLastCalledWith(
        "default-global",
        expect.objectContaining({
          query_json: expect.objectContaining({
            entity_types: expect.arrayContaining(["area", "goal", "project", "task"]),
            show_deactivated: true,
          }),
        }),
      );
    });

    // Unmount and remount App: persisted graph filters must still be active
    unmount();
    render(<App />);
    await screen.findByTestId("graph-node-proj-1");
    await user.click(screen.getByRole("button", { name: "Filter" }));
    const filterBarAfter = screen.getByLabelText("Graph filters");

    const taskAfter = Array.from(filterBarAfter.querySelectorAll("label"))
      .find((lbl) => lbl.textContent?.trim() === "task")
      ?.querySelector("input") as HTMLInputElement;
    const deactivatedAfter = Array.from(filterBarAfter.querySelectorAll("label"))
      .find((lbl) => lbl.textContent?.trim() === "Show deactivated")
      ?.querySelector("input") as HTMLInputElement;
    const containsAfter = Array.from(filterBarAfter.querySelectorAll("label"))
      .find((lbl) => lbl.textContent?.trim() === "contains")
      ?.querySelector("input") as HTMLInputElement;

    expect(taskAfter.checked).toBe(true);
    expect(deactivatedAfter.checked).toBe(true);
    expect(containsAfter.checked).toBe(false);
  });

  it("supports custom board entity filters & deletion, Quick Note sticky cards, Focus breadcrumbs, and Inspector auto-save on blur", async () => {
    const user = userEvent.setup();
    const manualBoard: tauriApi.Workspace = {
      id: "ws-manual",
      name: "Custom Manual",
      mode: "manual",
      root_entity_id: null,
      query_json: {},
      viewport_json: { x: 0, y: 0, zoom: 1 },
    };
    const quickNoteNode: tauriApi.GraphNodeDto = {
      entity: {
        id: "qn-1",
        type: "note",
        title: "Quick Note",
        description: "",
        status: "active",
        priority: null,
        properties_json: { quick_note: true },
        created_at: "2026-12-14T00:00:00Z",
        updated_at: "2026-12-14T00:00:00Z",
        archived_at: null,
        revision: 1,
      },
      open_task_count: 0,
      availability: null,
      document_markdown: "Sticky text",
    };
    mocked.workspaceList.mockResolvedValue([
      {
        id: "default-global",
        name: "Global Graph",
        mode: "global",
        root_entity_id: null,
        query_json: {},
        viewport_json: { x: 0, y: 0, zoom: 1 },
      },
      manualBoard,
    ]);
    mocked.workspaceGet.mockImplementation(async (id) => ({
      workspace:
        id === "ws-manual"
          ? manualBoard
          : {
              id: "default-global",
              name: "Global Graph",
              mode: "global",
              root_entity_id: null,
              query_json: {},
              viewport_json: { x: 0, y: 0, zoom: 1 },
            },
      positions: [
        {
          workspace_id: id,
          entity_id: "proj-1",
          x: 120,
          y: 140,
          width: null,
          height: null,
          pinned: true,
        },
        {
          workspace_id: id,
          entity_id: "qn-1",
          x: 420,
          y: 140,
          width: null,
          height: null,
          pinned: false,
        },
      ],
    }));
    mocked.graphQuery.mockResolvedValue({
      nodes: [
        { entity: sampleProject, open_task_count: 1, availability: null },
        quickNoteNode,
      ],
      edges: [],
      truncated: false,
    });

    render(<App />);

    // Quick Note renders as inline editable sticky card
    const quickNoteInput = await screen.findByLabelText("Quick note text");
    expect(quickNoteInput).toHaveValue("Sticky text");

    // Inspector auto-saves content on blur without pressing Save Changes
    fireEvent.click(await screen.findByTestId("graph-node-proj-1"));
    const contentArea = await screen.findByLabelText("Content (Markdown)");
    await user.clear(contentArea);
    await user.type(contentArea, "Updated doc content");
    fireEvent.blur(contentArea);
    await waitFor(() => {
      expect(mocked.documentSave).toHaveBeenCalledWith("proj-1", "Updated doc content", 1);
    });

    // Switch to manual board -> Entity types filter is available & Delete Board works with confirmation
    await user.selectOptions(screen.getByLabelText("Select graph board"), "ws-manual");
    await user.click(screen.getByRole("button", { name: "Filter" }));
    expect(screen.getByText("Entity types:")).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "Delete Board" }));
    await user.click(screen.getByRole("button", { name: "Confirm Delete" }));
    await waitFor(() => {
      expect(mocked.workspaceDelete).toHaveBeenCalledWith("ws-manual");
    });

    // Focus graph shows clickable breadcrumb trail
    fireEvent.doubleClick(await screen.findByTestId("graph-node-proj-1"));
    expect(await screen.findByRole("navigation", { name: "Focus navigation path" })).toHaveTextContent(
      "Internship paperwork",
    );
  });

  it("cascades board Hide to contained children and hides closed projects unless toggled", async () => {
    const user = userEvent.setup();
    const closedProj: tauriApi.Entity = {
      ...sampleProject,
      id: "proj-closed",
      title: "Finished Milestone",
      status: "completed",
    };
    const closedChildTask: tauriApi.Entity = {
      ...sampleTask,
      id: "task-closed",
      title: "Old Done Step",
      status: "done",
    };

    mocked.graphQuery.mockResolvedValue({
      nodes: [
        { entity: sampleProject, open_task_count: 1, availability: null },
        {
          entity: sampleTask,
          open_task_count: 0,
          availability: { state: "ready", reasons: [], waiting_overdue: false },
        },
        { entity: closedProj, open_task_count: 0, availability: null },
        {
          entity: closedChildTask,
          open_task_count: 0,
          availability: { state: "done", reasons: [], waiting_overdue: false },
        },
      ],
      edges: [
        {
          id: "rel-1",
          source_id: "proj-1",
          target_id: "task-1",
          type: "contains",
          properties_json: {},
          created_at: "2026-12-12T00:02:00Z",
        },
        {
          id: "rel-2",
          source_id: "proj-closed",
          target_id: "task-closed",
          type: "contains",
          properties_json: {},
          created_at: "2026-12-12T00:02:00Z",
        },
      ],
      truncated: false,
    });

    render(<App />);

    // Active parent + child visible; closed project + its child hidden by default
    expect(await screen.findByTestId("graph-node-proj-1")).toBeInTheDocument();
    expect(await screen.findByTestId("graph-node-task-1")).toBeInTheDocument();
    expect(screen.queryByTestId("graph-node-proj-closed")).not.toBeInTheDocument();
    expect(screen.queryByTestId("graph-node-task-closed")).not.toBeInTheDocument();

    // Hide parent proj-1 -> child task-1 must cascade hide automatically
    fireEvent.click(screen.getByTestId("graph-node-proj-1"));
    await user.click(await screen.findByRole("button", { name: "Hide" }));
    await waitFor(() => {
      expect(screen.queryByTestId("graph-node-proj-1")).not.toBeInTheDocument();
      expect(screen.queryByTestId("graph-node-task-1")).not.toBeInTheDocument();
    });

    // Toggle "Show closed / completed" -> closed project and its child appear
    await user.click(screen.getByRole("button", { name: "Filter" }));
    const filterBar = screen.getByLabelText("Graph filters");
    const closedCheckbox = Array.from(filterBar.querySelectorAll("label"))
      .find((lbl) => lbl.textContent?.trim() === "Show closed / completed")
      ?.querySelector("input") as HTMLInputElement;
    await user.click(closedCheckbox);

    expect(await screen.findByTestId("graph-node-proj-closed")).toBeInTheDocument();
    expect(await screen.findByTestId("graph-node-task-closed")).toBeInTheDocument();
  });

  it("defaults canvas to selection mode, switches to Space-pan mode without Ctrl conflict, and supports Delete batch trash", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByTestId("graph-node-proj-1")).toBeInTheDocument();

    const canvasWrap = document.querySelector(".graph-canvas-wrap") as HTMLElement;
    expect(canvasWrap).toHaveAttribute("data-pan-mode", "false");
    expect(screen.getByText("Drag: Select · Space+Drag: Pan")).toBeInTheDocument();

    // Holding Control stays in selection mode so Ctrl+wheel zooms cleanly
    fireEvent.keyDown(window, { key: "Control", ctrlKey: true });
    expect(canvasWrap).toHaveAttribute("data-pan-mode", "false");
    fireEvent.keyUp(window, { key: "Control", ctrlKey: false });

    // Holding Space activates pan mode, releasing restores selection mode
    fireEvent.keyDown(window, { key: " " });
    expect(canvasWrap).toHaveAttribute("data-pan-mode", "true");
    expect(screen.getByText("Panning (Space)")).toBeInTheDocument();

    fireEvent.keyUp(window, { key: " " });
    expect(canvasWrap).toHaveAttribute("data-pan-mode", "false");

    // Clicking a node and pressing Delete opens the batch confirmation bar and moves to Trash
    fireEvent.click(screen.getByTestId("graph-node-proj-1"));
    fireEvent.keyDown(window, { key: "Delete" });

    const selBar = await screen.findByRole("region", { name: "Selected nodes actions" });
    expect(selBar).toHaveTextContent("Remove 1 selected?");

    await user.click(within(selBar).getByRole("button", { name: "Trash" }));
    await waitFor(() => {
      expect(mocked.entityTrash).toHaveBeenCalledWith("proj-1", 1);
    });
  });

  it("keeps graph boards intact across Split View open/close and creates entities via portal modal while split is open", async () => {
    const user = userEvent.setup();
    const createdProj: tauriApi.EntityWithDetails = {
      ...sampleProject,
      id: "proj-split-new",
      title: "Split Created Project",
      task_details: null,
    };
    mocked.entityCreate.mockResolvedValue(createdProj);

    render(<App />);
    expect(await screen.findByTestId("graph-node-proj-1")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Toggle split view" }));
    expect(screen.getByRole("region", { name: "Primary split pane" })).toBeInTheDocument();
    expect(screen.getByTestId("graph-node-proj-1")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "+ Entity" }));
    const dialog = await screen.findByRole("dialog", { name: "Create entity" });
    await user.type(within(dialog).getByLabelText("Title"), "Split Created Project");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(mocked.entityCreate).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Split Created Project" }),
      );
    });

    await user.click(screen.getByRole("button", { name: "Close split pane" }));
    expect(screen.queryByRole("region", { name: "Secondary split pane" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Select graph board")).toHaveValue("default-global");
    expect(screen.getByTestId("graph-node-proj-1")).toBeInTheDocument();
  });

  it("opens node context menu on right-click and executes Archive action", async () => {
    const user = userEvent.setup();
    render(<App />);

    const node = await screen.findByTestId("graph-node-proj-1");
    fireEvent.contextMenu(node, { clientX: 180, clientY: 160 });

    const menu = await screen.findByRole("menu", { name: "Internship paperwork" });
    expect(within(menu).getByRole("menuitem", { name: "Open Focus Graph" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Hide on Board" })).toBeInTheDocument();

    await user.click(within(menu).getByRole("menuitem", { name: "Archive" }));
    await waitFor(() => {
      expect(mocked.entityArchive).toHaveBeenCalledWith("proj-1", 1);
    });
  });

  it("renders stateless logs without status badge and derives parent state from child_rollup", async () => {
    const logEntity: tauriApi.Entity = {
      id: "log-1",
      type: "log",
      title: "Build record",
      description: "Compiled cleanly",
      status: "recorded",
      priority: null,
      properties_json: {},
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      archived_at: null,
      revision: 1,
    };

    mocked.graphQuery.mockResolvedValue({
      nodes: [
        {
          entity: sampleProject,
          open_task_count: 1,
          availability: null,
          child_rollup: {
            total: 3,
            done: 2,
            in_progress: 1,
            waiting: 0,
            blocked: 0,
            ready: 0,
            derived_status: "in_progress",
          },
        },
        {
          entity: logEntity,
          open_task_count: 0,
          availability: null,
        },
      ],
      edges: [],
      truncated: false,
    });

    render(<App />);

    const projNode = await screen.findByTestId("graph-node-proj-1");
    expect(within(projNode).getByText("in_progress")).toBeInTheDocument();
    expect(within(projNode).getByText("2/3 done")).toBeInTheDocument();

    const logNode = await screen.findByTestId("graph-node-log-1");
    expect(logNode.querySelector(".nei-node-status")).toBeNull();
  });

  it("supports Copy/Cut/Paste via context menu and opens the Freeform Canvas Tools dock", async () => {
    const user = userEvent.setup();
    mocked.entityGet.mockResolvedValue({ ...sampleProject, task_details: null });
    mocked.entityCreate.mockResolvedValue({
      ...sampleProject,
      id: "proj-copy",
      title: "Internship paperwork (copy)",
      task_details: null,
    });

    render(<App />);

    const node = await screen.findByTestId("graph-node-proj-1");
    fireEvent.contextMenu(node, { clientX: 160, clientY: 160 });
    const menu = await screen.findByRole("menu", { name: "Internship paperwork" });
    await user.click(within(menu).getByRole("menuitem", { name: /Copy Card/i }));

    await user.keyboard("{Control>}v{/Control}");
    await waitFor(() => {
      expect(mocked.entityCreate).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Internship paperwork (copy)" }),
      );
    });

    await user.click(screen.getByRole("button", { name: "Canvas Tools" }));
    const dock = await screen.findByRole("toolbar", { name: "Freeform canvas tools" });
    expect(within(dock).getByRole("button", { name: "+ Sticky" })).toBeInTheDocument();
    expect(within(dock).getByRole("button", { name: "+ Rect" })).toBeInTheDocument();
    expect(within(dock).getByRole("button", { name: "+ Ellipse" })).toBeInTheDocument();
    expect(within(dock).getByRole("button", { name: "+ Diamond" })).toBeInTheDocument();
    expect(within(dock).getByRole("button", { name: "+ Frame" })).toBeInTheDocument();
    expect(within(dock).getByRole("button", { name: "+ Image" })).toBeInTheDocument();
  });

  it("deletes visual cards immediately without confirmation on freeform boards", async () => {
    const user = userEvent.setup();
    const freeformWs: tauriApi.Workspace = {
      id: "ws-freeform",
      name: "Freeform Board",
      mode: "manual",
      root_entity_id: null,
      query_json: { freeform: true },
      viewport_json: { x: 0, y: 0, zoom: 1 },
    };
    const stickyEntity: tauriApi.Entity = {
      id: "sticky-1",
      type: "note",
      title: "Temp sticky",
      description: "",
      status: "active",
      priority: null,
      properties_json: { canvas_kind: "sticky", canvas_color: "#F5C451" },
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      archived_at: null,
      revision: 2,
    };

    mocked.workspaceList.mockResolvedValue([freeformWs]);
    mocked.workspaceGet.mockResolvedValue({
      workspace: freeformWs,
      positions: [
        {
          workspace_id: freeformWs.id,
          entity_id: stickyEntity.id,
          x: 120,
          y: 120,
          width: 250,
          height: 170,
          pinned: false,
        },
      ],
    });
    mocked.graphQuery.mockResolvedValue({
      nodes: [{ entity: stickyEntity, open_task_count: 0, availability: null }],
      edges: [],
      truncated: false,
    });
    mocked.entityDeletePermanently.mockResolvedValue(undefined);
    useUiStore.setState({ activeWorkspaceId: freeformWs.id, selectedEntityId: stickyEntity.id });

    render(<App />);
    const stickyNode = await screen.findByTestId("graph-node-sticky-1");
    expect(stickyNode).toBeInTheDocument();

    // Press Delete -> instant delete, no confirmation bar
    await user.keyboard("{Delete}");
    await waitFor(() => {
      expect(mocked.entityDeletePermanently).toHaveBeenCalledWith("sticky-1", 2);
    });
    expect(screen.queryByRole("region", { name: "Selected nodes actions" })).not.toBeInTheDocument();

    // Right-click Delete Permanently -> 1 click, no confirmLabel step
    mocked.entityDeletePermanently.mockClear();
    fireEvent.contextMenu(stickyNode, { clientX: 160, clientY: 160 });
    const menu = await screen.findByRole("menu", { name: "Temp sticky" });
    await user.click(within(menu).getByRole("menuitem", { name: "Delete Permanently" }));
    await waitFor(() => {
      expect(mocked.entityDeletePermanently).toHaveBeenCalledWith("sticky-1", 2);
    });
  });

  it("filters Human vs AI cards and renders AI badge on agent-created nodes", async () => {
    const user = userEvent.setup();
    const aiProj: tauriApi.Entity = {
      ...sampleProject,
      id: "ai-proj-1",
      title: "AI Tracking Board",
      properties_json: { created_by_type: "agent" },
    };
    mocked.graphQuery.mockResolvedValue({
      nodes: [
        { entity: sampleProject, open_task_count: 0, availability: null, created_by_type: "user" },
        { entity: aiProj, open_task_count: 0, availability: null, created_by_type: "agent" },
      ],
      edges: [],
      truncated: false,
    });

    render(<App />);
    const humanNode = await screen.findByTestId("graph-node-proj-1");
    const aiNode = await screen.findByTestId("graph-node-ai-proj-1");
    expect(within(aiNode).getByText("AI")).toBeInTheDocument();
    expect(humanNode).toBeInTheDocument();

    const authorSelect = screen.getByLabelText("Author filter");
    await user.selectOptions(authorSelect, "human");
    expect(screen.getByTestId("graph-node-proj-1")).toBeInTheDocument();
    expect(screen.queryByTestId("graph-node-ai-proj-1")).not.toBeInTheDocument();

    await user.selectOptions(authorSelect, "ai");
    expect(screen.queryByTestId("graph-node-proj-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("graph-node-ai-proj-1")).toBeInTheDocument();

    await user.selectOptions(authorSelect, "all");
    expect(screen.getByTestId("graph-node-proj-1")).toBeInTheDocument();
    expect(screen.getByTestId("graph-node-ai-proj-1")).toBeInTheDocument();
  });
});
