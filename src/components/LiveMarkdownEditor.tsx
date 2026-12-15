import { useEffect, useRef, type MutableRefObject } from "react";
import { EditorState, type Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  drawSelection,
  keymap,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";

const cursorTheme = EditorView.theme({
  ".cm-content": {
    caretColor: "var(--text-primary)",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeft: "2px solid var(--text-primary)",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
    {
      backgroundColor: "color-mix(in srgb, var(--accent) 32%, transparent)",
    },
});

export interface LiveMarkdownEditorHandle {
  insertSyntax: (prefix: string, suffix?: string, placeholder?: string) => void;
  toggleLineTask: () => void;
  focus: () => void;
  focusAtEnd: () => void;
}

interface LiveMarkdownEditorProps {
  docKey: string;
  value: string;
  onChange: (next: string) => void;
  onSaveShortcut?: () => void;
  onBlur?: () => void;
  onWikilinkClick?: (targetTitle: string) => void;
  editorActionRef?: MutableRefObject<LiveMarkdownEditorHandle | null>;
  placeholder?: string;
}

export function countMarkdownCheckboxes(md: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  const lines = md.split(/\r?\n/);
  for (const line of lines) {
    const m = /^\s*[-*+]\s+\[([ xX])\]/.exec(line);
    if (m) {
      total += 1;
      if (m[1].toLowerCase() === "x") {
        done += 1;
      }
    }
  }
  return { done, total };
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly bracketCharFrom: number,
    readonly bracketCharTo: number,
  ) {
    super();
  }

  eq(other: CheckboxWidget): boolean {
    return (
      other.checked === this.checked &&
      other.bracketCharFrom === this.bracketCharFrom &&
      other.bracketCharTo === this.bracketCharTo
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "lmd-checkbox";
    input.checked = this.checked;
    input.setAttribute(
      "aria-label",
      this.checked ? "Mark task incomplete" : "Mark task complete",
    );
    input.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    input.addEventListener("click", (e) => {
      e.stopPropagation();
      const nextChar = this.checked ? " " : "x";
      view.dispatch({
        changes: {
          from: this.bracketCharFrom,
          to: this.bracketCharTo,
          insert: nextChar,
        },
      });
    });
    return input;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class HrWidget extends WidgetType {
  toDOM(): HTMLElement {
    const hr = document.createElement("div");
    hr.className = "lmd-hr";
    return hr;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "lmd-bullet";
    span.textContent = "•";
    span.setAttribute("aria-hidden", "true");
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

function selectionOverlapsRange(view: EditorView, from: number, to: number): boolean {
  for (const sel of view.state.selection.ranges) {
    if (sel.from <= to && sel.to >= from) {
      return true;
    }
  }
  return false;
}

function buildLiveDecorations(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const doc = view.state.doc;
  const processedLines = new Set<number>();

  for (const vis of view.visibleRanges) {
    let pos = vis.from;
    while (pos <= vis.to) {
      const line = doc.lineAt(pos);
      if (!processedLines.has(line.number)) {
        processedLines.add(line.number);
        const text = line.text;
        const lineActive = selectionOverlapsRange(view, line.from, line.to);
        let inlineStartOffset = 0;

        const hrMatch = /^\s*(?:---|\*\*\*|___)\s*$/.exec(text);
        const taskMatch = /^(\s*)([-*+]\s+\[)([ xX])(\])(?:\s*)(.*)$/.exec(text);
        const headingMatch = /^(#{1,6})(\s+)(.*)$/.exec(text);
        const quoteMatch = /^(>\s+)(.*)$/.exec(text);
        const bulletMatch = /^(\s*)([-*+])(\s+)(.*)$/.exec(text);

        if (hrMatch) {
          if (!lineActive && text.length > 0) {
            ranges.push(
              Decoration.replace({ widget: new HrWidget() }).range(line.from, line.to),
            );
          }
          inlineStartOffset = text.length;
        } else if (headingMatch) {
          const level = headingMatch[1].length;
          ranges.push(
            Decoration.line({ class: `lmd-heading lmd-h${level}` }).range(line.from),
          );
          const prefixEnd = line.from + headingMatch[1].length + headingMatch[2].length;
          if (!lineActive) {
            ranges.push(Decoration.replace({}).range(line.from, prefixEnd));
          } else {
            ranges.push(
              Decoration.mark({ class: "lmd-syntax" }).range(
                line.from,
                line.from + headingMatch[1].length,
              ),
            );
          }
          inlineStartOffset = headingMatch[1].length + headingMatch[2].length;
        } else if (taskMatch) {
          const indentLen = taskMatch[1].length;
          const prefixBeforeChar = indentLen + taskMatch[2].length;
          const bracketCharFrom = line.from + prefixBeforeChar;
          const bracketCharTo = bracketCharFrom + 1;
          const tokenFrom = line.from + indentLen;
          const tokenTo = line.from + prefixBeforeChar + 1 + taskMatch[4].length;
          const checked = taskMatch[3].toLowerCase() === "x";
          const restOffset = text.length - taskMatch[5].length;

          ranges.push(Decoration.line({ class: "lmd-task-line" }).range(line.from));
          ranges.push(
            Decoration.replace({
              widget: new CheckboxWidget(checked, bracketCharFrom, bracketCharTo),
            }).range(tokenFrom, tokenTo),
          );
          if (checked && restOffset < text.length) {
            ranges.push(
              Decoration.mark({ class: "lmd-task-done" }).range(
                line.from + restOffset,
                line.to,
              ),
            );
          }
          inlineStartOffset = restOffset;
        } else if (quoteMatch) {
          ranges.push(Decoration.line({ class: "lmd-blockquote" }).range(line.from));
          const prefixEnd = line.from + quoteMatch[1].length;
          if (!lineActive) {
            ranges.push(Decoration.replace({}).range(line.from, prefixEnd));
          } else {
            ranges.push(Decoration.mark({ class: "lmd-syntax" }).range(line.from, prefixEnd));
          }
          inlineStartOffset = quoteMatch[1].length;
        } else if (bulletMatch) {
          const markerStart = line.from + bulletMatch[1].length;
          const markerEnd = markerStart + bulletMatch[2].length;
          if (!selectionOverlapsRange(view, markerStart, markerEnd + 1)) {
            ranges.push(
              Decoration.replace({ widget: new BulletWidget() }).range(markerStart, markerEnd),
            );
          } else {
            ranges.push(
              Decoration.mark({ class: "lmd-syntax" }).range(markerStart, markerEnd),
            );
          }
          inlineStartOffset = bulletMatch[1].length + bulletMatch[2].length + bulletMatch[3].length;
        }

        if (inlineStartOffset < text.length) {
          const claimed: Array<[number, number]> = [];
          const isClaimed = (start: number, end: number) =>
            claimed.some(([s, e]) => start < e && end > s);

          const inlineSpecs: Array<{
            regex: RegExp;
            delimLen: number;
            className: string;
          }> = [
            { regex: /`([^`\n]+)`/g, delimLen: 1, className: "lmd-inline-code" },
            { regex: /\*\*([^*\n]+)\*\*/g, delimLen: 2, className: "lmd-bold" },
            { regex: /~~([^~\n]+)~~/g, delimLen: 2, className: "lmd-strike" },
            { regex: /\[\[([^\]\n]+)\]\]/g, delimLen: 2, className: "lmd-wikilink" },
            { regex: /(?<!\*)\*([^*\n]+)\*(?!\*)/g, delimLen: 1, className: "lmd-italic" },
          ];

          for (const spec of inlineSpecs) {
            spec.regex.lastIndex = inlineStartOffset;
            let m: RegExpExecArray | null;
            while ((m = spec.regex.exec(text)) !== null) {
              const absFrom = line.from + m.index;
              const absTo = absFrom + m[0].length;
              if (isClaimed(absFrom, absTo)) continue;
              claimed.push([absFrom, absTo]);
              const innerFrom = absFrom + spec.delimLen;
              const innerTo = absTo - spec.delimLen;
              if (innerFrom < innerTo) {
                ranges.push(
                  Decoration.mark({ class: spec.className }).range(innerFrom, innerTo),
                );
              }
              if (!selectionOverlapsRange(view, absFrom, absTo)) {
                ranges.push(Decoration.replace({}).range(absFrom, innerFrom));
                ranges.push(Decoration.replace({}).range(innerTo, absTo));
              } else {
                ranges.push(
                  Decoration.mark({ class: "lmd-syntax" }).range(absFrom, innerFrom),
                );
                ranges.push(
                  Decoration.mark({ class: "lmd-syntax" }).range(innerTo, absTo),
                );
              }
            }
          }
        }
      }
      if (line.to >= vis.to || line.to >= doc.length) break;
      pos = line.to + 1;
    }
  }

  return Decoration.set(ranges, true);
}

const liveMarkdownPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildLiveDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.decorations = buildLiveDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  },
);

function handleSmartEnter(view: EditorView): boolean {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);
  const taskMatch = /^(\s*[-*+]\s+)\[([ xX])\](\s*)(.*)$/.exec(line.text);
  if (taskMatch) {
    const content = taskMatch[4].trim();
    if (!content) {
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: "" },
        selection: { anchor: line.from },
      });
      return true;
    }
    const insert = `\n${taskMatch[1]}[ ] `;
    view.dispatch({
      changes: { from: sel.head, to: sel.head, insert },
      selection: { anchor: sel.head + insert.length },
    });
    return true;
  }

  const bulletMatch = /^(\s*[-*+]\s+)(.*)$/.exec(line.text);
  if (bulletMatch) {
    const content = bulletMatch[2].trim();
    if (!content) {
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: "" },
        selection: { anchor: line.from },
      });
      return true;
    }
    const insert = `\n${bulletMatch[1]}`;
    view.dispatch({
      changes: { from: sel.head, to: sel.head, insert },
      selection: { anchor: sel.head + insert.length },
    });
    return true;
  }

  return false;
}

function toggleTaskOnCurrentLine(view: EditorView): boolean {
  const sel = view.state.selection.main;
  const line = view.state.doc.lineAt(sel.head);
  const taskMatch = /^(\s*[-*+]\s+\[)([ xX])(\])/.exec(line.text);
  if (taskMatch) {
    const charPos = line.from + taskMatch[1].length;
    const nextChar = taskMatch[2].toLowerCase() === "x" ? " " : "x";
    view.dispatch({
      changes: { from: charPos, to: charPos + 1, insert: nextChar },
    });
    return true;
  }
  const bulletMatch = /^(\s*[-*+]\s+)(.*)$/.exec(line.text);
  if (bulletMatch) {
    const insertAt = line.from + bulletMatch[1].length;
    view.dispatch({
      changes: { from: insertAt, to: insertAt, insert: "[ ] " },
    });
    return true;
  }
  view.dispatch({
    changes: { from: line.from, to: line.from, insert: "- [ ] " },
    selection: { anchor: sel.head + 6 },
  });
  return true;
}

export function LiveMarkdownEditor({
  docKey,
  value,
  onChange,
  onSaveShortcut,
  onBlur,
  editorActionRef,
}: LiveMarkdownEditorProps) {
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
            onChangeRef.current(
              `${cur}${cur.endsWith("\n") || !cur ? "" : "\n"}${prefix}${placeholder}${suffix}`,
            );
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
        toggleLineTask: () => {
          const view = viewRef.current;
          if (view) {
            toggleTaskOnCurrentLine(view);
            view.focus();
          }
        },
        focus: () => {
          viewRef.current?.focus();
        },
        focusAtEnd: () => {
          const view = viewRef.current;
          if (!view) return;
          const end = view.state.doc.length;
          view.dispatch({ selection: { anchor: end } });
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
    if (!hostRef.current) return;

    const startState = EditorState.create({
      doc: valueRef.current,
      extensions: [
        history(),
        drawSelection(),
        cursorTheme,
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              onSaveRef.current?.();
              return true;
            },
          },
          {
            key: "Mod-Enter",
            run: toggleTaskOnCurrentLine,
          },
          {
            key: "Enter",
            run: handleSmartEnter,
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        markdown(),
        EditorView.lineWrapping,
        liveMarkdownPlugin,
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
  }, [docKey]);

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

  return (
    <div
      ref={hostRef}
      className="lmd-editor-host"
      aria-label="Live Markdown quick editor"
      onClick={() => viewRef.current?.focus()}
    />
  );
}
