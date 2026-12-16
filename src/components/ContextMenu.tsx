import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useContextMenuStore, type ContextMenuItem } from "../state/contextMenuStore";

export function ContextMenu() {
  const open = useContextMenuStore((s) => s.open);
  const x = useContextMenuStore((s) => s.x);
  const y = useContextMenuStore((s) => s.y);
  const title = useContextMenuStore((s) => s.title);
  const items = useContextMenuStore((s) => s.items);
  const close = useContextMenuStore((s) => s.close);

  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  useEffect(() => {
    setConfirmingId(null);
    setPos({ left: x, top: y });
  }, [open, x, y, items]);

  useLayoutEffect(() => {
    if (!open || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    setPos({
      left: Math.max(8, Math.min(x, maxLeft)),
      top: Math.max(8, Math.min(y, maxTop)),
    });
  }, [open, x, y, items]);

  useEffect(() => {
    if (!open) return;

    const handleOutside = (e: Event) => {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) {
        return;
      }
      close();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const buttons = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [],
        );
        if (buttons.length === 0) return;
        e.preventDefault();
        const currentIdx = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const delta = e.key === "ArrowDown" ? 1 : -1;
        const nextIdx =
          currentIdx === -1
            ? delta > 0
              ? 0
              : buttons.length - 1
            : (currentIdx + delta + buttons.length) % buttons.length;
        buttons[nextIdx]?.focus();
      }
    };

    const handleBlur = () => close();

    window.addEventListener("pointerdown", handleOutside, true);
    window.addEventListener("mousedown", handleOutside, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("scroll", handleOutside, true);
    return () => {
      window.removeEventListener("pointerdown", handleOutside, true);
      window.removeEventListener("mousedown", handleOutside, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("scroll", handleOutside, true);
    };
  }, [open, close]);

  if (!open || items.length === 0) {
    return null;
  }

  const handleItemClick = (item: ContextMenuItem) => {
    if (item.disabled) return;
    if (item.confirmLabel && confirmingId !== item.id) {
      setConfirmingId(item.id);
      return;
    }
    close();
    if (item.onSelect) {
      void item.onSelect();
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      className="context-menu"
      role="menu"
      aria-label={title ?? "Context menu"}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {title && (
        <div className="context-menu-header" title={title}>
          {title}
        </div>
      )}
      {items.map((item) => {
        if (item.separator) {
          return <div key={item.id} className="context-menu-separator" role="separator" />;
        }
        const isConfirming = Boolean(item.confirmLabel && confirmingId === item.id);
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={`context-menu-item${item.danger ? " is-danger" : ""}${
              isConfirming ? " is-confirming" : ""
            }`}
            onClick={() => handleItemClick(item)}
          >
            <span>{isConfirming ? item.confirmLabel : item.label}</span>
            {item.shortcut && !isConfirming && (
              <span className="context-menu-shortcut">{item.shortcut}</span>
            )}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
