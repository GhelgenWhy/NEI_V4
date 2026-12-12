import { useEffect, useMemo, useRef, useState } from "react";
import { NAV_ITEMS, useUiStore } from "../state/uiStore";

export function CommandPalette() {
  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setActiveSection = useUiStore((s) => s.setActiveSection);
  const setQuickCaptureOpen = useUiStore((s) => s.setQuickCaptureOpen);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const toggleLeft = useUiStore((s) => s.toggleLeft);
  const toggleRight = useUiStore((s) => s.toggleRight);

  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      inputRef.current?.focus();
    }
  }, [open]);

  const actions = useMemo(() => {
    const navActions = NAV_ITEMS.map((item) => ({
      id: `nav-${item.id}`,
      label: `Go to ${item.label}`,
      hint: "View",
      run: () => {
        setActiveSection(item.id);
        setOpen(false);
      },
    }));

    const uiActions = [
      {
        id: "quick-capture",
        label: "Quick Capture (Ctrl+N)",
        hint: "Action",
        run: () => {
          setOpen(false);
          setQuickCaptureOpen(true);
        },
      },
      {
        id: "toggle-theme",
        label: "Toggle Dark / Light Theme",
        hint: "Appearance",
        run: () => {
          toggleTheme();
          setOpen(false);
        },
      },
      {
        id: "toggle-sidebar",
        label: "Toggle Navigation Sidebar",
        hint: "Layout",
        run: () => {
          toggleLeft();
          setOpen(false);
        },
      },
      {
        id: "toggle-inspector",
        label: "Toggle Inspector Panel",
        hint: "Layout",
        run: () => {
          toggleRight();
          setOpen(false);
        },
      },
    ];

    const all = [...navActions, ...uiActions];
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return all;
    return all.filter(
      (a) =>
        a.label.toLowerCase().includes(trimmed) ||
        a.hint.toLowerCase().includes(trimmed),
    );
  }, [query, setActiveSection, setOpen, setQuickCaptureOpen, toggleTheme, toggleLeft, toggleRight]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => setOpen(false)}
    >
      <div
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          type="text"
          className="command-input"
          placeholder="Type a view or command..."
          aria-label="Filter commands"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && actions.length > 0) {
              e.preventDefault();
              actions[0].run();
            }
          }}
        />
        <ul className="command-list" role="listbox" aria-label="Available commands">
          {actions.length === 0 ? (
            <li className="command-item-hint" style={{ padding: "8px 12px" }}>
              No matching commands
            </li>
          ) : (
            actions.map((action) => (
              <li key={action.id}>
                <button
                  type="button"
                  className="command-item"
                  onClick={action.run}
                >
                  <span>{action.label}</span>
                  <span className="command-item-hint">{action.hint}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
