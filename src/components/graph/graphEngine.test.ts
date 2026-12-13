import { describe, expect, it } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import { computeElkLayout } from "./layoutElk";
import { computeOptimalHandles } from "./portSelection";

describe("Graph Engine Geometry & Layout", () => {
  it("selects optimal handles on all four sides based on relative position and layout direction", () => {
    const src = { x: 200, y: 200, width: 200, height: 80 };

    expect(
      computeOptimalHandles(src, { x: 520, y: 200, width: 200, height: 80 }, "horizontal"),
    ).toEqual({ sourceHandle: "right", targetHandle: "left" });

    expect(
      computeOptimalHandles(src, { x: -120, y: 200, width: 200, height: 80 }, "horizontal"),
    ).toEqual({ sourceHandle: "left", targetHandle: "right" });

    expect(
      computeOptimalHandles(src, { x: 200, y: 420, width: 200, height: 80 }, "vertical"),
    ).toEqual({ sourceHandle: "bottom", targetHandle: "top" });

    expect(
      computeOptimalHandles(src, { x: 200, y: -40, width: 200, height: 80 }, "vertical"),
    ).toEqual({ sourceHandle: "top", targetHandle: "bottom" });

    // Near diagonal tie respects layoutDirection
    expect(
      computeOptimalHandles(src, { x: 350, y: 350, width: 200, height: 80 }, "horizontal"),
    ).toEqual({ sourceHandle: "right", targetHandle: "left" });
    expect(
      computeOptimalHandles(src, { x: 350, y: 350, width: 200, height: 80 }, "vertical"),
    ).toEqual({ sourceHandle: "bottom", targetHandle: "top" });
  });

  it("computes horizontal and vertical ELK layouts while preserving pinned node positions", async () => {
    const nodes: Node[] = [
      { id: "a", position: { x: 0, y: 0 }, data: {} },
      { id: "b", position: { x: 0, y: 0 }, data: {} },
      { id: "c", position: { x: 999, y: 777 }, data: {} },
    ];
    const edges: Edge[] = [
      { id: "e1", source: "a", target: "b" },
      { id: "e2", source: "b", target: "c" },
    ];
    const pinned = new Set(["c"]);

    const horiz = await computeElkLayout(nodes, edges, pinned, {
      direction: "horizontal",
      minimizeCrossings: true,
    });
    const hA = horiz.find((p) => p.entity_id === "a")!;
    const hB = horiz.find((p) => p.entity_id === "b")!;
    const hC = horiz.find((p) => p.entity_id === "c")!;
    expect(hB.x).toBeGreaterThan(hA.x);
    expect(hC).toEqual({ entity_id: "c", x: 999, y: 777, pinned: true });

    const vert = await computeElkLayout(nodes, edges, pinned, {
      direction: "vertical",
      minimizeCrossings: true,
    });
    const vA = vert.find((p) => p.entity_id === "a")!;
    const vB = vert.find((p) => p.entity_id === "b")!;
    const vC = vert.find((p) => p.entity_id === "c")!;
    expect(vB.y).toBeGreaterThan(vA.y);
    expect(vC).toEqual({ entity_id: "c", x: 999, y: 777, pinned: true });
  });
});
