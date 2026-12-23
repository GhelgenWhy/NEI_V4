import { useEffect, useState } from "react";
import { BookOpen, CheckSquare, FolderKanban, Network, RefreshCw, StickyNote } from "lucide-react";
import { useSyncStore } from "../state/syncStore";
import { useUiStore, type NavSection } from "../state/uiStore";

const MOBILE_TABS: Array<{ id: NavSection; label: string; Icon: typeof CheckSquare }> = [
  { id: "today", label: "Tasks", Icon: CheckSquare },
  { id: "quick", label: "Quick", Icon: StickyNote },
  { id: "graph", label: "Graph", Icon: Network },
  { id: "projects", label: "Projects", Icon: FolderKanban },
  { id: "knowledge", label: "Notes", Icon: BookOpen },
];

export function MobileBottomNav() {
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== "undefined" && window.innerWidth <= 768,
  );
  const activeSection = useUiStore((s) => s.activeSection);
  const setActiveSection = useUiStore((s) => s.setActiveSection);
  const leftOpen = useUiStore((s) => s.leftOpen);
  const toggleLeft = useUiStore((s) => s.toggleLeft);
  const setRightOpen = useUiStore((s) => s.setRightOpen);
  const syncStatus = useSyncStore((s) => s.status);
  const setSyncModalOpen = useSyncStore((s) => s.setModalOpen);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  if (!isMobile) return null;

  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
      {MOBILE_TABS.map(({ id, label, Icon }) => {
        const active = activeSection === id;
        return (
          <button
            key={id}
            type="button"
            className={`mobile-nav-btn ${active ? "is-active" : ""}`}
            aria-current={active ? "page" : undefined}
            onClick={() => {
              setActiveSection(id);
              if (leftOpen) toggleLeft();
              setRightOpen(false);
            }}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
      <button
        type="button"
        className={`mobile-nav-btn ${syncStatus === "error" ? "is-error" : syncStatus === "synced" ? "is-synced" : ""}`}
        aria-label="Open sync settings"
        onClick={() => setSyncModalOpen(true)}
      >
        <RefreshCw size={18} className={syncStatus === "syncing" ? "spin" : ""} aria-hidden="true" />
        <span>Sync</span>
      </button>
    </nav>
  );
}
