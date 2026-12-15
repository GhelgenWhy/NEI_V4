import {
  Archive,
  Award,
  BookOpen,
  CheckSquare,
  Clock,
  FolderKanban,
  Inbox,
  Network,
  Palette,
  PanelLeftClose,
  SunMedium,
  type LucideIcon,
} from "lucide-react";
import { NAV_ITEMS, useUiStore, type NavSection } from "../state/uiStore";

const NAV_ICONS: Record<NavSection, LucideIcon> = {
  today: SunMedium,
  quick: CheckSquare,
  graph: Network,
  projects: FolderKanban,
  inbox: Inbox,
  timeline: Clock,
  knowledge: BookOpen,
  skills: Award,
  archive: Archive,
  appearance: Palette,
};

export function Sidebar() {
  const activeSection = useUiStore((s) => s.activeSection);
  const leftOpen = useUiStore((s) => s.leftOpen);
  const leftWidth = useUiStore((s) => s.leftWidth);
  const setActiveSection = useUiStore((s) => s.setActiveSection);
  const toggleLeft = useUiStore((s) => s.toggleLeft);

  if (!leftOpen) {
    return null;
  }

  return (
    <aside
      className="sidebar"
      style={{ width: `${leftWidth}px` }}
      aria-label="Primary navigation"
    >
      <div className="sidebar-header">
        <span>Views</span>
        <button
          type="button"
          className="icon-button"
          style={{ height: 22, minWidth: 22, padding: "0 4px" }}
          onClick={toggleLeft}
          aria-label="Hide navigation sidebar"
          title="Collapse sidebar (Ctrl+B)"
        >
          <PanelLeftClose size={13} aria-hidden="true" />
        </button>
      </div>

      <nav className="sidebar-nav">
        {NAV_ITEMS.map((item) => {
          const isCurrent = item.id === activeSection;
          const Icon = NAV_ICONS[item.id];
          return (
            <button
              key={item.id}
              type="button"
              className="nav-item"
              aria-current={isCurrent ? "page" : undefined}
              onClick={() => setActiveSection(item.id)}
              title={item.description}
            >
              {Icon && <Icon size={14} aria-hidden="true" />}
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
