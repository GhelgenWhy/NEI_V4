import ELK from "elkjs/lib/elk.bundled.js";
import type { Edge, Node } from "@xyflow/react";
import type { Entity, TaskAvailability } from "../../api/tauri";
import { getNodeDimensionsForSize } from "../../theme/applyAppearance";
import type { LayoutDirection, NodeDensity, NodeSize } from "../../theme/appearanceTypes";

export interface PositionedPoint {
  entity_id: string;
  x: number;
  y: number;
  pinned: boolean;
}

export interface ElkLayoutOptions {
  direction?: LayoutDirection;
  minimizeCrossings?: boolean;
  defaultNodeWidth?: number;
  defaultNodeHeight?: number;
  nodeSize?: NodeSize;
  nodeDensity?: NodeDensity;
  includeNearDetails?: boolean;
  leafGridThreshold?: number;
  maxLeavesPerRow?: number;
}

const elk = new ELK();

const LEAF_GAP_X = 28;
const LEAF_GAP_Y = 24;
const COMPONENT_GAP = 100;
const TARGET_ASPECT_RATIO = 1.55;

const TYPE_SORT_ORDER: Record<string, number> = {
  area: 0,
  goal: 1,
  project: 2,
  task: 3,
  decision: 4,
  constraint: 5,
  knowledge: 6,
  note: 7,
  resource: 8,
  skill: 9,
  habit: 10,
  metric: 11,
  event: 12,
  log: 13,
  person: 14,
};

function statusSortRank(status: string | undefined): number {
  switch (status) {
    case "in_progress":
      return 0;
    case "active":
      return 1;
    case "todo":
      return 2;
    case "inbox":
      return 3;
    case "waiting":
    case "on_hold":
      return 4;
    case "done":
    case "completed":
      return 5;
    case "cancelled":
    case "archived":
      return 6;
    default:
      return 3;
  }
}

function getEntityFromNode(node: Node): Entity | undefined {
  const data = (node.data ?? {}) as { entity?: Entity };
  return data.entity && typeof data.entity === "object" ? data.entity : undefined;
}

function compareNodesForGrid(a: Node, b: Node): number {
  const ea = getEntityFromNode(a);
  const eb = getEntityFromNode(b);

  const typeA = ea?.type ? (TYPE_SORT_ORDER[ea.type] ?? 99) : 99;
  const typeB = eb?.type ? (TYPE_SORT_ORDER[eb.type] ?? 99) : 99;
  if (typeA !== typeB) return typeA - typeB;

  const statusA = statusSortRank(ea?.status);
  const statusB = statusSortRank(eb?.status);
  if (statusA !== statusB) return statusA - statusB;

  const prioA = ea?.priority ?? Number.POSITIVE_INFINITY;
  const prioB = eb?.priority ?? Number.POSITIVE_INFINITY;
  if (prioA !== prioB) return prioA - prioB;

  const titleA = ea?.title ?? "";
  const titleB = eb?.title ?? "";
  const titleCmp = titleA.localeCompare(titleB);
  if (titleCmp !== 0) return titleCmp;

  return a.id.localeCompare(b.id);
}

interface GridCluster {
  width: number;
  height: number;
  offsets: Map<string, { dx: number; dy: number }>;
}

function buildGridCluster(
  clusterNodes: Node[],
  dimsMap: Map<string, { width: number; height: number }>,
  direction: LayoutDirection,
  maxPrimary: number,
): GridCluster {
  const k = clusterNodes.length;
  const offsets = new Map<string, { dx: number; dy: number }>();

  if (k === 0) {
    return { width: 0, height: 0, offsets };
  }
  if (k === 1) {
    const d = dimsMap.get(clusterNodes[0].id)!;
    offsets.set(clusterNodes[0].id, { dx: 0, dy: 0 });
    return { width: d.width, height: d.height, offsets };
  }

  const safeMax = Math.max(2, maxPrimary);
  let cols: number;
  let rows: number;
  if (direction === "vertical") {
    cols = Math.min(safeMax, Math.max(2, Math.ceil(Math.sqrt(k))));
    rows = Math.ceil(k / cols);
  } else {
    rows = Math.min(safeMax, Math.max(2, Math.ceil(Math.sqrt(k))));
    cols = Math.ceil(k / rows);
  }

  const colWidths = new Array<number>(cols).fill(0);
  const rowHeights = new Array<number>(rows).fill(0);

  for (let i = 0; i < k; i += 1) {
    const col = direction === "vertical" ? i % cols : Math.floor(i / rows);
    const row = direction === "vertical" ? Math.floor(i / cols) : i % rows;
    const d = dimsMap.get(clusterNodes[i].id)!;
    if (d.width > colWidths[col]) colWidths[col] = d.width;
    if (d.height > rowHeights[row]) rowHeights[row] = d.height;
  }

  const colX = new Array<number>(cols).fill(0);
  for (let c = 1; c < cols; c += 1) {
    colX[c] = colX[c - 1] + colWidths[c - 1] + LEAF_GAP_X;
  }
  const rowY = new Array<number>(rows).fill(0);
  for (let r = 1; r < rows; r += 1) {
    rowY[r] = rowY[r - 1] + rowHeights[r - 1] + LEAF_GAP_Y;
  }

  for (let i = 0; i < k; i += 1) {
    const col = direction === "vertical" ? i % cols : Math.floor(i / rows);
    const row = direction === "vertical" ? Math.floor(i / cols) : i % rows;
    offsets.set(clusterNodes[i].id, {
      dx: colX[col],
      dy: rowY[row],
    });
  }

  const totalWidth = colX[cols - 1] + colWidths[cols - 1];
  const totalHeight = rowY[rows - 1] + rowHeights[rows - 1];
  return { width: totalWidth, height: totalHeight, offsets };
}

interface LaidOutComponent {
  width: number;
  height: number;
  positions: Map<string, { x: number; y: number }>;
}

const TITLE_FONT_PX: Record<NodeSize, number> = {
  compact: 12,
  medium: 13,
  large: 14,
};

const DENSITY_PADDING: Record<NodeDensity, { py: number; px: number; gap: number }> = {
  compact: { py: 6, px: 9, gap: 3 },
  comfortable: { py: 9, px: 12, gap: 5 },
  spacious: { py: 12, px: 14, gap: 7 },
};

/**
 * Computes the worst-case (expanded / `near`-zoom) bounding box for a node
 * so ELK Auto Layout reserves enough space even when triggered while zoomed out.
 */
export function estimateExpandedNodeDimensions(
  node: Node,
  options: ElkLayoutOptions = {},
): { width: number; height: number } {
  const nodeSize = options.nodeSize ?? "medium";
  const nodeDensity = options.nodeDensity ?? "comfortable";
  const includeNearDetails = options.includeNearDetails ?? true;
  const dims = getNodeDimensionsForSize(nodeSize, nodeDensity);

  const fallbackW = options.defaultNodeWidth ?? dims.layoutWidth;
  const fallbackH = options.defaultNodeHeight ?? dims.layoutHeight;

  const data = (node.data ?? {}) as {
    entity?: Entity;
    availability?: TaskAvailability | null;
    pinned?: boolean;
    childCount?: number;
  };
  const entity = data.entity;
  if (!entity || typeof entity !== "object" || typeof entity.title !== "string") {
    return {
      width: Math.ceil(Math.max(node.measured?.width ?? 0, fallbackW)),
      height: Math.ceil(Math.max(node.measured?.height ?? 0, fallbackH)),
    };
  }

  if (entity.properties_json?.quick_note === true) {
    return {
      width: Math.ceil(Math.max(node.measured?.width ?? 0, 265)),
      height: Math.ceil(Math.max(node.measured?.height ?? 0, 175)),
    };
  }

  const { py: padY, px: padX, gap } = DENSITY_PADDING[nodeDensity];
  const titleFontPx = TITLE_FONT_PX[nodeSize];

  const titleText = entity.title.trim();
  const descText = typeof entity.description === "string" ? entity.description.trim() : "";
  const hasDesc = includeNearDetails && descText.length > 0;
  const childCount = typeof data.childCount === "number" ? data.childCount : 0;

  const headerMinWidth = 126 + (childCount > 0 ? 36 : 0) + padX * 2;
  const titleNaturalWidth = titleText.length * (titleFontPx * 0.62) + padX * 2 + 8;

  const estimatedWidth = hasDesc
    ? dims.maxWidth
    : Math.max(dims.minWidth, Math.min(dims.maxWidth, Math.max(headerMinWidth, titleNaturalWidth)));

  const width = Math.ceil(Math.max(node.measured?.width ?? 0, estimatedWidth));
  const innerWidth = Math.max(120, width - padX * 2 - 4);

  const charsPerTitleLine = Math.max(14, Math.floor(innerWidth / (titleFontPx * 0.62)));
  const titleLines = Math.min(2, Math.max(1, Math.ceil(Math.max(1, titleText.length) / charsPerTitleLine)));
  const titleHeight = titleLines * (titleFontPx * 1.35);

  let descHeight = 0;
  if (hasDesc) {
    const charsPerDescLine = Math.max(18, Math.floor(innerWidth / (11 * 0.58)));
    const descLines = Math.min(2, Math.max(1, Math.ceil(descText.length / charsPerDescLine)));
    descHeight = descLines * (11 * 1.4);
  }

  let pillCount = 0;
  if (entity.priority !== null && entity.priority !== undefined) pillCount += 1;
  if (entity.type === "project" || entity.type === "goal" || entity.type === "area") {
    pillCount += 1;
  }
  if (data.availability?.state === "blocked" && (data.availability.reasons?.length ?? 0) > 0) {
    pillCount += 1;
  }
  if (data.pinned) pillCount += 1;

  const metaHeight = pillCount === 0 ? 0 : pillCount >= 3 && innerWidth < 210 ? 46 : 21;

  const blockCount = 2 + (hasDesc ? 1 : 0) + (metaHeight > 0 ? 1 : 0);
  const estimatedHeight = Math.ceil(
    2 + padY * 2 + 22 + titleHeight + descHeight + metaHeight + Math.max(0, blockCount - 1) * gap + 12,
  );

  return {
    width,
    height: Math.ceil(Math.max(node.measured?.height ?? 0, estimatedHeight, fallbackH)),
  };
}

async function layoutConnectedComponent(
  compNodes: Node[],
  compEdges: Edge[],
  dimsMap: Map<string, { width: number; height: number }>,
  pinnedIds: Set<string>,
  direction: LayoutDirection,
  minimizeCrossings: boolean,
  leafGridThreshold: number,
  maxLeavesPerRow: number,
): Promise<LaidOutComponent> {
  const nodeById = new Map<string, Node>(compNodes.map((n) => [n.id, n]));
  const neighbors = new Map<string, Set<string>>();
  for (const n of compNodes) {
    neighbors.set(n.id, new Set());
  }
  for (const e of compEdges) {
    if (e.source === e.target) continue;
    neighbors.get(e.source)?.add(e.target);
    neighbors.get(e.target)?.add(e.source);
  }

  // Group pure unpinned leaves attached to a single neighbor P
  const outLeaves = new Map<string, Node[]>();
  const inLeaves = new Map<string, Node[]>();
  for (const n of compNodes) {
    if (pinnedIds.has(n.id)) continue;
    const nbrs = neighbors.get(n.id);
    if (!nbrs || nbrs.size !== 1) continue;
    const parentId = Array.from(nbrs)[0];
    let hasOutFromParent = false;
    let hasInToParent = false;
    for (const e of compEdges) {
      if (e.source === parentId && e.target === n.id) hasOutFromParent = true;
      if (e.source === n.id && e.target === parentId) hasInToParent = true;
    }
    if (hasOutFromParent) {
      const list = outLeaves.get(parentId) ?? [];
      list.push(n);
      outLeaves.set(parentId, list);
    } else if (hasInToParent) {
      const list = inLeaves.get(parentId) ?? [];
      list.push(n);
      inLeaves.set(parentId, list);
    }
  }

  const foldedNodeIds = new Set<string>();
  const virtualClusters = new Map<string, { members: Node[]; cluster: GridCluster }>();
  const virtualEdges: Array<{ id: string; source: string; target: string }> = [];

  for (const [parentId, rawLeaves] of outLeaves.entries()) {
    if (rawLeaves.length < leafGridThreshold) continue;
    const sorted = [...rawLeaves].sort(compareNodesForGrid);
    const cluster = buildGridCluster(sorted, dimsMap, direction, maxLeavesPerRow);
    const vid = `__leaf_out__${parentId}`;
    virtualClusters.set(vid, { members: sorted, cluster });
    for (const m of sorted) foldedNodeIds.add(m.id);
    virtualEdges.push({ id: `__edge_out__${parentId}`, source: parentId, target: vid });
  }

  for (const [parentId, rawLeaves] of inLeaves.entries()) {
    if (rawLeaves.length < leafGridThreshold) continue;
    const sorted = [...rawLeaves].sort(compareNodesForGrid);
    const cluster = buildGridCluster(sorted, dimsMap, direction, maxLeavesPerRow);
    const vid = `__leaf_in__${parentId}`;
    virtualClusters.set(vid, { members: sorted, cluster });
    for (const m of sorted) foldedNodeIds.add(m.id);
    virtualEdges.push({ id: `__edge_in__${parentId}`, source: vid, target: parentId });
  }

  // Build reduced ELK graph
  const elkChildren: Array<{ id: string; width: number; height: number }> = [];
  for (const n of compNodes) {
    if (foldedNodeIds.has(n.id)) continue;
    const d = dimsMap.get(n.id)!;
    elkChildren.push({ id: n.id, width: d.width, height: d.height });
  }
  for (const [vid, vc] of virtualClusters.entries()) {
    elkChildren.push({ id: vid, width: vc.cluster.width, height: vc.cluster.height });
  }

  const elkEdges: Array<{ id: string; sources: string[]; targets: string[] }> = [];
  for (const e of compEdges) {
    if (foldedNodeIds.has(e.source) || foldedNodeIds.has(e.target)) continue;
    elkEdges.push({ id: e.id, sources: [e.source], targets: [e.target] });
  }
  for (const ve of virtualEdges) {
    elkEdges.push({ id: ve.id, sources: [ve.source], targets: [ve.target] });
  }

  const layoutOptions: Record<string, string> = {
    "elk.algorithm": "layered",
    "elk.direction": direction === "vertical" ? "DOWN" : "RIGHT",
    "elk.spacing.nodeNode": direction === "vertical" ? "36" : "32",
    "elk.layered.spacing.nodeNodeBetweenLayers": direction === "vertical" ? "76" : "88",
    "elk.spacing.edgeNode": "24",
    "elk.spacing.edgeEdge": "14",
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
    "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
    "elk.layered.layering.strategy": "NETWORK_SIMPLEX",
  };

  if (minimizeCrossings) {
    layoutOptions["elk.layered.crossingMinimization.strategy"] = "LAYER_SWEEP";
    layoutOptions["elk.layered.crossingMinimization.greedySwitch.type"] = "TWO_SIDED";
    layoutOptions["elk.layered.thoroughness"] = "20";
  }

  const laidOut = await elk.layout({
    id: "comp",
    layoutOptions,
    children: elkChildren,
    edges: elkEdges,
  });

  const positions = new Map<string, { x: number; y: number }>();
  for (const child of laidOut.children ?? []) {
    const cx = child.x ?? 0;
    const cy = child.y ?? 0;
    const vc = virtualClusters.get(child.id);
    if (vc) {
      for (const m of vc.members) {
        const off = vc.cluster.offsets.get(m.id)!;
        positions.set(m.id, { x: cx + off.dx, y: cy + off.dy });
      }
    } else if (nodeById.has(child.id)) {
      positions.set(child.id, { x: cx, y: cy });
    }
  }

  // Normalize component coordinates to (0, 0) origin
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [id, p] of positions.entries()) {
    const d = dimsMap.get(id)!;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x + d.width > maxX) maxX = p.x + d.width;
    if (p.y + d.height > maxY) maxY = p.y + d.height;
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { width: 0, height: 0, positions };
  }

  const normalized = new Map<string, { x: number; y: number }>();
  for (const [id, p] of positions.entries()) {
    normalized.set(id, {
      x: Math.round(p.x - minX),
      y: Math.round(p.y - minY),
    });
  }

  return {
    width: Math.ceil(maxX - minX),
    height: Math.ceil(maxY - minY),
    positions: normalized,
  };
}

export async function computeElkLayout(
  nodes: Node[],
  edges: Edge[],
  pinnedIds: Set<string>,
  options: ElkLayoutOptions = {},
): Promise<PositionedPoint[]> {
  if (nodes.length === 0) {
    return [];
  }

  const direction = options.direction ?? "horizontal";
  const minimizeCrossings = options.minimizeCrossings ?? true;
  const leafGridThreshold = Math.max(2, options.leafGridThreshold ?? 4);
  const maxLeavesPerRow = Math.max(2, options.maxLeavesPerRow ?? 4);

  const dimsMap = new Map<string, { width: number; height: number }>();
  for (const node of nodes) {
    dimsMap.set(node.id, estimateExpandedNodeDimensions(node, options));
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const nodeById = new Map<string, Node>(nodes.map((n) => [n.id, n]));
  const validEdges = edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));

  // Build undirected adjacency to partition connected components
  const adj = new Map<string, Set<string>>();
  for (const n of nodes) adj.set(n.id, new Set());
  for (const e of validEdges) {
    if (e.source === e.target) continue;
    adj.get(e.source)?.add(e.target);
    adj.get(e.target)?.add(e.source);
  }

  const visited = new Set<string>();
  const multiComponents: Array<{ nodes: Node[]; edges: Edge[] }> = [];
  const isolatedUnpinned: Node[] = [];

  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    const queue: string[] = [n.id];
    const compIds = new Set<string>();
    visited.add(n.id);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      compIds.add(cur);
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }

    if (compIds.size === 1) {
      if (!pinnedIds.has(n.id)) {
        isolatedUnpinned.push(n);
      }
    } else {
      const compNodes = Array.from(compIds).map((id) => nodeById.get(id)!);
      const compEdges = validEdges.filter((e) => compIds.has(e.source) && compIds.has(e.target));
      multiComponents.push({ nodes: compNodes, edges: compEdges });
    }
  }

  const laidOutComponents: LaidOutComponent[] = [];
  for (const mc of multiComponents) {
    laidOutComponents.push(
      await layoutConnectedComponent(
        mc.nodes,
        mc.edges,
        dimsMap,
        pinnedIds,
        direction,
        minimizeCrossings,
        leafGridThreshold,
        maxLeavesPerRow,
      ),
    );
  }

  if (isolatedUnpinned.length === 1) {
    const only = isolatedUnpinned[0];
    const d = dimsMap.get(only.id)!;
    laidOutComponents.push({
      width: d.width,
      height: d.height,
      positions: new Map([[only.id, { x: 0, y: 0 }]]),
    });
  } else if (isolatedUnpinned.length >= 2) {
    const sorted = [...isolatedUnpinned].sort(compareNodesForGrid);
    const grid = buildGridCluster(sorted, dimsMap, direction, 4);
    const positions = new Map<string, { x: number; y: number }>();
    for (const m of sorted) {
      const off = grid.offsets.get(m.id)!;
      positions.set(m.id, { x: Math.round(off.dx), y: Math.round(off.dy) });
    }
    laidOutComponents.push({
      width: grid.width,
      height: grid.height,
      positions,
    });
  }

  // 2D Target-Width Shelf Packer
  const finalPosMap = new Map<string, { x: number; y: number }>();
  if (laidOutComponents.length > 0) {
    let maxCompW = 0;
    let totalArea = 0;
    for (const comp of laidOutComponents) {
      if (comp.width > maxCompW) maxCompW = comp.width;
      totalArea += (comp.width + COMPONENT_GAP) * (comp.height + COMPONENT_GAP);
    }
    const targetWidth = Math.max(maxCompW, Math.ceil(Math.sqrt(totalArea * TARGET_ASPECT_RATIO)));

    const sortedComps = [...laidOutComponents].sort((a, b) => b.height - a.height);
    let cursorX = 0;
    let cursorY = 0;
    let rowHeight = 0;

    for (const comp of sortedComps) {
      if (cursorX > 0 && cursorX + comp.width > targetWidth) {
        cursorX = 0;
        cursorY += rowHeight + COMPONENT_GAP;
        rowHeight = 0;
      }
      for (const [id, p] of comp.positions.entries()) {
        finalPosMap.set(id, {
          x: Math.round(cursorX + p.x),
          y: Math.round(cursorY + p.y),
        });
      }
      cursorX += comp.width + COMPONENT_GAP;
      if (comp.height > rowHeight) rowHeight = comp.height;
    }
  }

  return nodes.map((node) => {
    const isPinned = pinnedIds.has(node.id);
    if (isPinned) {
      return {
        entity_id: node.id,
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
        pinned: true,
      };
    }
    const next = finalPosMap.get(node.id);
    return {
      entity_id: node.id,
      x: next ? next.x : Math.round(node.position.x),
      y: next ? next.y : Math.round(node.position.y),
      pinned: false,
    };
  });
}
