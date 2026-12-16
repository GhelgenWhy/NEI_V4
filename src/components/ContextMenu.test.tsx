import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextMenu } from "./ContextMenu";
import { useContextMenuStore } from "../state/contextMenuStore";

describe("Global ContextMenu", () => {
  beforeEach(() => {
    useContextMenuStore.getState().close();
  });

  it("opens at pointer coordinates, executes normal actions, and requires two-step confirmation for dangerous items", async () => {
    const user = userEvent.setup();
    const editSpy = vi.fn();
    const deleteSpy = vi.fn();

    render(<ContextMenu />);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    act(() => {
      useContextMenuStore.getState().openAt(
        120,
        160,
        [
          { id: "edit", label: "Open & Edit", onSelect: editSpy },
          { id: "sep", separator: true },
          {
            id: "delete",
            label: "Delete Permanently",
            danger: true,
            confirmLabel: "Confirm Permanent Delete?",
            onSelect: deleteSpy,
          },
        ],
        "Note Item",
      );
    });

    const menu = await screen.findByRole("menu", { name: "Note Item" });
    expect(menu).toBeInTheDocument();

    // Dangerous item requires a second click on confirmLabel
    await user.click(screen.getByRole("menuitem", { name: "Delete Permanently" }));
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("menuitem", { name: "Confirm Permanent Delete?" })).toBeInTheDocument();

    await user.click(screen.getByRole("menuitem", { name: "Confirm Permanent Delete?" }));
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    // Opening again and clicking a standard item runs immediately and closes
    act(() => {
      useContextMenuStore.getState().openAt(
        80,
        90,
        [{ id: "edit", label: "Open & Edit", onSelect: editSpy }],
        "Quick Menu",
      );
    });
    await user.click(await screen.findByRole("menuitem", { name: "Open & Edit" }));
    expect(editSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes on Escape and outside click", async () => {
    render(<ContextMenu />);
    act(() => {
      useContextMenuStore.getState().openAt(
        50,
        50,
        [{ id: "item", label: "Inspect", onSelect: vi.fn() }],
        "Test Menu",
      );
    });
    expect(await screen.findByRole("menu", { name: "Test Menu" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    act(() => {
      useContextMenuStore.getState().openAt(
        50,
        50,
        [{ id: "item", label: "Inspect", onSelect: vi.fn() }],
        "Test Menu",
      );
    });
    expect(await screen.findByRole("menu", { name: "Test Menu" })).toBeInTheDocument();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
