import { NAV_ITEMS, useUiStore } from "../state/uiStore";

export function Sidebar() {
  const activeSection = useUiStore((s) => s.activeSection);
  const leftOpen = useUiStore((s) => s.leftOpen);
  const leftWidth = useUiStore((s) => s.leftWidth);
  const setActiveSection = useUiStore((s) => s.setActiveSection);

  if (!leftOpen) {
    return null;
  }

  return (
    <aside
      className="sidebar"
      style={{ width: `${leftWidth}px` }}
      aria-label="Primary navigation"
    >
      <nav className="sidebar-nav">
        {NAV_ITEMS.map((item) => {
          const isCurrent = item.id === activeSection;
          return (
            <button
              key={item.id}
              type="button"
              className="nav-item"
              aria-current={isCurrent ? "page" : undefined}
              onClick={() => setActiveSection(item.id)}
              title={item.description}
            >
              <span>{item.label}</span>
              {isCurrent && (
                <span className="nav-active-marker" aria-hidden="true">
                  ●
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
