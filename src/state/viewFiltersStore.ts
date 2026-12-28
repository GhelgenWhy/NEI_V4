import { create } from "zustand";
import {
  isTauriRuntime,
  settingGet,
  settingSet,
  type EntityType,
  type RelationType,
} from "../api/tauri";
import {
  ALL_ENTITY_TYPES,
  ALL_RELATION_TYPES,
} from "../theme/appearanceTypes";

export const VIEW_FILTERS_STORAGE_KEY = "nei_v4_view_filters_v1";
export const VIEW_FILTERS_VAULT_KEY = "view_filters";

export const DEFAULT_GRAPH_ENTITY_TYPES: EntityType[] = ["area", "goal", "project"];

export type AuthorFilter = "all" | "human" | "ai";

export interface GraphWorkspaceFilters {
  entityTypes: EntityType[];
  relationTypes: RelationType[];
  includeArchived: boolean;
  showDeactivated: boolean;
  showClosed: boolean;
  authorFilter: AuthorFilter;
  focusDepth: number;
}

export type TodayFilter =
  | "overview"
  | "all"
  | "ready"
  | "blocked"
  | "waiting"
  | "overdue"
  | "scheduled"
  | "done";

export type ProjectFilterTab = "active" | "inactive" | "completed" | "all";
export type ArchiveTab = "archived" | "trash" | "deactivated";
export type TimelineKindFilter = "all" | "historical_log" | "scheduled_event";
export type KbTab = "skills" | "habits" | "metrics" | "decisions" | "people";

export interface KnowledgeViewFilters {
  typeFilter: "all" | EntityType;
  explorerOpen: boolean;
  editorMode: "edit" | "split" | "preview";
  showProperties: boolean;
  showBacklinks: boolean;
  activeFolder: string;
  expandedFolders: string[];
}

export interface PersistedViewFilters {
  graphByWorkspace: Record<string, GraphWorkspaceFilters>;
  todayFilter: TodayFilter;
  projectsFilterTab: ProjectFilterTab;
  archiveTab: ArchiveTab;
  timeline: {
    kindFilter: TimelineKindFilter;
    fromDate: string;
    toDate: string;
  };
  knowledge: KnowledgeViewFilters;
  skillsTab: KbTab;
}

const VALID_ENTITY_TYPES = new Set<string>(ALL_ENTITY_TYPES);
const VALID_RELATION_TYPES = new Set<string>(ALL_RELATION_TYPES);
const VALID_TODAY_FILTERS = new Set<string>([
  "overview",
  "all",
  "ready",
  "blocked",
  "waiting",
  "overdue",
  "scheduled",
  "done",
]);
const VALID_PROJECT_TABS = new Set<string>(["active", "inactive", "completed", "all"]);
const VALID_ARCHIVE_TABS = new Set<string>(["archived", "trash", "deactivated"]);
const VALID_TIMELINE_KINDS = new Set<string>(["all", "historical_log", "scheduled_event"]);
const VALID_EDITOR_MODES = new Set<string>(["edit", "split", "preview"]);
const VALID_KB_TABS = new Set<string>(["skills", "habits", "metrics", "decisions", "people"]);

export const DEFAULT_GRAPH_FILTERS: GraphWorkspaceFilters = {
  entityTypes: [...DEFAULT_GRAPH_ENTITY_TYPES],
  relationTypes: [...ALL_RELATION_TYPES],
  includeArchived: false,
  showDeactivated: false,
  showClosed: false,
  authorFilter: "all",
  focusDepth: 2,
};

export function getDefaultGraphFiltersForMode(mode?: string | null): GraphWorkspaceFilters {
  const isGlobal = !mode || mode === "global";
  return {
    entityTypes: isGlobal ? [...DEFAULT_GRAPH_ENTITY_TYPES] : [...ALL_ENTITY_TYPES],
    relationTypes: [...ALL_RELATION_TYPES],
    includeArchived: false,
    showDeactivated: false,
    showClosed: false,
    authorFilter: "all",
    focusDepth: 2,
  };
}

export function createDefaultViewFilters(): PersistedViewFilters {
  return {
    graphByWorkspace: {},
    todayFilter: "overview",
    projectsFilterTab: "active",
    archiveTab: "archived",
    timeline: {
      kindFilter: "all",
      fromDate: "",
      toDate: "",
    },
    knowledge: {
      typeFilter: "all",
      explorerOpen: true,
      editorMode: "split",
      showProperties: true,
      showBacklinks: true,
      activeFolder: "Knowledge",
      expandedFolders: ["Knowledge", "Notes", "Resources"],
    },
    skillsTab: "skills",
  };
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

function filterStringArray(raw: unknown, allowed: Set<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && allowed.has(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

export function normalizeGraphWorkspaceFilters(raw: unknown): GraphWorkspaceFilters {
  const rec = asRecord(raw);
  if (!rec) {
    return {
      ...DEFAULT_GRAPH_FILTERS,
      entityTypes: [...DEFAULT_GRAPH_FILTERS.entityTypes],
      relationTypes: [...DEFAULT_GRAPH_FILTERS.relationTypes],
    };
  }

  // Preserve explicit empty arrays [] so unchecking all filters stays persisted.
  const entityTypes = Array.isArray(rec.entityTypes)
    ? (filterStringArray(rec.entityTypes, VALID_ENTITY_TYPES) as EntityType[])
    : [...DEFAULT_GRAPH_ENTITY_TYPES];

  const relationTypes = Array.isArray(rec.relationTypes)
    ? (filterStringArray(rec.relationTypes, VALID_RELATION_TYPES) as RelationType[])
    : [...ALL_RELATION_TYPES];

  const depthRaw = typeof rec.focusDepth === "number" ? Math.round(rec.focusDepth) : 2;
  const focusDepth = depthRaw >= 1 && depthRaw <= 5 ? depthRaw : 2;

  const rawAuthor = rec.authorFilter;
  const authorFilter: AuthorFilter =
    rawAuthor === "human" || rawAuthor === "ai" || rawAuthor === "all" ? rawAuthor : "all";

  return {
    entityTypes,
    relationTypes,
    includeArchived: typeof rec.includeArchived === "boolean" ? rec.includeArchived : false,
    showDeactivated: typeof rec.showDeactivated === "boolean" ? rec.showDeactivated : false,
    showClosed: typeof rec.showClosed === "boolean" ? rec.showClosed : false,
    authorFilter,
    focusDepth,
  };
}

export function parseWorkspaceQueryFilters(
  queryJson: Record<string, unknown> | null | undefined,
): Partial<GraphWorkspaceFilters> {
  const rec = asRecord(queryJson);
  if (!rec) return {};

  const patch: Partial<GraphWorkspaceFilters> = {};
  if (Array.isArray(rec.entity_types)) {
    patch.entityTypes = filterStringArray(rec.entity_types, VALID_ENTITY_TYPES) as EntityType[];
  }
  if (Array.isArray(rec.relation_types)) {
    patch.relationTypes = filterStringArray(
      rec.relation_types,
      VALID_RELATION_TYPES,
    ) as RelationType[];
  }
  if (typeof rec.include_archived === "boolean") {
    patch.includeArchived = rec.include_archived;
  }
  if (typeof rec.show_deactivated === "boolean") {
    patch.showDeactivated = rec.show_deactivated;
  }
  if (typeof rec.show_closed === "boolean") {
    patch.showClosed = rec.show_closed;
  }
  if (
    rec.author_filter === "all" ||
    rec.author_filter === "human" ||
    rec.author_filter === "ai"
  ) {
    patch.authorFilter = rec.author_filter;
  }
  if (typeof rec.focus_depth === "number") {
    const d = Math.round(rec.focus_depth);
    if (d >= 1 && d <= 5) {
      patch.focusDepth = d;
    }
  }
  return patch;
}

export function graphWorkspaceFiltersEqual(
  a: GraphWorkspaceFilters,
  b: GraphWorkspaceFilters,
): boolean {
  if (
    a.includeArchived !== b.includeArchived ||
    a.showDeactivated !== b.showDeactivated ||
    a.showClosed !== b.showClosed ||
    a.authorFilter !== b.authorFilter ||
    a.focusDepth !== b.focusDepth ||
    a.entityTypes.length !== b.entityTypes.length ||
    a.relationTypes.length !== b.relationTypes.length
  ) {
    return false;
  }
  for (let i = 0; i < a.entityTypes.length; i += 1) {
    if (a.entityTypes[i] !== b.entityTypes[i]) return false;
  }
  for (let i = 0; i < a.relationTypes.length; i += 1) {
    if (a.relationTypes[i] !== b.relationTypes[i]) return false;
  }
  return true;
}

export function normalizeViewFilters(raw: unknown): PersistedViewFilters {
  const defaults = createDefaultViewFilters();
  const rec = asRecord(raw);
  if (!rec) return defaults;

  const graphByWorkspace: Record<string, GraphWorkspaceFilters> = {};
  const rawGraphs = asRecord(rec.graphByWorkspace);
  if (rawGraphs) {
    for (const [wsId, val] of Object.entries(rawGraphs)) {
      if (wsId) {
        graphByWorkspace[wsId] = normalizeGraphWorkspaceFilters(val);
      }
    }
  }

  const rawTimeline = asRecord(rec.timeline);
  const rawKnowledge = asRecord(rec.knowledge);

  const typeFilterRaw = rawKnowledge?.typeFilter;
  const typeFilter: "all" | EntityType =
    typeFilterRaw === "all" ||
    (typeof typeFilterRaw === "string" && VALID_ENTITY_TYPES.has(typeFilterRaw))
      ? (typeFilterRaw as "all" | EntityType)
      : defaults.knowledge.typeFilter;

  return {
    graphByWorkspace,
    todayFilter:
      typeof rec.todayFilter === "string" && VALID_TODAY_FILTERS.has(rec.todayFilter)
        ? (rec.todayFilter as TodayFilter)
        : defaults.todayFilter,
    projectsFilterTab:
      typeof rec.projectsFilterTab === "string" &&
      VALID_PROJECT_TABS.has(rec.projectsFilterTab)
        ? (rec.projectsFilterTab as ProjectFilterTab)
        : defaults.projectsFilterTab,
    archiveTab:
      typeof rec.archiveTab === "string" && VALID_ARCHIVE_TABS.has(rec.archiveTab)
        ? (rec.archiveTab as ArchiveTab)
        : defaults.archiveTab,
    timeline: {
      kindFilter:
        typeof rawTimeline?.kindFilter === "string" &&
        VALID_TIMELINE_KINDS.has(rawTimeline.kindFilter)
          ? (rawTimeline.kindFilter as TimelineKindFilter)
          : defaults.timeline.kindFilter,
      fromDate:
        typeof rawTimeline?.fromDate === "string"
          ? rawTimeline.fromDate
          : defaults.timeline.fromDate,
      toDate:
        typeof rawTimeline?.toDate === "string"
          ? rawTimeline.toDate
          : defaults.timeline.toDate,
    },
    knowledge: {
      typeFilter,
      explorerOpen:
        typeof rawKnowledge?.explorerOpen === "boolean"
          ? rawKnowledge.explorerOpen
          : defaults.knowledge.explorerOpen,
      editorMode:
        typeof rawKnowledge?.editorMode === "string" &&
        VALID_EDITOR_MODES.has(rawKnowledge.editorMode)
          ? (rawKnowledge.editorMode as "edit" | "split" | "preview")
          : defaults.knowledge.editorMode,
      showProperties:
        typeof rawKnowledge?.showProperties === "boolean"
          ? rawKnowledge.showProperties
          : defaults.knowledge.showProperties,
      showBacklinks:
        typeof rawKnowledge?.showBacklinks === "boolean"
          ? rawKnowledge.showBacklinks
          : defaults.knowledge.showBacklinks,
      activeFolder:
        typeof rawKnowledge?.activeFolder === "string" &&
        rawKnowledge.activeFolder.trim().length > 0
          ? rawKnowledge.activeFolder
          : defaults.knowledge.activeFolder,
      expandedFolders: Array.isArray(rawKnowledge?.expandedFolders)
        ? rawKnowledge.expandedFolders.filter((x): x is string => typeof x === "string")
        : [...defaults.knowledge.expandedFolders],
    },
    skillsTab:
      typeof rec.skillsTab === "string" && VALID_KB_TABS.has(rec.skillsTab)
        ? (rec.skillsTab as KbTab)
        : defaults.skillsTab,
  };
}

function readLocalViewFilters(): { filters: PersistedViewFilters; hasLocal: boolean } {
  if (typeof window === "undefined") {
    return { filters: createDefaultViewFilters(), hasLocal: false };
  }
  try {
    const raw = window.localStorage.getItem(VIEW_FILTERS_STORAGE_KEY);
    if (!raw) {
      return { filters: createDefaultViewFilters(), hasLocal: false };
    }
    return {
      filters: normalizeViewFilters(JSON.parse(raw)),
      hasLocal: true,
    };
  } catch {
    return { filters: createDefaultViewFilters(), hasLocal: false };
  }
}

function writeLocalViewFilters(filters: PersistedViewFilters): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VIEW_FILTERS_STORAGE_KEY, JSON.stringify(filters));
  } catch {
    // Ignore storage quota errors.
  }
}

const initialFilters = readLocalViewFilters();
let vaultPersistTimer: number | null = null;

async function persistFiltersToVault(filters: PersistedViewFilters): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await settingSet(VIEW_FILTERS_VAULT_KEY, filters);
  } catch {
    // Keep localStorage copy even if SQLite write fails.
  }
}

interface ViewFiltersState {
  filters: PersistedViewFilters;
  vaultConnected: boolean;
  setGraphFilters: (workspaceId: string, patch: Partial<GraphWorkspaceFilters>) => void;
  replaceGraphFilters: (workspaceId: string, next: GraphWorkspaceFilters) => void;
  setTodayFilter: (filter: TodayFilter) => void;
  setProjectsFilterTab: (tab: ProjectFilterTab) => void;
  setArchiveTab: (tab: ArchiveTab) => void;
  setTimelineFilters: (patch: Partial<PersistedViewFilters["timeline"]>) => void;
  setKnowledgeFilters: (patch: Partial<KnowledgeViewFilters>) => void;
  setSkillsTab: (tab: KbTab) => void;
  hydrateFromVault: (connected: boolean) => Promise<void>;
  resetDefaults: () => void;
  persistNext: (next: PersistedViewFilters, immediate?: boolean) => void;
}

export const useViewFiltersStore = create<ViewFiltersState>((set, get) => ({
  filters: initialFilters.filters,
  vaultConnected: false,

  persistNext: (next, immediate = false) => {
    const normalized = normalizeViewFilters(next);
    writeLocalViewFilters(normalized);
    set({ filters: normalized });

    if (!get().vaultConnected || !isTauriRuntime()) {
      return;
    }

    if (vaultPersistTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(vaultPersistTimer);
      vaultPersistTimer = null;
    }

    if (immediate || typeof window === "undefined") {
      void persistFiltersToVault(normalized);
    } else {
      vaultPersistTimer = window.setTimeout(() => {
        vaultPersistTimer = null;
        void persistFiltersToVault(get().filters);
      }, 350);
    }
  },

  setGraphFilters: (workspaceId, patch) => {
    const current = get().filters;
    const prevWs = current.graphByWorkspace[workspaceId] ?? DEFAULT_GRAPH_FILTERS;
    const nextWs = normalizeGraphWorkspaceFilters({ ...prevWs, ...patch });
    if (graphWorkspaceFiltersEqual(prevWs, nextWs) && current.graphByWorkspace[workspaceId]) {
      return;
    }
    get().persistNext({
      ...current,
      graphByWorkspace: {
        ...current.graphByWorkspace,
        [workspaceId]: nextWs,
      },
    });
  },

  replaceGraphFilters: (workspaceId, next) => {
    const current = get().filters;
    const nextWs = normalizeGraphWorkspaceFilters(next);
    const prevWs = current.graphByWorkspace[workspaceId];
    if (prevWs && graphWorkspaceFiltersEqual(prevWs, nextWs)) {
      return;
    }
    get().persistNext({
      ...current,
      graphByWorkspace: {
        ...current.graphByWorkspace,
        [workspaceId]: nextWs,
      },
    });
  },

  setTodayFilter: (todayFilter) => {
    const current = get().filters;
    if (current.todayFilter === todayFilter) return;
    get().persistNext({ ...current, todayFilter });
  },

  setProjectsFilterTab: (projectsFilterTab) => {
    const current = get().filters;
    if (current.projectsFilterTab === projectsFilterTab) return;
    get().persistNext({ ...current, projectsFilterTab });
  },

  setArchiveTab: (archiveTab) => {
    const current = get().filters;
    if (current.archiveTab === archiveTab) return;
    get().persistNext({ ...current, archiveTab });
  },

  setTimelineFilters: (patch) => {
    const current = get().filters;
    get().persistNext({
      ...current,
      timeline: { ...current.timeline, ...patch },
    });
  },

  setKnowledgeFilters: (patch) => {
    const current = get().filters;
    get().persistNext({
      ...current,
      knowledge: { ...current.knowledge, ...patch },
    });
  },

  setSkillsTab: (skillsTab) => {
    const current = get().filters;
    if (current.skillsTab === skillsTab) return;
    get().persistNext({ ...current, skillsTab });
  },

  hydrateFromVault: async (connected) => {
    if (!connected || !isTauriRuntime()) {
      set({ vaultConnected: false });
      return;
    }
    set({ vaultConnected: true });
    try {
      const stored = await settingGet(VIEW_FILTERS_VAULT_KEY);
      if (stored !== null && stored !== undefined) {
        const current = get().filters;
        const fromVault = normalizeViewFilters(stored);
        const merged: PersistedViewFilters = {
          ...fromVault,
          graphByWorkspace: {
            ...current.graphByWorkspace,
            ...fromVault.graphByWorkspace,
          },
        };
        writeLocalViewFilters(merged);
        set({ filters: merged });
      } else {
        const { hasLocal } = readLocalViewFilters();
        if (hasLocal) {
          void persistFiltersToVault(get().filters);
        }
      }
    } catch {
      // Fall back silently to localStorage filters.
    }
  },

  resetDefaults: () => {
    const defaults = createDefaultViewFilters();
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(VIEW_FILTERS_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
    set({ filters: defaults });
  },
}));
