import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type OnNodeDrag,
  type Viewport,
} from "@xyflow/react";
import {
  demoSeed,
  entityCreate,
  entityList,
  formatApiError,
  graphQuery,
  relationCreate,
  workspaceCreate,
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
import { useUiStore } from "../../state/uiStore";
import { NeiNode, type NeiFlowNode } from "./NeiNode";
import { computeElkLayout, type PositionedPoint } from "./layoutElk";

const ALL_ENTITY_TYPES: EntityType[] = [
  "area",
  "goal",
  "project",
  "task",
  "skill",
  "knowledge",
  "note",
  "resource",
  "event",
  "log",
  "decision",
  "person",
  "habit",
  "metric",
  "constraint",
];

const DEFAULT_GLOBAL_TYPES: EntityType[] = ["area", "goal", "project"];

const ALL_RELATION_TYPES: RelationType[] = [
  "contains",
  "contributes_to",
  "depends_on",
  "relates_to",
  "requires",
  "uses",
  "evidence_for",
  "recorded_in",
  "decided_by",
  "constrained_by",
];

const nodeTypes = {
  neiNode: NeiNode,
};

function buildFlowEdge(rel: Relation): Edge {
  const isDepends = rel.type === "depends_on";
  const isRelates = rel.type === "relates_to";
  const isConstraint = rel.type === "constrained_by";

  return {
    id: rel.id,
    source: rel.source_id,
    target: rel.target_id,
    label: rel.type,
    type: "default",
    markerEnd: isRelates
      ? undefined
      : {
          type: MarkerType.ArrowClosed,
          width: 16,
          height: 16,
          color: isConstraint
            ? "#c76d6d"
            : isDepends
              ? "#7896c8"
              : "#6b7280",
        },
    style: {
      stroke: isConstraint
        ? "#c76d6d"
        : isDepends
          ? "#7896c8"
          : "#6b7280",
      strokeWidth: isDepends ? 2 : 1.4,
      strokeDasharray: isRelates || isConstraint ? "5 4" : undefined,
    },
    labelStyle: {
      fill: "#9ca3af",
      fontSize: 11,
    },
    labelBgStyle: {
      fill: "#1b1e22",
      fillOpacity: 0.85,
    },
  };
}

function GraphCanvasInner() {
  const rf = useReactFlow<NeiFlowNode, Edge>();
  const rfRef = useRef(rf);
  rfRef.current = rf;

  const activeWorkspaceId = useUiStore((s) => s.activeWorkspaceId);
  const focusRootId = useUiStore((s) => s.focusRootId);
  const focusLabel = useUiStore((s) => s.focusLabel);
  const graphNavStack = useUiStore((s) => s.graphNavStack);
  const pendingRestoreViewport = useUiStore((s) => s.pendingRestoreViewport);
  const selectedEntityId = useUiStore((s) => s.selectedEntityId);
  const dataVersion = useUiStore((s) => s.dataVersion);

  const setActiveWorkspaceId = useUiStore((s) => s.setActiveWorkspaceId);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const pushFocusGraph = useUiStore((s) => s.pushFocusGraph);
  const popGraphNav = useUiStore((s) => s.popGraphNav);
  const clearPendingRestoreViewport = useUiStore((s) => s.clearPendingRestoreViewport);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<NeiFlowNode>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [positionsMap, setPositionsMap] = useState<Map<string, CanvasPosition>>(new Map());

  const [filterOpen, setFilterOpen] = useState(false);
  const [typeFilters, setTypeFilters] = useState<EntityType[]>(DEFAULT_GLOBAL_TYPES);
  const [focusDepth, setFocusDepth] = useState<number>(2);
  const [includeArchived, setIncludeArchived] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [layoutUndoStack, setLayoutUndoStack] = useState<PositionedPoint[][]>([]);

  // Modals inside GraphWorkspace
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newEntityType, setNewEntityType] = useState<EntityType>("project");
  const [newEntityTitle, setNewEntityTitle] = useState("");
  const [linkToSelected, setLinkToSelected] = useState(true);

  const [boardModalOpen, setBoardModalOpen] = useState(false);
  const [newBoardName, setNewBoardName] = useState("");

  const [addExistingOpen, setAddExistingOpen] = useState(false);
  const [existingEntities, setExistingEntities] = useState<Entity[]>([]);
  const [selectedExistingId, setSelectedExistingId] = useState("");

  const [pendingConnect, setPendingConnect] = useState<Connection | null>(null);
  const [connectRelType, setConnectRelType] = useState<RelationType>("relates_to");

  const restoringViewportRef = useRef(false);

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

      const posByEntity = new Map<string, CanvasPosition>();
      for (const p of wsDetails.positions) {
        posByEntity.set(p.entity_id, p);
      }
      setPositionsMap(posByEntity);

      const isManual = !focusRootId && wsDetails.workspace.mode === "manual";
      const result = await graphQuery({
        root_id: focusRootId ?? undefined,
        entity_ids: isManual ? wsDetails.positions.map((p) => p.entity_id) : undefined,
        depth: focusRootId ? focusDepth : undefined,
        entity_types: focusRootId
          ? undefined
          : isManual
            ? undefined
            : typeFilters,
        include_archived: includeArchived,
        limit: 300,
      });

      const flowNodes: NeiFlowNode[] = result.nodes.map((n, index) => {
        const saved = posByEntity.get(n.entity.id);
        const col = index % 4;
        const row = Math.floor(index / 4);
        return {
          id: n.entity.id,
          type: "neiNode",
          position: {
            x: saved ? saved.x : 80 + col * 260,
            y: saved ? saved.y : 80 + row * 120,
          },
          selected: n.entity.id === selectedEntityId,
          data: {
            entity: n.entity,
            openTaskCount: n.open_task_count,
            availability: n.availability,
            pinned: saved?.pinned ?? false,
          },
        };
      });

      setNodes(flowNodes);
      setEdges(result.edges.map(buildFlowEdge));

      if (pendingRestoreViewport) {
        restoringViewportRef.current = true;
        await rfRef.current.setViewport(pendingRestoreViewport, { duration: 0 });
        clearPendingRestoreViewport();
        setTimeout(() => {
          restoringViewportRef.current = false;
        }, 50);
      } else if (!focusRootId && wsDetails.workspace.viewport_json) {
        restoringViewportRef.current = true;
        await rfRef.current.setViewport(wsDetails.workspace.viewport_json, { duration: 0 });
        setTimeout(() => {
          restoringViewportRef.current = false;
        }, 50);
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
    selectedEntityId,
    pendingRestoreViewport,
    clearPendingRestoreViewport,
    setNodes,
  ]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph, dataVersion]);

  const handleNodeDragStop: OnNodeDrag<NeiFlowNode> = useCallback(
    async (_event, node, draggedNodes) => {
      if (!activeWorkspace) return;
      const targets = draggedNodes.length > 0 ? draggedNodes : [node];
      try {
        await workspaceSavePositions(
          activeWorkspace.id,
          targets.map((n) => ({
            entity_id: n.id,
            x: Math.round(n.position.x),
            y: Math.round(n.position.y),
            pinned: positionsMap.get(n.id)?.pinned ?? false,
          })),
        );
      } catch (err) {
        setErrorMsg(formatApiError(err));
      }
    },
    [activeWorkspace, positionsMap],
  );

  const handleMoveEnd = useCallback(
    async (_event: unknown, viewport: Viewport) => {
      if (restoringViewportRef.current || !activeWorkspace || focusRootId) {
        return;
      }
      try {
        await workspaceUpdate(activeWorkspace.id, {
          viewport_json: {
            x: Math.round(viewport.x),
            y: Math.round(viewport.y),
            zoom: Number(viewport.zoom.toFixed(3)),
          },
        });
      } catch {
        // Ignore transient viewport save failures.
      }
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
    if (!activeWorkspace || nodes.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const priorSnapshot: PositionedPoint[] = nodes.map((n) => ({
        entity_id: n.id,
        x: Math.round(n.position.x),
        y: Math.round(n.position.y),
        pinned: positionsMap.get(n.id)?.pinned ?? false,
      }));
      const pinnedIds = new Set(
        priorSnapshot.filter((p) => p.pinned).map((p) => p.entity_id),
      );
      const nextPositions = await computeElkLayout(nodes, edges, pinnedIds);
      await workspaceSavePositions(activeWorkspace.id, nextPositions);
      setLayoutUndoStack((prev) => [...prev, priorSnapshot]);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUndoLayout = async () => {
    if (!activeWorkspace || layoutUndoStack.length === 0) return;
    const prevSnapshot = layoutUndoStack[layoutUndoStack.length - 1];
    setBusy(true);
    try {
      await workspaceSavePositions(activeWorkspace.id, prevSnapshot);
      setLayoutUndoStack((s) => s.slice(0, -1));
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
      });

      if (linkToSelected && selectedEntityId) {
        await relationCreate({
          source_id: selectedEntityId,
          target_id: created.id,
          type: "contains",
        });
      }

      if (activeWorkspace) {
        const vp = rf.getViewport();
        await workspaceSavePositions(activeWorkspace.id, [
          {
            entity_id: created.id,
            x: Math.round((-vp.x + 280) / vp.zoom),
            y: Math.round((-vp.y + 180) / vp.zoom),
            pinned: false,
          },
        ]);
      }

      setNewEntityTitle("");
      setCreateModalOpen(false);
      setSelectedEntityId(created.id);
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
      });
      setNewBoardName("");
      setBoardModalOpen(false);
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
    setTypeFilters((prev) =>
      prev.includes(t) ? prev.filter((item) => item !== t) : [...prev, t],
    );
  };

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedEntityId) ?? null,
    [nodes, selectedEntityId],
  );

  const isManualBoard = !focusRootId && activeWorkspace?.mode === "manual";

  return (
    <div className="graph-workspace" aria-label="Graph workspace">
      <div className="graph-toolbar">
        <div className="graph-toolbar-group">
          <label className="workspace-meta" htmlFor="board-select">
            Board:
          </label>
          <select
            id="board-select"
            className="graph-select"
            value={activeWorkspace?.id ?? activeWorkspaceId}
            onChange={(e) => setActiveWorkspaceId(e.target.value)}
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

          {focusRootId && (
            <>
              <button
                type="button"
                className="graph-btn"
                onClick={popGraphNav}
              >
                ← Back {graphNavStack.length > 0 ? `(${graphNavStack.length})` : ""}
              </button>
              <span className="workspace-meta">
                Focus: <strong>{focusLabel ?? focusRootId}</strong>
              </span>
              <select
                className="graph-select"
                value={focusDepth}
                onChange={(e) => setFocusDepth(Number(e.target.value))}
                aria-label="Focus depth"
              >
                <option value={1}>Depth 1</option>
                <option value={2}>Depth 2</option>
                <option value={3}>Depth 3</option>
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
                  Hide from Board
                </button>
              )}
            </>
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
            className="graph-btn"
            onClick={handleAutoLayout}
            disabled={busy || nodes.length === 0}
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
        </div>
      </div>

      {filterOpen && (
        <div className="graph-filter-bar" aria-label="Graph filters">
          {!focusRootId && !isManualBoard && (
            <>
              <span>Types:</span>
              {ALL_ENTITY_TYPES.map((t) => (
                <label key={t} className="graph-filter-chip">
                  <input
                    type="checkbox"
                    checked={typeFilters.includes(t)}
                    onChange={() => toggleTypeFilter(t)}
                  />
                  <span>{t}</span>
                </label>
              ))}
            </>
          )}
          <label className="graph-filter-chip">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
            />
            <span>Include archived</span>
          </label>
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

      <div className="graph-canvas-wrap">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onNodeClick={(_e, node) => setSelectedEntityId(node.id)}
          onNodeDoubleClick={(_e, node) => {
            pushFocusGraph(node.id, node.data.entity.title, rf.getViewport());
          }}
          onPaneClick={() => setSelectedEntityId(null)}
          onNodeDragStop={handleNodeDragStop}
          onMoveEnd={handleMoveEnd}
          onConnect={handleConnect}
          selectionOnDrag
          multiSelectionKeyCode="Shift"
          fitView={nodes.length > 0 && !activeWorkspace?.viewport_json}
          minZoom={0.2}
          maxZoom={2.0}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={24} size={1} color="#2b3038" />
          <Controls showInteractive={false} />
        </ReactFlow>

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

      {createModalOpen && (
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
              <label className="field-label" htmlFor="new-entity-type">
                Type
              </label>
              <select
                id="new-entity-type"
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

              <label className="field-label" htmlFor="new-entity-title">
                Title
              </label>
              <input
                id="new-entity-title"
                type="text"
                className="text-input"
                value={newEntityTitle}
                onChange={(e) => setNewEntityTitle(e.target.value)}
                placeholder="Entity title..."
                autoFocus
              />

              {selectedEntityId && (
                <label className="graph-filter-chip">
                  <input
                    type="checkbox"
                    checked={linkToSelected}
                    onChange={(e) => setLinkToSelected(e.target.checked)}
                  />
                  <span>Link with 'contains' from selected node</span>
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
        </div>
      )}

      {boardModalOpen && (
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
              <label className="field-label" htmlFor="new-board-name">
                Board name
              </label>
              <input
                id="new-board-name"
                type="text"
                className="text-input"
                value={newBoardName}
                onChange={(e) => setNewBoardName(e.target.value)}
                placeholder="e.g. Q1 Focus Board"
                autoFocus
              />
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
        </div>
      )}

      {addExistingOpen && (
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
              <label className="field-label" htmlFor="existing-entity-select">
                Entity
              </label>
              <select
                id="existing-entity-select"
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
        </div>
      )}

      {pendingConnect && (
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
              <label className="field-label" htmlFor="connect-rel-type">
                Relation type
              </label>
              <select
                id="connect-rel-type"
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
        </div>
      )}
    </div>
  );
}

export function GraphWorkspace() {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner />
    </ReactFlowProvider>
  );
}
