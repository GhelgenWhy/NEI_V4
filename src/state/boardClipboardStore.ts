import { create } from "zustand";

export interface ClipboardCardItem {
  entityId: string;
  x: number;
  y: number;
  width: number | null;
  height: number | null;
  pinned: boolean;
}

export interface BoardClipboardPayload {
  mode: "copy" | "cut";
  sourceWorkspaceId: string;
  items: ClipboardCardItem[];
}

interface BoardClipboardState {
  clipboard: BoardClipboardPayload | null;
  setClipboard: (payload: BoardClipboardPayload) => void;
  clearClipboard: () => void;
}

export const useBoardClipboardStore = create<BoardClipboardState>((set) => ({
  clipboard: null,
  setClipboard: (payload) => set({ clipboard: payload }),
  clearClipboard: () => set({ clipboard: null }),
}));
