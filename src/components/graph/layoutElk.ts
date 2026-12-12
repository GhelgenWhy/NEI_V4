import ELK from "elkjs/lib/elk.bundled.js";
import type { Edge, Node } from "@xyflow/react";

export interface PositionedPoint {
  entity_id: string;
  x: number;
  y: number;
  pinned: boolean;
}

const elk = new ELK();

const DEFAULT_NODE_WIDTH = 220;
const DEFAULT_NODE_HEIGHT = 76;

export async function computeElkLayout(
  nodes: Node[],
  edges: Edge[],
  pinnedIds: Set<string>,
): Promise<PositionedPoint[]> {
  if (nodes.length === 0) {
    return [];
  }

  const graph = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.spacing.nodeNode": "42",
      "elk.layered.spacing.nodeNodeBetweenLayers": "84",
      "elk.edgeRouting": "ORTHOGONAL",
    },
    children: nodes.map((node) => ({
      id: node.id,
      width: node.measured?.width ?? DEFAULT_NODE_WIDTH,
      height: node.measured?.height ?? DEFAULT_NODE_HEIGHT,
    })),
    edges: edges.map((edge) => ({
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
