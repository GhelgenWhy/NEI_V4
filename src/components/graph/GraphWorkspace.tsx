import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Background,
  ConnectionMode,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useNodesState,
  useReactFlow,
  useViewportStore,
  type Connection,
  type Edge,
  type OnNodeDrag,
  type OnSelectionChangeParams,
  type Viewport,
} from "@xyflow/react";
import {
  attachmentAddBytes,
  demoSeed,
  documentGet,
  documentSave,
  entityActivate,
  entityArchive,
  entityCreate,
  entityDeactivate,
  entityDeletePermanently,
  entityGet,
  entityList,
  entityTrash,
  entityUpdate,
  formatApiError,
  graphQuery,
  isEntityDeactivated,
  relationCreate,
  relationDelete,
  workspaceCreate,
  workspaceDelete,
  workspaceGet,
  workspaceList,
  workspaceRemovePosition,
  workspaceSavePositions,
  workspaceUpdate,
  type CanvasPosition,
  type Entity,
  type EntityType,
  type Relation,
  type RelationType,
  type Workspace,
} from "../../api/tauri";
import { useAppearanceStore } from "../../state/appearanceStore";
import { useBoardClipboardStore } from "../../state/boardClipboardStore";
import { openContextMenu, type ContextMenuItem } from "../../state/contextMenuStore";
import { useUiStore } from "../../state/uiStore";
import {
  DEFAULT_GRAPH_FILTERS,
  getDefaultGraphFiltersForMode,
  graphWorkspaceFiltersEqual,
  parseWorkspaceQueryFilters,
  useViewFiltersStore,
  type AuthorFilter,
  type GraphWorkspaceFilters,
} from "../../state/viewFiltersStore";
import { getNodeDimensionsForSize } from "../../theme/applyAppearance";
import {
  ALL_ENTITY_TYPES,
  ALL_RELATION_TYPES,
  type AppearanceConfig,
  type EdgeStyle,
  type LayoutDirection,
} from "../../theme/appearanceTypes";
import { NeiNode, type NeiFlowNode } from "./NeiNode";
import type { PositionedPoint } from "./layoutElk";
import { computeOptimalHandles } from "./portSelection";
import {
  getCanvasKind,
  isVisualCanvasEntity,
  type CanvasShapeVariant,
  type CanvasVisualKind,
} from "./canvasVisuals";

const COLLAPSED_STORAGE_KEY = "nei_v4_collapsed_groups_v1";

const nodeTypes = {
  neiNode: NeiNode,
};

const CanvasZoomTierSync = memo(function CanvasZoomTierSync({
  canvasRef,
  semanticZoom,
  farZoomThreshold,
  nearZoomThreshold,
}: {
  canvasRef: React.RefObject<HTMLDivElement | null>;
  semanticZoom: boolean;
  farZoomThreshold: number;
  nearZoomThreshold: number;
}) {
  const zoomTier = useViewportStore((s) => {
    if (!semanticZoom) return "medium";
    const z = s.transform[2];
    return z < farZoomThreshold ? "far" : z >= nearZoomThreshold ? "near" : "medium";
  });

  useEffect(() => {
    canvasRef.current?.setAttribute("data-zoom-tier", zoomTier);
  }, [canvasRef, zoomTier]);

  return null;
});

function readCollapsedStorage(): Record<string, string[]> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function writeCollapsedStorage(map: Record<string, string[]>) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors.
  }
}

function edgeTypeFromStyle(style: EdgeStyle): "default" | "straight" | "smoothstep" {
  if (style === "straight") return "straight";
  if (style === "orthogonal") return "smoothstep";
  return "default";
}

function buildFlowEdge(
  rel: Relation,
  appearance: AppearanceConfig,
  nodeMap: Map<string, NeiFlowNode>,
  highlightState: "normal" | "highlighted" | "dimmed",
): Edge {
  const isRelates = rel.type === "relates_to";
  const isConstraint = rel.type === "constrained_by";
  const isDepends = rel.type === "depends_on";
  const strokeColor = appearance.edge.colors[rel.type] ?? appearance.palette.textMuted;
  const baseWidth = appearance.edge.strokeWidth + (isDepends ? 0.35 : 0);

  const opacity =
    highlightState === "highlighted"
      ? 1
      : highlightState === "dimmed"
        ? Math.min(0.18, appearance.edge.opacity * 0.25)
        : appearance.edge.opacity;

  const strokeWidth =
    highlightState === "highlighted" ? baseWidth + 1.1 : baseWidth;

  let sourceHandle: string | undefined;
  let targetHandle: string | undefined;
  if (appearance.graph.autoPortSelection) {
    const srcNode = nodeMap.get(rel.source_id);
    const tgtNode = nodeMap.get(rel.target_id);
    if (srcNode && tgtNode) {
      const fallbackDims = getNodeDimensionsForSize(
        appearance.node.size,
        appearance.node.density,
      );
      const optimal = computeOptimalHandles(
        {
          x: srcNode.position.x,
          y: srcNode.position.y,
          width: srcNode.measured?.width ?? fallbackDims.layoutWidth,
          height: srcNode.measured?.height ?? fallbackDims.layoutHeight,
        },
        {
          x: tgtNode.position.x,
          y: tgtNode.position.y,
          width: tgtNode.measured?.width ?? fallbackDims.layoutWidth,
          height: tgtNode.measured?.height ?? fallbackDims.layoutHeight,
        },
        appearance.graph.layoutDirection,
      );
      sourceHandle = optimal.sourceHandle;
      targetHandle = optimal.targetHandle;
    }
  }

  const showLabel = appearance.edge.showLabels && highlightState !== "dimmed";

  return {
    id: rel.id,
    source: rel.source_id,
    target: rel.target_id,
    sourceHandle,
    targetHandle,
    label: showLabel ? rel.type : undefined,
    type: edgeTypeFromStyle(appearance.edge.style),
    zIndex: highlightState === "highlighted" ? 10 : 0,
    markerEnd: isRelates
      ? undefined
      : {
          type: MarkerType.ArrowClosed,
          width: 15,
          height: 15,
          color: strokeColor,
        },
    style: {
      stroke: strokeColor,
      strokeWidth,
      opacity,
      strokeDasharray: isRelates || isConstraint ? "5 4" : undefined,
    },
    labelStyle: {
      fill:
        highlightState === "highlighted"
          ? appearance.palette.textPrimary
          : appearance.palette.textSecondary,
      fontSize: 11,
      opacity,
    },
    labelBgStyle: {
      fill: appearance.palette.bgPanel,
      fillOpacity: 0.88,
    },
  };
}

export interface GraphWorkspaceProps {
  paneRole?: "primary" | "secondary";
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable ||
    Boolean(target.closest(".cm-editor"))
  );
}

function GraphCanvasInner({ paneRole = "primary" }: GraphWorkspaceProps) {
  const isSecondary = paneRole === "secondary";
  const rf = useReactFlow<NeiFlowNode, Edge>();
  const rfRef = useRef(rf);
  rfRef.current = rf;

  const appearance = useAppearanceStore((s) => s.config);
  const updateEdgeConfig = useAppearanceStore((s) => s.updateEdgeConfig);
  const updateGraphConfig = useAppearanceStore((s) => s.updateGraphConfig);

  const activeWorkspaceId = useUiStore((s) =>
    isSecondary ? s.secondaryWorkspaceId : s.activeWorkspaceId,
  );
  const focusRootId = useUiStore((s) =>
    isSecondary ? s.secondaryFocusRootId : s.focusRootId,
  );
  const focusLabel = useUiStore((s) =>
    isSecondary ? s.secondaryFocusLabel : s.focusLabel,
  );
  const graphNavStack = useUiStore((s) =>
    isSecondary ? s.secondaryGraphNavStack : s.graphNavStack,
  );
  const pendingRestoreViewport = useUiStore((s) =>
    isSecondary ? s.secondaryPendingRestoreViewport : s.pendingRestoreViewport,
  );
  const selectedEntityId = useUiStore((s) => s.selectedEntityId);
  const dataVersion = useUiStore((s) => s.dataVersion);

  const setActiveWorkspaceId = useUiStore((s) =>
    isSecondary ? s.setSecondaryWorkspaceId : s.setActiveWorkspaceId,
  );
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const setRightOpen = useUiStore((s) => s.setRightOpen);
  const pushFocusGraph = useUiStore((s) =>
    isSecondary ? s.pushSecondaryFocusGraph : s.pushFocusGraph,
  );
  const popGraphNav = useUiStore((s) =>
    isSecondary ? s.popSecondaryGraphNav : s.popGraphNav,
  );
  const jumpToGraphNavIndex = useUiStore((s) =>
    isSecondary ? s.jumpToSecondaryGraphNavIndex : s.jumpToGraphNavIndex,
  );
  const exitFocusGraph = useUiStore((s) =>
    isSecondary ? s.exitSecondaryFocusGraph : s.exitFocusGraph,
  );
  const clearPendingRestoreViewport = useUiStore((s) =>
    isSecondary
      ? s.clearSecondaryPendingRestoreViewport
      : s.clearPendingRestoreViewport,
  );
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);
  const setToastMessage = useUiStore((s) => s.setToastMessage);

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<NeiFlowNode>([]);
  const nodesRef = useRef<NeiFlowNode[]>(nodes);
  nodesRef.current = nodes;
  const [rawRelations, setRawRelations] = useState<Relation[]>([]);
  const [positionsMap, setPositionsMap] = useState<Map<string, CanvasPosition>>(new Map());

  const [filterOpen, setFilterOpen] = useState(false);
  const [hiddenDrawerOpen, setHiddenDrawerOpen] = useState(false);
  const currentWsKey = activeWorkspace?.id ?? activeWorkspaceId;
  const graphFilters = useViewFiltersStore(
    (s) => s.filters.graphByWorkspace[currentWsKey] ?? DEFAULT_GRAPH_FILTERS,
  );
  const {
    entityTypes: typeFilters,
    relationTypes: relationFilters,
    includeArchived,
    showDeactivated,
    showClosed,
    authorFilter,
    focusDepth,
  } = graphFilters;

  const [collapsedByWs, setCollapsedByWs] = useState<Record<string, string[]>>(() =>
    readCollapsedStorage(),
  );

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [layoutUndoStack, setLayoutUndoStack] = useState<PositionedPoint[][]>([]);
  const [layoutRedoStack, setLayoutRedoStack] = useState<PositionedPoint[][]>([]);
  const [confirmDeleteBoard, setConfirmDeleteBoard] = useState(false);

  const [spacePanHeld, setSpacePanHeld] = useState(false);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
  const [confirmBatchPermDelete, setConfirmBatchPermDelete] = useState(false);
  const selectedNodeIds = useMemo(
    () => nodes.filter((n) => Boolean(n.selected)).map((n) => n.id),
    [nodes],
  );
  const selectedNodeIdsRef = useRef<string[]>([]);
  selectedNodeIdsRef.current = selectedNodeIds;
  const prevSelectionCountRef = useRef(0);
  const workspaceElRef = useRef<HTMLDivElement>(null);

  // Modals inside GraphWorkspace
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newEntityType, setNewEntityType] = useState<EntityType>("project");
  const [newEntityTitle, setNewEntityTitle] = useState("");
  const [newEntityDesc, setNewEntityDesc] = useState("");
  const [newEntityMarkdown, setNewEntityMarkdown] = useState("");
  const [linkToSelected, setLinkToSelected] = useState(true);

  const [boardModalOpen, setBoardModalOpen] = useState(false);
  const [newBoardName, setNewBoardName] = useState("");
  const [newBoardFreeform, setNewBoardFreeform] = useState(false);
  const [canvasToolsOpen, setCanvasToolsOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastPointerClientRef = useRef<{ x: number; y: number } | null>(null);
  const clipboard = useBoardClipboardStore((s) => s.clipboard);

  const [addExistingOpen, setAddExistingOpen] = useState(false);
  const [existingEntities, setExistingEntities] = useState<Entity[]>([]);
  const [selectedExistingId, setSelectedExistingId] = useState("");

  const [pendingConnect, setPendingConnect] = useState<Connection | null>(null);
  const [connectRelType, setConnectRelType] = useState<RelationType>("relates_to");

  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const activeWorkspaceRef = useRef<Workspace | null>(null);
  const handleInstantFreeformDeleteRef = useRef<(ids: string[]) => Promise<void>>(async () => {});
  const hydratedWsIdRef = useRef<string | null>(null);
  const restoringViewportRef = useRef(false);
  const lastViewportBoardKeyRef = useRef<string | null>(null);
  const moveSaveTimerRef = useRef<number | null>(null);
  const pendingCreatePosRef = useRef<{ x: number; y: number } | null>(null);

  const loadGraph = useCallback(async () => {
    setErrorMsg(null);
    try {
      const wsList = await workspaceList();
      setWorkspaces(wsList);
      const targetWsId =
        wsList.some((w) => w.id === activeWorkspaceId)
          ? activeWorkspaceId
          : wsList[0]?.id ?? "default-global";

      const wsDetails = await workspaceGet(targetWsId);
      setActiveWorkspace(wsDetails.workspace);
      activeWorkspaceRef.current = wsDetails.workspace;
      if (wsDetails.workspace.query_json?.freeform === true) {
        setCanvasToolsOpen(true);
      }

      let effectiveFilters: GraphWorkspaceFilters = {
        ...DEFAULT_GRAPH_FILTERS,
        entityTypes: typeFilters,
        includeArchived,
        focusDepth,
      };
      if (hydratedWsIdRef.current !== targetWsId) {
        hydratedWsIdRef.current = targetWsId;
        const stored =
          useViewFiltersStore.getState().filters.graphByWorkspace[targetWsId] ??
          getDefaultGraphFiltersForMode(wsDetails.workspace.mode);
        const fromWs = parseWorkspaceQueryFilters(wsDetails.workspace.query_json);
        if (Object.keys(fromWs).length > 0) {
          const merged: GraphWorkspaceFilters = {
            ...stored,
            ...fromWs,
          };
          if (!graphWorkspaceFiltersEqual(stored, merged)) {
            useViewFiltersStore.getState().replaceGraphFilters(targetWsId, merged);
          }
          effectiveFilters = merged;
        } else {
          effectiveFilters = stored;
          if (!useViewFiltersStore.getState().filters.graphByWorkspace[targetWsId]) {
            useViewFiltersStore.getState().replaceGraphFilters(targetWsId, stored);
          }
        }
      }

      const posByEntity = new Map<string, CanvasPosition>();
      for (const p of wsDetails.positions) {
        posByEntity.set(p.entity_id, p);
      }
      setPositionsMap(posByEntity);

      const isManual = !focusRootId && wsDetails.workspace.mode === "manual";
      const result = await graphQuery({
        root_id: focusRootId ?? undefined,
        entity_ids: isManual ? wsDetails.positions.map((p) => p.entity_id) : undefined,
        depth: focusRootId ? effectiveFilters.focusDepth : undefined,
        entity_types: effectiveFilters.entityTypes,
        include_archived: effectiveFilters.includeArchived,
        limit: 300,
      });

      const currentSelectedId = useUiStore.getState().selectedEntityId;
      const nodeConfig = useAppearanceStore.getState().config.node;
      const fallbackDims = getNodeDimensionsForSize(nodeConfig.size, nodeConfig.density);
      const gridStepX = Math.max(300, fallbackDims.maxWidth + 44);
      const gridStepY = Math.max(170, fallbackDims.layoutHeight + 82);
      const flowNodes: NeiFlowNode[] = result.nodes.map((n, index) => {
        const saved = posByEntity.get(n.entity.id);
        const col = index % 4;
        const row = Math.floor(index / 4);
        const visualKind = getCanvasKind(n.entity);
        const defaultWidth =
          visualKind === "frame"
            ? 420
            : visualKind === "image"
              ? 320
              : visualKind === "sticky"
                ? 250
                : visualKind === "shape"
                  ? 180
                  : visualKind === "text"
                    ? 200
                    : undefined;
        const defaultHeight =
          visualKind === "frame"
            ? 280
            : visualKind === "image"
              ? 240
              : visualKind === "sticky"
                ? 170
                : visualKind === "shape"
                  ? 110
                  : visualKind === "text"
                    ? 56
                    : undefined;
        const width = saved?.width ?? defaultWidth;
        const height = saved?.height ?? defaultHeight;

        return {
          id: n.entity.id,
          type: "neiNode",
          position: {
            x: saved ? saved.x : 80 + col * gridStepX,
            y: saved ? saved.y : 80 + row * gridStepY,
          },
          ...(visualKind && width && height ? { width, height, style: { width, height } } : {}),
          ...(visualKind === "frame" ? { zIndex: -1 } : {}),
          selected: n.entity.id === currentSelectedId,
          data: {
            entity: n.entity,
            openTaskCount: n.open_task_count,
            availability: n.availability,
            childRollup: n.child_rollup ?? null,
            createdByType:
              n.created_by_type ??
              (typeof n.entity.properties_json?.created_by_type === "string"
                ? n.entity.properties_json.created_by_type
                : null),
            documentMarkdown: n.document_markdown ?? null,
            pinned: saved?.pinned ?? false,
          },
        };
      });

      setNodes(flowNodes);
      setRawRelations(result.edges);

      const boardKey = `${targetWsId}::${focusRootId ?? "global"}`;
      const switchedBoard = lastViewportBoardKeyRef.current !== boardKey;

      if (pendingRestoreViewport) {
        lastViewportBoardKeyRef.current = boardKey;
        restoringViewportRef.current = true;
        await rfRef.current.setViewport(pendingRestoreViewport, { duration: 0 });
        clearPendingRestoreViewport();
        setTimeout(() => {
          restoringViewportRef.current = false;
        }, 50);
      } else if (switchedBoard) {
        lastViewportBoardKeyRef.current = boardKey;
        if (!focusRootId && wsDetails.workspace.viewport_json) {
          restoringViewportRef.current = true;
          await rfRef.current.setViewport(wsDetails.workspace.viewport_json, { duration: 0 });
          setTimeout(() => {
            restoringViewportRef.current = false;
          }, 50);
        }
      }
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, [
    activeWorkspaceId,
    focusRootId,
    focusDepth,
    typeFilters,
    includeArchived,
    pendingRestoreViewport,
    clearPendingRestoreViewport,
    setNodes,
  ]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph, dataVersion]);

  useEffect(() => {
    return () => {
      if (moveSaveTimerRef.current !== null) {
        window.clearTimeout(moveSaveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === " " && !isEditableEventTarget(e.target)) {
        e.preventDefault();
        setSpacePanHeld(true);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && !isEditableEventTarget(e.target)) {
        const activeEl = document.activeElement;
        const inThisWorkspace =
          Boolean(e.target instanceof Node && workspaceElRef.current?.contains(e.target)) ||
          Boolean(activeEl && workspaceElRef.current?.contains(activeEl)) ||
          (!isSecondary && (activeEl === document.body || activeEl === null));
        if (!inThisWorkspace) return;
        const targets =
          selectedNodeIdsRef.current.length > 0
            ? selectedNodeIdsRef.current
            : useUiStore.getState().selectedEntityId
              ? [useUiStore.getState().selectedEntityId!]
              : [];
        if (targets.length > 0) {
          e.preventDefault();
          const uniqueTargets = Array.from(new Set(targets));
          if (activeWorkspaceRef.current?.query_json?.freeform === true) {
            void handleInstantFreeformDeleteRef.current(uniqueTargets);
          } else {
            setPendingDeleteIds(uniqueTargets);
            setConfirmBatchPermDelete(false);
          }
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === " ") {
        setSpacePanHeld(false);
      }
    };
    const resetPan = () => setSpacePanHeld(false);
    const onVisibility = () => {
      if (document.hidden) setSpacePanHeld(false);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", resetPan);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", resetPan);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isSecondary]);

  const currentWsCollapsedKey = activeWorkspace?.id ?? activeWorkspaceId;
  const collapsedIds = useMemo(
    () => new Set(collapsedByWs[currentWsCollapsedKey] ?? []),
    [collapsedByWs, currentWsCollapsedKey],
  );

  const toggleGroupCollapse = useCallback(
    (entityId: string) => {
      setCollapsedByWs((prev) => {
        const list = prev[currentWsCollapsedKey] ?? [];
        const nextList = list.includes(entityId)
          ? list.filter((id) => id !== entityId)
          : [...list, entityId];
        const next = { ...prev, [currentWsCollapsedKey]: nextList };
        writeCollapsedStorage(next);
        return next;
      });
    },
    [currentWsCollapsedKey],
  );

  const expandAllGroups = useCallback(() => {
    setCollapsedByWs((prev) => {
      const next = { ...prev, [currentWsCollapsedKey]: [] };
      writeCollapsedStorage(next);
      return next;
    });
  }, [currentWsCollapsedKey]);

  const hiddenEntityIds = useMemo<string[]>(() => {
    const raw = activeWorkspace?.query_json?.hidden_entity_ids;
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
  }, [activeWorkspace]);

  const handleQuickNoteSave = useCallback(
    async (entityId: string, nextTitle: string, nextMarkdown: string) => {
      try {
        const target = nodes.find((n) => n.id === entityId);
        if (!target) return;
        const ent = target.data.entity;
        if (nextTitle !== ent.title || (ent.properties_json?.quick_note !== true)) {
          await entityUpdate(
            entityId,
            {
              title: nextTitle,
              properties_json: { ...(ent.properties_json ?? {}), quick_note: true },
            },
            ent.revision,
          );
        }
        const curDocMd = target.data.documentMarkdown ?? ent.description ?? "";
        if (nextMarkdown !== curDocMd) {
          const docRec = await documentGet(entityId);
          if (docRec.markdown !== nextMarkdown) {
            await documentSave(entityId, nextMarkdown, docRec.revision);
          }
        }
        bumpDataVersion();
      } catch (err) {
        setErrorMsg(formatApiError(err));
      }
    },
    [nodes, bumpDataVersion],
  );

  const getViewportCenterFlowPos = useCallback((): { x: number; y: number } => {
    const vp = rf.getViewport();
    const wrap = canvasWrapRef.current;
    const w = wrap?.clientWidth ?? 800;
    const h = wrap?.clientHeight ?? 500;
    return {
      x: Math.round((-vp.x + w / 2) / vp.zoom - 90),
      y: Math.round((-vp.y + h / 2) / vp.zoom - 50),
    };
  }, [rf]);

  const handleCanvasVisualUpdate = useCallback(
    async (
      entityId: string,
      patch: { title?: string; markdown?: string; color?: string; shape?: CanvasShapeVariant },
    ) => {
      try {
        const target = nodes.find((n) => n.id === entityId);
        if (!target) return;
        const ent = target.data.entity;
        const nextProps: Record<string, unknown> = { ...(ent.properties_json ?? {}) };
        let propsChanged = false;
        if (patch.color !== undefined && patch.color !== nextProps.canvas_color) {
          nextProps.canvas_color = patch.color;
          propsChanged = true;
        }
        if (patch.shape !== undefined && patch.shape !== nextProps.canvas_shape) {
          nextProps.canvas_shape = patch.shape;
          propsChanged = true;
        }
        const titleChanged = patch.title !== undefined && patch.title !== ent.title;
        if (titleChanged || propsChanged) {
          await entityUpdate(
            entityId,
            {
              ...(titleChanged ? { title: patch.title } : {}),
              ...(propsChanged ? { properties_json: nextProps } : {}),
            },
            ent.revision,
          );
        }
        if (patch.markdown !== undefined) {
          const curDocMd = target.data.documentMarkdown ?? ent.description ?? "";
          if (patch.markdown !== curDocMd) {
            const docRec = await documentGet(entityId);
            if (docRec.markdown !== patch.markdown) {
              await documentSave(entityId, patch.markdown, docRec.revision);
            }
          }
        }
        bumpDataVersion();
      } catch (err) {
        setErrorMsg(formatApiError(err));
      }
    },
    [nodes, bumpDataVersion],
  );

  const handleCanvasResizeEnd = useCallback(
    async (entityId: string, width: number, height: number) => {
      if (!activeWorkspace) return;
      const node = nodes.find((n) => n.id === entityId);
      if (!node) return;
      try {
        await workspaceSavePositions(activeWorkspace.id, [
          {
            entity_id: entityId,
            x: Math.round(node.position.x),
            y: Math.round(node.position.y),
            width,
            height,
            pinned: positionsMap.get(entityId)?.pinned ?? false,
          },
        ]);
        bumpDataVersion();
      } catch (err) {
        setErrorMsg(formatApiError(err));
      }
    },
    [activeWorkspace, nodes, positionsMap, bumpDataVersion],
  );

  const handleCreateCanvasVisual = useCallback(
    async (
      kind: CanvasVisualKind,
      opts?: { shape?: CanvasShapeVariant; pos?: { x: number; y: number } },
    ) => {
      setBusy(true);
      setErrorMsg(null);
      try {
        const defaultTitle =
          kind === "sticky"
            ? "Sticky Note"
            : kind === "shape"
              ? "Idea"
              : kind === "text"
                ? "Heading"
                : kind === "frame"
                  ? "Section"
                  : "Image";
        const defaultSize =
          kind === "frame"
            ? { width: 420, height: 280 }
            : kind === "sticky"
              ? { width: 250, height: 170 }
              : kind === "shape"
                ? { width: 180, height: 110 }
                : kind === "text"
                  ? { width: 200, height: 56 }
                  : { width: 320, height: 240 };
        const props: Record<string, unknown> = {
          canvas_kind: kind,
          ...(kind === "sticky" ? { quick_note: true, canvas_color: "#F5C451" } : {}),
          ...(kind === "shape"
            ? { canvas_shape: opts?.shape ?? "rounded", canvas_color: "#6AA6E8" }
            : {}),
          ...(kind === "text" ? { canvas_color: "#E5E7EB" } : {}),
          ...(kind === "frame" ? { canvas_color: "#6E7681" } : {}),
        };

        const created = await entityCreate({
          type: "note",
          title: defaultTitle,
          status: "active",
          properties_json: props,
          markdown: "",
        });

        if (!typeFilters.includes("note")) {
          const wsId = activeWorkspace?.id ?? activeWorkspaceId;
          const prevF =
            useViewFiltersStore.getState().filters.graphByWorkspace[wsId] ??
            DEFAULT_GRAPH_FILTERS;
          useViewFiltersStore.getState().replaceGraphFilters(wsId, {
            ...prevF,
            entityTypes: [...prevF.entityTypes, "note"],
          });
        }

        if (activeWorkspace) {
          const pos = opts?.pos ?? getViewportCenterFlowPos();
          await workspaceSavePositions(activeWorkspace.id, [
            {
              entity_id: created.id,
              x: Math.round(pos.x),
              y: Math.round(pos.y),
              width: defaultSize.width,
              height: defaultSize.height,
              pinned: false,
            },
          ]);
        }

        setSelectedEntityId(created.id);
        bumpDataVersion();
      } catch (err) {
        setErrorMsg(formatApiError(err));
      } finally {
        setBusy(false);
      }
    },
    [
      activeWorkspace,
      activeWorkspaceId,
      typeFilters,
      getViewportCenterFlowPos,
      setSelectedEntityId,
      bumpDataVersion,
    ],
  );

  const insertImageFiles = useCallback(
    async (files: File[], basePos?: { x: number; y: number }) => {
      if (files.length === 0) return;
      setBusy(true);
      setErrorMsg(null);
      try {
        const origin = basePos ?? getViewportCenterFlowPos();
        if (!typeFilters.includes("note")) {
          const wsId = activeWorkspace?.id ?? activeWorkspaceId;
          const prevF =
            useViewFiltersStore.getState().filters.graphByWorkspace[wsId] ??
            DEFAULT_GRAPH_FILTERS;
          useViewFiltersStore.getState().replaceGraphFilters(wsId, {
            ...prevF,
            entityTypes: [...prevF.entityTypes, "note"],
          });
        }
        let lastCreatedId: string | null = null;
        for (let i = 0; i < files.length; i += 1) {
          const file = files[i];
          const mime = file.type && file.type.startsWith("image/") ? file.type : "image/png";
          const fileName = file.name && file.name.trim().length > 0 ? file.name : "pasted-image.png";
          const buf = await file.arrayBuffer();
          const bytes = Array.from(new Uint8Array(buf));

          const created = await entityCreate({
            type: "note",
            title: fileName,
            status: "active",
            properties_json: {
              canvas_kind: "image",
              image_name: fileName,
              image_mime: mime,
            },
            markdown: "",
          });

          const att = await attachmentAddBytes(created.id, fileName, mime, bytes);
          await entityUpdate(
            created.id,
            {
              properties_json: {
                ...(created.properties_json ?? {}),
                canvas_kind: "image",
                image_name: fileName,
                image_mime: mime,
                image_path: att.relative_path,
              },
            },
            created.revision,
          );

          if (activeWorkspace) {
            await workspaceSavePositions(activeWorkspace.id, [
              {
                entity_id: created.id,
                x: Math.round(origin.x + i * 32),
                y: Math.round(origin.y + i * 32),
                width: 320,
                height: 240,
                pinned: false,
              },
            ]);
          }
          lastCreatedId = created.id;
        }
        if (lastCreatedId) setSelectedEntityId(lastCreatedId);
        bumpDataVersion();
        setToastMessage(files.length === 1 ? "Image added to board" : `${files.length} images added to board`);
      } catch (err) {
        setErrorMsg(formatApiError(err));
      } finally {
        setBusy(false);
      }
    },
    [
      activeWorkspace,
      activeWorkspaceId,
      typeFilters,
      getViewportCenterFlowPos,
      setSelectedEntityId,
      bumpDataVersion,
      setToastMessage,
    ],
  );

  const handleCopyCards = useCallback(
    (ids: string[]) => {
      if (!activeWorkspace || ids.length === 0) return;
      const items = ids
        .map((id) => {
          const n = nodes.find((x) => x.id === id);
          if (!n) return null;
          const saved = positionsMap.get(id);
          return {
            entityId: id,
            x: Math.round(n.position.x),
            y: Math.round(n.position.y),
            width: saved?.width ?? (typeof n.width === "number" ? n.width : null),
            height: saved?.height ?? (typeof n.height === "number" ? n.height : null),
            pinned: saved?.pinned ?? false,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      if (items.length === 0) return;
      useBoardClipboardStore.getState().setClipboard({
        mode: "copy",
        sourceWorkspaceId: activeWorkspace.id,
        items,
      });
      setToastMessage(items.length === 1 ? "Copied card" : `Copied ${items.length} cards`);
    },
    [activeWorkspace, nodes, positionsMap, setToastMessage],
  );

  const handleCutCards = useCallback(
    (ids: string[]) => {
      if (!activeWorkspace || ids.length === 0) return;
      const items = ids
        .map((id) => {
          const n = nodes.find((x) => x.id === id);
          if (!n) return null;
          const saved = positionsMap.get(id);
          return {
            entityId: id,
            x: Math.round(n.position.x),
            y: Math.round(n.position.y),
            width: saved?.width ?? (typeof n.width === "number" ? n.width : null),
            height: saved?.height ?? (typeof n.height === "number" ? n.height : null),
            pinned: saved?.pinned ?? false,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      if (items.length === 0) return;
      useBoardClipboardStore.getState().setClipboard({
        mode: "cut",
        sourceWorkspaceId: activeWorkspace.id,
        items,
      });
      setToastMessage(items.length === 1 ? "Cut card (press Ctrl+V to move)" : `Cut ${items.length} cards (press Ctrl+V to move)`);
    },
    [activeWorkspace, nodes, positionsMap, setToastMessage],
  );

  const handlePasteCards = useCallback(
    async (targetPos?: { x: number; y: number }) => {
      const clip = useBoardClipboardStore.getState().clipboard;
      if (!activeWorkspace || !clip || clip.items.length === 0) return;
      setBusy(true);
      setErrorMsg(null);
      try {
        const minX = Math.min(...clip.items.map((it) => it.x));
        const minY = Math.min(...clip.items.map((it) => it.y));
        const baseX = targetPos ? Math.round(targetPos.x) : clip.sourceWorkspaceId === activeWorkspace.id ? minX + 40 : Math.round(getViewportCenterFlowPos().x);
        const baseY = targetPos ? Math.round(targetPos.y) : clip.sourceWorkspaceId === activeWorkspace.id ? minY + 40 : Math.round(getViewportCenterFlowPos().y);

        if (clip.mode === "cut") {
          const nextPositions = clip.items.map((it) => ({
            entity_id: it.entityId,
            x: baseX + (it.x - minX),
            y: baseY + (it.y - minY),
            width: it.width,
            height: it.height,
            pinned: it.pinned,
          }));
          await workspaceSavePositions(activeWorkspace.id, nextPositions);
          if (clip.sourceWorkspaceId !== activeWorkspace.id) {
            try {
              const srcWs = await workspaceGet(clip.sourceWorkspaceId);
              if (srcWs.workspace.mode === "manual") {
                for (const it of clip.items) {
                  await workspaceRemovePosition(clip.sourceWorkspaceId, it.entityId);
                }
              }
            } catch {
              // ignore if source workspace was removed
            }
          }
          useBoardClipboardStore.getState().clearClipboard();
          bumpDataVersion();
          setToastMessage(clip.items.length === 1 ? "Moved cut card" : `Moved ${clip.items.length} cut cards`);
          return;
        }

        // Copy mode: clone entities + internal relations
        const idMap = new Map<string, string>();
        const newPositions: Array<{
          entity_id: string;
          x: number;
          y: number;
          width: number | null;
          height: number | null;
          pinned: boolean;
        }> = [];
        for (const it of clip.items) {
          const src = await entityGet(it.entityId);
          let srcMarkdown: string | undefined;
          try {
            const doc = await documentGet(it.entityId);
            if (doc.markdown) srcMarkdown = doc.markdown;
          } catch {
            srcMarkdown = undefined;
          }
          const created = await entityCreate({
            type: src.type,
            title: `${src.title} (copy)`,
            description: src.description,
            status: src.status,
            priority: src.priority,
            properties_json: src.properties_json,
            markdown: srcMarkdown,
          });
          idMap.set(it.entityId, created.id);
          newPositions.push({
            entity_id: created.id,
            x: baseX + (it.x - minX),
            y: baseY + (it.y - minY),
            width: it.width,
            height: it.height,
            pinned: false,
          });
        }

        for (const rel of rawRelations) {
          const newSrc = idMap.get(rel.source_id);
          const newDst = idMap.get(rel.target_id);
          if (newSrc && newDst) {
            try {
              await relationCreate({
                source_id: newSrc,
                target_id: newDst,
                type: rel.type,
              });
            } catch {
              // ignore duplicate/constraint errors during paste
            }
          }
        }

        await workspaceSavePositions(activeWorkspace.id, newPositions);
        const firstNewId = newPositions[0]?.entity_id;
        if (firstNewId) setSelectedEntityId(firstNewId);
        bumpDataVersion();
        setToastMessage(newPositions.length === 1 ? "Pasted copy of card" : `Pasted ${newPositions.length} copied cards`);
      } catch (err) {
        setErrorMsg(formatApiError(err));
      } finally {
        setBusy(false);
      }
    },
    [activeWorkspace, rawRelations, getViewportCenterFlowPos, setSelectedEntityId, bumpDataVersion, setToastMessage],
  );

  useEffect(() => {
    const onClipboardKeyDown = (e: KeyboardEvent) => {
      if (isEditableEventTarget(e.target)) return;
      const activeEl = document.activeElement;
      const inThisWorkspace =
        Boolean(e.target instanceof Node && workspaceElRef.current?.contains(e.target)) ||
        Boolean(activeEl && workspaceElRef.current?.contains(activeEl)) ||
        (!isSecondary && (activeEl === document.body || activeEl === null));
      if (!inThisWorkspace) return;

      if (e.key === "Escape" && useBoardClipboardStore.getState().clipboard?.mode === "cut") {
        useBoardClipboardStore.getState().clearClipboard();
        return;
      }

      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === "c") {
        const targets =
          selectedNodeIdsRef.current.length > 0
            ? selectedNodeIdsRef.current
            : useUiStore.getState().selectedEntityId
              ? [useUiStore.getState().selectedEntityId!]
              : [];
        if (targets.length > 0) {
          e.preventDefault();
          handleCopyCards(Array.from(new Set(targets)));
        }
      } else if (key === "x") {
        const targets =
          selectedNodeIdsRef.current.length > 0
            ? selectedNodeIdsRef.current
            : useUiStore.getState().selectedEntityId
              ? [useUiStore.getState().selectedEntityId!]
              : [];
        if (targets.length > 0) {
          e.preventDefault();
          handleCutCards(Array.from(new Set(targets)));
        }
      } else if (key === "v") {
        const clip = useBoardClipboardStore.getState().clipboard;
        if (clip && clip.items.length > 0) {
          e.preventDefault();
          const targetPos = lastPointerClientRef.current
            ? rf.screenToFlowPosition(lastPointerClientRef.current)
            : undefined;
          void handlePasteCards(targetPos);
        }
      }
    };

    const onWindowPaste = (e: ClipboardEvent) => {
      if (isEditableEventTarget(e.target)) return;
      const activeEl = document.activeElement;
      const inThisWorkspace =
        Boolean(e.target instanceof Node && workspaceElRef.current?.contains(e.target)) ||
        Boolean(activeEl && workspaceElRef.current?.contains(activeEl)) ||
        (!isSecondary && (activeEl === document.body || activeEl === null));
      if (!inThisWorkspace) return;
      const items = Array.from(e.clipboardData?.items ?? []);
      const imageFiles = items
        .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
        .map((it) => it.getAsFile())
        .filter((f): f is File => f !== null);
      if (imageFiles.length > 0) {
        e.preventDefault();
        const targetPos = lastPointerClientRef.current
          ? rf.screenToFlowPosition(lastPointerClientRef.current)
          : undefined;
        void insertImageFiles(imageFiles, targetPos);
      }
    };

    window.addEventListener("keydown", onClipboardKeyDown);
    window.addEventListener("paste", onWindowPaste);
    return () => {
      window.removeEventListener("keydown", onClipboardKeyDown);
      window.removeEventListener("paste", onWindowPaste);
    };
  }, [isSecondary, handleCopyCards, handleCutCards, handlePasteCards, insertImageFiles]);

  const {
    visibleNodes,
    visibleEdges,
    activeCollapsedCount,
  } = useMemo(() => {
    const boardHiddenSet = new Set(hiddenEntityIds);
    const loadedNodeIds = new Set(nodes.map((n) => n.id));
    const rawChildren = new Map<string, string[]>();
    const rawParents = new Map<string, string[]>();
    for (const rel of rawRelations) {
      if (
        rel.type === "contains" &&
        loadedNodeIds.has(rel.source_id) &&
        loadedNodeIds.has(rel.target_id)
      ) {
        const ch = rawChildren.get(rel.source_id) ?? [];
        ch.push(rel.target_id);
        rawChildren.set(rel.source_id, ch);

        const pa = rawParents.get(rel.target_id) ?? [];
        pa.push(rel.source_id);
        rawParents.set(rel.target_id, pa);
      }
    }

    const isClosedStatus = (st: string) =>
      st === "completed" || st === "done" || st === "cancelled";

    const cascadedHiddenSet = new Set<string>();
    const hideQueue: string[] = [];
    for (const n of nodes) {
      const closedHidden = !showClosed && isClosedStatus(n.data.entity.status) && n.id !== focusRootId;
      const deactHidden = !showDeactivated && isEntityDeactivated(n.data.entity);
      const isAiCard = n.data.createdByType === "agent";
      const authorHidden =
        n.id !== focusRootId &&
        ((authorFilter === "human" && isAiCard) || (authorFilter === "ai" && !isAiCard));
      if (boardHiddenSet.has(n.id) || closedHidden || deactHidden || authorHidden) {
        cascadedHiddenSet.add(n.id);
        for (const childId of rawChildren.get(n.id) ?? []) {
          hideQueue.push(childId);
        }
      }
    }

    while (hideQueue.length > 0) {
      const candidateId = hideQueue.shift()!;
      if (cascadedHiddenSet.has(candidateId)) continue;
      const parents = rawParents.get(candidateId) ?? [];
      if (parents.length > 0 && parents.every((pid) => cascadedHiddenSet.has(pid))) {
        cascadedHiddenSet.add(candidateId);
        for (const grandChild of rawChildren.get(candidateId) ?? []) {
          hideQueue.push(grandChild);
        }
      }
    }

    const activeNodes = nodes.filter((n) => !cascadedHiddenSet.has(n.id));
    const containsChildren = new Map<string, string[]>();
    const containsParents = new Map<string, string[]>();
    const presentNodeIds = new Set(activeNodes.map((n) => n.id));

    for (const rel of rawRelations) {
      if (
        rel.type === "contains" &&
        presentNodeIds.has(rel.source_id) &&
        presentNodeIds.has(rel.target_id)
      ) {
        const children = containsChildren.get(rel.source_id) ?? [];
        children.push(rel.target_id);
        containsChildren.set(rel.source_id, children);

        const parents = containsParents.get(rel.target_id) ?? [];
        parents.push(rel.source_id);
        containsParents.set(rel.target_id, parents);
      }
    }

    const hiddenNodeIds = new Set<string>();
    const hiddenCounts = new Map<string, number>();

    if (collapsedIds.size > 0) {
      // Iterative fixed-point propagation respecting multi-parent containment:
      // a child is hidden only if it has >=1 parent and ALL parents are collapsed or hidden.
      const queue: string[] = [];
      for (const collapsedId of collapsedIds) {
        if (!presentNodeIds.has(collapsedId)) continue;
        for (const childId of containsChildren.get(collapsedId) ?? []) {
          queue.push(childId);
        }
      }

      const visitedCheck = new Set<string>();
      while (queue.length > 0) {
        const candidateId = queue.shift()!;
        if (visitedCheck.has(candidateId) || hiddenNodeIds.has(candidateId)) continue;
        const parents = containsParents.get(candidateId) ?? [];
        if (parents.length === 0) continue;

        const allParentsBlockVisibility = parents.every(
          (pid) => collapsedIds.has(pid) || hiddenNodeIds.has(pid),
        );
        if (allParentsBlockVisibility) {
          hiddenNodeIds.add(candidateId);
          visitedCheck.add(candidateId);
          for (const grandChild of containsChildren.get(candidateId) ?? []) {
            queue.push(grandChild);
          }
        }
      }

      for (const collapsedId of collapsedIds) {
        if (!presentNodeIds.has(collapsedId)) continue;
        let count = 0;
        const seen = new Set<string>([collapsedId]);
        const bfs = [...(containsChildren.get(collapsedId) ?? [])];
        while (bfs.length > 0) {
          const cur = bfs.shift()!;
          if (seen.has(cur)) continue;
          seen.add(cur);
          if (hiddenNodeIds.has(cur)) {
            count += 1;
          }
          for (const nextChild of containsChildren.get(cur) ?? []) {
            bfs.push(nextChild);
          }
        }
        hiddenCounts.set(collapsedId, count);
      }
    }

    const activeRelSet = new Set(relationFilters);
    const filteredVisibleNodes = activeNodes.filter((n) => !hiddenNodeIds.has(n.id));
    const visibleIdSet = new Set(filteredVisibleNodes.map((n) => n.id));
    const visibleNodeMap = new Map<string, NeiFlowNode>();
    for (const n of filteredVisibleNodes) {
      visibleNodeMap.set(n.id, n);
    }

    const filteredRelations = rawRelations.filter(
      (rel) =>
        activeRelSet.has(rel.type) &&
        visibleIdSet.has(rel.source_id) &&
        visibleIdSet.has(rel.target_id),
    );

    const hasSelectionHighlight =
      Boolean(selectedEntityId) &&
      visibleIdSet.has(selectedEntityId!) &&
      appearance.edge.highlightConnected;

    const highlightedNeighbors = new Set<string>();
    const highlightedEdgeIds = new Set<string>();
    if (hasSelectionHighlight && selectedEntityId) {
      highlightedNeighbors.add(selectedEntityId);
      for (const rel of filteredRelations) {
        if (rel.source_id === selectedEntityId) {
          highlightedEdgeIds.add(rel.id);
          highlightedNeighbors.add(rel.target_id);
        } else if (rel.target_id === selectedEntityId) {
          highlightedEdgeIds.add(rel.id);
          highlightedNeighbors.add(rel.source_id);
        }
      }
    }

    const cutIdSet = new Set(
      clipboard?.mode === "cut" ? clipboard.items.map((it) => it.entityId) : [],
    );

    const enrichedNodes: NeiFlowNode[] = filteredVisibleNodes.map((n) => {
      const directChildren = containsChildren.get(n.id) ?? [];
      const isSelected =
        Boolean(n.selected) || (selectedNodeIds.length === 0 && n.id === selectedEntityId);
      const isNeighbor =
        hasSelectionHighlight && !isSelected && highlightedNeighbors.has(n.id);
      const isDimmed =
        hasSelectionHighlight && !isSelected && !highlightedNeighbors.has(n.id);

      return {
        ...n,
        selected: isSelected,
        data: {
          ...n.data,
          childCount: directChildren.length,
          hiddenDescendantCount: hiddenCounts.get(n.id) ?? 0,
          isCollapsed: collapsedIds.has(n.id),
          isCut: cutIdSet.has(n.id),
          onToggleCollapse: toggleGroupCollapse,
          onQuickNoteSave: handleQuickNoteSave,
          onCanvasVisualUpdate: handleCanvasVisualUpdate,
          onCanvasResizeEnd: handleCanvasResizeEnd,
          isDimmed,
          isHighlightedNeighbor: isNeighbor,
        },
      };
    });

    const builtEdges = filteredRelations.map((rel) => {
      const state: "normal" | "highlighted" | "dimmed" = !hasSelectionHighlight
        ? "normal"
        : highlightedEdgeIds.has(rel.id)
          ? "highlighted"
          : "dimmed";
      return buildFlowEdge(rel, appearance, visibleNodeMap, state);
    });

    let collapsedPresent = 0;
    for (const cid of collapsedIds) {
      if (presentNodeIds.has(cid)) collapsedPresent += 1;
    }

    return {
      visibleNodes: enrichedNodes,
      visibleEdges: builtEdges,
      activeCollapsedCount: collapsedPresent,
    };
  }, [nodes, rawRelations, relationFilters, collapsedIds, selectedEntityId, selectedNodeIds, appearance, toggleGroupCollapse, handleQuickNoteSave, handleCanvasVisualUpdate, handleCanvasResizeEnd, clipboard, hiddenEntityIds, showDeactivated, showClosed, authorFilter, focusRootId]);

  const handleNodeDragStop: OnNodeDrag<NeiFlowNode> = useCallback(
    async (_event, node, draggedNodes) => {
      if (!activeWorkspace) return;
      const targets = draggedNodes.length > 0 ? draggedNodes : [node];
      try {
        await workspaceSavePositions(
          activeWorkspace.id,
          targets.map((n) => {
            const prev = positionsMap.get(n.id);
            return {
              entity_id: n.id,
              x: Math.round(n.position.x),
              y: Math.round(n.position.y),
              width: prev?.width ?? null,
              height: prev?.height ?? null,
              pinned: prev?.pinned ?? false,
            };
          }),
        );
      } catch (err) {
        setErrorMsg(formatApiError(err));
      }
    },
    [activeWorkspace, positionsMap],
  );

  const handleMoveEnd = useCallback(
    (_event: unknown, viewport: Viewport) => {
      if (restoringViewportRef.current || !activeWorkspace || focusRootId) {
        return;
      }
      const wsId = activeWorkspace.id;
      const nextViewport = {
        x: Math.round(viewport.x),
        y: Math.round(viewport.y),
        zoom: Number(viewport.zoom.toFixed(3)),
      };
      if (moveSaveTimerRef.current !== null) {
        window.clearTimeout(moveSaveTimerRef.current);
      }
      moveSaveTimerRef.current = window.setTimeout(() => {
        moveSaveTimerRef.current = null;
        void workspaceUpdate(wsId, { viewport_json: nextViewport }).catch(() => {
          // Ignore transient viewport save failures.
        });
      }, 400);
    },
    [activeWorkspace, focusRootId],
  );

  const handleConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target) return;
    setConnectRelType("relates_to");
    setPendingConnect(connection);
  }, []);

  const submitConnect = async () => {
    if (!pendingConnect?.source || !pendingConnect?.target) return;
    setErrorMsg(null);
    try {
      await relationCreate({
        source_id: pendingConnect.source,
        target_id: pendingConnect.target,
        type: connectRelType,
      });
      setPendingConnect(null);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
      setPendingConnect(null);
    }
  };

  const handleAutoLayout = async () => {
    if (!activeWorkspace || visibleNodes.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const priorSnapshot: PositionedPoint[] = visibleNodes.map((n) => ({
        entity_id: n.id,
        x: Math.round(n.position.x),
        y: Math.round(n.position.y),
        pinned: positionsMap.get(n.id)?.pinned ?? false,
      }));
      const pinnedIds = new Set(
        priorSnapshot.filter((p) => p.pinned).map((p) => p.entity_id),
      );
      const dims = getNodeDimensionsForSize(
        appearance.node.size,
        appearance.node.density,
      );
      const { computeElkLayout } = await import("./layoutElk");
      const nextPositions = await computeElkLayout(
        visibleNodes,
        visibleEdges,
        pinnedIds,
        {
          direction: appearance.graph.layoutDirection,
          minimizeCrossings: appearance.graph.minimizeCrossings,
          defaultNodeWidth: dims.layoutWidth,
          defaultNodeHeight: dims.layoutHeight,
          nodeSize: appearance.node.size,
          nodeDensity: appearance.node.density,
          includeNearDetails:
            appearance.graph.semanticZoom && appearance.node.showDescriptionAtNearZoom,
        },
      );
      await workspaceSavePositions(activeWorkspace.id, nextPositions);
      setLayoutUndoStack((prev) => [...prev, priorSnapshot]);
      setLayoutRedoStack([]);
      bumpDataVersion();
      requestAnimationFrame(() => {
        if (typeof rf?.fitView === "function") {
          void rf.fitView({ padding: 0.14, duration: 240 });
        }
      });
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUndoLayout = async () => {
    if (!activeWorkspace || layoutUndoStack.length === 0) return;
    const prevSnapshot = layoutUndoStack[layoutUndoStack.length - 1];
    const currentSnapshot: PositionedPoint[] = visibleNodes.map((n) => ({
      entity_id: n.id,
      x: Math.round(n.position.x),
      y: Math.round(n.position.y),
      pinned: positionsMap.get(n.id)?.pinned ?? false,
    }));
    setBusy(true);
    try {
      await workspaceSavePositions(activeWorkspace.id, prevSnapshot);
      setLayoutUndoStack((s) => s.slice(0, -1));
      setLayoutRedoStack((s) => [...s, currentSnapshot]);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRedoLayout = async () => {
    if (!activeWorkspace || layoutRedoStack.length === 0) return;
    const nextSnapshot = layoutRedoStack[layoutRedoStack.length - 1];
    const currentSnapshot: PositionedPoint[] = visibleNodes.map((n) => ({
      entity_id: n.id,
      x: Math.round(n.position.x),
      y: Math.round(n.position.y),
      pinned: positionsMap.get(n.id)?.pinned ?? false,
    }));
    setBusy(true);
    try {
      await workspaceSavePositions(activeWorkspace.id, nextSnapshot);
      setLayoutRedoStack((s) => s.slice(0, -1));
      setLayoutUndoStack((s) => [...s, currentSnapshot]);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateEntity = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newEntityTitle.trim();
    if (!title) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await entityCreate({
        type: newEntityType,
        title,
        description: newEntityDesc.trim() || undefined,
        markdown: newEntityMarkdown.trim() ? newEntityMarkdown : undefined,
      });

      const linkParentId = selectedEntityId ?? focusRootId;
      if (linkToSelected && linkParentId) {
        await relationCreate({
          source_id: linkParentId,
          target_id: created.id,
          type: "contains",
        });
      }

      // Ensure newly created node is immediately visible under active filters & focus depth
      const filterPatch: Partial<GraphWorkspaceFilters> = {};
      if (!typeFilters.includes(newEntityType)) {
        filterPatch.entityTypes = [...typeFilters, newEntityType];
      }
      if (focusRootId && linkParentId && linkParentId !== focusRootId && focusDepth < 3) {
        filterPatch.focusDepth = 3;
      }
      if (Object.keys(filterPatch).length > 0) {
        updateAndPersistGraphFilters(filterPatch);
      }

      if (activeWorkspace) {
        const vp = rf.getViewport();
        const customPos = pendingCreatePosRef.current;
        pendingCreatePosRef.current = null;
        await workspaceSavePositions(activeWorkspace.id, [
          {
            entity_id: created.id,
            x: customPos ? Math.round(customPos.x) : Math.round((-vp.x + 280) / vp.zoom),
            y: customPos ? Math.round(customPos.y) : Math.round((-vp.y + 180) / vp.zoom),
            pinned: false,
          },
        ]);
      } else {
        pendingCreatePosRef.current = null;
      }

      setNewEntityTitle("");
      setNewEntityDesc("");
      setNewEntityMarkdown("");
      setCreateModalOpen(false);
      setSelectedEntityId(created.id);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateQuickNote = async (customPos?: { x: number; y: number }) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await entityCreate({
        type: "note",
        title: "Quick Note",
        status: "active",
        properties_json: { quick_note: true },
        markdown: "",
      });

      const linkParentId = selectedEntityId ?? focusRootId;
      if (linkParentId) {
        await relationCreate({
          source_id: linkParentId,
          target_id: created.id,
          type: "contains",
        });
      }

      const filterPatch: Partial<GraphWorkspaceFilters> = {};
      if (!typeFilters.includes("note")) {
        filterPatch.entityTypes = [...typeFilters, "note"];
      }
      if (focusRootId && linkParentId && linkParentId !== focusRootId && focusDepth < 3) {
        filterPatch.focusDepth = 3;
      }
      if (Object.keys(filterPatch).length > 0) {
        updateAndPersistGraphFilters(filterPatch);
      }

      if (activeWorkspace) {
        const vp = rf.getViewport();
        await workspaceSavePositions(activeWorkspace.id, [
          {
            entity_id: created.id,
            x: customPos ? Math.round(customPos.x) : Math.round((-vp.x + 260) / vp.zoom),
            y: customPos ? Math.round(customPos.y) : Math.round((-vp.y + 170) / vp.zoom),
            pinned: false,
          },
        ]);
      }

      setSelectedEntityId(created.id);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const isFreeformBoard = activeWorkspace?.query_json?.freeform === true;

  const handleInstantFreeformDelete = useCallback(
    async (ids: string[]) => {
      const ws = activeWorkspaceRef.current;
      if (!ws || ids.length === 0) return;
      setBusy(true);
      setErrorMsg(null);
      try {
        for (const id of ids) {
          const node = nodes.find((n) => n.id === id);
          if (!node) continue;
          if (isVisualCanvasEntity(node.data.entity)) {
            await entityDeletePermanently(id, node.data.entity.revision);
          } else {
            await workspaceRemovePosition(ws.id, id);
          }
        }
        prevSelectionCountRef.current = 0;
        setPendingDeleteIds(null);
        setConfirmBatchPermDelete(false);
        setNodes((prev) => prev.map((n) => (n.selected ? { ...n, selected: false } : n)));
        setSelectedEntityId(null);
        bumpDataVersion();
        setToastMessage(
          ids.length === 1 ? "Deleted item" : `Deleted ${ids.length} items`,
        );
      } catch (err) {
        setErrorMsg(formatApiError(err));
      } finally {
        setBusy(false);
      }
    },
    [nodes, setNodes, setSelectedEntityId, bumpDataVersion, setToastMessage],
  );
  handleInstantFreeformDeleteRef.current = handleInstantFreeformDelete;

  const handleDeleteCurrentBoard = async () => {
    if (!activeWorkspace || activeWorkspace.id === "default-global") return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await workspaceDelete(activeWorkspace.id);
      setConfirmDeleteBoard(false);
      setActiveWorkspaceId("default-global");
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleQuickTaskFromSelected = async () => {
    if (!selectedEntityId) return;
    setNewEntityType("task");
    setLinkToSelected(true);
    setCreateModalOpen(true);
  };

  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newBoardName.trim();
    if (!name) return;
    setBusy(true);
    try {
      const created = await workspaceCreate({
        name,
        mode: "manual",
        query_json: newBoardFreeform ? { freeform: true } : {},
      });
      setNewBoardName("");
      setNewBoardFreeform(false);
      setBoardModalOpen(false);
      if (newBoardFreeform) setCanvasToolsOpen(true);
      setActiveWorkspaceId(created.id);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const openAddExistingModal = async () => {
    try {
      const all = await entityList({ limit: 300 });
      setExistingEntities(all);
      setSelectedExistingId(all[0]?.id ?? "");
      setAddExistingOpen(true);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const handleAddExistingToBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !selectedExistingId) return;
    try {
      await workspaceSavePositions(activeWorkspace.id, [
        {
          entity_id: selectedExistingId,
          x: 120 + nodes.length * 40,
          y: 120 + (nodes.length % 4) * 60,
          pinned: false,
        },
      ]);
      setAddExistingOpen(false);
      setSelectedEntityId(selectedExistingId);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const handleRemoveFromBoard = async () => {
    if (!activeWorkspace || !selectedEntityId) return;
    try {
      await workspaceRemovePosition(activeWorkspace.id, selectedEntityId);
      setSelectedEntityId(null);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const updateAndPersistGraphFilters = useCallback(
    (patch: Partial<GraphWorkspaceFilters>) => {
      const ws = activeWorkspaceRef.current;
      const wsId = ws?.id ?? activeWorkspaceId;
      const prev =
        useViewFiltersStore.getState().filters.graphByWorkspace[wsId] ??
        DEFAULT_GRAPH_FILTERS;
      const next: GraphWorkspaceFilters = { ...prev, ...patch };
      useViewFiltersStore.getState().replaceGraphFilters(wsId, next);
      if (!ws) return;
      const nextQuery = {
        ...(ws.query_json ?? {}),
        entity_types: next.entityTypes,
        relation_types: next.relationTypes,
        include_archived: next.includeArchived,
        show_deactivated: next.showDeactivated,
        show_closed: next.showClosed,
        author_filter: next.authorFilter,
        focus_depth: next.focusDepth,
      };
      void workspaceUpdate(ws.id, { query_json: nextQuery })
        .then((updated) => {
          setActiveWorkspace(updated);
          activeWorkspaceRef.current = updated;
        })
        .catch((err) => setErrorMsg(formatApiError(err)));
    },
    [activeWorkspaceId],
  );

  const handleHideSelected = async () => {
    const ws = activeWorkspaceRef.current ?? activeWorkspace;
    const targets =
      selectedNodeIds.length > 0
        ? selectedNodeIds
        : selectedEntityId
          ? [selectedEntityId]
          : [];
    if (!ws || targets.length === 0) return;
    await handleBatchHide(targets);
  };

  const clearSelection = useCallback(() => {
    prevSelectionCountRef.current = 0;
    setPendingDeleteIds(null);
    setConfirmBatchPermDelete(false);
    setNodes((prev) => prev.map((n) => (n.selected ? { ...n, selected: false } : n)));
    setSelectedEntityId(null);
  }, [setNodes, setSelectedEntityId]);

  const handleSelectionChange = useCallback(
    (params: OnSelectionChangeParams<NeiFlowNode, Edge>) => {
      const ids = params.nodes.map((n) => n.id);
      const prevCount = prevSelectionCountRef.current;
      prevSelectionCountRef.current = ids.length;
      if (ids.length === 1) {
        setSelectedEntityId(ids[0]);
      } else if (ids.length === 0 && prevCount > 0) {
        setSelectedEntityId(null);
      }
    },
    [setSelectedEntityId],
  );

  const handleBatchHide = async (ids: string[]) => {
    const ws = activeWorkspaceRef.current ?? activeWorkspace;
    if (!ws || ids.length === 0) return;
    try {
      const nextHidden = Array.from(new Set([...hiddenEntityIds, ...ids]));
      const nextQuery = {
        ...(ws.query_json ?? {}),
        hidden_entity_ids: nextHidden,
      };
      const updated = await workspaceUpdate(ws.id, { query_json: nextQuery });
      setActiveWorkspace(updated);
      activeWorkspaceRef.current = updated;
      clearSelection();
      setToastMessage(`Hidden ${ids.length} item(s) on board`);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const runBatchEntityMutation = async (
    ids: string[],
    label: string,
    op: (id: string, revision: number) => Promise<unknown>,
  ) => {
    if (ids.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    let succeeded = 0;
    const revById = new Map(nodes.map((n) => [n.id, n.data.entity.revision]));
    try {
      for (const id of ids) {
        const rev = revById.get(id) ?? 1;
        await op(id, rev);
        succeeded += 1;
      }
      clearSelection();
      bumpDataVersion();
      setToastMessage(`${label}: ${succeeded} item(s)`);
    } catch (err) {
      if (succeeded > 0) {
        bumpDataVersion();
      }
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUnhideEntity = async (entityId: string) => {
    const ws = activeWorkspaceRef.current ?? activeWorkspace;
    if (!ws) return;
    try {
      const nextHidden = hiddenEntityIds.filter((id) => id !== entityId);
      const nextQuery = {
        ...(ws.query_json ?? {}),
        hidden_entity_ids: nextHidden,
      };
      const updated = await workspaceUpdate(ws.id, { query_json: nextQuery });
      setActiveWorkspace(updated);
      activeWorkspaceRef.current = updated;
      if (nextHidden.length === 0) {
        setHiddenDrawerOpen(false);
      }
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const handleUnhideAll = async () => {
    const ws = activeWorkspaceRef.current ?? activeWorkspace;
    if (!ws) return;
    try {
      const nextQuery = {
        ...(ws.query_json ?? {}),
        hidden_entity_ids: [],
      };
      const updated = await workspaceUpdate(ws.id, { query_json: nextQuery });
      setActiveWorkspace(updated);
      activeWorkspaceRef.current = updated;
      setHiddenDrawerOpen(false);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const handleSeedDemo = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await demoSeed();
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleTypeFilter = (t: EntityType) => {
    const next = typeFilters.includes(t)
      ? typeFilters.filter((item) => item !== t)
      : [...typeFilters, t];
    updateAndPersistGraphFilters({ entityTypes: next });
  };

  const toggleRelationFilter = (rt: RelationType) => {
    const next = relationFilters.includes(rt)
      ? relationFilters.filter((item) => item !== rt)
      : [...relationFilters, rt];
    updateAndPersistGraphFilters({ relationTypes: next });
  };

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedEntityId) ?? null,
    [nodes, selectedEntityId],
  );

  const isManualBoard = !focusRootId && activeWorkspace?.mode === "manual";

  const handleNodeContextMenu = (e: React.MouseEvent, node: NeiFlowNode) => {
    const targets =
      selectedNodeIds.length > 1 && selectedNodeIds.includes(node.id)
        ? selectedNodeIds
        : [node.id];
    const isMulti = targets.length > 1;
    if (!isMulti) {
      setSelectedEntityId(node.id);
    }

    const ent = node.data.entity;
    const isDeact = isEntityDeactivated(ent);
    const isPinned = positionsMap.get(node.id)?.pinned ?? node.data.pinned ?? false;
    const childCount = node.data.childCount ?? 0;
    const items: ContextMenuItem[] = [];

    if (!isMulti) {
      items.push(
        {
          id: "focus",
          label: "Open Focus Graph",
          onSelect: () => pushFocusGraph(node.id, ent.title, rf.getViewport()),
        },
        {
          id: "inspect",
          label: "Open in Inspector",
          onSelect: () => {
            setSelectedEntityId(node.id);
            setRightOpen(true);
          },
        },
        {
          id: "add-task",
          label: "+ Add Child Task",
          onSelect: () => {
            setSelectedEntityId(node.id);
            setNewEntityType("task");
            setLinkToSelected(true);
            pendingCreatePosRef.current = {
              x: Math.round(node.position.x + 220),
              y: Math.round(node.position.y + 90),
            };
            setCreateModalOpen(true);
          },
        },
        {
          id: "add-child",
          label: "+ Add Child Entity",
          onSelect: () => {
            setSelectedEntityId(node.id);
            setNewEntityType("note");
            setLinkToSelected(true);
            pendingCreatePosRef.current = {
              x: Math.round(node.position.x + 220),
              y: Math.round(node.position.y + 90),
            };
            setCreateModalOpen(true);
          },
        },
        {
          id: "toggle-pin",
          label: isPinned ? "Unpin Position" : "Pin Position",
          onSelect: async () => {
            if (!activeWorkspace) return;
            await workspaceSavePositions(activeWorkspace.id, [
              {
                entity_id: node.id,
                x: Math.round(node.position.x),
                y: Math.round(node.position.y),
                pinned: !isPinned,
              },
            ]);
            bumpDataVersion();
          },
        },
      );
      if (childCount > 0) {
        items.push({
          id: "toggle-collapse",
          label: node.data.isCollapsed ? "Expand Group" : "Collapse Group",
          onSelect: () => toggleGroupCollapse(node.id),
        });
      }
      items.push(
        {
          id: "copy-cards",
          label: isMulti ? `Copy ${targets.length} Selected` : "Copy Card",
          shortcut: "Ctrl+C",
          onSelect: () => handleCopyCards(targets),
        },
        {
          id: "cut-cards",
          label: isMulti ? `Cut ${targets.length} Selected` : "Cut Card",
          shortcut: "Ctrl+X",
          onSelect: () => handleCutCards(targets),
        },
        { id: "sep-1", separator: true },
      );
    } else {
      items.push(
        {
          id: "copy-cards",
          label: `Copy ${targets.length} Selected`,
          shortcut: "Ctrl+C",
          onSelect: () => handleCopyCards(targets),
        },
        {
          id: "cut-cards",
          label: `Cut ${targets.length} Selected`,
          shortcut: "Ctrl+X",
          onSelect: () => handleCutCards(targets),
        },
      );
    }

    items.push({
      id: "hide-board",
      label: isMulti ? `Hide ${targets.length} Selected` : "Hide on Board",
      onSelect: () => handleBatchHide(targets),
    });

    if (isManualBoard && !isMulti && activeWorkspace) {
      items.push({
        id: "remove-manual",
        label: "Remove from Board",
        onSelect: async () => {
          await workspaceRemovePosition(activeWorkspace.id, node.id);
          setSelectedEntityId(null);
          bumpDataVersion();
        },
      });
    }

    items.push(
      { id: "sep-2", separator: true },
      {
        id: "toggle-deact",
        label: !isMulti && isDeact ? "Activate" : isMulti ? `Deactivate (${targets.length})` : "Deactivate",
        onSelect: () =>
          runBatchEntityMutation(
            targets,
            !isMulti && isDeact ? "Activated" : "Deactivated",
            (id, rev) => (!isMulti && isDeact ? entityActivate(id, rev) : entityDeactivate(id, rev)),
          ),
      },
      {
        id: "archive",
        label: isMulti ? `Archive (${targets.length})` : "Archive",
        onSelect: () =>
          runBatchEntityMutation(targets, "Archived", (id, rev) => entityArchive(id, rev)),
      },
      {
        id: "trash",
        label: isMulti ? `Move to Trash (${targets.length})` : "Move to Trash",
        danger: true,
        onSelect: () =>
          runBatchEntityMutation(targets, "Moved to Trash", (id, rev) => entityTrash(id, rev)),
      },
      {
        id: "delete-perm",
        label: isMulti ? `Delete Permanently (${targets.length})` : "Delete Permanently",
        danger: true,
        ...(isFreeformBoard
          ? {}
          : {
              confirmLabel: isMulti
                ? `Confirm Permanent Delete (${targets.length})?`
                : "Confirm Permanent Delete?",
            }),
        onSelect: () =>
          runBatchEntityMutation(targets, "Deleted permanently", (id, rev) =>
            entityDeletePermanently(id, rev),
          ),
      },
    );

    openContextMenu(
      e,
      items,
      isMulti ? `${targets.length} selected nodes` : ent.title,
    );
  };

  const handleEdgeContextMenu = (e: React.MouseEvent, edge: Edge) => {
    const rel = rawRelations.find((r) => r.id === edge.id);
    openContextMenu(
      e,
      [
        {
          id: "select-source",
          label: "Select Source Node",
          onSelect: () => setSelectedEntityId(edge.source),
        },
        {
          id: "select-target",
          label: "Select Target Node",
          onSelect: () => setSelectedEntityId(edge.target),
        },
        { id: "sep-edge", separator: true },
        {
          id: "delete-rel",
          label: "Delete Relation",
          danger: true,
          ...(isFreeformBoard ? {} : { confirmLabel: "Confirm Delete Relation?" }),
          onSelect: async () => {
            await relationDelete(edge.id);
            bumpDataVersion();
            setToastMessage("Relation deleted");
          },
        },
      ],
      `Relation: ${rel?.type ?? String(edge.label ?? "link")}`,
    );
  };

  const handlePaneContextMenu = (e: React.MouseEvent | MouseEvent) => {
    const flowPos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    lastPointerClientRef.current = { x: e.clientX, y: e.clientY };
    const activeClip = useBoardClipboardStore.getState().clipboard;
    const items: ContextMenuItem[] = [
      ...(activeClip && activeClip.items.length > 0
        ? [
            {
              id: "paste-here",
              label:
                activeClip.mode === "cut"
                  ? `Move ${activeClip.items.length} Cut Card(s) Here`
                  : `Paste ${activeClip.items.length} Copied Card(s) Here`,
              shortcut: "Ctrl+V",
              onSelect: () => handlePasteCards(flowPos),
            } as ContextMenuItem,
            { id: "sep-paste", separator: true } as ContextMenuItem,
          ]
        : []),
      {
        id: "create-entity",
        label: "+ Create Entity Here",
        onSelect: () => {
          pendingCreatePosRef.current = flowPos;
          setLinkToSelected(false);
          setCreateModalOpen(true);
        },
      },
      {
        id: "create-quick-note",
        label: "+ Sticky Note Here",
        onSelect: () => handleCreateCanvasVisual("sticky", { pos: flowPos }),
      },
      {
        id: "insert-image-pane",
        label: "+ Add Image Here",
        onSelect: () => {
          pendingCreatePosRef.current = flowPos;
          fileInputRef.current?.click();
        },
      },
      {
        id: "create-shape-pane",
        label: "+ Add Shape Here",
        onSelect: () => handleCreateCanvasVisual("shape", { shape: "rounded", pos: flowPos }),
      },
      {
        id: "create-frame-pane",
        label: "+ Add Frame Here",
        onSelect: () => handleCreateCanvasVisual("frame", { pos: flowPos }),
      },
    ];

    if (isManualBoard) {
      items.push({
        id: "place-existing",
        label: "+ Place Existing Entity",
        onSelect: () => openAddExistingModal(),
      });
    }

    items.push(
      { id: "sep-pane", separator: true },
      {
        id: "auto-layout",
        label: "Auto Layout",
        disabled: busy || visibleNodes.length === 0,
        onSelect: () => handleAutoLayout(),
      },
      {
        id: "fit-view",
        label: "Fit View",
        onSelect: () => {
          void rf.fitView({ duration: 200 });
        },
      },
      {
        id: "toggle-filters",
        label: filterOpen ? "Hide Filters" : "Show Filters",
        onSelect: () => setFilterOpen((o) => !o),
      },
    );

    if (hiddenEntityIds.length > 0) {
      items.push({
        id: "show-hidden",
        label: `Show All Hidden (${hiddenEntityIds.length})`,
        onSelect: () => handleUnhideAll(),
      });
    }

    if (focusRootId) {
      items.push({
        id: "exit-focus",
        label: "Exit Focus",
        onSelect: () => exitFocusGraph(),
      });
    }

    openContextMenu(e, items, activeWorkspace?.name ?? "Graph Board");
  };
  const activeSelectionIds = useMemo(() => {
    if (pendingDeleteIds && pendingDeleteIds.length > 0) return pendingDeleteIds;
    if (selectedNodeIds.length > 0) return selectedNodeIds;
    return selectedEntityId ? [selectedEntityId] : [];
  }, [pendingDeleteIds, selectedNodeIds, selectedEntityId]);
  const showSelectionBar = selectedNodeIds.length > 1 || (pendingDeleteIds !== null && pendingDeleteIds.length > 0);
  const idSuffix = isSecondary ? "-secondary" : "";
  const isTouchDevice = useMemo(
    () =>
      typeof window !== "undefined" &&
      (window.matchMedia?.("(pointer: coarse)").matches || window.innerWidth <= 768),
    [],
  );

  return (
    <div ref={workspaceElRef} className="graph-workspace" aria-label="Graph workspace">
      <div className="graph-toolbar">
        <div className="graph-toolbar-group">
          <label className="workspace-meta" htmlFor={`board-select${idSuffix}`}>
            Board:
          </label>
          <select
            id={`board-select${idSuffix}`}
            className="graph-select"
            value={activeWorkspace?.id ?? activeWorkspaceId}
            onChange={(e) => {
              setConfirmDeleteBoard(false);
              setActiveWorkspaceId(e.target.value);
            }}
            aria-label="Select graph board"
          >
            {workspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name} ({ws.mode})
              </option>
            ))}
          </select>

          <button
            type="button"
            className="graph-btn"
            onClick={() => setBoardModalOpen(true)}
          >
            + Board
          </button>

          {activeWorkspace &&
            activeWorkspace.id !== "default-global" &&
            (confirmDeleteBoard ? (
              <span className="graph-toolbar-group" role="group" aria-label="Confirm delete board">
                <button
                  type="button"
                  className="graph-btn btn-danger-solid"
                  onClick={() => void handleDeleteCurrentBoard()}
                  disabled={busy}
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  className="graph-btn"
                  onClick={() => setConfirmDeleteBoard(false)}
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="graph-btn btn-danger-outline"
                onClick={() => setConfirmDeleteBoard(true)}
                title="Delete current board (entities stay safe in vault)"
              >
                Delete Board
              </button>
            ))}

          {focusRootId && (
            <>
              <button
                type="button"
                className="graph-btn"
                onClick={popGraphNav}
              >
                ← Back {graphNavStack.length > 0 ? `(${graphNavStack.length})` : ""}
              </button>
              <nav className="graph-focus-breadcrumbs" aria-label="Focus navigation path">
                {graphNavStack.map((entry, idx) => (
                  <span key={`${entry.workspaceId}-${entry.focusRootId ?? "root"}-${idx}`}>
                    <button
                      type="button"
                      className="graph-breadcrumb-btn"
                      onClick={() => jumpToGraphNavIndex(idx)}
                    >
                      {entry.label}
                    </button>
                    <span aria-hidden="true">›</span>
                  </span>
                ))}
                <span className="graph-breadcrumb-current">
                  {focusLabel ?? focusRootId}
                </span>
              </nav>
              <button
                type="button"
                className="graph-btn"
                onClick={exitFocusGraph}
                title="Return to base board"
              >
                Exit Focus
              </button>
              <select
                className="graph-select"
                value={focusDepth}
                onChange={(e) =>
                  updateAndPersistGraphFilters({ focusDepth: Number(e.target.value) })
                }
                aria-label="Focus depth"
              >
                <option value={1}>Depth 1</option>
                <option value={2}>Depth 2</option>
                <option value={3}>Depth 3</option>
                <option value={4}>Depth 4</option>
                <option value={5}>Depth 5</option>
              </select>
            </>
          )}
        </div>

        <div className="graph-toolbar-group">
          <button
            type="button"
            className="graph-btn graph-btn-accent"
            onClick={() => setCreateModalOpen(true)}
          >
            + Entity
          </button>

          <button
            type="button"
            className="graph-btn"
            onClick={() => void handleCreateQuickNote()}
            disabled={busy}
            title="Create an inline Quick Note text card on the board"
          >
            + Quick Note
          </button>

          {selectedNode &&
            (selectedNode.data.entity.type === "project" ||
              selectedNode.data.entity.type === "goal" ||
              selectedNode.data.entity.type === "area") && (
              <button
                type="button"
                className="graph-btn"
                onClick={handleQuickTaskFromSelected}
              >
                + Task
              </button>
            )}

          {isManualBoard && (
            <>
              <button
                type="button"
                className="graph-btn"
                onClick={openAddExistingModal}
              >
                + Place Existing
              </button>
              {selectedEntityId && (
                <button
                  type="button"
                  className="graph-btn"
                  onClick={handleRemoveFromBoard}
                >
                  Remove from Manual Board
                </button>
              )}
            </>
          )}

          {selectedEntityId && (
            <button
              type="button"
              className="graph-btn"
              onClick={handleHideSelected}
              title="Hide selected entity on this board"
            >
              Hide
            </button>
          )}

          {hiddenEntityIds.length > 0 && (
            <button
              type="button"
              className="graph-btn"
              onClick={() => setHiddenDrawerOpen((o) => !o)}
              aria-expanded={hiddenDrawerOpen}
            >
              Hidden ({hiddenEntityIds.length})
            </button>
          )}

          {activeCollapsedCount > 0 && (
            <button
              type="button"
              className="graph-btn"
              onClick={expandAllGroups}
              title="Expand all collapsed groups"
            >
              Expand All ({activeCollapsedCount})
            </button>
          )}

          <button
            type="button"
            className="graph-btn"
            onClick={() => setFilterOpen((o) => !o)}
            aria-expanded={filterOpen}
          >
            Filter
          </button>

          <button
            type="button"
            className={`graph-btn${canvasToolsOpen ? " graph-btn-accent" : ""}`}
            onClick={() => setCanvasToolsOpen((o) => !o)}
            aria-pressed={canvasToolsOpen}
            title="Toggle Figma-style freeform planning dock (stickies, shapes, text, frames, images)"
          >
            Canvas Tools
          </button>

          <select
            className="graph-select"
            aria-label="Author filter"
            value={authorFilter}
            onChange={(e) =>
              updateAndPersistGraphFilters({
                authorFilter: e.target.value as AuthorFilter,
              })
            }
            title="Show cards created by everyone, only Human, or only AI"
          >
            <option value="all">Author: All</option>
            <option value="human">Author: Human</option>
            <option value="ai">Author: AI</option>
          </select>

          <select
            className="graph-select"
            aria-label="Edge style"
            value={appearance.edge.style}
            onChange={(e) =>
              updateEdgeConfig({ style: e.target.value as EdgeStyle })
            }
            title="Edge routing style"
          >
            <option value="bezier">Bezier</option>
            <option value="straight">Straight</option>
            <option value="orthogonal">Orthogonal</option>
          </select>

          <select
            className="graph-select"
            aria-label="Layout direction"
            value={appearance.graph.layoutDirection}
            onChange={(e) =>
              updateGraphConfig({
                layoutDirection: e.target.value as LayoutDirection,
              })
            }
            title="Auto layout direction"
          >
            <option value="horizontal">Horizontal</option>
            <option value="vertical">Vertical</option>
          </select>

          <button
            type="button"
            className="graph-btn"
            onClick={handleAutoLayout}
            disabled={busy || visibleNodes.length === 0}
          >
            Auto Layout
          </button>

          {layoutUndoStack.length > 0 && (
            <button
              type="button"
              className="graph-btn"
              onClick={handleUndoLayout}
              disabled={busy}
            >
              Undo Layout
            </button>
          )}

          {layoutRedoStack.length > 0 && (
            <button
              type="button"
              className="graph-btn"
              onClick={handleRedoLayout}
              disabled={busy}
            >
              Redo Layout
            </button>
          )}
          <span
            className={`graph-pan-hint${spacePanHeld ? " is-pan-active" : ""}`}
            title="Left-click drag selects nodes; hold Space (or middle/right click) to pan the board; Ctrl+wheel zooms"
          >
            {spacePanHeld ? "Panning (Space)" : "Drag: Select · Space+Drag: Pan"}
          </span>
        </div>
      </div>

      {showSelectionBar && (
        <div className="graph-selection-bar" role="region" aria-label="Selected nodes actions">
          <span className="graph-filter-heading">
            {pendingDeleteIds
              ? `Remove ${activeSelectionIds.length} selected?`
              : `${activeSelectionIds.length} selected`}
          </span>
          <div className="graph-toolbar-group">
            <button
              type="button"
              className="graph-btn"
              disabled={busy}
              onClick={() => void handleBatchHide(activeSelectionIds)}
            >
              Hide
            </button>
            <button
              type="button"
              className="graph-btn"
              disabled={busy}
              onClick={() =>
                void runBatchEntityMutation(
                  activeSelectionIds,
                  "Deactivated",
                  (id, rev) => entityDeactivate(id, rev),
                )
              }
            >
              Deactivate
            </button>
            <button
              type="button"
              className="graph-btn"
              disabled={busy}
              onClick={() =>
                void runBatchEntityMutation(
                  activeSelectionIds,
                  "Archived",
                  (id, rev) => entityArchive(id, rev),
                )
              }
            >
              Archive
            </button>
            <button
              type="button"
              className="graph-btn"
              disabled={busy}
              onClick={() =>
                void runBatchEntityMutation(
                  activeSelectionIds,
                  "Moved to Trash",
                  (id, rev) => entityTrash(id, rev),
                )
              }
            >
              Trash
            </button>
            {confirmBatchPermDelete && !isFreeformBoard ? (
              <>
                <button
                  type="button"
                  className="graph-btn btn-danger-solid"
                  disabled={busy}
                  onClick={() =>
                    void runBatchEntityMutation(
                      activeSelectionIds,
                      "Deleted permanently",
                      (id, rev) => entityDeletePermanently(id, rev),
                    )
                  }
                >
                  Confirm Delete ({activeSelectionIds.length})
                </button>
                <button
                  type="button"
                  className="graph-btn"
                  disabled={busy}
                  onClick={() => setConfirmBatchPermDelete(false)}
                >
                  Keep
                </button>
              </>
            ) : (
              <button
                type="button"
                className="graph-btn btn-danger-outline"
                disabled={busy}
                onClick={() => {
                  if (isFreeformBoard) {
                    void handleInstantFreeformDelete(activeSelectionIds);
                  } else {
                    setConfirmBatchPermDelete(true);
                  }
                }}
              >
                Delete Permanently
              </button>
            )}
            <button
              type="button"
              className="graph-btn"
              onClick={clearSelection}
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {filterOpen && (
        <div className="graph-filter-bar" aria-label="Graph filters">
          <div className="graph-filter-row">
            <span className="graph-filter-heading">Entity types:</span>
            <button
              type="button"
              className="graph-filter-mini-btn"
              onClick={() => updateAndPersistGraphFilters({ entityTypes: ALL_ENTITY_TYPES })}
            >
              All
            </button>
            <button
              type="button"
              className="graph-filter-mini-btn"
              onClick={() => updateAndPersistGraphFilters({ entityTypes: [] })}
            >
              None
            </button>
            {ALL_ENTITY_TYPES.map((t) => (
              <label key={t} className="graph-filter-chip">
                <input
                  type="checkbox"
                  checked={typeFilters.includes(t)}
                  onChange={() => toggleTypeFilter(t)}
                />
                <span
                  className="graph-filter-dot"
                  style={{ backgroundColor: `var(--entity-${t})` }}
                  aria-hidden="true"
                />
                <span>{t}</span>
              </label>
            ))}
          </div>

          <div className="graph-filter-row">
            <span className="graph-filter-heading">Relations:</span>
            <button
              type="button"
              className="graph-filter-mini-btn"
              onClick={() => updateAndPersistGraphFilters({ relationTypes: ALL_RELATION_TYPES })}
            >
              All
            </button>
            <button
              type="button"
              className="graph-filter-mini-btn"
              onClick={() => updateAndPersistGraphFilters({ relationTypes: [] })}
            >
              None
            </button>
            {ALL_RELATION_TYPES.map((rt) => (
              <label key={rt} className="graph-filter-chip">
                <input
                  type="checkbox"
                  checked={relationFilters.includes(rt)}
                  onChange={() => toggleRelationFilter(rt)}
                />
                <span
                  className="graph-filter-dot"
                  style={{ backgroundColor: appearance.edge.colors[rt] }}
                  aria-hidden="true"
                />
                <span>{rt}</span>
              </label>
            ))}

            <label className="graph-filter-chip">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) =>
                  updateAndPersistGraphFilters({ includeArchived: e.target.checked })
                }
              />
              <span>Include archived</span>
            </label>

            <label className="graph-filter-chip">
              <input
                type="checkbox"
                checked={showDeactivated}
                onChange={(e) =>
                  updateAndPersistGraphFilters({ showDeactivated: e.target.checked })
                }
              />
              <span>Show deactivated</span>
            </label>

            <label className="graph-filter-chip">
              <input
                type="checkbox"
                checked={showClosed}
                onChange={(e) =>
                  updateAndPersistGraphFilters({ showClosed: e.target.checked })
                }
              />
              <span>Show closed / completed</span>
            </label>
            <label className="graph-filter-chip">
              <span>Author:</span>
              <select
                className="graph-select"
                aria-label="Filter drawer author filter"
                value={authorFilter}
                onChange={(e) =>
                  updateAndPersistGraphFilters({
                    authorFilter: e.target.value as AuthorFilter,
                  })
                }
              >
                <option value="all">All</option>
                <option value="human">Human only</option>
                <option value="ai">AI only</option>
              </select>
            </label>

            <label className="graph-filter-chip" title="Zoom scale where cards show detailed descriptions and metadata">
              <span>Detail zoom &ge; {Math.round(appearance.graph.nearZoomThreshold * 100)}%</span>
              <input
                type="range"
                min={0.6}
                max={1.8}
                step={0.05}
                aria-label="Graph detail zoom threshold"
                value={appearance.graph.nearZoomThreshold}
                onChange={(e) =>
                  updateGraphConfig({
                    nearZoomThreshold: Math.max(
                      Number(e.target.value),
                      Number((appearance.graph.farZoomThreshold + 0.1).toFixed(2)),
                    ),
                  })
                }
              />
            </label>

            <button
              type="button"
              className="graph-filter-mini-btn"
              onClick={() => updateAndPersistGraphFilters(DEFAULT_GRAPH_FILTERS)}
            >
              Reset filters
            </button>
          </div>
        </div>
      )}

      {hiddenDrawerOpen && hiddenEntityIds.length > 0 && (
        <div className="graph-hidden-bar" aria-label="Hidden entities on this board">
          <span className="graph-filter-heading">Hidden on board:</span>
          {hiddenEntityIds.map((hid) => {
            const found = nodes.find((n) => n.id === hid);
            return (
              <span key={hid} className="graph-hidden-chip">
                <span>{found ? found.data.entity.title : hid.slice(0, 8)}</span>
                <button
                  type="button"
                  className="graph-filter-mini-btn"
                  onClick={() => handleUnhideEntity(hid)}
                >
                  Show
                </button>
              </span>
            );
          })}
          <button
            type="button"
            className="graph-filter-mini-btn"
            onClick={handleUnhideAll}
          >
            Show All
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="graph-status-banner" role="alert">
          <span>{errorMsg}</span>
          <button
            type="button"
            className="graph-btn"
            onClick={() => setErrorMsg(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <div
        ref={canvasWrapRef}
        className="graph-canvas-wrap"
        data-zoom-tier="medium"
        data-pan-mode={spacePanHeld ? "true" : "false"}
        onMouseMove={(e) => {
          lastPointerClientRef.current = { x: e.clientX, y: e.clientY };
        }}
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes("Files")) {
            e.preventDefault();
          }
        }}
        onDrop={(e) => {
          const files = Array.from(e.dataTransfer?.files ?? []).filter((f) =>
            f.type.startsWith("image/"),
          );
          if (files.length === 0) return;
          e.preventDefault();
          const dropPos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
          void insertImageFiles(files, dropPos);
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: "none" }}
          aria-label="Insert image file"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length > 0) {
              const pos = pendingCreatePosRef.current ?? getViewportCenterFlowPos();
              pendingCreatePosRef.current = null;
              void insertImageFiles(files, pos);
            }
            e.target.value = "";
          }}
        />
        <ReactFlow
          nodes={visibleNodes}
          edges={visibleEdges}
          nodeTypes={nodeTypes}
          connectionMode={ConnectionMode.Loose}
          onlyRenderVisibleElements={visibleNodes.length > 20}
          onNodesChange={onNodesChange}
          onNodeClick={(_e, node) => {
            setSelectedEntityId(node.id);
          }}
          onNodeDoubleClick={(_e, node) => {
            pushFocusGraph(node.id, node.data.entity.title, rf.getViewport());
          }}
          onPaneClick={() => {
            prevSelectionCountRef.current = 0;
            setPendingDeleteIds(null);
            setConfirmBatchPermDelete(false);
            setSelectedEntityId(null);
          }}
          onSelectionChange={handleSelectionChange}
          onNodeContextMenu={handleNodeContextMenu}
          onEdgeContextMenu={handleEdgeContextMenu}
          onPaneContextMenu={handlePaneContextMenu}
          onNodeDragStop={handleNodeDragStop}
          onMoveEnd={handleMoveEnd}
          onConnect={handleConnect}
          selectionOnDrag={isTouchDevice ? false : !spacePanHeld}
          panOnDrag={isTouchDevice ? true : spacePanHeld ? [0, 1] : [1]}
          selectionMode={SelectionMode.Partial}
          multiSelectionKeyCode="Shift"
          zoomActivationKeyCode={isTouchDevice ? null : "Control"}
          panActivationKeyCode={null}
          deleteKeyCode={null}
          fitView={visibleNodes.length > 0 && !activeWorkspace?.viewport_json}
          minZoom={0.2}
          maxZoom={2.0}
          proOptions={{ hideAttribution: true }}
        >
          <CanvasZoomTierSync
            canvasRef={canvasWrapRef}
            semanticZoom={appearance.graph.semanticZoom}
            farZoomThreshold={appearance.graph.farZoomThreshold}
            nearZoomThreshold={appearance.graph.nearZoomThreshold}
          />
          <Background gap={24} size={1} color={appearance.palette.canvasGrid} />
          <Controls showInteractive={false} />
        </ReactFlow>

        {canvasToolsOpen && (
          <div className="canvas-dock" role="toolbar" aria-label="Freeform canvas tools">
            <button
              type="button"
              className="canvas-dock-btn"
              onClick={() => void handleCreateCanvasVisual("sticky")}
              title="Add sticky note"
            >
              + Sticky
            </button>
            <button
              type="button"
              className="canvas-dock-btn"
              onClick={() => void handleCreateCanvasVisual("text")}
              title="Add freeform text"
            >
              + Text
            </button>
            <span className="canvas-dock-sep" aria-hidden="true" />
            <button
              type="button"
              className="canvas-dock-btn"
              onClick={() => void handleCreateCanvasVisual("shape", { shape: "rect" })}
              title="Add rectangle shape"
            >
              + Rect
            </button>
            <button
              type="button"
              className="canvas-dock-btn"
              onClick={() => void handleCreateCanvasVisual("shape", { shape: "ellipse" })}
              title="Add ellipse shape"
            >
              + Ellipse
            </button>
            <button
              type="button"
              className="canvas-dock-btn"
              onClick={() => void handleCreateCanvasVisual("shape", { shape: "diamond" })}
              title="Add diamond decision shape"
            >
              + Diamond
            </button>
            <button
              type="button"
              className="canvas-dock-btn"
              onClick={() => void handleCreateCanvasVisual("frame")}
              title="Add section frame"
            >
              + Frame
            </button>
            <span className="canvas-dock-sep" aria-hidden="true" />
            <button
              type="button"
              className="canvas-dock-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Insert image from disk (or paste Ctrl+V / drag-and-drop)"
            >
              + Image
            </button>
            <button
              type="button"
              className="canvas-dock-btn"
              onClick={() => setCreateModalOpen(true)}
              title="Create structured entity"
            >
              + Entity
            </button>
          </div>
        )}

        {nodes.length === 0 && (
          <div className="graph-empty-overlay">
            <div className="graph-empty-card">
              <h3>
                {isManualBoard
                  ? "Manual board is empty"
                  : focusRootId
                    ? "No connected nodes in focus range"
                    : "Your graph is empty"}
              </h3>
              <p>
                {isManualBoard
                  ? "Use '+ Place Existing' or '+ Entity' to arrange selected items on this board without duplicating them."
                  : "Create an Area, Project, or Task with '+ Entity', or optionally load the sample graph to explore NEI v4."}
              </p>
              <div className="graph-toolbar-group">
                <button
                  type="button"
                  className="graph-btn graph-btn-accent"
                  onClick={() => setCreateModalOpen(true)}
                >
                  + Create Entity
                </button>
                {!isManualBoard && !focusRootId && (
                  <button
                    type="button"
                    className="graph-btn"
                    onClick={handleSeedDemo}
                    disabled={busy}
                  >
                    Load Demo Graph
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {createModalOpen &&
        createPortal(
          <div
            className="modal-backdrop"
            role="presentation"
            onClick={() => setCreateModalOpen(false)}
          >
            <div
              className="modal-card"
              role="dialog"
              aria-modal="true"
              aria-label="Create entity"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <h2 className="modal-title">Create Entity</h2>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setCreateModalOpen(false)}
                >
                  Esc
                </button>
              </div>
              <form className="modal-body" onSubmit={handleCreateEntity}>
                <label className="field-label" htmlFor={`new-entity-type${idSuffix}`}>
                  Type
                </label>
                <select
                  id={`new-entity-type${idSuffix}`}
                  className="inspector-select"
                  value={newEntityType}
                  onChange={(e) => setNewEntityType(e.target.value as EntityType)}
                >
                  {ALL_ENTITY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>

                <label className="field-label" htmlFor={`new-entity-title${idSuffix}`}>
                  Title
                </label>
                <input
                  id={`new-entity-title${idSuffix}`}
                  type="text"
                  className="text-input"
                  value={newEntityTitle}
                  onChange={(e) => setNewEntityTitle(e.target.value)}
                  placeholder="Entity title..."
                  autoFocus
                />

                <label className="field-label" htmlFor={`new-entity-desc${idSuffix}`}>
                  Description (optional)
                </label>
                <input
                  id={`new-entity-desc${idSuffix}`}
                  type="text"
                  className="text-input"
                  value={newEntityDesc}
                  onChange={(e) => setNewEntityDesc(e.target.value)}
                  placeholder="Short summary..."
                />

                <label className="field-label" htmlFor={`new-entity-content${idSuffix}`}>
                  Content (optional, Markdown)
                </label>
                <textarea
                  id={`new-entity-content${idSuffix}`}
                  className="inspector-textarea"
                  style={{ minHeight: 72 }}
                  value={newEntityMarkdown}
                  onChange={(e) => setNewEntityMarkdown(e.target.value)}
                  placeholder="Full text, notes, or log details..."
                />

                {(selectedEntityId || focusRootId) && (
                  <label className="graph-filter-chip">
                    <input
                      type="checkbox"
                      checked={linkToSelected}
                      onChange={(e) => setLinkToSelected(e.target.checked)}
                    />
                    <span>
                      Link with &apos;contains&apos; from{" "}
                      {selectedNode?.data.entity.title ?? focusLabel ?? "current focus"}
                    </span>
                  </label>
                )}

                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setCreateModalOpen(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary" disabled={busy}>
                    Create
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {boardModalOpen &&
        createPortal(
          <div
            className="modal-backdrop"
            role="presentation"
            onClick={() => setBoardModalOpen(false)}
          >
            <div
              className="modal-card"
              role="dialog"
              aria-modal="true"
              aria-label="Create manual board"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <h2 className="modal-title">New Manual Board</h2>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setBoardModalOpen(false)}
                >
                  Esc
                </button>
              </div>
              <form className="modal-body" onSubmit={handleCreateBoard}>
                <label className="field-label" htmlFor={`new-board-name${idSuffix}`}>
                  Board name
                </label>
                <input
                  id={`new-board-name${idSuffix}`}
                  type="text"
                  className="text-input"
                  value={newBoardName}
                  onChange={(e) => setNewBoardName(e.target.value)}
                  placeholder="e.g. Q1 Focus Board"
                  autoFocus
                />
                <label className="graph-filter-chip" style={{ marginTop: 8 }}>
                  <input
                    type="checkbox"
                    checked={newBoardFreeform}
                    onChange={(e) => setNewBoardFreeform(e.target.checked)}
                  />
                  <span>Freeform Canvas (Mindmap &amp; visual planning dock)</span>
                </label>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setBoardModalOpen(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary" disabled={busy}>
                    Create Board
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {addExistingOpen &&
        createPortal(
          <div
            className="modal-backdrop"
            role="presentation"
            onClick={() => setAddExistingOpen(false)}
          >
            <div
              className="modal-card"
              role="dialog"
              aria-modal="true"
              aria-label="Place existing entity on board"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <h2 className="modal-title">Place Existing Entity</h2>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setAddExistingOpen(false)}
                >
                  Esc
                </button>
              </div>
              <form className="modal-body" onSubmit={handleAddExistingToBoard}>
                <label className="field-label" htmlFor={`existing-entity-select${idSuffix}`}>
                  Entity
                </label>
                <select
                  id={`existing-entity-select${idSuffix}`}
                  className="inspector-select"
                  value={selectedExistingId}
                  onChange={(e) => setSelectedExistingId(e.target.value)}
                >
                  {existingEntities.map((ent) => (
                    <option key={ent.id} value={ent.id}>
                      [{ent.type}] {ent.title}
                    </option>
                  ))}
                </select>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setAddExistingOpen(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary">
                    Place on Board
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {pendingConnect &&
        createPortal(
          <div
            className="modal-backdrop"
            role="presentation"
            onClick={() => setPendingConnect(null)}
          >
            <div
              className="modal-card"
              role="dialog"
              aria-modal="true"
              aria-label="Choose relation type"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <h2 className="modal-title">Create Relation</h2>
              </div>
              <div className="modal-body">
                <label className="field-label" htmlFor={`connect-rel-type${idSuffix}`}>
                  Relation type
                </label>
                <select
                  id={`connect-rel-type${idSuffix}`}
                  className="inspector-select"
                  value={connectRelType}
                  onChange={(e) => setConnectRelType(e.target.value as RelationType)}
                >
                  {ALL_RELATION_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {rt}
                    </option>
                  ))}
                </select>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setPendingConnect(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={submitConnect}
                  >
                    Connect
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function GraphWorkspace({ paneRole = "primary" }: GraphWorkspaceProps) {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner paneRole={paneRole} />
    </ReactFlowProvider>
  );
}
