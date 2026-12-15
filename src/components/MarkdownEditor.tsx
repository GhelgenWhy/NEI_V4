import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, drawSelection, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { marked } from "marked";
import DOMPurify from "dompurify";

export interface MarkdownEditorHandle {
  insertSyntax: (prefix: string, suffix?: string, placeholder?: string) => void;
}

interface MarkdownEditorProps {
  value: string;
  onChange: (next: string) => void;
  mode: "edit" | "split" | "preview";
  onWikilinkClick?: (targetTitle: string) => void;
  onSaveShortcut?: () => void;
  onBlur?: () => void;
  editorActionRef?: MutableRefObject<MarkdownEditorHandle | null>;
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderWikilinksToButtons(rawMarkdown: string): string {
  return rawMarkdown.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_m, target: string, alias?: string) => {
    const cleanTarget = target.trim();
    const label = (alias ?? target).trim();
    return `<button type="button" class="md-wikilink" data-wikilink="${escapeHtmlAttr(cleanTarget)}">${escapeHtmlAttr(label)}</button>`;
  });
}

export function sanitizeMarkdownHtml(rawMarkdown: string): string {
  const withWikilinks = renderWikilinksToButtons(rawMarkdown);
  const html = marked.parse(withWikilinks, { async: false }) as string;
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed"],
    FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover"],
    ADD_ATTR: ["data-wikilink"],
  });
}

export function MarkdownEditor({
  value,
  onChange,
  mode,
  onWikilinkClick,
  onSaveShortcut,
  onBlur,
  editorActionRef,
}: MarkdownEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSaveRef = useRef(onSaveShortcut);
  onSaveRef.current = onSaveShortcut;
  const onBlurRef = useRef(onBlur);
  onBlurRef.current = onBlur;

  useEffect(() => {
    if (editorActionRef) {
      editorActionRef.current = {
        insertSyntax: (prefix: string, suffix = "", placeholder = "") => {
          const view = viewRef.current;
          if (!view) {
            const cur = valueRef.current;
            onChangeRef.current(`${cur}${cur.endsWith("\n") || !cur ? "" : "\n"}${prefix}${placeholder}${suffix}`);
            return;
          }
          const sel = view.state.selection.main;
          const selected = view.state.sliceDoc(sel.from, sel.to) || placeholder;
          const insert = `${prefix}${selected}${suffix}`;
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert },
            selection: {
              anchor: sel.from + prefix.length,
              head: sel.from + prefix.length + selected.length,
            },
          });
          view.focus();
        },
      };
    }
    return () => {
      if (editorActionRef) {
        editorActionRef.current = null;
      }
    };
  }, [editorActionRef]);

  useEffect(() => {
    if (mode === "preview" || !hostRef.current) {
      return;
    }

    const startState = EditorState.create({
      doc: value,
      extensions: [
        history(),
        drawSelection(),
        EditorView.theme({
          ".cm-content": { caretColor: "var(--text-primary)" },
          ".cm-cursor, .cm-dropCursor": { borderLeft: "2px solid var(--text-primary)" },
        }),
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              onSaveRef.current?.();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        markdown(),
        EditorView.lineWrapping,
        EditorView.domEventHandlers({
          blur: () => {
            onBlurRef.current?.();
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      state: startState,
      parent: hostRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount per mode switch; external document switches sync in effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  const sanitizedHtml = useMemo(() => sanitizeMarkdownHtml(value), [value]);

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    const btn = target.closest("[data-wikilink]") as HTMLElement | null;
    const linkTitle = btn?.getAttribute("data-wikilink");
    if (linkTitle && onWikilinkClick) {
      e.preventDefault();
      onWikilinkClick(linkTitle);
    }
  };

  return (
    <div className={`md-pane mode-${mode}`}>
      {mode !== "preview" && (
        <div
          ref={hostRef}
          className="md-codemirror-host"
          aria-label="Markdown editor"
          onClick={() => viewRef.current?.focus()}
        />
      )}
      {mode !== "edit" && (
        <div
          className="md-preview"
          aria-label="Markdown preview"
          onClick={handlePreviewClick}
          dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
        />
      )}
    </div>
  );
}
