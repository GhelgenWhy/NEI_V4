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
  | "quick"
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
    id: "quick",
    label: "Quick",
    description: "Freeform live-rendered Markdown scratchpads and instant checkbox tasks.",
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
  splitOpen?: boolean;
  splitRatio?: number;
  secondarySection?: NavSection;
  secondaryWorkspaceId?: string;
}

const VALID_NAV_SECTIONS: NavSection[] = [
  "today",
  "quick",
  "graph",
  "projects",
  "inbox",
  "timeline",
  "knowledge",
  "skills",
  "archive",
  "appearance",
];

function isValidNavSection(value: unknown): value is NavSection {
  return typeof value === "string" && VALID_NAV_SECTIONS.includes(value as NavSection);
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.max(0.25, Math.min(0.75, Math.round(ratio * 1000) / 1000));
}

function readUrlBootParams(): {
  section?: NavSection;
  workspaceId?: string;
  isBootWindow?: boolean;
} {
  if (typeof window === "undefined") return {};
  try {
    const winBoot = (
      window as Window & {
        __NEI_BOOT__?: { section?: string | null; workspaceId?: string | null };
      }
    ).__NEI_BOOT__;
    if (winBoot && (winBoot.section || winBoot.workspaceId)) {
      return {
        section: isValidNavSection(winBoot.section) ? winBoot.section : undefined,
        workspaceId:
          winBoot.workspaceId && winBoot.workspaceId.trim()
            ? winBoot.workspaceId.trim()
            : undefined,
        isBootWindow: true,
      };
    }
    const params = new URLSearchParams(window.location.search);
    const sec = params.get("section");
    const ws = params.get("workspace");
    return {
      section: isValidNavSection(sec) ? sec : undefined,
      workspaceId: ws && ws.trim() ? ws.trim() : undefined,
      isBootWindow: Boolean(sec || ws),
    };
  } catch {
    return {};
  }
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
  splitOpen: boolean;
  splitRatio: number;
  secondarySection: NavSection;
  secondaryWorkspaceId: string;
  secondaryFocusRootId: string | null;
  secondaryFocusLabel: string | null;
  secondaryGraphNavStack: GraphNavEntry[];
  secondaryPendingRestoreViewport: ViewportJson | null;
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
  toggleSplit: () => void;
  setSplitOpen: (open: boolean) => void;
  setSplitRatio: (ratio: number) => void;
  setSecondarySection: (section: NavSection) => void;
  setSecondaryWorkspaceId: (id: string) => void;
  pushSecondaryFocusGraph: (
    rootId: string,
    label: string,
    currentViewport: ViewportJson,
  ) => void;
  popSecondaryGraphNav: () => void;
  jumpToSecondaryGraphNavIndex: (index: number) => void;
  exitSecondaryFocusGraph: () => void;
  clearSecondaryPendingRestoreViewport: () => void;
  swapSplitPanes: () => void;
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
const urlBoot = readUrlBootParams();

function persistPrefsFromState(s: UiState) {
  writeStoredPrefs({
    theme: s.theme,
    leftOpen: s.leftOpen,
    leftWidth: s.leftWidth,
    rightOpen: s.rightOpen,
    rightWidth: s.rightWidth,
    activeWorkspaceId: s.activeWorkspaceId,
    splitOpen: s.splitOpen,
    splitRatio: s.splitRatio,
    secondarySection: s.secondarySection,
    secondaryWorkspaceId: s.secondaryWorkspaceId,
  });
}

export const useUiStore = create<UiState>((set, get) => ({
  activeSection: urlBoot.section ?? "today",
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
  activeWorkspaceId: urlBoot.workspaceId ?? (initialPrefs.activeWorkspaceId || "default-global"),
  focusRootId: null,
  focusLabel: null,
  graphNavStack: [],
  pendingRestoreViewport: null,
  splitOpen: urlBoot.isBootWindow ? false : (initialPrefs.splitOpen ?? false),
  splitRatio: clampSplitRatio(initialPrefs.splitRatio ?? 0.5),
  secondarySection: isValidNavSection(initialPrefs.secondarySection)
    ? initialPrefs.secondarySection
    : "quick",
  secondaryWorkspaceId: initialPrefs.secondaryWorkspaceId || "default-global",
  secondaryFocusRootId: null,
  secondaryFocusLabel: null,
  secondaryGraphNavStack: [],
  secondaryPendingRestoreViewport: null,
  dataVersion: 0,
  toastMessage: null,

  setActiveSection: (activeSection) => set({ activeSection }),

  toggleTheme: () => {
    const next: ThemeMode = get().theme === "dark" ? "light" : "dark";
    set({ theme: next });
    useAppearanceStore.getState().syncColorScheme(next);
    persistPrefsFromState(get());
  },

  setTheme: (theme) => {
    set({ theme });
    useAppearanceStore.getState().syncColorScheme(theme);
    persistPrefsFromState(get());
  },

  toggleLeft: () => {
    set({ leftOpen: !get().leftOpen });
    persistPrefsFromState(get());
  },

  toggleRight: () => {
    set({ rightOpen: !get().rightOpen });
    persistPrefsFromState(get());
  },

  setRightOpen: (rightOpen) => {
    set({ rightOpen });
    persistPrefsFromState(get());
  },

  setToastMessage: (toastMessage) => set({ toastMessage }),

  setLeftWidth: (width) => {
    set({ leftWidth: clampLeftWidth(width) });
    persistPrefsFromState(get());
  },

  setRightWidth: (width) => {
    set({ rightWidth: clampRightWidth(width) });
    persistPrefsFromState(get());
  },

  toggleSplit: () => {
    set({ splitOpen: !get().splitOpen });
    persistPrefsFromState(get());
  },

  setSplitOpen: (splitOpen) => {
    set({ splitOpen });
    persistPrefsFromState(get());
  },

  setSplitRatio: (ratio) => {
    set({ splitRatio: clampSplitRatio(ratio) });
    persistPrefsFromState(get());
  },

  setSecondarySection: (secondarySection) => {
    set({ secondarySection });
    persistPrefsFromState(get());
  },

  setSecondaryWorkspaceId: (secondaryWorkspaceId) => {
    set({
      secondaryWorkspaceId,
      secondaryFocusRootId: null,
      secondaryFocusLabel: null,
      secondaryGraphNavStack: [],
    });
    persistPrefsFromState(get());
  },

  pushSecondaryFocusGraph: (rootId, label, currentViewport) => {
    const s = get();
    if (s.secondaryFocusRootId === rootId) {
      if (s.secondarySection !== "graph") {
        set({ secondarySection: "graph" });
      }
      return;
    }
    const existingIdx = s.secondaryGraphNavStack.findIndex(
      (entry) => entry.focusRootId === rootId,
    );
    if (existingIdx >= 0) {
      set({
        secondaryGraphNavStack: s.secondaryGraphNavStack.slice(0, existingIdx),
        secondaryFocusRootId: rootId,
        secondaryFocusLabel: label,
        secondarySection: "graph",
      });
      return;
    }
    set({
      secondaryGraphNavStack: [
        ...s.secondaryGraphNavStack,
        {
          workspaceId: s.secondaryWorkspaceId,
          focusRootId: s.secondaryFocusRootId,
          label: s.secondaryFocusLabel ?? "Board",
          viewport: currentViewport,
        },
      ],
      secondaryFocusRootId: rootId,
      secondaryFocusLabel: label,
      secondarySection: "graph",
    });
  },

  popSecondaryGraphNav: () => {
    const s = get();
    if (s.secondaryGraphNavStack.length === 0) {
      set({ secondaryFocusRootId: null, secondaryFocusLabel: null });
      return;
    }
    const prev = s.secondaryGraphNavStack[s.secondaryGraphNavStack.length - 1];
    set({
      secondaryGraphNavStack: s.secondaryGraphNavStack.slice(0, -1),
      secondaryWorkspaceId: prev.workspaceId,
      secondaryFocusRootId: prev.focusRootId,
      secondaryFocusLabel: prev.focusRootId ? prev.label : null,
      secondaryPendingRestoreViewport: prev.viewport,
    });
  },

  jumpToSecondaryGraphNavIndex: (index) => {
    const s = get();
    if (index < 0 || index >= s.secondaryGraphNavStack.length) {
      return;
    }
    const target = s.secondaryGraphNavStack[index];
    set({
      secondaryGraphNavStack: s.secondaryGraphNavStack.slice(0, index),
      secondaryWorkspaceId: target.workspaceId,
      secondaryFocusRootId: target.focusRootId,
      secondaryFocusLabel: target.focusRootId ? target.label : null,
      secondaryPendingRestoreViewport: target.viewport,
    });
  },

  exitSecondaryFocusGraph: () => {
    const s = get();
    const base = s.secondaryGraphNavStack[0];
    set({
      secondaryGraphNavStack: [],
      secondaryWorkspaceId: base ? base.workspaceId : s.secondaryWorkspaceId,
      secondaryFocusRootId: null,
      secondaryFocusLabel: null,
      secondaryPendingRestoreViewport: base ? base.viewport : null,
    });
  },

  clearSecondaryPendingRestoreViewport: () => set({ secondaryPendingRestoreViewport: null }),

  swapSplitPanes: () => {
    const s = get();
    set({
      activeSection: s.secondarySection,
      secondarySection: s.activeSection,
      activeWorkspaceId: s.secondaryWorkspaceId,
      secondaryWorkspaceId: s.activeWorkspaceId,
      focusRootId: s.secondaryFocusRootId,
      secondaryFocusRootId: s.focusRootId,
      focusLabel: s.secondaryFocusLabel,
      secondaryFocusLabel: s.focusLabel,
      graphNavStack: s.secondaryGraphNavStack,
      secondaryGraphNavStack: s.graphNavStack,
    });
    persistPrefsFromState(get());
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
    persistPrefsFromState(get());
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
