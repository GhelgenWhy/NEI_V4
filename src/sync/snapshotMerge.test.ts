import { describe, expect, it } from "vitest";
import type { JsonSnapshot } from "../api/tauri";
import { mergeSnapshots } from "./snapshotMerge";

function baseSnapshot(overrides: Partial<JsonSnapshot> = {}): JsonSnapshot {
  return {
    format_version: 1,
    exported_at: "2026-12-23T00:00:00Z",
    schema_version: 2,
    entities: [],
    task_details: [],
    relations: [],
    documents: [],
    attachments: [],
    workspaces: [],
    canvas_positions: [],
    change_sets: [],
    change_log: [],
    proposals: [],
    settings: [],
    habit_occurrences: [],
    metric_values: [],
    ...overrides,
  };
}

describe("mergeSnapshots", () => {
  it("keeps newer entity versions, merges disjoint entities, and unions relations", () => {
    const local = baseSnapshot({
      entities: [
        {
          id: "e1",
          type: "task",
          title: "Task 1 (old local)",
          description: "",
          status: "todo",
          priority: 1,
          properties_json: {},
          created_at: "2026-12-20T00:00:00Z",
          updated_at: "2026-12-21T00:00:00Z",
          archived_at: null,
          revision: 1,
        },
        {
          id: "e2",
          type: "note",
          title: "Local note",
          description: "",
          status: "active",
          priority: null,
          properties_json: {},
          created_at: "2026-12-22T00:00:00Z",
          updated_at: "2026-12-22T00:00:00Z",
          archived_at: null,
          revision: 1,
        },
      ],
      documents: [{ entity_id: "e2", markdown: "local md", revision: 2 }],
      settings: [
        { key: "theme", value_json: "dark" },
        { key: "sync.local.cursor", value_json: 99 },
      ],
    });

    const remote = baseSnapshot({
      entities: [
        {
          id: "e1",
          type: "task",
          title: "Task 1 (newer remote)",
          description: "",
          status: "done",
          priority: 1,
          properties_json: {},
          created_at: "2026-12-20T00:00:00Z",
          updated_at: "2026-12-23T00:00:00Z",
          archived_at: null,
          revision: 3,
        },
      ],
      relations: [
        {
          id: "r1",
          source_id: "e1",
          target_id: "e2",
          type: "relates_to",
          properties_json: {},
          created_at: "2026-12-23T00:00:00Z",
        },
        {
          id: "r-dangling",
          source_id: "e1",
          target_id: "missing",
          type: "relates_to",
          properties_json: {},
          created_at: "2026-12-23T00:00:00Z",
        },
      ],
    });

    const merged = mergeSnapshots(local, remote);
    expect(merged.entities).toHaveLength(2);
    expect(merged.entities.find((e) => e.id === "e1")?.title).toBe("Task 1 (newer remote)");
    expect(merged.entities.find((e) => e.id === "e2")?.title).toBe("Local note");
    expect(merged.relations).toHaveLength(1);
    expect(merged.relations[0].id).toBe("r1");
    expect(merged.settings.map((s) => s.key)).toEqual(["theme"]);
  });
});
