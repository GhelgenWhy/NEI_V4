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
}

const elk = new ELK();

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

  const layoutOptions: Record<string, string> = {
    "elk.algorithm": "layered",
    "elk.direction": direction === "vertical" ? "DOWN" : "RIGHT",
    "elk.spacing.nodeNode": direction === "vertical" ? "56" : "48",
    "elk.layered.spacing.nodeNodeBetweenLayers": direction === "vertical" ? "96" : "112",
    "elk.spacing.edgeNode": "28",
    "elk.spacing.edgeEdge": "16",
    "elk.separateConnectedComponents": "true",
    "elk.spacing.componentComponent": "84",
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  };

  if (minimizeCrossings) {
    layoutOptions["elk.layered.crossingMinimization.strategy"] = "LAYER_SWEEP";
    layoutOptions["elk.layered.crossingMinimization.greedySwitch.type"] = "TWO_SIDED";
    layoutOptions["elk.layered.thoroughness"] = "15";
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const validEdges = edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));

  const graph = {
    id: "root",
    layoutOptions,
    children: nodes.map((node) => {
      const dims = estimateExpandedNodeDimensions(node, options);
      return {
        id: node.id,
        width: dims.width,
        height: dims.height,
      };
    }),
    edges: validEdges.map((edge) => ({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
    })),
  };

  const laidOut = await elk.layout(graph);
  const posMap = new Map<string, { x: number; y: number }>();
  for (const child of laidOut.children ?? []) {
    posMap.set(child.id, {
      x: Math.round(child.x ?? 0),
      y: Math.round(child.y ?? 0),
    });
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
    const next = posMap.get(node.id);
    return {
      entity_id: node.id,
      x: next ? next.x : Math.round(node.position.x),
      y: next ? next.y : Math.round(node.position.y),
      pinned: false,
    };
  });
}
