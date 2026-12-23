import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
} from "lucide-react";
import {
  attachmentAdd,
  attachmentList,
  backlinksList,
  documentGet,
  documentSave,
  entityActivate,
  entityArchive,
  entityCreate,
  entityDeactivate,
  entityDeletePermanently,
  entityGet,
  entityTrash,
  entityUpdate,
  formatApiError,
  isEntityDeactivated,
  isTauriRuntime,
  obsidianImportCommit,
  obsidianImportPreview,
  searchVault,
  type AttachmentRecord,
  type BacklinkItem,
  type DocumentRecord,
  type Entity,
  type EntityType,
  type EntityWithDetails,
  type ImportPreview,
  type ImportReport,
  type SearchResult,
} from "../../api/tauri";
import { openContextMenu } from "../../state/contextMenuStore";
import { useUiStore } from "../../state/uiStore";
import { useViewFiltersStore } from "../../state/viewFiltersStore";
import { EntityLifecycleActions } from "../EntityLifecycleActions";
import { EntityTypeBadge } from "../EntityTypeBadge";
import { isPureCanvasVisual } from "../graph/canvasVisuals";
import { MarkdownEditor, type MarkdownEditorHandle } from "../MarkdownEditor";
import {
  buildKnowledgeTree,
  collectAllFolderPaths,
  normalizeFolderPath,
  resolveEntityFolder,
  type KnowledgeFolderNode,
} from "./knowledgeTree";

const FOLDERS_STORAGE_KEY = "nei_v4_knowledge_folders_v1";

function readExtraFolders(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FOLDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

function writeExtraFolders(folders: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(folders));
  } catch {
    // Ignore storage failures.
  }
}

export function KnowledgeView() {
  const dataVersion = useUiStore((s) => s.dataVersion);
  const selectedEntityId = useUiStore((s) => s.selectedEntityId);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const pushFocusGraph = useUiStore((s) => s.pushFocusGraph);
  const setRightOpen = useUiStore((s) => s.setRightOpen);
  const setToastMessage = useUiStore((s) => s.setToastMessage);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const kFilters = useViewFiltersStore((s) => s.filters.knowledge);
  const setKnowledgeFilters = useViewFiltersStore((s) => s.setKnowledgeFilters);

  const explorerOpen = kFilters.explorerOpen;
  const typeFilter = kFilters.typeFilter;
  const editorMode = kFilters.editorMode;
  const showProperties = kFilters.showProperties;
  const showBacklinks = kFilters.showBacklinks;
  const activeFolder = kFilters.activeFolder;
  const expandedFolders = useMemo(
    () => new Set(kFilters.expandedFolders),
    [kFilters.expandedFolders],
  );

  const setExplorerOpen = (next: boolean) => setKnowledgeFilters({ explorerOpen: next });
  const setTypeFilter = (next: "all" | EntityType) => setKnowledgeFilters({ typeFilter: next });
  const setEditorMode = (next: "edit" | "split" | "preview") =>
    setKnowledgeFilters({ editorMode: next });
  const setShowProperties = (next: boolean | ((prev: boolean) => boolean)) => {
    const prevVal = useViewFiltersStore.getState().filters.knowledge.showProperties;
    setKnowledgeFilters({
      showProperties: typeof next === "function" ? next(prevVal) : next,
    });
  };
  const setShowBacklinks = (next: boolean | ((prev: boolean) => boolean)) => {
    const prevVal = useViewFiltersStore.getState().filters.knowledge.showBacklinks;
    setKnowledgeFilters({
      showBacklinks: typeof next === "function" ? next(prevVal) : next,
    });
  };
  const setActiveFolder = useCallback(
    (next: string) => setKnowledgeFilters({ activeFolder: next }),
    [setKnowledgeFilters],
  );
  const setExpandedFolders = useCallback(
    (next: Set<string> | ((prev: Set<string>) => Set<string>)) => {
      const prevSet = new Set(useViewFiltersStore.getState().filters.knowledge.expandedFolders);
      const resolved = typeof next === "function" ? next(prevSet) : next;
      setKnowledgeFilters({ expandedFolders: Array.from(resolved) });
    },
    [setKnowledgeFilters],
  );

  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [searchResult, setSearchResult] = useState<SearchResult>({
    items: [],
    total: 0,
    next_offset: null,
  });

  const [extraFolders, setExtraFolders] = useState<string[]>(() => readExtraFolders());
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");

  // Multi-select batch state
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [moveTargetFolder, setMoveTargetFolder] = useState("Knowledge");
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);

  // Active document state
  const [activeEntity, setActiveEntity] = useState<EntityWithDetails | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [draftMarkdown, setDraftMarkdown] = useState("");
  const [newTagText, setNewTagText] = useState("");
  const [folderDraft, setFolderDraft] = useState("");
  const [backlinks, setBacklinks] = useState<BacklinkItem[]>([]);
  const [attachments, setAttachments] = useState<AttachmentRecord[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const editorActionRef = useRef<MarkdownEditorHandle | null>(null);
  const allLoadedEntitiesRef = useRef<Entity[]>( []);
  const seenTopFoldersRef = useRef<Set<string>>(new Set());
  const loadedEntityIdRef = useRef<string | null>(null);
  const saveInFlightRef = useRef(false);
  const activeEntityRef = useRef<EntityWithDetails | null>(null);
  activeEntityRef.current = activeEntity;
  const docRef = useRef<DocumentRecord | null>(null);
  docRef.current = doc;
  const titleDraftRef = useRef(titleDraft);
  titleDraftRef.current = titleDraft;
  const draftMarkdownRef = useRef(draftMarkdown);
  draftMarkdownRef.current = draftMarkdown;

  // Obsidian Import Modal
  const [importOpen, setImportOpen] = useState(false);
  const [importDir, setImportDir] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [importReport, setImportReport] = useState<ImportReport | null>(null);

  const runSearch = useCallback(async () => {
    setErrorMsg(null);
    try {
      const types =
        typeFilter === "all"
          ? (["note", "knowledge", "resource", "decision"] as EntityType[])
          : [typeFilter];
      const res = await searchVault({
        query,
        entity_types: types,
        limit: query.trim() ? 40 : 200,
        offset,
      });
      setSearchResult(res);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, [query, typeFilter, offset]);

  useEffect(() => {
    void runSearch();
  }, [runSearch, dataVersion]);

  const allLoadedEntities = useMemo(
    () =>
      searchResult.items
        .map((hit) => hit.entity)
        .filter((e) => !isPureCanvasVisual(e)),
    [searchResult],
  );
  allLoadedEntitiesRef.current = allLoadedEntities;

  const folderTree = useMemo(
    () => buildKnowledgeTree(allLoadedEntities, extraFolders),
    [allLoadedEntities, extraFolders],
  );

  const allFolderPaths = useMemo(() => {
    const paths = collectAllFolderPaths(folderTree);
    return paths.length > 0 ? paths : ["Knowledge", "Notes", "Resources"];
  }, [folderTree]);

  // Auto-expand genuinely new top-level folders once without overriding manual collapse.
  useEffect(() => {
    const newlyDiscovered: string[] = [];
    for (const node of folderTree) {
      if (!seenTopFoldersRef.current.has(node.path)) {
        seenTopFoldersRef.current.add(node.path);
        newlyDiscovered.push(node.path);
      }
    }
    if (newlyDiscovered.length === 0) return;
    setExpandedFolders((prev) => {
      if (prev.size >= 12) return prev;
      const next = new Set(prev);
      let added = false;
      for (const path of newlyDiscovered) {
        if (!next.has(path) && next.size < 12) {
          next.add(path);
          added = true;
        }
      }
      return added ? next : prev;
    });
  }, [folderTree, setExpandedFolders]);

  const isDirty =
    (doc !== null && draftMarkdown !== doc.markdown) ||
    (activeEntity !== null && titleDraft.trim() !== activeEntity.title);
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  const loadEntityKnowledge = useCallback(async () => {
    if (!selectedEntityId) {
      loadedEntityIdRef.current = null;
      setActiveEntity(null);
      setDoc(null);
      setTitleDraft("");
      setDraftMarkdown("");
      setBacklinks([]);
      setAttachments([]);
      return;
    }
    const isSameEntity = loadedEntityIdRef.current === selectedEntityId;
    try {
      const [docRec, bl, att, entDetails] = await Promise.all([
        documentGet(selectedEntityId),
        backlinksList(selectedEntityId),
        attachmentList(selectedEntityId),
        entityGet(selectedEntityId).catch(() => null),
      ]);
      setBacklinks(bl);
      setAttachments(att);

      const fallback = allLoadedEntitiesRef.current.find((e) => e.id === selectedEntityId);
      const resolvedEntity: EntityWithDetails | null = entDetails
        ? entDetails
        : fallback
          ? { ...fallback, task_details: null }
          : null;

      // Never clobber unsaved typing on the currently open note during background refreshes.
      if (isSameEntity && isDirtyRef.current) {
        return;
      }

      loadedEntityIdRef.current = selectedEntityId;
      setDoc(docRec);
      setDraftMarkdown(docRec.markdown);
      setActiveEntity(resolvedEntity);
      if (resolvedEntity) {
        setTitleDraft(resolvedEntity.title);
        const f = resolveEntityFolder(resolvedEntity);
        setFolderDraft(f);
        setActiveFolder(f);
      }
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, [selectedEntityId, setActiveFolder]);

  useEffect(() => {
    void loadEntityKnowledge();
  }, [loadEntityKnowledge, dataVersion]);

  const handleSaveDoc = useCallback(async () => {
    const curEntityId = loadedEntityIdRef.current ?? selectedEntityId;
    const curDoc = docRef.current;
    const curEntity = activeEntityRef.current;
    if (!curEntityId || !curDoc || saveInFlightRef.current) return;

    const nextTitle = titleDraftRef.current.trim();
    const nextMarkdown = draftMarkdownRef.current;
    const titleChanged =
      curEntity !== null && nextTitle.length > 0 && nextTitle !== curEntity.title;
    const mdChanged = nextMarkdown !== curDoc.markdown;
    if (!titleChanged && !mdChanged) return;

    saveInFlightRef.current = true;
    setBusy(true);
    setErrorMsg(null);
    try {
      let latestEntity = curEntity;
      if (titleChanged && curEntity) {
        latestEntity = await entityUpdate(
          curEntity.id,
          { title: nextTitle },
          curEntity.revision,
        );
        setActiveEntity(latestEntity);
        activeEntityRef.current = latestEntity;
      }
      if (mdChanged) {
        const saved = await documentSave(curEntityId, nextMarkdown, curDoc.revision);
        setDoc(saved);
        docRef.current = saved;
      }
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      saveInFlightRef.current = false;
      setBusy(false);
    }
  }, [selectedEntityId, bumpDataVersion]);

  // Debounced auto-save after 1000ms idle typing
  useEffect(() => {
    if (!isDirty || !selectedEntityId || !doc) return;
    const timer = window.setTimeout(() => {
      void handleSaveDoc();
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [isDirty, selectedEntityId, doc, draftMarkdown, titleDraft, handleSaveDoc]);

  const handleNewNoteInFolder = async (folder?: string) => {
    const targetFolder = folder ?? activeFolder;
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await entityCreate({
        type: targetFolder === "Notes" ? "note" : "knowledge",
        title: "Untitled Note",
        status: "active",
        properties_json: targetFolder ? { folder: targetFolder } : undefined,
      });
      if (targetFolder) {
        setExpandedFolders((prev) => new Set(prev).add(targetFolder));
      }
      setSelectedEntityId(created.id);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeFolderPath(newFolderName);
    if (!clean) return;
    const next = Array.from(new Set([...extraFolders, clean])).sort();
    setExtraFolders(next);
    writeExtraFolders(next);
    setExpandedFolders((prev) => new Set(prev).add(clean));
    setActiveFolder(clean);
    setNewFolderName("");
    setNewFolderOpen(false);
  };

  const handleSaveFolderMove = async (targetFolder: string) => {
    if (!activeEntity) return;
    const clean = normalizeFolderPath(targetFolder);
    if (!clean) return;
    setBusy(true);
    try {
      const updated = await entityUpdate(
        activeEntity.id,
        {
          properties_json: {
            ...(activeEntity.properties_json ?? {}),
            folder: clean,
          },
        },
        activeEntity.revision,
      );
      setActiveEntity(updated);
      setFolderDraft(clean);
      setExpandedFolders((prev) => new Set(prev).add(clean));
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const activeTags = useMemo<string[]>(() => {
    const raw = activeEntity?.properties_json?.tags;
    return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string") : [];
  }, [activeEntity]);

  const handleUpdateTags = async (nextTags: string[]) => {
    if (!activeEntity) return;
    setBusy(true);
    try {
      const updated = await entityUpdate(
        activeEntity.id,
        {
          properties_json: {
            ...(activeEntity.properties_json ?? {}),
            tags: nextTags,
          },
        },
        activeEntity.revision,
      );
      setActiveEntity(updated);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newTagText.trim().replace(/^#/, "");
    if (!clean || activeTags.includes(clean)) return;
    setNewTagText("");
    void handleUpdateTags([...activeTags, clean]);
  };

  const handleWikilinkClick = (targetTitle: string) => {
    const lower = targetTitle.trim().toLowerCase();
    const hit = allLoadedEntities.find((e) => e.title.toLowerCase() === lower);
    if (hit) {
      setSelectedEntityId(hit.id);
    } else {
      setQuery(targetTitle);
      setExplorerOpen(true);
    }
  };

  const toggleSelectItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const selectedEntitiesBatch = useMemo(
    () => allLoadedEntities.filter((e) => selectedIds.has(e.id)),
    [allLoadedEntities, selectedIds],
  );

  const handleBatchMoveFolder = async () => {
    const clean = normalizeFolderPath(moveTargetFolder);
    if (!clean || selectedEntitiesBatch.length === 0) return;
    setBusy(true);
    try {
      for (const ent of selectedEntitiesBatch) {
        await entityUpdate(
          ent.id,
          { properties_json: { ...(ent.properties_json ?? {}), folder: clean } },
          ent.revision,
        );
      }
      setExpandedFolders((prev) => new Set(prev).add(clean));
      setSelectedIds(new Set());
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleBatchLifecycle = async (
    action: "deactivate" | "archive" | "trash" | "delete",
  ) => {
    if (selectedEntitiesBatch.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      for (const ent of selectedEntitiesBatch) {
        if (action === "deactivate") {
          await entityDeactivate(ent.id, ent.revision);
        } else if (action === "archive") {
          await entityArchive(ent.id, ent.revision);
        } else if (action === "trash") {
          await entityTrash(ent.id, ent.revision);
        } else {
          await entityDeletePermanently(ent.id, ent.revision);
        }
      }
      if (selectedEntityId && selectedIds.has(selectedEntityId) && action !== "deactivate") {
        setSelectedEntityId(null);
      }
      setSelectedIds(new Set());
      setConfirmBatchDelete(false);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAttachFile = async () => {
    if (!selectedEntityId) return;
    if (!isTauriRuntime()) {
      setErrorMsg("Attachment file picker requires the Tauri desktop runtime.");
      return;
    }
    try {
      const selected = await openDialog({
        multiple: false,
        title: "Attach File to Entity",
      });
      if (typeof selected === "string" && selected.length > 0) {
        await attachmentAdd(selectedEntityId, selected);
        bumpDataVersion();
      }
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const handlePreviewImport = async () => {
    if (!importDir.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    setImportReport(null);
    try {
      const res = await obsidianImportPreview(importDir.trim());
      setPreview(res);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCommitImport = async () => {
    if (!importDir.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const rep = await obsidianImportCommit(importDir.trim());
      setImportReport(rep);
      setPreview(null);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleFolderExpanded = (path: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const renderFolderNode = (node: KnowledgeFolderNode, depth: number) => {
    const isExpanded = expandedFolders.has(node.path);
    const isCurrentFolder = activeFolder === node.path;

    return (
      <div key={node.path}>
        <div
          className={`folder-node-row ${isCurrentFolder ? "is-active" : ""}`}
          style={{ paddingLeft: `${6 + depth * 12}px` }}
          onContextMenu={(e) =>
            openContextMenu(
              e,
              [
                {
                  id: "kf-new-note",
                  label: "+ New Note in Folder",
                  onSelect: () => handleNewNoteInFolder(node.path),
                },
                {
                  id: "kf-toggle",
                  label: isExpanded ? "Collapse Folder" : "Expand Folder",
                  onSelect: () => toggleFolderExpanded(node.path),
                },
                {
                  id: "kf-select",
                  label: "Select Folder",
                  onSelect: () => setActiveFolder(node.path),
                },
              ],
              node.path,
            )
          }
        >
          <button
            type="button"
            className="folder-toggle-btn"
            aria-expanded={isExpanded}
            onClick={() => {
              setActiveFolder(node.path);
              toggleFolderExpanded(node.path);
            }}
          >
            {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {isExpanded ? <FolderOpen size={13} /> : <Folder size={13} />}
            <span className="folder-name">{node.name}</span>
            <span className="folder-count">{node.totalCount}</span>
          </button>
          <button
            type="button"
            className="folder-add-btn"
            aria-label={`New note in ${node.path}`}
            title={`Create note in ${node.path}`}
            onClick={(e) => {
              e.stopPropagation();
              void handleNewNoteInFolder(node.path);
            }}
          >
            <Plus size={12} />
          </button>
        </div>

        {isExpanded && (
          <div>
            {node.children.map((child) => renderFolderNode(child, depth + 1))}
            {node.items.map((item) => {
              const isActive = selectedEntityId === item.id;
              const isChecked = selectedIds.has(item.id);
              return (
                <div
                  key={item.id}
                  className={`file-node-row ${isActive ? "is-active" : ""}`}
                  style={{ paddingLeft: `${18 + depth * 12}px` }}
                  onContextMenu={(e) => {
                    const isDeact = isEntityDeactivated(item);
                    openContextMenu(
                      e,
                      [
                        {
                          id: "kn-edit",
                          label: "Open & Edit",
                          onSelect: () => setSelectedEntityId(item.id),
                        },
                        {
                          id: "kn-inspect",
                          label: "Open in Inspector",
                          onSelect: () => {
                            setSelectedEntityId(item.id);
                            setRightOpen(true);
                          },
                        },
                        {
                          id: "kn-graph",
                          label: "Open in Focus Graph",
                          onSelect: () =>
                            pushFocusGraph(item.id, item.title, { x: 0, y: 0, zoom: 1 }),
                        },
                        {
                          id: "kn-copy-wiki",
                          label: "Copy [[Wikilink]]",
                          onSelect: async () => {
                            try {
                              await navigator.clipboard?.writeText(`[[${item.title}]]`);
                              setToastMessage(`Copied [[${item.title}]]`);
                            } catch {
                              setToastMessage(`[[${item.title}]]`);
                            }
                          },
                        },
                        {
                          id: "kn-duplicate",
                          label: "Duplicate Note",
                          onSelect: async () => {
                            const rec = await documentGet(item.id);
                            const copy = await entityCreate({
                              type: item.type,
                              title: `${item.title} (copy)`,
                              description: item.description || undefined,
                              status: item.status,
                              properties_json: item.properties_json,
                              markdown: rec.markdown,
                            });
                            setSelectedEntityId(copy.id);
                            bumpDataVersion();
                          },
                        },
                        { id: "kn-sep", separator: true },
                        {
                          id: "kn-deact",
                          label: isDeact ? "Activate" : "Deactivate",
                          onSelect: async () => {
                            if (isDeact) {
                              await entityActivate(item.id, item.revision);
                            } else {
                              await entityDeactivate(item.id, item.revision);
                            }
                            bumpDataVersion();
                          },
                        },
                        {
                          id: "kn-archive",
                          label: "Archive",
                          onSelect: async () => {
                            await entityArchive(item.id, item.revision);
                            if (selectedEntityId === item.id) setSelectedEntityId(null);
                            bumpDataVersion();
                          },
                        },
                        {
                          id: "kn-trash",
                          label: "Move to Trash",
                          danger: true,
                          onSelect: async () => {
                            await entityTrash(item.id, item.revision);
                            if (selectedEntityId === item.id) setSelectedEntityId(null);
                            bumpDataVersion();
                          },
                        },
                        {
                          id: "kn-delete",
                          label: "Delete Permanently",
                          danger: true,
                          confirmLabel: "Confirm Permanent Delete?",
                          onSelect: async () => {
                            await entityDeletePermanently(item.id, item.revision);
                            if (selectedEntityId === item.id) setSelectedEntityId(null);
                            bumpDataVersion();
                          },
                        },
                      ],
                      item.title,
                    );
                  }}
                >
                  {selectMode && (
                    <input
                      type="checkbox"
                      aria-label={`Select ${item.title}`}
                      checked={isChecked}
                      onChange={() => toggleSelectItem(item.id)}
                    />
                  )}
                  <span
                    className="file-node-dot"
                    style={{ backgroundColor: `var(--entity-${item.type})` }}
                    aria-hidden="true"
                  />
                  <button
                    type="button"
                    className="file-node-btn"
                    onClick={(e) => {
                      if (e.ctrlKey || e.metaKey || selectMode) {
                        toggleSelectItem(item.id);
                      } else {
                        setSelectedEntityId(item.id);
                      }
                    }}
                    title={item.title}
                  >
                    <FileText size={12} aria-hidden="true" />
                    <span className="file-node-title">{item.title}</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const wordCount = useMemo(() => {
    const trimmed = draftMarkdown.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [draftMarkdown]);

  return (
    <div className="obsidian-knowledge" aria-label="Obsidian Knowledge workspace">
      {explorerOpen && (
        <aside className="knowledge-explorer" aria-label="Knowledge file explorer">
          <div className="explorer-top-bar">
            <span className="explorer-title">Explorer ({searchResult.total})</span>
            <div className="explorer-actions">
              <button
                type="button"
                className="graph-btn graph-btn-accent"
                onClick={() => void handleNewNoteInFolder()}
                disabled={busy}
              >
                + New Note
              </button>
              <button
                type="button"
                className="graph-btn"
                onClick={() => setNewFolderOpen((o) => !o)}
                title="Create new folder"
                aria-label="New folder"
              >
                <FolderPlus size={13} />
              </button>
              <button
                type="button"
                className="graph-btn"
                aria-pressed={selectMode}
                onClick={() => {
                  setSelectMode((m) => !m);
                  setSelectedIds(new Set());
                }}
                title="Toggle multi-select mode"
                aria-label="Multi-select notes"
              >
                <CheckSquare size={13} />
              </button>
              <button
                type="button"
                className="graph-btn"
                onClick={() => setExplorerOpen(false)}
                aria-label="Collapse explorer"
                title="Hide file explorer"
              >
                <PanelLeftClose size={13} />
              </button>
            </div>
          </div>

          <div className="explorer-search-row">
            <input
              className="graph-input"
              style={{ flex: 1 }}
              placeholder="Search notes, folders, content..."
              value={query}
              onChange={(e) => {
                setOffset(0);
                setQuery(e.target.value);
              }}
              aria-label="Search knowledge vault"
            />
            <select
              className="graph-select"
              value={typeFilter}
              onChange={(e) => {
                setOffset(0);
                setTypeFilter(e.target.value as "all" | EntityType);
              }}
              aria-label="Filter knowledge type"
            >
              <option value="all">All</option>
              <option value="knowledge">knowledge</option>
              <option value="note">note</option>
              <option value="resource">resource</option>
              <option value="decision">decision</option>
            </select>
          </div>

          <div className="explorer-actions">
            <button
              type="button"
              className="graph-btn desktop-only"
              onClick={() => {
                setPreview(null);
                setImportReport(null);
                setImportOpen(true);
              }}
            >
              Import Obsidian Vault
            </button>
            <button
              type="button"
              className="graph-btn"
              onClick={() => setExpandedFolders(new Set(allFolderPaths))}
            >
              Expand All
            </button>
            <button
              type="button"
              className="graph-btn"
              onClick={() => setExpandedFolders(new Set())}
            >
              Collapse All
            </button>
          </div>

          {newFolderOpen && (
            <form className="explorer-new-folder" onSubmit={handleCreateFolder}>
              <input
                className="graph-input"
                style={{ flex: 1 }}
                placeholder="Folder path (e.g. Czech/Grammar)"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                aria-label="New folder path"
                autoFocus
              />
              <button type="submit" className="graph-btn graph-btn-accent">
                Create
              </button>
            </form>
          )}

          {selectedIds.size > 0 && (
            <div className="explorer-batch-bar" aria-label="Batch note actions">
              <div className="explorer-top-bar">
                <strong>{selectedIds.size} selected</strong>
                <button
                  type="button"
                  className="graph-filter-mini-btn"
                  onClick={() => {
                    setSelectedIds(new Set());
                    setConfirmBatchDelete(false);
                  }}
                >
                  Clear
                </button>
              </div>
              <div className="explorer-search-row">
                <select
                  className="graph-select"
                  style={{ flex: 1 }}
                  aria-label="Batch target folder"
                  value={moveTargetFolder}
                  onChange={(e) => setMoveTargetFolder(e.target.value)}
                >
                  {allFolderPaths.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="graph-filter-mini-btn"
                  disabled={busy}
                  onClick={handleBatchMoveFolder}
                >
                  Move
                </button>
              </div>
              <div className="explorer-actions">
                <button
                  type="button"
                  className="graph-filter-mini-btn"
                  disabled={busy}
                  onClick={() => void handleBatchLifecycle("deactivate")}
                >
                  Deactivate
                </button>
                <button
                  type="button"
                  className="graph-filter-mini-btn"
                  disabled={busy}
                  onClick={() => void handleBatchLifecycle("archive")}
                >
                  Archive
                </button>
                <button
                  type="button"
                  className="graph-filter-mini-btn"
                  disabled={busy}
                  onClick={() => void handleBatchLifecycle("trash")}
                >
                  Trash
                </button>
                {!confirmBatchDelete ? (
                  <button
                    type="button"
                    className="graph-filter-mini-btn btn-danger-outline"
                    disabled={busy}
                    onClick={() => setConfirmBatchDelete(true)}
                  >
                    Delete
                  </button>
                ) : (
                  <button
                    type="button"
                    className="graph-filter-mini-btn btn-danger-solid"
                    disabled={busy}
                    onClick={() => void handleBatchLifecycle("delete")}
                  >
                    Confirm Delete ({selectedIds.size})
                  </button>
                )}
              </div>
            </div>
          )}

          {errorMsg && (
            <p className="error-text" role="alert">
              {errorMsg}
            </p>
          )}

          <div className="explorer-tree-scroll" role="tree" aria-label="Knowledge folder tree">
            {query.trim() ? (
              searchResult.items.length === 0 ? (
                <span className="workspace-meta">No notes match &ldquo;{query}&rdquo;.</span>
              ) : (
                <ul className="entity-list">
                  {searchResult.items.map((hit) => (
                    <li
                      key={hit.entity.id}
                      className={`entity-row ${selectedEntityId === hit.entity.id ? "is-selected" : ""}`}
                      style={{ borderLeftColor: `var(--entity-${hit.entity.type})` }}
                    >
                      <div className="entity-row-main">
                        <button
                          type="button"
                          className="entity-title-btn"
                          onClick={() => setSelectedEntityId(hit.entity.id)}
                        >
                          {hit.entity.title}
                        </button>
                        <div className="entity-meta-row">
                          <EntityTypeBadge type={hit.entity.type} compact />
                          <span className="workspace-meta">
                            {resolveEntityFolder(hit.entity)}
                          </span>
                        </div>
                        {hit.snippet && (
                          <div className="entity-reasons">{hit.snippet}</div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              folderTree.map((node) => renderFolderNode(node, 0))
            )}
          </div>

          {(offset > 0 || searchResult.next_offset !== null) && (
            <div className="view-toolbar">
              <button
                type="button"
                className="graph-btn"
                disabled={offset === 0}
                onClick={() => setOffset((o) => Math.max(0, o - 40))}
              >
                Prev
              </button>
              <button
                type="button"
                className="graph-btn"
                disabled={searchResult.next_offset === null}
                onClick={() => {
                  if (searchResult.next_offset !== null) {
                    setOffset(searchResult.next_offset);
                  }
                }}
              >
                Next
              </button>
            </div>
          )}
        </aside>
      )}

      <div className="knowledge-doc-workspace">
        {!selectedEntityId || !doc ? (
          <div className="empty-state" style={{ margin: "auto" }}>
            {!explorerOpen && (
              <button
                type="button"
                className="graph-btn"
                style={{ marginBottom: 8 }}
                onClick={() => setExplorerOpen(true)}
              >
                <PanelLeftOpen size={13} /> Show Explorer
              </button>
            )}
            <h2>Select or create a note</h2>
            <p>
              Browse folders like Obsidian, search across titles and Markdown via SQLite
              FTS5, link notes with <code>[[wikilinks]]</code>, and manage properties &amp;
              attachments locally.
            </p>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void handleNewNoteInFolder()}
            >
              + Create Knowledge Note
            </button>
          </div>
        ) : (
          <>
            <div className="doc-header-bar">
              <div className="doc-breadcrumb">
                {!explorerOpen && (
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => setExplorerOpen(true)}
                    aria-label="Expand explorer"
                    title="Show file explorer"
                  >
                    <PanelLeftOpen size={14} />
                  </button>
                )}
                <span>{activeEntity ? resolveEntityFolder(activeEntity) : "Knowledge"}</span>
                <span>/</span>
                <strong>{activeEntity?.title ?? "Note"}</strong>
                {isDirty && <span className="status-badge state-waiting">Unsaved</span>}
              </div>

              <div className="graph-toolbar-group">
                <div className="filter-tabs" role="tablist" aria-label="Editor view mode">
                  {(["edit", "split", "preview"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`filter-tab ${editorMode === m ? "is-active" : ""}`}
                      onClick={() => setEditorMode(m)}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="graph-btn"
                  aria-pressed={showProperties}
                  onClick={() => setShowProperties((s) => !s)}
                >
                  Properties
                </button>
                <button
                  type="button"
                  className="graph-btn"
                  aria-pressed={showBacklinks}
                  onClick={() => setShowBacklinks((s) => !s)}
                >
                  Links ({backlinks.length + attachments.length})
                </button>
                <button
                  type="button"
                  className="graph-btn"
                  onClick={handleAttachFile}
                >
                  + Attach File
                </button>
                <button
                  type="button"
                  className="graph-btn graph-btn-accent"
                  onClick={() => void handleSaveDoc()}
                  disabled={busy}
                >
                  Save Document
                </button>
              </div>
            </div>

            <input
              type="text"
              className="doc-title-input"
              aria-label="Note title"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                if (
                  activeEntity &&
                  titleDraft.trim() &&
                  titleDraft.trim() !== activeEntity.title
                ) {
                  void handleSaveDoc();
                }
              }}
            />

            {showProperties && activeEntity && (
              <div className="doc-properties-panel" aria-label="Note properties">
                <div className="doc-properties-grid">
                  <div className="explorer-search-row">
                    <span className="workspace-meta">Folder:</span>
                    <input
                      className="graph-input"
                      style={{ flex: 1 }}
                      aria-label="Note folder"
                      value={folderDraft}
                      onChange={(e) => setFolderDraft(e.target.value)}
                    />
                    <button
                      type="button"
                      className="graph-filter-mini-btn"
                      onClick={() => void handleSaveFolderMove(folderDraft)}
                      disabled={busy}
                    >
                      Move
                    </button>
                  </div>

                  <div className="explorer-search-row">
                    <EntityTypeBadge type={activeEntity.type} />
                    <span className="status-badge">{activeEntity.status}</span>
                  </div>
                </div>

                <div className="doc-tags-row">
                  <span className="workspace-meta">Tags:</span>
                  {activeTags.map((tag) => (
                    <span key={tag} className="doc-tag-pill">
                      #{tag}
                      <button
                        type="button"
                        aria-label={`Remove tag ${tag}`}
                        onClick={() =>
                          void handleUpdateTags(activeTags.filter((t) => t !== tag))
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <form className="explorer-search-row" onSubmit={handleAddTag}>
                    <input
                      className="graph-input"
                      style={{ width: 110, height: 22 }}
                      placeholder="+ tag..."
                      aria-label="Add tag"
                      value={newTagText}
                      onChange={(e) => setNewTagText(e.target.value)}
                    />
                  </form>
                </div>

                <EntityLifecycleActions
                  entity={activeEntity}
                  compact
                  onError={setErrorMsg}
                  onChanged={(action) => {
                    if (action !== "deactivate" && action !== "activate") {
                      setSelectedEntityId(null);
                    }
                    bumpDataVersion();
                  }}
                />
              </div>
            )}

            {editorMode !== "preview" && (
              <div className="md-format-toolbar" aria-label="Markdown formatting toolbar">
                <button
                  type="button"
                  className="md-format-btn"
                  onClick={() => editorActionRef.current?.insertSyntax("# ", "", "Heading")}
                >
                  H1
                </button>
                <button
                  type="button"
                  className="md-format-btn"
                  onClick={() => editorActionRef.current?.insertSyntax("## ", "", "Subheading")}
                >
                  H2
                </button>
                <button
                  type="button"
                  className="md-format-btn"
                  onClick={() => editorActionRef.current?.insertSyntax("**", "**", "bold")}
                >
                  Bold
                </button>
                <button
                  type="button"
                  className="md-format-btn"
                  onClick={() => editorActionRef.current?.insertSyntax("*", "*", "italic")}
                >
                  Italic
                </button>
                <button
                  type="button"
                  className="md-format-btn"
                  onClick={() => editorActionRef.current?.insertSyntax("`", "`", "code")}
                >
                  Code
                </button>
                <button
                  type="button"
                  className="md-format-btn"
                  onClick={() => editorActionRef.current?.insertSyntax("- [ ] ", "", "Task")}
                >
                  Checklist
                </button>
                <button
                  type="button"
                  className="md-format-btn"
                  onClick={() => editorActionRef.current?.insertSyntax("> ", "", "Quote")}
                >
                  Quote
                </button>
                <button
                  type="button"
                  className="md-format-btn"
                  onClick={() => editorActionRef.current?.insertSyntax("[[", "]]", "Note Title")}
                >
                  [[Wikilink]]
                </button>
              </div>
            )}

            <div className="knowledge-editor-scroll">
              <MarkdownEditor
                value={draftMarkdown}
                onChange={setDraftMarkdown}
                mode={editorMode}
                onWikilinkClick={handleWikilinkClick}
                onSaveShortcut={() => void handleSaveDoc()}
                onBlur={() => void handleSaveDoc()}
                editorActionRef={editorActionRef}
              />
            </div>

            {showBacklinks && (
              <div className="doc-backlinks-drawer">
                <div className="knowledge-meta-grid">
                  <section className="view-section" aria-label="Backlinks">
                    <h3 className="view-section-title">Backlinks ({backlinks.length})</h3>
                    {backlinks.length === 0 ? (
                      <span className="workspace-meta">No incoming relations or wikilinks.</span>
                    ) : (
                      <ul className="inspector-list">
                        {backlinks.map((bl, idx) => (
                          <li key={`${bl.entity.id}-${idx}`} className="inspector-list-item">
                            <button
                              type="button"
                              className="entity-title-btn"
                              onClick={() => setSelectedEntityId(bl.entity.id)}
                            >
                              [{bl.entity.type}] {bl.entity.title}
                            </button>
                            <span className="workspace-meta">{bl.via}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="view-section" aria-label="Attachments">
                    <h3 className="view-section-title">Attachments ({attachments.length})</h3>
                    {attachments.length === 0 ? (
                      <span className="workspace-meta">No local attachments.</span>
                    ) : (
                      <ul className="inspector-list">
                        {attachments.map((att) => (
                          <li key={att.id} className="inspector-list-item">
                            <span>{att.original_name}</span>
                            <span className="workspace-meta">
                              {att.size} B · {att.sha256.slice(0, 8)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
              </div>
            )}

            <div className="doc-footer-bar">
              <span>
                {wordCount} words · {draftMarkdown.length} chars
              </span>
              <span>doc rev {doc.revision} · Ctrl+S to save</span>
            </div>
          </>
        )}
      </div>

      {importOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => setImportOpen(false)}
        >
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="Import Obsidian vault"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 className="modal-title">Import Obsidian Vault (Read-Only Source)</h2>
              <button
                type="button"
                className="icon-button"
                onClick={() => setImportOpen(false)}
              >
                Esc
              </button>
            </div>
            <div className="modal-body">
              <label className="field-label" htmlFor="obs-dir-input">
                Source Obsidian folder
              </label>
              <div className="field-row">
                <input
                  id="obs-dir-input"
                  className="text-input"
                  placeholder="D:\Notes\ObsidianVault"
                  value={importDir}
                  onChange={(e) => setImportDir(e.target.value)}
                />
                {isTauriRuntime() && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={async () => {
                      const picked = await openDialog({ directory: true, multiple: false });
                      if (typeof picked === "string") setImportDir(picked);
                    }}
                  >
                    Browse...
                  </button>
                )}
              </div>

              {preview && (
                <div className="empty-state" style={{ padding: "8px 12px" }}>
                  <p>
                    Found {preview.items.length} markdown file(s), {preview.attachment_count}{" "}
                    attachment reference(s), {preview.conflict_count} conflict(s),{" "}
                    {preview.unresolved_links.length} unresolved link(s).
                  </p>
                  <ul className="inspector-list" style={{ maxHeight: "140px", overflowY: "auto" }}>
                    {preview.items.map((item) => (
                      <li key={item.relative_path} className="inspector-list-item">
                        <span>{item.relative_path}</span>
                        <span className="status-badge">{item.action}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {importReport && (
                <div className="empty-state" style={{ padding: "8px 12px" }}>
                  <p>
                    Imported: {importReport.created} created, {importReport.unchanged} unchanged,{" "}
                    {importReport.conflicts} conflicts, {importReport.attachments_imported}{" "}
                    attachments, {importReport.relations_created} links.
                  </p>
                </div>
              )}

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handlePreviewImport}
                  disabled={busy}
                >
                  Preview
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleCommitImport}
                  disabled={busy || !importDir.trim()}
                >
                  Commit Import
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
