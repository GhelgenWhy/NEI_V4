import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    todaySummary: vi.fn(),
    projectsOverview: vi.fn(),
    entityList: vi.fn(),
    entityCreate: vi.fn(),
    entityUpdate: vi.fn(),
    entityArchive: vi.fn(),
    entityUnarchive: vi.fn(),
    entityDeactivate: vi.fn(),
    entityActivate: vi.fn(),
    entityTrash: vi.fn(),
    entityRestore: vi.fn(),
    entityDeletePermanently: vi.fn(),
    taskTransition: vi.fn(),
    settingSet: vi.fn(),
    relationCreate: vi.fn(),
  };
});

const mocked = vi.mocked(tauriApi);

const readyTask: tauriApi.AvailableTaskItem = {
  entity: {
    id: "t-ready",
    type: "task",
    title: "Address feedback",
    description: "",
    status: "todo",
    priority: 1,
    properties_json: {},
    created_at: "2026-12-12T00:00:00Z",
    updated_at: "2026-12-12T00:00:00Z",
    archived_at: null,
    revision: 1,
  },
  task_details: {
    entity_id: "t-ready",
    due_date: null,
    due_at: null,
    scheduled_at: null,
    estimate_min: null,
    waiting_reason: null,
    waiting_until: null,
    completed_at: null,
  },
  availability: {
    state: "ready",
    reasons: [],
    waiting_overdue: false,
  },
};

const waitingTask: tauriApi.AvailableTaskItem = {
  entity: {
    id: "t-wait",
    type: "task",
    title: "Wait for signature",
    description: "",
    status: "waiting",
    priority: 2,
    properties_json: {},
    created_at: "2026-12-12T00:01:00Z",
    updated_at: "2026-12-12T00:01:00Z",
    archived_at: null,
    revision: 1,
  },
  task_details: {
    entity_id: "t-wait",
    due_date: null,
    due_at: null,
    scheduled_at: null,
    estimate_min: null,
    waiting_reason: "Dean office review",
    waiting_until: "2026-12-10T00:00:00Z",
    completed_at: null,
  },
  availability: {
    state: "waiting",
    reasons: ["Waiting: Dean office review"],
    waiting_overdue: true,
  },
};

const blockedTask: tauriApi.AvailableTaskItem = {
  entity: {
    id: "t-blocked",
    type: "task",
    title: "Submit documents",
    description: "",
    status: "todo",
    priority: 2,
    properties_json: {},
    created_at: "2026-12-12T00:02:00Z",
    updated_at: "2026-12-12T00:02:00Z",
    archived_at: null,
    revision: 1,
  },
  task_details: {
    entity_id: "t-blocked",
    due_date: null,
    due_at: null,
    scheduled_at: null,
    estimate_min: null,
    waiting_reason: null,
    waiting_until: null,
    completed_at: null,
  },
  availability: {
    state: "blocked",
    reasons: ["Waiting on prerequisite 'Address feedback' (todo)"],
    waiting_overdue: false,
  },
};

describe("Stage 3 Execution Views", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

    mocked.getVaultStatus.mockResolvedValue({
      path: "D:\\TestVault",
      db_path: "D:\\TestVault\\nei.db",
      schema_version: 1,
      db_revision: 5,
    });
    mocked.todaySummary.mockResolvedValue({
      focus_tasks: [],
      ready_tasks: [readyTask],
      overdue_tasks: [],
      upcoming_deadlines: [],
      waiting_tasks: [waitingTask],
      blocked_tasks: [blockedTask],
      scheduled_tasks: [],
      done_recent: [],
      inbox_items: [],
    });
    mocked.taskTransition.mockResolvedValue({
      entity: { ...readyTask.entity, status: "done", revision: 2, task_details: readyTask.task_details },
      availability: { state: "done", reasons: [], waiting_overdue: false },
      warnings: [],
    });
    mocked.projectsOverview.mockResolvedValue([
      {
        project: {
          id: "proj-1",
          type: "project",
          title: "Internship paperwork",
          description: "",
          status: "active",
          priority: 1,
          properties_json: {},
          created_at: "2026-12-12T00:00:00Z",
          updated_at: "2026-12-12T00:00:00Z",
          archived_at: null,
          revision: 1,
        },
        next_action: {
          project_id: "proj-1",
          task: { ...readyTask.entity, task_details: readyTask.task_details },
          reason: "Selected from ready tasks by priority P1",
          task_counts: { total: 3, done: 1, ready: 1, blocked: 1, waiting: 0 },
        },
      },
    ]);
    mocked.entityList.mockResolvedValue([
      {
        id: "arch-1",
        type: "note",
        title: "Old archived note",
        description: "",
        status: "active",
        priority: null,
        properties_json: {},
        created_at: "2026-12-12T00:00:00Z",
        updated_at: "2026-12-12T00:00:00Z",
        archived_at: "2026-12-12T01:00:00Z",
        revision: 2,
      },
    ]);
    mocked.entityUnarchive.mockResolvedValue({
      id: "arch-1",
      type: "note",
      title: "Old archived note",
      description: "",
      status: "active",
      priority: null,
      properties_json: {},
      created_at: "2026-12-12T00:00:00Z",
      updated_at: "2026-12-12T02:00:00Z",
      archived_at: null,
      revision: 3,
      task_details: null,
    });
    mocked.entityUpdate.mockResolvedValue({
      ...readyTask.entity,
      id: "proj-1",
      type: "project",
      title: "Internship paperwork",
      status: "completed",
      revision: 2,
      task_details: null,
    });
    mocked.entityArchive.mockResolvedValue({
      ...readyTask.entity,
      archived_at: "2026-12-12T02:00:00Z",
      revision: 2,
      task_details: null,
    });
    mocked.entityDeactivate.mockResolvedValue({
      ...readyTask.entity,
      properties_json: { deactivated: true },
      revision: 2,
      task_details: null,
    });
    mocked.entityActivate.mockResolvedValue({
      ...readyTask.entity,
      properties_json: {},
      revision: 2,
      task_details: null,
    });
    mocked.entityTrash.mockResolvedValue({
      ...readyTask.entity,
      archived_at: "2026-12-12T02:00:00Z",
      properties_json: { trashed_at: "2026-12-12T02:00:00Z" },
      revision: 2,
      task_details: null,
    });
    mocked.entityRestore.mockResolvedValue({
      ...readyTask.entity,
      archived_at: null,
      properties_json: {},
      revision: 3,
      task_details: null,
    });
    mocked.entityDeletePermanently.mockResolvedValue(undefined);
    mocked.entityCreate.mockResolvedValue({
      id: "new-1",
      type: "task",
      title: "Captured task",
      description: "",
      status: "inbox",
      priority: null,
      properties_json: {},
      created_at: "2026-12-12T03:00:00Z",
      updated_at: "2026-12-12T03:00:00Z",
      archived_at: null,
      revision: 1,
      task_details: null,
    });
  });

  it("separates ready, waiting, and blocked tasks in Today and completes ready task", async () => {
    const user = userEvent.setup();
    render(<App />);

    const readyRegion = await screen.findByRole("region", { name: "Ready Tasks" });
    expect(readyRegion).toHaveTextContent("Address feedback");
    expect(readyRegion).not.toHaveTextContent("Wait for signature");

    const waitingRegion = screen.getByRole("region", { name: "Waiting Tasks" });
    expect(waitingRegion).toHaveTextContent("Wait for signature");
    expect(waitingRegion).toHaveTextContent("review overdue");

    const blockedRegion = screen.getByRole("region", { name: "Blocked Tasks" });
    expect(blockedRegion).toHaveTextContent("Submit documents");
    expect(blockedRegion).toHaveTextContent("Waiting on prerequisite");

    await user.click(within(readyRegion).getByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(mocked.taskTransition).toHaveBeenCalledWith("t-ready", "done", 1);
    });
  });

  it("renders Projects overview, Archive restore, and Quick Capture on Ctrl+N", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /Projects/i }));
    expect(await screen.findByText("Internship paperwork")).toBeInTheDocument();
    expect(screen.getByText(/1\/3 done/)).toBeInTheDocument();

    const sidebarNav = screen.getByRole("complementary", { name: "Primary navigation" });
    await user.click(within(sidebarNav).getByRole("button", { name: /Archive/i }));
    expect(await screen.findByText(/Old archived note/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => {
      expect(mocked.entityUnarchive).toHaveBeenCalledWith("arch-1", 2);
    });

    await user.keyboard("{Control>}n{/Control}");
    expect(await screen.findByRole("dialog", { name: "Quick capture" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Title"), "Captured task");
    await user.click(screen.getByRole("button", { name: "Capture" }));
    await waitFor(() => {
      expect(mocked.entityCreate).toHaveBeenCalledWith(
        expect.objectContaining({ type: "task", title: "Captured task" }),
      );
    });
  });

  it("opens Focus Graph when clicking project title, filters Inactive projects, and manages Trash bin tabs", async () => {
    const user = userEvent.setup();
    const trashedNote: tauriApi.Entity = {
      id: "trash-1",
      type: "note",
      title: "Deleted scratchpad",
      description: "",
      status: "active",
      priority: null,
      properties_json: { trashed_at: "2026-12-12T03:00:00Z" },
      created_at: "2026-12-12T00:00:00Z",
      updated_at: "2026-12-12T03:00:00Z",
      archived_at: "2026-12-12T03:00:00Z",
      revision: 2,
    };
    const deactivatedProj: tauriApi.ProjectOverview = {
      project: {
        id: "proj-inactive",
        type: "project",
        title: "Paused Research",
        description: "",
        status: "active",
        priority: 3,
        properties_json: { deactivated: true },
        created_at: "2026-12-12T00:00:00Z",
        updated_at: "2026-12-12T00:00:00Z",
        archived_at: null,
        revision: 1,
      },
      next_action: {
        project_id: "proj-inactive",
        task: null,
        reason: "No ready tasks",
        task_counts: { total: 0, done: 0, ready: 0, blocked: 0, waiting: 0 },
      },
    };
    mocked.projectsOverview.mockResolvedValue([
      {
        project: {
          id: "proj-1",
          type: "project",
          title: "Internship paperwork",
          description: "",
          status: "active",
          priority: 1,
          properties_json: {},
          created_at: "2026-12-12T00:00:00Z",
          updated_at: "2026-12-12T00:00:00Z",
          archived_at: null,
          revision: 1,
        },
        next_action: {
          project_id: "proj-1",
          task: { ...readyTask.entity, task_details: readyTask.task_details },
          reason: "Selected from ready tasks by priority P1",
          task_counts: { total: 3, done: 1, ready: 1, blocked: 1, waiting: 0 },
        },
      },
      deactivatedProj,
    ]);
    mocked.entityList.mockImplementation(async (filter) => {
      if (filter?.include_archived) return [trashedNote];
      return [deactivatedProj.project];
    });

    render(<App />);

    await user.click(screen.getByRole("button", { name: /Projects/i }));
    expect(await screen.findByRole("button", { name: "Internship paperwork" })).toBeInTheDocument();
    expect(screen.queryByText("Paused Research")).not.toBeInTheDocument();

    // Inactive tab shows deactivated project
    await user.click(screen.getByRole("tab", { name: /Inactive \/ On Hold/i }));
    expect(await screen.findByText("Paused Research")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /^Active \(/i }));

    // Clicking title directly opens Focus Graph
    await user.click(await screen.findByRole("button", { name: "Internship paperwork" }));
    await waitFor(() => {
      expect(useUiStore.getState().activeSection).toBe("graph");
      expect(useUiStore.getState().focusRootId).toBe("proj-1");
    });

    // Archive -> Trash tab -> Delete permanently confirmation
    const sidebarNav = screen.getByRole("complementary", { name: "Primary navigation" });
    await user.click(within(sidebarNav).getByRole("button", { name: /Archive/i }));
    await user.click(await screen.findByRole("tab", { name: /Trash/i }));
    expect(await screen.findByText(/Deleted scratchpad/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete permanently" }));
    await user.click(screen.getByRole("button", { name: "Confirm Delete" }));
    await waitFor(() => {
      expect(mocked.entityDeletePermanently).toHaveBeenCalledWith("trash-1", 2);
    });
  });

  it("persists filter tabs in Today, Projects, and Archive across navigation and remounts", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App />);

    // Select Waiting tab in Today
    await user.click(await screen.findByRole("tab", { name: /Waiting \(/i }));
    expect(useViewFiltersStore.getState().filters.todayFilter).toBe("waiting");

    // Select Completed tab in Projects
    await user.click(screen.getByRole("button", { name: /Projects/i }));
    await user.click(await screen.findByRole("tab", { name: /Completed \(/i }));
    expect(useViewFiltersStore.getState().filters.projectsFilterTab).toBe("completed");

    // Select Trash tab in Archive
    const sidebarNav = screen.getByRole("complementary", { name: "Primary navigation" });
    await user.click(within(sidebarNav).getByRole("button", { name: /Archive/i }));
    await user.click(await screen.findByRole("tab", { name: /Trash \(/i }));
    expect(useViewFiltersStore.getState().filters.archiveTab).toBe("trash");

    // Unmount and remount App: persisted tabs must still be selected
    unmount();
    render(<App />);
    const trashTabAfter = await screen.findByRole("tab", { name: /Trash \(/i });
    expect(trashTabAfter).toHaveAttribute("aria-selected", "true");

    await user.click(screen.getByRole("button", { name: /Projects/i }));
    const completedTabAfter = await screen.findByRole("tab", { name: /Completed \(/i });
    expect(completedTabAfter).toHaveAttribute("aria-selected", "true");

    await user.click(screen.getByRole("button", { name: /Tasks/i }));
    const waitingTabAfter = await screen.findByRole("tab", { name: /Waiting \(/i });
    expect(waitingTabAfter).toHaveAttribute("aria-selected", "true");
  });

  it("closes active project and records a Closed project milestone event", async () => {
    const user = userEvent.setup();
    mocked.entityCreate.mockResolvedValue({
      id: "ev-close-1",
      type: "event",
      title: "Closed project: Internship paperwork",
      description: "Project completed",
      status: "completed",
      priority: null,
      properties_json: { event_kind: "project_closed" },
      created_at: "2026-12-14T00:00:00Z",
      updated_at: "2026-12-14T00:00:00Z",
      archived_at: null,
      revision: 1,
      task_details: null,
    });

    render(<App />);
    await user.click(screen.getByRole("button", { name: /Projects/i }));
    await user.click(await screen.findByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(mocked.entityUpdate).toHaveBeenCalledWith("proj-1", { status: "completed" }, 1);
      expect(mocked.entityCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "event",
          title: "Closed project: Internship paperwork",
          status: "completed",
        }),
      );
      expect(mocked.relationCreate).toHaveBeenCalledWith({
        source_id: "proj-1",
        target_id: "ev-close-1",
        type: "recorded_in",
      });
    });
  });

  it("opens right-click context menu on tasks and projects to run lifecycle actions", async () => {
    const user = userEvent.setup();
    render(<App />);

    const taskRow = await screen.findByTestId("today-task-t-ready");
    fireEvent.contextMenu(taskRow, { clientX: 200, clientY: 200 });

    const taskMenu = await screen.findByRole("menu", { name: "Address feedback" });
    await user.click(within(taskMenu).getByRole("menuitem", { name: "Mark Done" }));
    await waitFor(() => {
      expect(mocked.taskTransition).toHaveBeenCalledWith("t-ready", "done", 1);
    });
  });
});
