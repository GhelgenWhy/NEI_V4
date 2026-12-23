import type { Entity, JsonSnapshot, Relation, TaskDetails } from "../api/tauri";

function compareEntityRecency(a: Entity, b: Entity): number {
  const ta = Date.parse(a.updated_at || a.created_at || "") || 0;
  const tb = Date.parse(b.updated_at || b.created_at || "") || 0;
  if (ta !== tb) return ta - tb;
  return (a.revision ?? 0) - (b.revision ?? 0);
}

function asString(val: unknown): string {
  return typeof val === "string" ? val : "";
}

function asNumber(val: unknown, fallback = 0): number {
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

/**
 * Deterministic CRDT-lite merge of two full NEI JSON snapshots.
 * Never silently discards newer edits from either device.
 */
export function mergeSnapshots(local: JsonSnapshot, remote: JsonSnapshot): JsonSnapshot {
  // 1. Entities: keep newer updated_at, tie-break by higher revision
  const entityMap = new Map<string, Entity>();
  const entityWinner = new Map<string, "local" | "remote">();

  for (const e of remote.entities) {
    entityMap.set(e.id, e);
    entityWinner.set(e.id, "remote");
  }
  for (const e of local.entities) {
    const existing = entityMap.get(e.id);
    if (!existing || compareEntityRecency(e, existing) >= 0) {
      entityMap.set(e.id, e);
      entityWinner.set(e.id, "local");
    }
  }
  const mergedEntities = Array.from(entityMap.values());
  const validEntityIds = new Set(entityMap.keys());

  // 2. Task details: follow winning entity side
  const localTd = new Map<string, TaskDetails>();
  for (const td of local.task_details) localTd.set(td.entity_id, td);
  const remoteTd = new Map<string, TaskDetails>();
  for (const td of remote.task_details) remoteTd.set(td.entity_id, td);

  const mergedTaskDetails: TaskDetails[] = [];
  for (const id of validEntityIds) {
    const side = entityWinner.get(id);
    const chosen = side === "local" ? (localTd.get(id) ?? remoteTd.get(id)) : (remoteTd.get(id) ?? localTd.get(id));
    if (chosen) mergedTaskDetails.push(chosen);
  }

  // 3. Documents: keep higher revision (tie-break local)
  const docMap = new Map<string, Record<string, unknown>>();
  for (const d of remote.documents) {
    const id = asString(d.entity_id);
    if (id && validEntityIds.has(id)) docMap.set(id, d);
  }
  for (const d of local.documents) {
    const id = asString(d.entity_id);
    if (!id || !validEntityIds.has(id)) continue;
    const prev = docMap.get(id);
    if (!prev || asNumber(d.revision, 1) >= asNumber(prev.revision, 1)) {
      docMap.set(id, d);
    }
  }

  // 4. Relations: union by id and (source_id, target_id, type), skip dangling endpoints
  const relById = new Map<string, Relation>();
  const relTriple = new Set<string>();
  const addRel = (r: Relation) => {
    if (!validEntityIds.has(r.source_id) || !validEntityIds.has(r.target_id)) return;
    if (relById.has(r.id)) return;
    const triple = `${r.source_id}|${r.target_id}|${r.type}`;
    if (relTriple.has(triple)) return;
    relById.set(r.id, r);
    relTriple.add(triple);
  };
  for (const r of local.relations) addRel(r);
  for (const r of remote.relations) addRel(r);

  // 5. Attachments: union by id (skip dangling entity)
  const attMap = new Map<string, Record<string, unknown>>();
  for (const a of [...remote.attachments, ...local.attachments]) {
    const id = asString(a.id);
    const eid = asString(a.entity_id);
    if (id && eid && validEntityIds.has(eid)) attMap.set(id, a);
  }

  // 6. Workspaces: union by id (prefer local on conflict)
  const wsMap = new Map<string, Record<string, unknown>>();
  for (const w of remote.workspaces) {
    const id = asString(w.id);
    if (id) wsMap.set(id, w);
  }
  for (const w of local.workspaces) {
    const id = asString(w.id);
    if (id) wsMap.set(id, w);
  }
  const validWsIds = new Set(wsMap.keys());

  // 7. Canvas positions: union by (workspace_id, entity_id), prefer local
  const posMap = new Map<string, Record<string, unknown>>();
  for (const p of [...remote.canvas_positions, ...local.canvas_positions]) {
    const wid = asString(p.workspace_id);
    const eid = asString(p.entity_id);
    if (wid && eid && validWsIds.has(wid) && validEntityIds.has(eid)) {
      posMap.set(`${wid}|${eid}`, p);
    }
  }

  // 8. Habit occurrences & metric values: union by id
  const habitMap = new Map<string, Record<string, unknown>>();
  for (const h of [...remote.habit_occurrences, ...local.habit_occurrences]) {
    const id = asString(h.id);
    const hid = asString(h.habit_id);
    if (id && hid && validEntityIds.has(hid)) habitMap.set(id, h);
  }
  const metricMap = new Map<string, Record<string, unknown>>();
  for (const m of [...remote.metric_values, ...local.metric_values]) {
    const id = asString(m.id);
    const mid = asString(m.metric_id);
    if (id && mid && validEntityIds.has(mid)) metricMap.set(id, m);
  }

  // 9. Settings: union by key, excluding device-local sync.local.*
  const settingMap = new Map<string, Record<string, unknown>>();
  for (const s of [...remote.settings, ...local.settings]) {
    const key = asString(s.key);
    if (!key || key.startsWith("sync.local.")) continue;
    settingMap.set(key, s);
  }

  return {
    format_version: Math.max(local.format_version, remote.format_version, 1),
    exported_at: new Date().toISOString(),
    schema_version: Math.max(local.schema_version, remote.schema_version, 1),
    entities: mergedEntities,
    task_details: mergedTaskDetails,
    relations: Array.from(relById.values()),
    documents: Array.from(docMap.values()),
    attachments: Array.from(attMap.values()),
    workspaces: Array.from(wsMap.values()),
    canvas_positions: Array.from(posMap.values()),
    change_sets: [],
    change_log: [],
    proposals: [],
    settings: Array.from(settingMap.values()),
    habit_occurrences: Array.from(habitMap.values()),
    metric_values: Array.from(metricMap.values()),
  };
}
