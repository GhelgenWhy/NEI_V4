import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckSquare, PanelLeftClose, PanelLeftOpen, Plus, Trash2 } from "lucide-react";
import {
  documentGet,
  documentSave,
  entityCreate,
  entityDeletePermanently,
  entityList,
  entityTrash,
  entityUpdate,
  formatApiError,
  isEntityTrashed,
  type DocumentRecord,
  type Entity,
} from "../../api/tauri";
import { openContextMenu } from "../../state/contextMenuStore";
import { useUiStore } from "../../state/uiStore";
import {
  countMarkdownCheckboxes,
  LiveMarkdownEditor,
  type LiveMarkdownEditorHandle,
} from "../LiveMarkdownEditor";

function isQuickPadEntity(entity: Entity): boolean {
  return entity.properties_json?.quick_pad === true;
}

export function QuickPadView() {
  const dataVersion = useUiStore((s) => s.dataVersion);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);
  const setToastMessage = useUiStore((s) => s.setToastMessage);

  const [pads, setPads] = useState<Entity[]>([]);
  const [activePadId, setActivePadId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [markdownDraft, setMarkdownDraft] = useState("");
  const [docRecord, setDocRecord] = useState<DocumentRecord | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [confirmPermDelete, setConfirmPermDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const editorRef = useRef<LiveMarkdownEditorHandle | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const activePadRef = useRef<Entity | null>(null);
  const docRecordRef = useRef<DocumentRecord | null>(null);
  const titleDraftRef = useRef(titleDraft);
  const markdownDraftRef = useRef(markdownDraft);
  const saveTimerRef = useRef<number | null>(null);
  const loadedPadIdRef = useRef<string | null>(null);

  docRecordRef.current = docRecord;
  titleDraftRef.current = titleDraft;
  markdownDraftRef.current = markdownDraft;

  const activePad = useMemo(
    () => pads.find((p) => p.id === activePadId) ?? null,
    [pads, activePadId],
  );
  activePadRef.current = activePad;

  const loadPads = useCallback(async () => {
    setErrorMsg(null);
    try {
      const notes = await entityList({
        types: ["note"],
        include_archived: false,
        limit: 400,
      });
      const quickPads = notes
        .filter((e) => isQuickPadEntity(e) && !isEntityTrashed(e))
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      setPads(quickPads);
      setActivePadId((prev) => {
        if (prev && quickPads.some((p) => p.id === prev)) return prev;
        return quickPads[0]?.id ?? null;
      });
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, []);

  useEffect(() => {
    void loadPads();
  }, [loadPads, dataVersion]);

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pad = activePadRef.current;
    if (!pad) return;

    const cleanTitle = titleDraftRef.current.trim() || "Quick Note";
    const nextMd = markdownDraftRef.current;
    const stats = countMarkdownCheckboxes(nextMd);
    const prevStats = pad.properties_json?.checkbox_stats as
      | { done?: number; total?: number }
      | undefined;
    const statsChanged =
      prevStats?.done !== stats.done || prevStats?.total !== stats.total;
    const titleChanged = cleanTitle !== pad.title;
    const docChanged =
      docRecordRef.current !== null && nextMd !== docRecordRef.current.markdown;

    if (!titleChanged && !statsChanged && !docChanged) return;

    setSaveState("saving");
    try {
      let currentDocRev = docRecordRef.current?.revision ?? 1;
      if (docChanged) {
        const savedDoc = await documentSave(pad.id, nextMd, currentDocRev);
        docRecordRef.current = savedDoc;
        setDocRecord(savedDoc);
        currentDocRev = savedDoc.revision;
      }
      if (titleChanged || statsChanged) {
        const updated = await entityUpdate(
          pad.id,
          {
            title: titleChanged ? cleanTitle : undefined,
            properties_json: {
              ...(pad.properties_json ?? {}),
              quick_pad: true,
              folder: "Quick",
              checkbox_stats: stats,
            },
          },
          pad.revision,
        );
        setPads((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      }
      setSaveState("saved");
    } catch (err) {
      setErrorMsg(formatApiError(err));
      setSaveState("idle");
    }
  }, []);

  useEffect(() => {
    if (!activePadId) {
      loadedPadIdRef.current = null;
      setTitleDraft("");
      setMarkdownDraft("");
      setDocRecord(null);
      setSaveState("idle");
      return;
    }
    const target = pads.find((p) => p.id === activePadId);
    if (!target) return;

    const switched = loadedPadIdRef.current !== activePadId;
    if (!switched) return;

    let cancelled = false;
    loadedPadIdRef.current = activePadId;
    setConfirmPermDelete(false);
    setTitleDraft(target.title);
    setSaveState("idle");

    void documentGet(activePadId)
      .then((rec) => {
        if (cancelled) return;
        setDocRecord(rec);
        setMarkdownDraft(rec.markdown);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(formatApiError(err));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activePadId, pads]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const scheduleAutoSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    setSaveState("idle");
    saveTimerRef.current = window.setTimeout(() => {
      void flushSave();
    }, 450);
  }, [flushSave]);

  const handleSelectPad = async (nextId: string) => {
    if (nextId === activePadId) return;
    await flushSave();
    setActivePadId(nextId);
  };

  const handleCreatePad = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await flushSave();
      const created = await entityCreate({
        type: "note",
        title: `Quick ${pads.length + 1}`,
        status: "active",
        properties_json: {
          quick_pad: true,
          folder: "Quick",
          checkbox_stats: { done: 0, total: 1 },
        },
        markdown: "- [ ] ",
      });
      setPads((prev) => [created, ...prev]);
      loadedPadIdRef.current = created.id;
      setTitleDraft(created.title);
      setMarkdownDraft("- [ ] ");
      setDocRecord({ entity_id: created.id, markdown: "- [ ] ", revision: 1 });
      setActivePadId(created.id);
      bumpDataVersion();
      window.setTimeout(() => editorRef.current?.focusAtEnd(), 60);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTrashPad = async () => {
    const pad = activePadRef.current;
    if (!pad) return;
    setBusy(true);
    try {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      await entityTrash(pad.id, pad.revision);
      loadedPadIdRef.current = null;
      setConfirmPermDelete(false);
      setToastMessage(`Moved '${pad.title}' to Trash`);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePermPad = async () => {
    const pad = activePadRef.current;
    if (!pad) return;
    setBusy(true);
    try {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      await entityDeletePermanently(pad.id, pad.revision);
      loadedPadIdRef.current = null;
      setConfirmPermDelete(false);
      setToastMessage(`Deleted '${pad.title}'`);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDuplicatePad = async (pad: Entity) => {
    setBusy(true);
    try {
      await flushSave();
      const rec = await documentGet(pad.id);
      const created = await entityCreate({
        type: "note",
        title: `${pad.title} (copy)`,
        status: "active",
        properties_json: {
          ...(pad.properties_json ?? {}),
          quick_pad: true,
          folder: "Quick",
          checkbox_stats: countMarkdownCheckboxes(rec.markdown),
        },
        markdown: rec.markdown,
      });
      setPads((prev) => [created, ...prev]);
      loadedPadIdRef.current = created.id;
      setTitleDraft(created.title);
      setMarkdownDraft(rec.markdown);
      setDocRecord({ entity_id: created.id, markdown: rec.markdown, revision: 1 });
      setActivePadId(created.id);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTrashSpecificPad = async (pad: Entity) => {
    setBusy(true);
    try {
      await entityTrash(pad.id, pad.revision);
      if (activePadId === pad.id) {
        loadedPadIdRef.current = null;
        setConfirmPermDelete(false);
      }
      setToastMessage(`Moved '${pad.title}' to Trash`);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePermSpecificPad = async (pad: Entity) => {
    setBusy(true);
    try {
      await entityDeletePermanently(pad.id, pad.revision);
      if (activePadId === pad.id) {
        loadedPadIdRef.current = null;
        setConfirmPermDelete(false);
      }
      setToastMessage(`Deleted '${pad.title}'`);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const filteredPads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return pads;
    return pads.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q),
    );
  }, [pads, searchQuery]);

  const liveCounts = useMemo(() => countMarkdownCheckboxes(markdownDraft), [markdownDraft]);

  return (
    <div className="quickpad-shell" aria-label="Quick scratchpad workspace">
      {sidebarOpen && (
        <aside className="quickpad-sidebar" aria-label="Quick notes list">
          <div className="quickpad-sidebar-header">
            <span className="quickpad-sidebar-title">Quick Notes</span>
            <div className="quickpad-actions-row">
              <button
                type="button"
                className="btn-primary quickpad-new-btn"
                onClick={() => void handleCreatePad()}
                disabled={busy}
              >
                <Plus size={13} aria-hidden="true" />
                <span>New</span>
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Hide quick notes list"
                title="Collapse list"
              >
                <PanelLeftClose size={14} />
              </button>
            </div>
          </div>

          <input
            type="search"
            className="text-input quickpad-search"
            placeholder="Filter quick notes..."
            aria-label="Filter quick notes"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />

          <ul className="quickpad-list" role="listbox" aria-label="Saved quick notes">
            {filteredPads.length === 0 ? (
              <li className="workspace-meta" style={{ padding: "8px 6px" }}>
                No quick notes yet
              </li>
            ) : (
              filteredPads.map((pad) => {
                const stats = pad.properties_json?.checkbox_stats as
                  | { done?: number; total?: number }
                  | undefined;
                const done = stats?.done ?? 0;
                const total = stats?.total ?? 0;
                const isSelected = pad.id === activePadId;
                return (
                  <li key={pad.id}>
                    <button
                      type="button"
                      className={`quickpad-list-item${isSelected ? " is-active" : ""}`}
                      onClick={() => void handleSelectPad(pad.id)}
                      onContextMenu={(e) =>
                        openContextMenu(
                          e,
                          [
                            {
                              id: "qp-open-rename",
                              label: "Open & Rename",
                              onSelect: async () => {
                                await handleSelectPad(pad.id);
                                window.setTimeout(() => {
                                  titleInputRef.current?.focus();
                                  titleInputRef.current?.select();
                                }, 40);
                              },
                            },
                            {
                              id: "qp-duplicate",
                              label: "Duplicate",
                              onSelect: () => handleDuplicatePad(pad),
                            },
                            { id: "qp-sep", separator: true },
                            {
                              id: "qp-trash",
                              label: "Move to Trash",
                              danger: true,
                              onSelect: () => handleTrashSpecificPad(pad),
                            },
                            {
                              id: "qp-delete",
                              label: "Delete Permanently",
                              danger: true,
                              confirmLabel: "Confirm Permanent Delete?",
                              onSelect: () => handleDeletePermSpecificPad(pad),
                            },
                          ],
                          pad.title,
                        )
                      }
                      aria-selected={isSelected}
                    >
                      <span className="quickpad-item-title">{pad.title}</span>
                      {total > 0 && (
                        <span className="quickpad-item-count">
                          {done}/{total}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </aside>
      )}

      <div className="quickpad-main">
        {errorMsg && (
          <div className="graph-status-banner" role="alert">
            <span>{errorMsg}</span>
            <button type="button" className="graph-btn" onClick={() => setErrorMsg(null)}>
              Dismiss
            </button>
          </div>
        )}

        {!activePad ? (
          <section className="empty-state" aria-label="Empty quick notes">
            <div className="quickpad-actions-row">
              {!sidebarOpen && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setSidebarOpen(true)}
                >
                  Show list
                </button>
              )}
            </div>
            <h2>Quick Pad</h2>
            <p>
              Freeform Markdown scratchpads with instant live formatting and checkboxes. Quick
              notes are stored in your vault without cluttering the Global Graph.
            </p>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void handleCreatePad()}
              disabled={busy}
            >
              + New Quick Note
            </button>
          </section>
        ) : (
          <>
            <div className="quickpad-toolbar">
              <div className="quickpad-actions-row" style={{ flex: 1, minWidth: 0 }}>
                {!sidebarOpen && (
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => setSidebarOpen(true)}
                    aria-label="Show quick notes list"
                    title="Expand list"
                  >
                    <PanelLeftOpen size={14} />
                  </button>
                )}
                <input
                  ref={titleInputRef}
                  type="text"
                  className="quickpad-title-input"
                  aria-label="Quick note title"
                  value={titleDraft}
                  onChange={(e) => {
                    setTitleDraft(e.target.value);
                    scheduleAutoSave();
                  }}
                  onBlur={() => void flushSave()}
                  placeholder="Quick note title..."
                />
              </div>

              <div className="quickpad-actions-row">
                {liveCounts.total > 0 && (
                  <span className="quickpad-item-count" title="Completed checkboxes">
                    <CheckSquare size={12} aria-hidden="true" />
                    <span>
                      {liveCounts.done}/{liveCounts.total}
                    </span>
                  </span>
                )}
                <span className="workspace-meta">
                  {saveState === "saving"
                    ? "Saving..."
                    : saveState === "saved"
                      ? "Saved"
                      : ""}
                </span>
                <button
                  type="button"
                  className="graph-btn"
                  onClick={() => void handleTrashPad()}
                  disabled={busy}
                  title="Move quick note to Trash"
                >
                  <Trash2 size={12} aria-hidden="true" />
                  <span>Trash</span>
                </button>
                {confirmPermDelete ? (
                  <>
                    <button
                      type="button"
                      className="graph-btn btn-danger-solid"
                      onClick={() => void handleDeletePermPad()}
                      disabled={busy}
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      className="graph-btn"
                      onClick={() => setConfirmPermDelete(false)}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="graph-btn btn-danger-outline"
                    onClick={() => setConfirmPermDelete(true)}
                    disabled={busy}
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>

            <div className="quickpad-format-bar" aria-label="Markdown formatting helpers">
              <button
                type="button"
                className="graph-filter-mini-btn"
                onClick={() => editorRef.current?.toggleLineTask()}
                title="Toggle checkbox on line (Ctrl+Enter)"
              >
                + Task
              </button>
              <button
                type="button"
                className="graph-filter-mini-btn"
                onClick={() => editorRef.current?.insertSyntax("# ", "", "Heading")}
              >
                H1
              </button>
              <button
                type="button"
                className="graph-filter-mini-btn"
                onClick={() => editorRef.current?.insertSyntax("## ", "", "Section")}
              >
                H2
              </button>
              <button
                type="button"
                className="graph-filter-mini-btn"
                onClick={() => editorRef.current?.insertSyntax("**", "**", "bold")}
              >
                Bold
              </button>
              <button
                type="button"
                className="graph-filter-mini-btn"
                onClick={() => editorRef.current?.insertSyntax("*", "*", "italic")}
              >
                Italic
              </button>
              <button
                type="button"
                className="graph-filter-mini-btn"
                onClick={() => editorRef.current?.insertSyntax("`", "`", "code")}
              >
                Code
              </button>
              <button
                type="button"
                className="graph-filter-mini-btn"
                onClick={() => editorRef.current?.insertSyntax("\n---\n", "", "")}
              >
                Divider
              </button>
              <span className="workspace-meta" style={{ marginLeft: "auto" }}>
                Type Markdown: `- [ ]`, `#`, `**bold**` renders live
              </span>
            </div>

            <div
              className="quickpad-editor-wrap"
              onContextMenu={(e) =>
                openContextMenu(
                  e,
                  [
                    {
                      id: "qpe-task",
                      label: "Toggle Task Checkbox",
                      shortcut: "Ctrl+Enter",
                      onSelect: () => editorRef.current?.toggleLineTask(),
                    },
                    {
                      id: "qpe-h1",
                      label: "Insert Heading (#)",
                      onSelect: () => editorRef.current?.insertSyntax("# ", "", "Heading"),
                    },
                    {
                      id: "qpe-h2",
                      label: "Insert Subheading (##)",
                      onSelect: () => editorRef.current?.insertSyntax("## ", "", "Section"),
                    },
                    {
                      id: "qpe-bold",
                      label: "Wrap Bold",
                      onSelect: () => editorRef.current?.insertSyntax("**", "**", "bold"),
                    },
                    {
                      id: "qpe-italic",
                      label: "Wrap Italic",
                      onSelect: () => editorRef.current?.insertSyntax("*", "*", "italic"),
                    },
                    {
                      id: "qpe-code",
                      label: "Wrap Code",
                      onSelect: () => editorRef.current?.insertSyntax("`", "`", "code"),
                    },
                    {
                      id: "qpe-hr",
                      label: "Insert Divider (---)",
                      onSelect: () => editorRef.current?.insertSyntax("\n---\n", "", ""),
                    },
                    { id: "qpe-sep", separator: true },
                    {
                      id: "qpe-save",
                      label: "Save Now",
                      shortcut: "Ctrl+S",
                      onSelect: () => flushSave(),
                    },
                  ],
                  "Quick Editor",
                )
              }
            >
              <LiveMarkdownEditor
                docKey={activePad.id}
                value={markdownDraft}
                onChange={(next) => {
                  setMarkdownDraft(next);
                  scheduleAutoSave();
                }}
                onSaveShortcut={() => void flushSave()}
                onBlur={() => void flushSave()}
                editorActionRef={editorRef}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
