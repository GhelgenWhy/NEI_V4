import { useUiStore } from "../state/uiStore";

const INSPECTOR_SECTIONS = [
  { label: "Title", value: "No entity selected" },
  { label: "Type / Status", value: "Select a node or item to view its type, status, and availability." },
  { label: "Next action", value: "Project next actions and task blockers appear here." },
  { label: "Relations", value: "Incoming and outgoing graph edges." },
  { label: "Notes", value: "Linked Markdown document and local attachments." },
  { label: "History", value: "Revision log and actor audit trail." },
];

export function Inspector() {
  const rightOpen = useUiStore((s) => s.rightOpen);
  const rightWidth = useUiStore((s) => s.rightWidth);

  if (!rightOpen) {
    return null;
  }

  return (
    <aside
      className="inspector"
      style={{ width: `${rightWidth}px` }}
      aria-label="Entity inspector"
    >
      <div className="inspector-header">
        <h2 className="inspector-title">Inspector</h2>
      </div>

      {INSPECTOR_SECTIONS.map((section) => (
        <div key={section.label} className="inspector-section">
          <span className="inspector-label">{section.label}</span>
          <span className="inspector-value">{section.value}</span>
        </div>
      ))}
    </aside>
  );
}
