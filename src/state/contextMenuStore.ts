import type React from "react";
import { create } from "zustand";

export interface ContextMenuItem {
  id: string;
  label?: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  confirmLabel?: string;
  onSelect?: () => void | Promise<void>;
}

interface ContextMenuState {
  open: boolean;
  x: number;
  y: number;
  title?: string;
  items: ContextMenuItem[];
  openAt: (x: number, y: number, items: ContextMenuItem[], title?: string) => void;
  close: () => void;
}

export const useContextMenuStore = create<ContextMenuState>((set) => ({
  open: false,
  x: 0,
  y: 0,
  title: undefined,
  items: [],
  openAt: (x, y, items, title) =>
    set({
      open: true,
      x,
      y,
      items,
      title,
    }),
  close: () =>
    set({
      open: false,
      items: [],
      title: undefined,
    }),
}));

export function openContextMenu(
  e: Pick<React.MouseEvent | MouseEvent, "preventDefault" | "stopPropagation" | "clientX" | "clientY">,
  items: ContextMenuItem[],
  title?: string,
) {
  if (items.length === 0) return;
  e.preventDefault();
  e.stopPropagation();
  useContextMenuStore.getState().openAt(e.clientX, e.clientY, items, title);
}
