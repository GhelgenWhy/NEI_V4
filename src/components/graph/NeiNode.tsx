import { memo, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, StickyNote } from "lucide-react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { Entity, TaskAvailability } from "../../api/tauri";
import { useAppearanceStore } from "../../state/appearanceStore";
import { ENTITY_TYPE_ICONS } from "../EntityTypeBadge";

export interface NeiNodeData extends Record<string, unknown> {
  entity: Entity;
  openTaskCount: number;
  availability: TaskAvailability | null;
  pinned: boolean;
  documentMarkdown?: string | null;
  onQuickNoteSave?: (entityId: string, title: string, markdown: string) => void;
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
  if (entity.properties_json?.deactivated === true) return "inactive";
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
  const showTypeIcon = useAppearanceStore((s) => s.config.node.showTypeIcon);
  const showDescriptionAtNearZoom = useAppearanceStore(
    (s) => s.config.node.showDescriptionAtNearZoom,
  );
  const nodeShape = useAppearanceStore((s) => s.config.node.shape);

  const {
    entity,
    openTaskCount,
    availability,
    pinned,
    documentMarkdown,
    onQuickNoteSave,
    childCount = 0,
    hiddenDescendantCount = 0,
    isCollapsed = false,
    onToggleCollapse,
    isDimmed = false,
    isHighlightedNeighbor = false,
  } = data;

  const isQuickNote = entity.properties_json?.quick_note === true;
  const initialNoteBody = documentMarkdown ?? entity.description ?? "";
  const [noteTitle, setNoteTitle] = useState(entity.title);
  const [noteBody, setNoteBody] = useState(initialNoteBody);

  useEffect(() => {
    setNoteTitle(entity.title);
  }, [entity.id, entity.title]);

  useEffect(() => {
    setNoteBody(initialNoteBody);
  }, [entity.id, initialNoteBody]);

  const badge = statusLabel(entity, availability);
  const Icon = ENTITY_TYPE_ICONS[entity.type];
  const entityColorVar = `var(--entity-${entity.type})`;
  const entityTintVar = `var(--entity-${entity.type}-tint)`;
  const hasDesc = showDescriptionAtNearZoom && entity.description.trim().length > 0;

  if (isQuickNote) {
    return (
      <div
        className={[
          "nei-node",
          "nei-quick-note",
          `shape-${nodeShape}`,
          selected ? "is-selected" : "",
          isDimmed ? "is-dimmed" : "",
          isHighlightedNeighbor ? "is-neighbor" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        data-entity-type={entity.type}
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

        <div className="nei-quick-note-header">
          <StickyNote size={12} style={{ color: entityColorVar, flexShrink: 0 }} aria-hidden="true" />
          <input
            type="text"
            className="nei-quick-note-title nodrag nopan"
            value={noteTitle}
            aria-label="Quick note title"
            onChange={(e) => setNoteTitle(e.target.value)}
            onBlur={() => {
              const trimmed = noteTitle.trim() || entity.title;
              if (trimmed !== entity.title || noteBody !== initialNoteBody) {
                onQuickNoteSave?.(entity.id, trimmed, noteBody);
              }
            }}
          />
          {pinned && <span className="nei-node-pill">PIN</span>}
        </div>

        <textarea
          className="nei-quick-note-body nodrag nopan"
          placeholder="Write a quick note..."
          aria-label="Quick note text"
          value={noteBody}
          onChange={(e) => setNoteBody(e.target.value)}
          onBlur={() => {
            const trimmed = noteTitle.trim() || entity.title;
            if (trimmed !== entity.title || noteBody !== initialNoteBody) {
              onQuickNoteSave?.(entity.id, trimmed, noteBody);
            }
          }}
        />
      </div>
    );
  }

  return (
    <div
      className={[
        "nei-node",
        `shape-${nodeShape}`,
        selected ? "is-selected" : "",
        isDimmed ? "is-dimmed" : "",
        isHighlightedNeighbor ? "is-neighbor" : "",
        `state-${badge}`,
      ]
        .filter(Boolean)
        .join(" ")}
      data-entity-type={entity.type}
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
          {showTypeIcon && Icon && <Icon size={10} aria-hidden="true" />}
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

      {hasDesc && (
        <div className="nei-node-desc" title={entity.description}>
          {entity.description}
        </div>
      )}

      <div className="nei-node-meta">
        {entity.priority !== null && (
          <span className="nei-node-pill">P{entity.priority}</span>
        )}
        {(entity.type === "project" || entity.type === "goal" || entity.type === "area") && (
          <span className="nei-node-pill">{openTaskCount} open</span>
        )}
        {availability?.state === "blocked" && availability.reasons.length > 0 && (
          <span className="nei-node-pill is-blocked">
            {availability.reasons.length} blocker(s)
          </span>
        )}
        {pinned && <span className="nei-node-pill">PIN</span>}
      </div>
    </div>
  );
});
