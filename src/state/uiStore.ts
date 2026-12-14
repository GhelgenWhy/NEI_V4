import { create } from "zustand";
import type { VaultInfo, ViewportJson } from "../api/tauri";
import { useAppearanceStore } from "./appearanceStore";

export interface GraphNavEntry {
  workspaceId: string;
  focusRootId: string | null;
  label: string;
  viewport: ViewportJson;
}

export type NavSection =
  | "today"
  | "graph"
  | "projects"
  | "inbox"
  | "timeline"
  | "knowledge"
  | "skills"
  | "archive"
  | "appearance";

export type ThemeMode = "dark" | "light";

export interface NavItemDef {
  id: NavSection;
  label: string;
  description: string;
}

export const NAV_ITEMS: NavItemDef[] = [
  {
    id: "today",
    label: "Tasks",
    description: "Actionable tasks by readiness, focus, deadlines, waiting, and blockers.",
  },
  {
    id: "graph",
    label: "Graph",
    description: "Infinite canvas for areas, projects, tasks, knowledge, and relations.",
  },
  {
    id: "projects",
    label: "Projects",
    description: "Active projects, task counters, and deterministic next actions.",
  },
  {
    id: "inbox",
    label: "Inbox",
    description: "Unclassified captures waiting for triage or linking.",
  },
  {
    id: "timeline",
    label: "Timeline",
    description: "Chronological view of events, deadlines, and historical logs.",
  },
  {
    id: "knowledge",
    label: "Knowledge",
    description: "Notes, concepts, resources, and linked Markdown documents.",
  },
  {
    id: "skills",
    label: "Skills",
    description: "Competencies with evidence links and assessment dates.",
  },
  {
    id: "archive",
    label: "Archive",
    description: "Archived entities preserved safely outside active views.",
  },
  {
    id: "appearance",
    label: "Appearance",
    description: "Theme presets, color tokens, node styling, edge routing, and JSON import/export.",
  },
];

const PREFS_KEY = "nei_v4_ui_prefs";

interface StoredPrefs {
  theme?: ThemeMode;
  leftOpen?: boolean;
  leftWidth?: number;
  rightOpen?: boolean;
  rightWidth?: number;
  activeWorkspaceId?: string;
}

function readStoredPrefs(): StoredPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as StoredPrefs;
  } catch {
    return {};
  }
}

function writeStoredPrefs(prefs: StoredPrefs) {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures in restricted environments.
  }
}

export function clampLeftWidth(width: number): number {
  return Math.max(180, Math.min(320, Math.round(width)));
}

export function clampRightWidth(width: number): number {
  return Math.max(260, Math.min(440, Math.round(width)));
}

interface UiState {
  activeSection: NavSection;
  theme: ThemeMode;
  leftOpen: boolean;
  leftWidth: number;
  rightOpen: boolean;
  rightWidth: number;
  commandPaletteOpen: boolean;
  quickCaptureOpen: boolean;
  proposalsModalOpen: boolean;
  pendingProposalsCount: number;
  vaultModalOpen: boolean;
  vaultInfo: VaultInfo | null;
  vaultError: string | null;
  selectedEntityId: string | null;
  activeWorkspaceId: string;
  focusRootId: string | null;
  focusLabel: string | null;
  graphNavStack: GraphNavEntry[];
  pendingRestoreViewport: ViewportJson | null;
  dataVersion: number;
  toastMessage: string | null;
  setActiveSection: (section: NavSection) => void;
  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;
  toggleLeft: () => void;
  toggleRight: () => void;
  setRightOpen: (open: boolean) => void;
  setLeftWidth: (width: number) => void;
  setRightWidth: (width: number) => void;
  setToastMessage: (msg: string | null) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setQuickCaptureOpen: (open: boolean) => void;
  setProposalsModalOpen: (open: boolean) => void;
  setPendingProposalsCount: (count: number) => void;
  setVaultModalOpen: (open: boolean) => void;
  setVaultInfo: (info: VaultInfo | null) => void;
  setVaultError: (error: string | null) => void;
  setSelectedEntityId: (id: string | null) => void;
  setActiveWorkspaceId: (id: string) => void;
  pushFocusGraph: (
    rootId: string,
    label: string,
    currentViewport: ViewportJson,
  ) => void;
  popGraphNav: () => void;
  jumpToGraphNavIndex: (index: number) => void;
  exitFocusGraph: () => void;
  clearPendingRestoreViewport: () => void;
  bumpDataVersion: () => void;
}

const initialPrefs = typeof window !== "undefined" ? readStoredPrefs() : {};

export const useUiStore = create<UiState>((set, get) => ({
  activeSection: "today",
  theme: initialPrefs.theme === "light" ? "light" : "dark",
  leftOpen: initialPrefs.leftOpen ?? true,
  leftWidth: clampLeftWidth(initialPrefs.leftWidth ?? 220),
  rightOpen: initialPrefs.rightOpen ?? true,
  rightWidth: clampRightWidth(initialPrefs.rightWidth ?? 320),
  commandPaletteOpen: false,
  quickCaptureOpen: false,
  proposalsModalOpen: false,
  pendingProposalsCount: 0,
  vaultModalOpen: false,
  vaultInfo: null,
  vaultError: null,
  selectedEntityId: null,
  activeWorkspaceId: initialPrefs.activeWorkspaceId || "default-global",
  focusRootId: null,
  focusLabel: null,
  graphNavStack: [],
  pendingRestoreViewport: null,
  dataVersion: 0,
  toastMessage: null,

  setActiveSection: (activeSection) => set({ activeSection }),

  toggleTheme: () => {
    const next: ThemeMode = get().theme === "dark" ? "light" : "dark";
    set({ theme: next });
    useAppearanceStore.getState().syncColorScheme(next);
    const s = get();
    writeStoredPrefs({
      theme: next,
      leftOpen: s.leftOpen,
      leftWidth: s.leftWidth,
      rightOpen: s.rightOpen,
      rightWidth: s.rightWidth,
      activeWorkspaceId: s.activeWorkspaceId,
    });
  },

  setTheme: (theme) => {
    set({ theme });
    useAppearanceStore.getState().syncColorScheme(theme);
    const s = get();
    writeStoredPrefs({
      theme,
      leftOpen: s.leftOpen,
      leftWidth: s.leftWidth,
      rightOpen: s.rightOpen,
      rightWidth: s.rightWidth,
      activeWorkspaceId: s.activeWorkspaceId,
    });
  },

  toggleLeft: () => {
    const leftOpen = !get().leftOpen;
    set({ leftOpen });
    const s = get();
    writeStoredPrefs({
      theme: s.theme,
      leftOpen,
      leftWidth: s.leftWidth,
      rightOpen: s.rightOpen,
      rightWidth: s.rightWidth,
      activeWorkspaceId: s.activeWorkspaceId,
    });
  },

  toggleRight: () => {
    const rightOpen = !get().rightOpen;
    set({ rightOpen });
    const s = get();
    writeStoredPrefs({
      theme: s.theme,
      leftOpen: s.leftOpen,
      leftWidth: s.leftWidth,
      rightOpen,
      rightWidth: s.rightWidth,
      activeWorkspaceId: s.activeWorkspaceId,
    });
  },

  setRightOpen: (rightOpen) => {
    set({ rightOpen });
    const s = get();
    writeStoredPrefs({
      theme: s.theme,
      leftOpen: s.leftOpen,
      leftWidth: s.leftWidth,
      rightOpen,
      rightWidth: s.rightWidth,
      activeWorkspaceId: s.activeWorkspaceId,
    });
  },

  setToastMessage: (toastMessage) => set({ toastMessage }),

  setLeftWidth: (width) => {
    const leftWidth = clampLeftWidth(width);
    set({ leftWidth });
    const s = get();
    writeStoredPrefs({
      theme: s.theme,
      leftOpen: s.leftOpen,
      leftWidth,
      rightOpen: s.rightOpen,
      rightWidth: s.rightWidth,
      activeWorkspaceId: s.activeWorkspaceId,
    });
  },

  setRightWidth: (width) => {
    const rightWidth = clampRightWidth(width);
    set({ rightWidth });
    const s = get();
    writeStoredPrefs({
      theme: s.theme,
      leftOpen: s.leftOpen,
      leftWidth: s.leftWidth,
      rightOpen: s.rightOpen,
      rightWidth,
      activeWorkspaceId: s.activeWorkspaceId,
    });
  },

  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setQuickCaptureOpen: (quickCaptureOpen) => set({ quickCaptureOpen }),
  setProposalsModalOpen: (proposalsModalOpen) => set({ proposalsModalOpen }),
  setPendingProposalsCount: (pendingProposalsCount) => set({ pendingProposalsCount }),
  setVaultModalOpen: (vaultModalOpen) => set({ vaultModalOpen }),
  setVaultInfo: (vaultInfo) => set({ vaultInfo }),
  setVaultError: (vaultError) => set({ vaultError }),
  setSelectedEntityId: (selectedEntityId) => set({ selectedEntityId }),
  setActiveWorkspaceId: (activeWorkspaceId) => {
    set({
      activeWorkspaceId,
      focusRootId: null,
      focusLabel: null,
      graphNavStack: [],
    });
    const s = get();
    writeStoredPrefs({
      theme: s.theme,
      leftOpen: s.leftOpen,
      leftWidth: s.leftWidth,
      rightOpen: s.rightOpen,
      rightWidth: s.rightWidth,
      activeWorkspaceId,
    });
  },
  pushFocusGraph: (rootId, label, currentViewport) => {
    const s = get();
    if (s.focusRootId === rootId) {
      if (s.activeSection !== "graph") {
        set({ activeSection: "graph" });
      }
      return;
    }
    const existingIdx = s.graphNavStack.findIndex((entry) => entry.focusRootId === rootId);
    if (existingIdx >= 0) {
      set({
        graphNavStack: s.graphNavStack.slice(0, existingIdx),
        focusRootId: rootId,
        focusLabel: label,
        activeSection: "graph",
      });
      return;
    }
    set({
      graphNavStack: [
        ...s.graphNavStack,
        {
          workspaceId: s.activeWorkspaceId,
          focusRootId: s.focusRootId,
          label: s.focusLabel ?? "Board",
          viewport: currentViewport,
        },
      ],
      focusRootId: rootId,
      focusLabel: label,
      activeSection: "graph",
    });
  },
  popGraphNav: () => {
    const s = get();
    if (s.graphNavStack.length === 0) {
      set({ focusRootId: null, focusLabel: null });
      return;
    }
    const prev = s.graphNavStack[s.graphNavStack.length - 1];
    set({
      graphNavStack: s.graphNavStack.slice(0, -1),
      activeWorkspaceId: prev.workspaceId,
      focusRootId: prev.focusRootId,
      focusLabel: prev.focusRootId ? prev.label : null,
      pendingRestoreViewport: prev.viewport,
    });
  },
  jumpToGraphNavIndex: (index) => {
    const s = get();
    if (index < 0 || index >= s.graphNavStack.length) {
      return;
    }
    const target = s.graphNavStack[index];
    set({
      graphNavStack: s.graphNavStack.slice(0, index),
      activeWorkspaceId: target.workspaceId,
      focusRootId: target.focusRootId,
      focusLabel: target.focusRootId ? target.label : null,
      pendingRestoreViewport: target.viewport,
    });
  },
  exitFocusGraph: () => {
    const s = get();
    const base = s.graphNavStack[0];
    set({
      graphNavStack: [],
      activeWorkspaceId: base ? base.workspaceId : s.activeWorkspaceId,
      focusRootId: null,
      focusLabel: null,
      pendingRestoreViewport: base ? base.viewport : null,
    });
  },
  clearPendingRestoreViewport: () => set({ pendingRestoreViewport: null }),
  bumpDataVersion: () => set((s) => ({ dataVersion: s.dataVersion + 1 })),
}));
