import { create } from "zustand";
import type { VaultInfo } from "../api/tauri";

export type NavSection =
  | "today"
  | "graph"
  | "projects"
  | "inbox"
  | "timeline"
  | "knowledge"
  | "skills"
  | "archive";

export type ThemeMode = "dark" | "light";

export interface NavItemDef {
  id: NavSection;
  label: string;
  description: string;
}

export const NAV_ITEMS: NavItemDef[] = [
  {
    id: "today",
    label: "Today",
    description: "Focus, ready tasks, upcoming deadlines, waiting items, and inbox.",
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
];

const PREFS_KEY = "nei_v4_ui_prefs";

interface StoredPrefs {
  theme?: ThemeMode;
  leftOpen?: boolean;
  leftWidth?: number;
  rightOpen?: boolean;
  rightWidth?: number;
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
  vaultModalOpen: boolean;
  vaultInfo: VaultInfo | null;
  vaultError: string | null;
  setActiveSection: (section: NavSection) => void;
  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;
  toggleLeft: () => void;
  toggleRight: () => void;
  setLeftWidth: (width: number) => void;
  setRightWidth: (width: number) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setVaultModalOpen: (open: boolean) => void;
  setVaultInfo: (info: VaultInfo | null) => void;
  setVaultError: (error: string | null) => void;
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
  vaultModalOpen: false,
  vaultInfo: null,
  vaultError: null,

  setActiveSection: (activeSection) => set({ activeSection }),

  toggleTheme: () => {
    const next: ThemeMode = get().theme === "dark" ? "light" : "dark";
    set({ theme: next });
    const s = get();
    writeStoredPrefs({
      theme: next,
      leftOpen: s.leftOpen,
      leftWidth: s.leftWidth,
      rightOpen: s.rightOpen,
      rightWidth: s.rightWidth,
    });
  },

  setTheme: (theme) => {
    set({ theme });
    const s = get();
    writeStoredPrefs({
      theme,
      leftOpen: s.leftOpen,
      leftWidth: s.leftWidth,
      rightOpen: s.rightOpen,
      rightWidth: s.rightWidth,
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
    });
  },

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
    });
  },

  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setVaultModalOpen: (vaultModalOpen) => set({ vaultModalOpen }),
  setVaultInfo: (vaultInfo) => set({ vaultInfo }),
  setVaultError: (vaultError) => set({ vaultError }),
}));
