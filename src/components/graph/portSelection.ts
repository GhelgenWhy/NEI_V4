import type { LayoutDirection } from "../../theme/appearanceTypes";

export type HandleSide = "top" | "right" | "bottom" | "left";

export interface NodeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OptimalHandlePair {
  sourceHandle: HandleSide;
  targetHandle: HandleSide;
}

export function computeOptimalHandles(
  source: NodeBox,
  target: NodeBox,
  layoutDirection: LayoutDirection = "horizontal",
): OptimalHandlePair {
  const sx = source.x + source.width / 2;
  const sy = source.y + source.height / 2;
  const tx = target.x + target.width / 2;
  const ty = target.y + target.height / 2;

  const dx = tx - sx;
  const dy = ty - sy;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  const nearTie = Math.abs(absDx - absDy) < 20;
  const useHorizontal = nearTie ? layoutDirection === "horizontal" : absDx >= absDy;

  if (useHorizontal) {
    return dx >= 0
      ? { sourceHandle: "right", targetHandle: "left" }
      : { sourceHandle: "left", targetHandle: "right" };
  }

  return dy >= 0
    ? { sourceHandle: "bottom", targetHandle: "top" }
    : { sourceHandle: "top", targetHandle: "bottom" };
}
