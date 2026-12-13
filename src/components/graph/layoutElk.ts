import ELK from "elkjs/lib/elk.bundled.js";
import type { Edge, Node } from "@xyflow/react";
import type { LayoutDirection } from "../../theme/appearanceTypes";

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
}

const elk = new ELK();

const DEFAULT_NODE_WIDTH = 235;
const DEFAULT_NODE_HEIGHT = 88;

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
  const fallbackW = options.defaultNodeWidth ?? DEFAULT_NODE_WIDTH;
  const fallbackH = options.defaultNodeHeight ?? DEFAULT_NODE_HEIGHT;

  const layoutOptions: Record<string, string> = {
    "elk.algorithm": "layered",
    "elk.direction": direction === "vertical" ? "DOWN" : "RIGHT",
    "elk.spacing.nodeNode": direction === "vertical" ? "52" : "44",
    "elk.layered.spacing.nodeNodeBetweenLayers": direction === "vertical" ? "92" : "108",
    "elk.spacing.edgeNode": "28",
    "elk.spacing.edgeEdge": "16",
    "elk.separateConnectedComponents": "true",
    "elk.spacing.componentComponent": "72",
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
    children: nodes.map((node) => ({
      id: node.id,
      width: node.measured?.width ?? fallbackW,
      height: node.measured?.height ?? fallbackH,
    })),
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
