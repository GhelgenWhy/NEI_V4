import { memo } from "react";
import { Handle, Position, useViewport, type Node, type NodeProps } from "@xyflow/react";
import type { Entity, TaskAvailability } from "../../api/tauri";

export interface NeiNodeData extends Record<string, unknown> {
  entity: Entity;
  openTaskCount: number;
  availability: TaskAvailability | null;
  pinned: boolean;
}

export type NeiFlowNode = Node<NeiNodeData, "neiNode">;

function statusLabel(entity: Entity, availability: TaskAvailability | null): string {
  if (entity.archived_at) return "archived";
  if (entity.type === "task" && availability) {
    if (availability.state === "blocked") return "blocked";
    if (availability.state === "ready") return "ready";
    if (availability.state === "waiting") {
      return availability.waiting_overdue ? "waiting!" : "waiting";
    }
    if (availability.state === "scheduled_future") return "scheduled";
    return availability.state;
  }
  return entity.status;
}

export const NeiNode = memo(function NeiNode({ data, selected }: NodeProps<NeiFlowNode>) {
  const { zoom } = useViewport();
  const compact = zoom < 0.65;
  const { entity, openTaskCount, availability, pinned } = data;
  const badge = statusLabel(entity, availability);

  return (
    <div
      className={`nei-node ${selected ? "is-selected" : ""} state-${badge}`}
      data-testid={`graph-node-${entity.id}`}
    >
      <Handle type="target" position={Position.Left} className="nei-handle" />

      <div className="nei-node-header">
        <span className="nei-node-type">{entity.type}</span>
        <span className="nei-node-status">{badge}</span>
      </div>

      <div className="nei-node-title" title={entity.title}>
        {entity.title}
      </div>

      {!compact && (
        <div className="nei-node-meta">
          {entity.priority !== null && (
            <span className="nei-node-pill">P{entity.priority}</span>
          )}
          {(entity.type === "project" || entity.type === "goal" || entity.type === "area") && (
            <span className="nei-node-pill">{openTaskCount} open</span>
          )}
          {availability?.state === "blocked" && availability.reasons.length > 0 && (
            <span className="nei-node-pill">
              {availability.reasons.length} blocker(s)
            </span>
          )}
          {pinned && <span className="nei-node-pill">PIN</span>}
        </div>
      )}

      <Handle type="source" position={Position.Right} className="nei-handle" />
    </div>
  );
});
