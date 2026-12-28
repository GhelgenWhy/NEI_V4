import { memo, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Image as ImageIcon, StickyNote } from "lucide-react";
import { Handle, NodeResizer, Position, type Node, type NodeProps } from "@xyflow/react";
import type { ChildRollup, Entity, TaskAvailability } from "../../api/tauri";
import { useAppearanceStore } from "../../state/appearanceStore";
import { ENTITY_TYPE_ICONS } from "../EntityTypeBadge";
import {
  CANVAS_COLOR_PALETTE,
  getCanvasColor,
  getCanvasKind,
  getCanvasShapeVariant,
  isStatelessEntityType,
  loadCachedAttachmentDataUrl,
  type CanvasShapeVariant,
} from "./canvasVisuals";

export interface NeiNodeData extends Record<string, unknown> {
  entity: Entity;
  openTaskCount: number;
  availability: TaskAvailability | null;
  childRollup?: ChildRollup | null;
  createdByType?: string | null;
  pinned: boolean;
  isCut?: boolean;
  documentMarkdown?: string | null;
  onQuickNoteSave?: (entityId: string, title: string, markdown: string) => void;
  onCanvasVisualUpdate?: (
    entityId: string,
    patch: { title?: string; markdown?: string; color?: string; shape?: CanvasShapeVariant },
  ) => void;
  onCanvasResizeEnd?: (entityId: string, width: number, height: number) => void;
  childCount?: number;
  hiddenDescendantCount?: number;
  isCollapsed?: boolean;
  onToggleCollapse?: (entityId: string) => void;
  isDimmed?: boolean;
  isHighlightedNeighbor?: boolean;
}

export type NeiFlowNode = Node<NeiNodeData, "neiNode">;

function statusLabel(
  entity: Entity,
  availability: TaskAvailability | null,
  childRollup?: ChildRollup | null,
): string {
  if (entity.archived_at) return "archived";
  if (entity.properties_json?.deactivated === true) return "inactive";
  if (isStatelessEntityType(entity.type)) return "";

  if (
    childRollup &&
    childRollup.total > 0 &&
    entity.status !== "cancelled" &&
    entity.status !== "on_hold"
  ) {
    return childRollup.derived_status;
  }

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

function FourSideHandles() {
  return (
    <>
      <Handle id="top" type="source" position={Position.Top} className="nei-handle nei-handle-top" />
      <Handle id="right" type="source" position={Position.Right} className="nei-handle nei-handle-right" />
      <Handle id="bottom" type="source" position={Position.Bottom} className="nei-handle nei-handle-bottom" />
      <Handle id="left" type="source" position={Position.Left} className="nei-handle nei-handle-left" />
    </>
  );
}

function ColorPickerBar({
  activeColor,
  onPick,
}: {
  activeColor: string;
  onPick: (hex: string) => void;
}) {
  return (
    <div className="nei-canvas-color-bar nodrag nopan" aria-label="Card color">
      {CANVAS_COLOR_PALETTE.map((c) => (
        <button
          key={c.id}
          type="button"
          className={`nei-canvas-color-dot ${activeColor.toLowerCase() === c.hex.toLowerCase() ? "is-active" : ""}`}
          style={{ backgroundColor: c.hex }}
          title={c.label}
          aria-label={`Color ${c.label}`}
          onClick={(e) => {
            e.stopPropagation();
            onPick(c.hex);
          }}
        />
      ))}
    </div>
  );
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
    childRollup = null,
    createdByType = null,
    pinned,
    isCut = false,
    documentMarkdown,
    onQuickNoteSave,
    onCanvasVisualUpdate,
    onCanvasResizeEnd,
    childCount = 0,
    hiddenDescendantCount = 0,
    isCollapsed = false,
    onToggleCollapse,
    isDimmed = false,
    isHighlightedNeighbor = false,
  } = data;

  const canvasKind = getCanvasKind(entity);
  const canvasColor = getCanvasColor(entity);
  const shapeVariant = getCanvasShapeVariant(entity);
  const initialNoteBody = documentMarkdown ?? entity.description ?? "";

  const [noteTitle, setNoteTitle] = useState(entity.title);
  const [noteBody, setNoteBody] = useState(initialNoteBody);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageErr, setImageErr] = useState<string | null>(null);

  useEffect(() => {
    setNoteTitle(entity.title);
  }, [entity.id, entity.title]);

  useEffect(() => {
    setNoteBody(initialNoteBody);
  }, [entity.id, initialNoteBody]);

  const imagePath =
    canvasKind === "image" && typeof entity.properties_json?.image_path === "string"
      ? entity.properties_json.image_path
      : null;
  const imageMime =
    canvasKind === "image" && typeof entity.properties_json?.image_mime === "string"
      ? entity.properties_json.image_mime
      : "image/png";

  useEffect(() => {
    if (canvasKind !== "image" || !imagePath) {
      setImageUrl(null);
      setImageErr(null);
      return;
    }
    let cancelled = false;
    setImageErr(null);
    loadCachedAttachmentDataUrl(imagePath, imageMime)
      .then((url) => {
        if (!cancelled) setImageUrl(url);
      })
      .catch((err) => {
        if (!cancelled) setImageErr(err instanceof Error ? err.message : "Failed to load image");
      });
    return () => {
      cancelled = true;
    };
  }, [canvasKind, imagePath, imageMime]);

  const saveVisual = (patch: {
    title?: string;
    markdown?: string;
    color?: string;
    shape?: CanvasShapeVariant;
  }) => {
    if (onCanvasVisualUpdate) {
      onCanvasVisualUpdate(entity.id, patch);
    } else if (patch.title !== undefined || patch.markdown !== undefined) {
      onQuickNoteSave?.(
        entity.id,
        patch.title ?? entity.title,
        patch.markdown ?? initialNoteBody,
      );
    }
  };

  const commonClasses = [
    "nei-node",
    `shape-${nodeShape}`,
    selected ? "is-selected" : "",
    isDimmed ? "is-dimmed" : "",
    isHighlightedNeighbor ? "is-neighbor" : "",
    isCut ? "is-cut" : "",
  ];

  // 1. Sticky note (includes legacy quick_note: true)
  if (canvasKind === "sticky") {
    return (
      <div
        className={[...commonClasses, "nei-quick-note"].filter(Boolean).join(" ")}
        data-entity-type={entity.type}
        data-canvas-kind="sticky"
        data-testid={`graph-node-${entity.id}`}
        style={{
          borderLeftColor: canvasColor,
          backgroundColor: `color-mix(in srgb, ${canvasColor} 14%, var(--bg-panel))`,
          ...(selected ? { boxShadow: `0 0 0 2px ${canvasColor}` } : {}),
        }}
      >
        <NodeResizer
          isVisible={Boolean(selected)}
          minWidth={180}
          minHeight={110}
          color={canvasColor}
          onResizeEnd={(_e, params) => {
            onCanvasResizeEnd?.(entity.id, Math.round(params.width), Math.round(params.height));
          }}
        />
        <FourSideHandles />
        {selected && (
          <ColorPickerBar
            activeColor={canvasColor}
            onPick={(hex) => saveVisual({ color: hex })}
          />
        )}

        <div className="nei-quick-note-header">
          <StickyNote size={12} style={{ color: canvasColor, flexShrink: 0 }} aria-hidden="true" />
          <input
            type="text"
            className="nei-quick-note-title nodrag nopan"
            value={noteTitle}
            aria-label="Quick note title"
            onChange={(e) => setNoteTitle(e.target.value)}
            onBlur={() => {
              const trimmed = noteTitle.trim() || entity.title;
              if (trimmed !== entity.title || noteBody !== initialNoteBody) {
                saveVisual({ title: trimmed, markdown: noteBody });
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
              saveVisual({ title: trimmed, markdown: noteBody });
            }
          }}
        />
      </div>
    );
  }

  // 2. Direct Image Card
  if (canvasKind === "image") {
    return (
      <div
        className={[...commonClasses, "nei-image-node"].filter(Boolean).join(" ")}
        data-entity-type={entity.type}
        data-canvas-kind="image"
        data-testid={`graph-node-${entity.id}`}
        style={selected ? { boxShadow: `0 0 0 2px var(--accent)` } : undefined}
      >
        <NodeResizer
          isVisible={Boolean(selected)}
          minWidth={140}
          minHeight={100}
          keepAspectRatio={false}
          color="var(--accent)"
          onResizeEnd={(_e, params) => {
            onCanvasResizeEnd?.(entity.id, Math.round(params.width), Math.round(params.height));
          }}
        />
        <FourSideHandles />

        <div className="nei-image-stage">
          {imageUrl ? (
            <img src={imageUrl} alt={entity.title} className="nei-image-el" draggable={false} />
          ) : imageErr ? (
            <div className="nei-image-placeholder is-error">{imageErr}</div>
          ) : (
            <div className="nei-image-placeholder">
              <ImageIcon size={20} aria-hidden="true" />
              <span>Loading image…</span>
            </div>
          )}
        </div>

        <input
          type="text"
          className="nei-image-caption nodrag nopan"
          value={noteTitle}
          aria-label="Image caption"
          onChange={(e) => setNoteTitle(e.target.value)}
          onBlur={() => {
            const trimmed = noteTitle.trim() || entity.title;
            if (trimmed !== entity.title) {
              saveVisual({ title: trimmed });
            }
          }}
        />
      </div>
    );
  }

  // 3. Figma-style Shape Node
  if (canvasKind === "shape") {
    return (
      <div
        className={[
          ...commonClasses,
          "nei-shape-node",
          `nei-shape-${shapeVariant}`,
        ]
          .filter(Boolean)
          .join(" ")}
        data-entity-type={entity.type}
        data-canvas-kind="shape"
        data-testid={`graph-node-${entity.id}`}
        style={{
          borderColor: canvasColor,
          backgroundColor: `color-mix(in srgb, ${canvasColor} 18%, var(--bg-panel))`,
          ...(selected ? { boxShadow: `0 0 0 2px ${canvasColor}` } : {}),
        }}
      >
        <NodeResizer
          isVisible={Boolean(selected)}
          minWidth={100}
          minHeight={64}
          color={canvasColor}
          onResizeEnd={(_e, params) => {
            onCanvasResizeEnd?.(entity.id, Math.round(params.width), Math.round(params.height));
          }}
        />
        <FourSideHandles />
        {selected && (
          <ColorPickerBar
            activeColor={canvasColor}
            onPick={(hex) => saveVisual({ color: hex })}
          />
        )}
        <textarea
          className="nei-shape-text nodrag nopan"
          value={noteTitle}
          aria-label="Shape text"
          placeholder="Label…"
          onChange={(e) => setNoteTitle(e.target.value)}
          onBlur={() => {
            const trimmed = noteTitle.trim() || entity.title;
            if (trimmed !== entity.title) {
              saveVisual({ title: trimmed });
            }
          }}
        />
      </div>
    );
  }

  // 4. Frameless Freeform Text Block
  if (canvasKind === "text") {
    return (
      <div
        className={[...commonClasses, "nei-text-node"].filter(Boolean).join(" ")}
        data-entity-type={entity.type}
        data-canvas-kind="text"
        data-testid={`graph-node-${entity.id}`}
        style={{
          color: canvasColor,
          ...(selected ? { outline: `1px dashed ${canvasColor}` } : {}),
        }}
      >
        <NodeResizer
          isVisible={Boolean(selected)}
          minWidth={100}
          minHeight={36}
          color={canvasColor}
          onResizeEnd={(_e, params) => {
            onCanvasResizeEnd?.(entity.id, Math.round(params.width), Math.round(params.height));
          }}
        />
        <FourSideHandles />
        {selected && (
          <ColorPickerBar
            activeColor={canvasColor}
            onPick={(hex) => saveVisual({ color: hex })}
          />
        )}
        <textarea
          className="nei-free-text-input nodrag nopan"
          value={noteTitle}
          aria-label="Canvas text"
          placeholder="Type text…"
          style={{ color: canvasColor }}
          onChange={(e) => setNoteTitle(e.target.value)}
          onBlur={() => {
            const trimmed = noteTitle.trim() || entity.title;
            if (trimmed !== entity.title) {
              saveVisual({ title: trimmed });
            }
          }}
        />
      </div>
    );
  }

  // 5. Figma-style Section Frame
  if (canvasKind === "frame") {
    return (
      <div
        className={[...commonClasses, "nei-frame-node"].filter(Boolean).join(" ")}
        data-entity-type={entity.type}
        data-canvas-kind="frame"
        data-testid={`graph-node-${entity.id}`}
        style={{
          borderColor: canvasColor,
          backgroundColor: `color-mix(in srgb, ${canvasColor} 8%, transparent)`,
        }}
      >
        <NodeResizer
          isVisible={Boolean(selected)}
          minWidth={240}
          minHeight={160}
          color={canvasColor}
          onResizeEnd={(_e, params) => {
            onCanvasResizeEnd?.(entity.id, Math.round(params.width), Math.round(params.height));
          }}
        />
        <FourSideHandles />
        {selected && (
          <ColorPickerBar
            activeColor={canvasColor}
            onPick={(hex) => saveVisual({ color: hex })}
          />
        )}
        <div className="nei-frame-header" style={{ color: canvasColor }}>
          <input
            type="text"
            className="nei-frame-title nodrag nopan"
            value={noteTitle}
            aria-label="Frame title"
            style={{ color: canvasColor }}
            onChange={(e) => setNoteTitle(e.target.value)}
            onBlur={() => {
              const trimmed = noteTitle.trim() || entity.title;
              if (trimmed !== entity.title) {
                saveVisual({ title: trimmed });
              }
            }}
          />
        </div>
      </div>
    );
  }

  // Standard Entity Card
  const badge = statusLabel(entity, availability, childRollup);
  const Icon = ENTITY_TYPE_ICONS[entity.type];
  const entityColorVar = `var(--entity-${entity.type})`;
  const entityTintVar = `var(--entity-${entity.type}-tint)`;
  const hasDesc = showDescriptionAtNearZoom && entity.description.trim().length > 0;
  const rollupTooltip =
    childRollup && childRollup.total > 0
      ? `Derived from children: ${childRollup.done}/${childRollup.total} done · ${childRollup.in_progress} active · ${childRollup.ready} ready · ${childRollup.waiting} waiting · ${childRollup.blocked} blocked`
      : undefined;
  const progressPct =
    childRollup && childRollup.total > 0
      ? Math.round((childRollup.done / childRollup.total) * 100)
      : 0;

  return (
    <div
      className={[...commonClasses, badge ? `state-${badge}` : ""].filter(Boolean).join(" ")}
      data-entity-type={entity.type}
      data-testid={`graph-node-${entity.id}`}
      style={{
        borderLeftColor: entityColorVar,
        ...(selected ? { boxShadow: `0 0 0 2px ${entityColorVar}` } : {}),
      }}
    >
      <FourSideHandles />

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
          {badge && (
            <span className={`nei-node-status state-${badge}`} title={rollupTooltip}>
              {badge}
            </span>
          )}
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
        {childRollup && childRollup.total > 0 ? (
          <span className="nei-node-pill" title={rollupTooltip}>
            {childRollup.done}/{childRollup.total} done
          </span>
        ) : (
          (entity.type === "project" || entity.type === "goal" || entity.type === "area") && (
            <span className="nei-node-pill">{openTaskCount} open</span>
          )
        )}
        {availability?.state === "blocked" && availability.reasons.length > 0 && (
          <span className="nei-node-pill is-blocked">
            {availability.reasons.length} blocker(s)
          </span>
        )}
        {pinned && <span className="nei-node-pill">PIN</span>}
        {createdByType === "agent" && (
          <span className="nei-node-pill" title="Created by AI agent">
            AI
          </span>
        )}
      </div>

      {childRollup && childRollup.total > 0 && (
        <div className="nei-node-progress" aria-hidden="true">
          <div
            className="nei-node-progress-fill"
            style={{
              width: `${progressPct}%`,
              backgroundColor:
                childRollup.derived_status === "completed"
                  ? "var(--status-done, var(--status-ready))"
                  : childRollup.derived_status === "blocked"
                    ? "var(--status-blocked)"
                    : entityColorVar,
            }}
          />
        </div>
      )}
    </div>
  );
});
