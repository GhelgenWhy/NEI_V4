import { useCallback, useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  attachmentAdd,
  attachmentList,
  backlinksList,
  documentGet,
  documentSave,
  entityCreate,
  formatApiError,
  isTauriRuntime,
  obsidianImportCommit,
  obsidianImportPreview,
  searchVault,
  type AttachmentRecord,
  type BacklinkItem,
  type DocumentRecord,
  type EntityType,
  type ImportPreview,
  type ImportReport,
  type SearchResult,
} from "../../api/tauri";
import { useUiStore } from "../../state/uiStore";
import { EntityTypeBadge } from "../EntityTypeBadge";
import { MarkdownEditor } from "../MarkdownEditor";

export function KnowledgeView() {
  const dataVersion = useUiStore((s) => s.dataVersion);
  const selectedEntityId = useUiStore((s) => s.selectedEntityId);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | EntityType>("all");
  const [offset, setOffset] = useState(0);
  const [searchResult, setSearchResult] = useState<SearchResult>({
    items: [],
    total: 0,
    next_offset: null,
  });

  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [draftMarkdown, setDraftMarkdown] = useState("");
  const [editorMode, setEditorMode] = useState<"edit" | "split" | "preview">("split");
  const [backlinks, setBacklinks] = useState<BacklinkItem[]>([]);
  const [attachments, setAttachments] = useState<AttachmentRecord[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
          ? (["note", "knowledge", "resource"] as EntityType[])
          : [typeFilter];
      const res = await searchVault({
        query,
        entity_types: types,
        limit: 25,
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

  const loadEntityKnowledge = useCallback(async () => {
    if (!selectedEntityId) {
      setDoc(null);
      setDraftMarkdown("");
      setBacklinks([]);
      setAttachments([]);
      return;
    }
    try {
      const [docRec, bl, att] = await Promise.all([
        documentGet(selectedEntityId),
        backlinksList(selectedEntityId),
        attachmentList(selectedEntityId),
      ]);
      setDoc(docRec);
      setDraftMarkdown(docRec.markdown);
      setBacklinks(bl);
      setAttachments(att);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, [selectedEntityId]);

  useEffect(() => {
    void loadEntityKnowledge();
  }, [loadEntityKnowledge, dataVersion]);

  const handleSaveDoc = async () => {
    if (!selectedEntityId || !doc) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const saved = await documentSave(selectedEntityId, draftMarkdown, doc.revision);
      setDoc(saved);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleNewNote = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await entityCreate({
        type: "knowledge",
        title: "Untitled Knowledge Note",
        status: "active",
      });
      setSelectedEntityId(created.id);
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

  return (
    <div className="knowledge-layout">
      <div className="knowledge-list-pane">
        <div className="view-toolbar">
          <input
            className="text-input"
            style={{ flex: 1 }}
            placeholder="Search knowledge, notes, markdown..."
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
            <option value="all">Notes &amp; Knowledge</option>
            <option value="knowledge">knowledge</option>
            <option value="note">note</option>
            <option value="resource">resource</option>
          </select>
        </div>

        <div className="view-toolbar">
          <button
            type="button"
            className="graph-btn graph-btn-accent"
            onClick={handleNewNote}
            disabled={busy}
          >
            + New Note
          </button>
          <button
            type="button"
            className="graph-btn"
            onClick={() => {
              setPreview(null);
              setImportReport(null);
              setImportOpen(true);
            }}
          >
            Import Obsidian Vault
          </button>
          <span className="workspace-meta">{searchResult.total} result(s)</span>
        </div>

        {errorMsg && (
          <p className="error-text" role="alert">
            {errorMsg}
          </p>
        )}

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
                </div>
                {hit.snippet && (
                  <div className="entity-reasons">{hit.snippet}</div>
                )}
              </div>
            </li>
          ))}
        </ul>

        {(offset > 0 || searchResult.next_offset !== null) && (
          <div className="view-toolbar">
            <button
              type="button"
              className="graph-btn"
              disabled={offset === 0}
              onClick={() => setOffset((o) => Math.max(0, o - 25))}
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
      </div>

      <div className="knowledge-editor-pane">
        {!selectedEntityId || !doc ? (
          <div className="empty-state">
            <h2>Select or create a note</h2>
            <p>
              Search across titles, descriptions, and Markdown documents via SQLite FTS5,
              attach local files, and inspect backlinks.
            </p>
          </div>
        ) : (
          <>
            <div className="view-toolbar">
              <div className="filter-tabs">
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
              <div className="graph-toolbar-group">
                <span className="workspace-meta">doc rev {doc.revision}</span>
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
                  onClick={handleSaveDoc}
                  disabled={busy}
                >
                  Save Document
                </button>
              </div>
            </div>

            <MarkdownEditor
              value={draftMarkdown}
              onChange={setDraftMarkdown}
              mode={editorMode}
            />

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
