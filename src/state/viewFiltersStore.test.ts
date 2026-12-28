import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_GRAPH_FILTERS,
  VIEW_FILTERS_STORAGE_KEY,
  normalizeGraphWorkspaceFilters,
  normalizeViewFilters,
  parseWorkspaceQueryFilters,
  useViewFiltersStore,
} from "./viewFiltersStore";

describe("viewFiltersStore", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useViewFiltersStore.getState().resetDefaults();
  });

  it("preserves explicit empty filter arrays during normalization", () => {
    const norm = normalizeGraphWorkspaceFilters({
      entityTypes: [],
      relationTypes: [],
      includeArchived: true,
      showDeactivated: true,
      focusDepth: 3,
    });
    expect(norm).toEqual({
      entityTypes: [],
      relationTypes: [],
      includeArchived: true,
      showDeactivated: true,
      showClosed: false,
      authorFilter: "all",
      focusDepth: 3,
    });
  });

  it("validates unknown values safely and falls back per field", () => {
    const parsed = normalizeViewFilters({
      todayFilter: "invalid_tab",
      projectsFilterTab: "completed",
      archiveTab: "trash",
      skillsTab: "metrics",
      timeline: { kindFilter: "bad", fromDate: "2026-01-01", toDate: 123 },
      knowledge: {
        typeFilter: "note",
        explorerOpen: false,
        editorMode: "preview",
        showProperties: false,
        showBacklinks: false,
        activeFolder: "Czech",
        expandedFolders: ["Czech", 42],
      },
      graphByWorkspace: {
        ws1: {
          entityTypes: ["task", "nonexistent"],
          relationTypes: ["contains", "unknown_rel"],
          includeArchived: true,
          showDeactivated: false,
          focusDepth: 99,
        },
      },
    });

    expect(parsed.todayFilter).toBe("overview");
    expect(parsed.projectsFilterTab).toBe("completed");
    expect(parsed.archiveTab).toBe("trash");
    expect(parsed.skillsTab).toBe("metrics");
    expect(parsed.timeline).toEqual({
      kindFilter: "all",
      fromDate: "2026-01-01",
      toDate: "",
    });
    expect(parsed.knowledge).toEqual({
      typeFilter: "note",
      explorerOpen: false,
      editorMode: "preview",
      showProperties: false,
      showBacklinks: false,
      activeFolder: "Czech",
      expandedFolders: ["Czech"],
    });
    expect(parsed.graphByWorkspace.ws1).toEqual({
      entityTypes: ["task"],
      relationTypes: ["contains"],
      includeArchived: true,
      showDeactivated: false,
      showClosed: false,
      authorFilter: "all",
      focusDepth: 2,
    });
  });

  it("parses workspace query_json filter fields cleanly", () => {
    expect(
      parseWorkspaceQueryFilters({
        hidden_entity_ids: ["e1"],
        entity_types: ["area", "task"],
        relation_types: [],
        include_archived: true,
        show_deactivated: true,
        focus_depth: 1,
      }),
    ).toEqual({
      entityTypes: ["area", "task"],
      relationTypes: [],
      includeArchived: true,
      showDeactivated: true,
      focusDepth: 1,
    });
  });

  it("writes changes to localStorage immediately", () => {
    useViewFiltersStore.getState().setTodayFilter("waiting");
    useViewFiltersStore.getState().setProjectsFilterTab("inactive");
    useViewFiltersStore.getState().setGraphFilters("default-global", {
      ...DEFAULT_GRAPH_FILTERS,
      showDeactivated: true,
      entityTypes: ["project", "task"],
    });

    const raw = window.localStorage.getItem(VIEW_FILTERS_STORAGE_KEY);
    expect(raw).toBeTruthy();
    const saved = normalizeViewFilters(JSON.parse(raw!));
    expect(saved.todayFilter).toBe("waiting");
    expect(saved.projectsFilterTab).toBe("inactive");
    expect(saved.graphByWorkspace["default-global"].showDeactivated).toBe(true);
    expect(saved.graphByWorkspace["default-global"].entityTypes).toEqual([
      "project",
      "task",
    ]);
  });
});
