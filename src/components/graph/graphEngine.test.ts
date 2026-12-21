import { describe, expect, it } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import { computeElkLayout, estimateExpandedNodeDimensions } from "./layoutElk";
import { computeOptimalHandles } from "./portSelection";
import type { Entity } from "../../api/tauri";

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

  it("estimates expanded near-zoom dimensions and avoids overlap even when nodes are measured in far zoom", async () => {
    const makeEntity = (id: string, title: string, description: string): Entity => ({
      id,
      type: "project",
      title,
      description,
      status: "active",
      priority: 1,
      properties_json: {},
      created_at: "2026-12-13T00:00:00Z",
      updated_at: "2026-12-13T00:00:00Z",
      archived_at: null,
      revision: 1,
    });

    const farMeasuredNodes: Node[] = [
      {
        id: "root",
        position: { x: 0, y: 0 },
        measured: { width: 200, height: 54 },
        data: {
          entity: makeEntity("root", "Root Area Workspace", "Core area with detailed description"),
          openTaskCount: 4,
          availability: null,
          pinned: false,
          childCount: 3,
        },
      },
      {
        id: "n1",
        position: { x: 0, y: 0 },
        measured: { width: 200, height: 54 },
        data: {
          entity: makeEntity(
            "n1",
            "Very long project title that wraps across two lines inside card",
            "Extended description explaining milestones, blockers, and technical details in near zoom",
          ),
          openTaskCount: 5,
          availability: null,
          pinned: true,
        },
      },
      {
        id: "n2",
        position: { x: 0, y: 0 },
        measured: { width: 200, height: 54 },
        data: {
          entity: makeEntity(
            "n2",
            "Another detailed project card with long Cyrillic title",
            "Подробное описание проекта для проверки отсутствия наезда узлов при приближении",
          ),
          openTaskCount: 2,
          availability: null,
          pinned: false,
        },
      },
      {
        id: "n3",
        position: { x: 0, y: 0 },
        measured: { width: 200, height: 54 },
        data: {
          entity: makeEntity(
            "n3",
            "Third sibling card with description and meta pills",
            "Another multi-line detail description that enlarges height at near zoom",
          ),
          openTaskCount: 1,
          availability: null,
          pinned: false,
        },
      },
    ];

    const expandedN1 = estimateExpandedNodeDimensions(farMeasuredNodes[1], {
      nodeSize: "medium",
      nodeDensity: "comfortable",
      includeNearDetails: true,
    });
    expect(expandedN1.width).toBeGreaterThan(200);
    expect(expandedN1.height).toBeGreaterThan(120);

    const edges: Edge[] = [
      { id: "e-1", source: "root", target: "n1" },
      { id: "e-2", source: "root", target: "n2" },
      { id: "e-3", source: "root", target: "n3" },
    ];

    for (const direction of ["horizontal", "vertical"] as const) {
      const laidOut = await computeElkLayout(farMeasuredNodes, edges, new Set(), {
        direction,
        minimizeCrossings: true,
        nodeSize: "medium",
        nodeDensity: "comfortable",
        includeNearDetails: true,
      });

      const rects = laidOut.map((pt) => {
        const node = farMeasuredNodes.find((n) => n.id === pt.entity_id)!;
        const dims = estimateExpandedNodeDimensions(node, {
          nodeSize: "medium",
          nodeDensity: "comfortable",
          includeNearDetails: true,
        });
        return {
          id: pt.entity_id,
          left: pt.x,
          top: pt.y,
          right: pt.x + dims.width,
          bottom: pt.y + dims.height,
        };
      });

      for (let i = 0; i < rects.length; i += 1) {
        for (let j = i + 1; j < rects.length; j += 1) {
          const a = rects[i];
          const b = rects[j];
          const overlapsX = a.left < b.right && a.right > b.left;
          const overlapsY = a.top < b.bottom && a.bottom > b.top;
          expect(overlapsX && overlapsY).toBe(false);
        }
      }
    }
  });

  it("folds high fan-out pure leaves into compact grids while preserving dependency chains", async () => {
    const makeEntity = (id: string, type: Entity["type"], title: string): Entity => ({
      id,
      type,
      title,
      description: "",
      status: type === "project" ? "active" : "todo",
      priority: 1,
      properties_json: {},
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      archived_at: null,
      revision: 1,
    });

    const nodes: Node[] = [
      { id: "proj", position: { x: 0, y: 0 }, data: { entity: makeEntity("proj", "project", "Main Project") } },
      ...Array.from({ length: 16 }, (_, i) => ({
        id: `leaf-${i + 1}`,
        position: { x: 0, y: 0 },
        data: { entity: makeEntity(`leaf-${i + 1}`, "task", `Leaf Task ${i + 1}`) },
      })),
      { id: "dep-1", position: { x: 0, y: 0 }, data: { entity: makeEntity("dep-1", "task", "Chain 1") } },
      { id: "dep-2", position: { x: 0, y: 0 }, data: { entity: makeEntity("dep-2", "task", "Chain 2") } },
      { id: "dep-3", position: { x: 0, y: 0 }, data: { entity: makeEntity("dep-3", "task", "Chain 3") } },
    ];

    const edges: Edge[] = [
      ...Array.from({ length: 16 }, (_, i) => ({
        id: `e-leaf-${i + 1}`,
        source: "proj",
        target: `leaf-${i + 1}`,
      })),
      { id: "e-dep-root", source: "proj", target: "dep-1" },
      { id: "e-dep-12", source: "dep-1", target: "dep-2" },
      { id: "e-dep-23", source: "dep-2", target: "dep-3" },
    ];

    for (const direction of ["vertical", "horizontal"] as const) {
      const laidOut = await computeElkLayout(nodes, edges, new Set(), {
        direction,
        minimizeCrossings: true,
        nodeSize: "medium",
        nodeDensity: "comfortable",
        includeNearDetails: true,
      });

      const byId = new Map(laidOut.map((p) => [p.entity_id, p]));
      const rects = laidOut.map((pt) => {
        const node = nodes.find((n) => n.id === pt.entity_id)!;
        const dims = estimateExpandedNodeDimensions(node, {
          nodeSize: "medium",
          nodeDensity: "comfortable",
          includeNearDetails: true,
        });
        return {
          id: pt.entity_id,
          left: pt.x,
          top: pt.y,
          right: pt.x + dims.width,
          bottom: pt.y + dims.height,
        };
      });

      for (let i = 0; i < rects.length; i += 1) {
        for (let j = i + 1; j < rects.length; j += 1) {
          const a = rects[i];
          const b = rects[j];
          const overlapsX = a.left < b.right && a.right > b.left;
          const overlapsY = a.top < b.bottom && a.bottom > b.top;
          expect(overlapsX && overlapsY).toBe(false);
        }
      }

      const totalWidth = Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left));
      const totalHeight = Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top));
      const proj = byId.get("proj")!;
      const dep1 = byId.get("dep-1")!;
      const dep2 = byId.get("dep-2")!;
      const dep3 = byId.get("dep-3")!;
      const leaves = Array.from({ length: 16 }, (_, i) => byId.get(`leaf-${i + 1}`)!);

      if (direction === "vertical") {
        expect(totalWidth).toBeLessThan(1800);
        const uniqueLeafY = new Set(leaves.map((l) => l.y)).size;
        expect(uniqueLeafY).toBeGreaterThanOrEqual(3);
        for (const l of leaves) expect(l.y).toBeGreaterThan(proj.y);
        expect(dep2.y).toBeGreaterThan(dep1.y);
        expect(dep3.y).toBeGreaterThan(dep2.y);
      } else {
        expect(totalHeight).toBeLessThan(1400);
        const uniqueLeafX = new Set(leaves.map((l) => l.x)).size;
        expect(uniqueLeafX).toBeGreaterThanOrEqual(3);
        for (const l of leaves) expect(l.x).toBeGreaterThan(proj.x);
        expect(dep2.x).toBeGreaterThan(dep1.x);
        expect(dep3.x).toBeGreaterThan(dep2.x);
      }
    }
  });

  it("packs multiple disconnected components and isolated nodes into a balanced 2D layout", async () => {
    const makeEntity = (id: string, type: Entity["type"], title: string): Entity => ({
      id,
      type,
      title,
      description: "",
      status: type === "project" ? "active" : "todo",
      priority: null,
      properties_json: {},
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      archived_at: null,
      revision: 1,
    });

    const nodes: Node[] = [];
    const edges: Edge[] = [];
    for (let c = 1; c <= 3; c += 1) {
      const pid = `c${c}-proj`;
      nodes.push({ id: pid, position: { x: 0, y: 0 }, data: { entity: makeEntity(pid, "project", `Project ${c}`) } });
      for (let l = 1; l <= 6; l += 1) {
        const lid = `c${c}-leaf-${l}`;
        nodes.push({ id: lid, position: { x: 0, y: 0 }, data: { entity: makeEntity(lid, "task", `Task ${c}.${l}`) } });
        edges.push({ id: `e-${pid}-${lid}`, source: pid, target: lid });
      }
    }
    for (let i = 1; i <= 6; i += 1) {
      const nid = `iso-${i}`;
      nodes.push({ id: nid, position: { x: 0, y: 0 }, data: { entity: makeEntity(nid, "note", `Note ${i}`) } });
    }

    const laidOut = await computeElkLayout(nodes, edges, new Set(), {
      direction: "vertical",
      minimizeCrossings: true,
    });

    const rects = laidOut.map((pt) => {
      const node = nodes.find((n) => n.id === pt.entity_id)!;
      const dims = estimateExpandedNodeDimensions(node);
      return {
        id: pt.entity_id,
        left: pt.x,
        top: pt.y,
        right: pt.x + dims.width,
        bottom: pt.y + dims.height,
      };
    });

    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const a = rects[i];
        const b = rects[j];
        const overlapsX = a.left < b.right && a.right > b.left;
        const overlapsY = a.top < b.bottom && a.bottom > b.top;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }

    const totalWidth = Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left));
    const totalHeight = Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top));
    expect(totalWidth).toBeLessThan(2600);
    expect(totalHeight).toBeLessThan(2200);
    const aspect = totalWidth / totalHeight;
    expect(aspect).toBeGreaterThan(0.5);
    expect(aspect).toBeLessThan(3.0);
  });
});
