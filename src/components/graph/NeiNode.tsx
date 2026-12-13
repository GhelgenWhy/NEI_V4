import { memo } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Handle, Position, useViewport, type Node, type NodeProps } from "@xyflow/react";
import type { Entity, TaskAvailability } from "../../api/tauri";
import { useAppearanceStore } from "../../state/appearanceStore";
import { ENTITY_TYPE_ICONS } from "../EntityTypeBadge";

export interface NeiNodeData extends Record<string, unknown> {
  entity: Entity;
  openTaskCount: number;
  availability: TaskAvailability | null;
  pinned: boolean;
  childCount?: number;
  hiddenDescendantCount?: number;
  isCollapsed?: boolean;
  onToggleCollapse?: (entityId: string) => void;
  isDimmed?: boolean;
  isHighlightedNeighbor?: boolean;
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
  const nodeCfg = useAppearanceStore((s) => s.config.node);
  const semanticZoom = useAppearanceStore((s) => s.config.graph.semanticZoom);

  const zoomTier: "far" | "medium" | "near" = !semanticZoom
    ? "medium"
    : zoom < 0.52
      ? "far"
      : zoom >= 1.05
        ? "near"
        : "medium";

  const {
    entity,
    openTaskCount,
    availability,
    pinned,
    childCount = 0,
    hiddenDescendantCount = 0,
    isCollapsed = false,
    onToggleCollapse,
    isDimmed = false,
    isHighlightedNeighbor = false,
  } = data;

  const badge = statusLabel(entity, availability);
  const Icon = ENTITY_TYPE_ICONS[entity.type];
  const entityColorVar = `var(--entity-${entity.type})`;
  const entityTintVar = `var(--entity-${entity.type}-tint)`;

  return (
    <div
      className={[
        "nei-node",
        `zoom-${zoomTier}`,
        `shape-${nodeCfg.shape}`,
        selected ? "is-selected" : "",
        isDimmed ? "is-dimmed" : "",
        isHighlightedNeighbor ? "is-neighbor" : "",
        `state-${badge}`,
      ]
        .filter(Boolean)
        .join(" ")}
      data-entity-type={entity.type}
      data-zoom-tier={zoomTier}
      data-testid={`graph-node-${entity.id}`}
      style={{
        borderLeftColor: entityColorVar,
        ...(selected ? { boxShadow: `0 0 0 2px ${entityColorVar}` } : {}),
      }}
    >
      <Handle id="top" type="source" position={Position.Top} className="nei-handle nei-handle-top" />
      <Handle id="right" type="source" position={Position.Right} className="nei-handle nei-handle-right" />
      <Handle id="bottom" type="source" position={Position.Bottom} className="nei-handle nei-handle-bottom" />
      <Handle id="left" type="source" position={Position.Left} className="nei-handle nei-handle-left" />

      <div className="nei-node-header">
        <span
          className="nei-node-type-chip"
          style={{
            color: entityColorVar,
            backgroundColor: entityTintVar,
            borderColor: entityColorVar,
          }}
        >
          {nodeCfg.showTypeIcon && Icon && <Icon size={10} aria-hidden="true" />}
          <span className="nei-node-type">{entity.type}</span>
        </span>

        <div className="nei-node-header-right">
          {childCount > 0 && onToggleCollapse && (
            <button
              type="button"
              className="nei-node-collapse-btn nodrag nopan"
              aria-label={isCollapsed ? "Expand group" : "Collapse group"}
              aria-expanded={!isCollapsed}
              title={
                isCollapsed
                  ? `Expand ${hiddenDescendantCount} hidden children`
                  : `Collapse ${childCount} direct children`
              }
              onClick={(e) => {
                e.stopPropagation();
                onToggleCollapse(entity.id);
              }}
            >
              {isCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
              {isCollapsed && hiddenDescendantCount > 0 && <span>+{hiddenDescendantCount}</span>}
            </button>
          )}
          <span className={`nei-node-status state-${badge}`}>{badge}</span>
        </div>
      </div>

      <div className="nei-node-title" title={entity.title}>
        {entity.title}
      </div>

      {zoomTier === "near" && nodeCfg.showDescriptionAtNearZoom && entity.description.trim() && (
        <div className="nei-node-desc" title={entity.description}>
          {entity.description}
        </div>
      )}

      {zoomTier !== "far" && (
        <div className="nei-node-meta">
          {entity.priority !== null && (
            <span className="nei-node-pill">P{entity.priority}</span>
          )}
          {(entity.type === "project" || entity.type === "goal" || entity.type === "area") && (
            <span className="nei-node-pill">{openTaskCount} open</span>
          )}
          {availability?.state === "blocked" && availability.reasons.length > 0 && (
            <span className="nei-node-pill is-blocked">
              {zoomTier === "near"
                ? availability.reasons[0]
                : `${availability.reasons.length} blocker(s)`}
            </span>
          )}
          {pinned && <span className="nei-node-pill">PIN</span>}
        </div>
      )}
    </div>
  );
});
