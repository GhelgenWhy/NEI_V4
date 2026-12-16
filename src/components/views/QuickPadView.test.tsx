import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QuickPadView } from "./QuickPadView";
import { ContextMenu } from "../ContextMenu";
import { useUiStore } from "../../state/uiStore";
import * as tauriApi from "../../api/tauri";

vi.mock("../../api/tauri", async () => {
  const actual = await vi.importActual<typeof import("../../api/tauri")>("../../api/tauri");
  return {
    ...actual,
    entityList: vi.fn(),
    entityCreate: vi.fn(),
    entityUpdate: vi.fn(),
    entityTrash: vi.fn(),
    entityDeletePermanently: vi.fn(),
    documentGet: vi.fn(),
    documentSave: vi.fn(),
  };
});

const mocked = vi.mocked(tauriApi);

const sampleQuickPad: tauriApi.Entity = {
  id: "qp-1",
  type: "note",
  title: "Daily Scratchpad",
  description: "",
  status: "active",
  priority: null,
  properties_json: {
    quick_pad: true,
    folder: "Quick",
    checkbox_stats: { done: 0, total: 1 },
  },
  created_at: "2026-12-15T00:00:00Z",
  updated_at: "2026-12-15T00:00:00Z",
  archived_at: null,
  revision: 1,
};

const sampleQuickPadDetails: tauriApi.EntityWithDetails = {
  ...sampleQuickPad,
  task_details: null,
};

describe("QuickPadView live Markdown scratchpad", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUiStore.setState({ dataVersion: 0, toastMessage: null });

    mocked.entityList.mockResolvedValue([sampleQuickPad]);
    mocked.documentGet.mockResolvedValue({
      entity_id: "qp-1",
      markdown: "# Today\n- [ ] Buy milk\n- [x] Water plants",
      revision: 1,
    });
    mocked.documentSave.mockImplementation(async (entityId, markdown, rev) => ({
      entity_id: entityId,
      markdown,
      revision: rev + 1,
    }));
    mocked.entityUpdate.mockImplementation(async (id, patch, rev) => ({
      ...sampleQuickPadDetails,
      id,
      title: patch.title ?? sampleQuickPad.title,
      properties_json: patch.properties_json ?? sampleQuickPad.properties_json,
      revision: rev + 1,
    }));
    mocked.entityTrash.mockResolvedValue(sampleQuickPadDetails);
  });

  it("renders live Markdown checkboxes and toggles them directly in the editor", async () => {
    render(<QuickPadView />);

    const titleInput = await screen.findByLabelText("Quick note title");
    await waitFor(() => {
      expect(titleInput).toHaveValue("Daily Scratchpad");
    });

    // Live checkboxes render inside CodeMirror without switching modes
    const checkboxes = await screen.findAllByRole("checkbox");
    expect(checkboxes.length).toBe(2);
    expect(checkboxes[0]).not.toBeChecked();
    expect(checkboxes[1]).toBeChecked();

    // Clicking the first checkbox toggles `- [ ]` to `- [x]` and saves on Ctrl+S
    fireEvent.click(checkboxes[0]);
    await waitFor(() => {
      expect(screen.getAllByRole("checkbox")[0]).toBeChecked();
    });

    fireEvent.blur(titleInput);
    await waitFor(() => {
      expect(mocked.documentSave).toHaveBeenCalledWith(
        "qp-1",
        expect.stringContaining("- [x] Buy milk"),
        1,
      );
    });
  });

  it("creates new quick pads and moves active quick pad to Trash", async () => {
    const user = userEvent.setup();
    const createdPad: tauriApi.EntityWithDetails = {
      ...sampleQuickPadDetails,
      id: "qp-2",
      title: "Quick 2",
    };
    mocked.entityCreate.mockResolvedValue(createdPad);
    mocked.documentGet.mockImplementation(async (id) => ({
      entity_id: id,
      markdown: id === "qp-2" ? "- [ ] New item" : "# Today\n- [ ] Buy milk",
      revision: 1,
    }));

    render(<QuickPadView />);
    await screen.findByLabelText("Quick note title");

    await user.click(screen.getByRole("button", { name: /^New$/i }));
    await waitFor(() => {
      expect(mocked.entityCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "note",
          properties_json: expect.objectContaining({ quick_pad: true }),
        }),
      );
    });

    await user.click(screen.getByRole("button", { name: /Trash/i }));
    await waitFor(() => {
      expect(mocked.entityTrash).toHaveBeenCalled();
    });
  });

  it("opens context menu on right-clicking a quick note item and moves it to Trash", async () => {
    const user = userEvent.setup();
    render(
      <>
        <QuickPadView />
        <ContextMenu />
      </>,
    );

    const padBtn = await screen.findByRole("button", { name: /Daily Scratchpad/i });
    fireEvent.contextMenu(padBtn, { clientX: 90, clientY: 140 });

    const menu = await screen.findByRole("menu", { name: "Daily Scratchpad" });
    await user.click(menu.querySelector('[role="menuitem"]:nth-last-child(2)') as HTMLElement);
    await waitFor(() => {
      expect(mocked.entityTrash).toHaveBeenCalledWith("qp-1", 1);
    });
  });
});
