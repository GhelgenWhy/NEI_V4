import {
  Activity,
  Award,
  BookOpen,
  Calendar,
  CheckSquare,
  Compass,
  FileText,
  FolderKanban,
  GitBranch,
  History,
  Link2,
  Repeat,
  ShieldAlert,
  Target,
  User,
  type LucideIcon,
} from "lucide-react";
import type { EntityType } from "../api/tauri";

export const ENTITY_TYPE_ICONS: Record<EntityType, LucideIcon> = {
  area: Compass,
  goal: Target,
  project: FolderKanban,
  task: CheckSquare,
  skill: Award,
  knowledge: BookOpen,
  note: FileText,
  resource: Link2,
  event: Calendar,
  log: History,
  decision: GitBranch,
  person: User,
  habit: Repeat,
  metric: Activity,
  constraint: ShieldAlert,
};

interface EntityTypeBadgeProps {
  type: EntityType;
  showIcon?: boolean;
  compact?: boolean;
}

export function EntityTypeBadge({
  type,
  showIcon = true,
  compact = false,
}: EntityTypeBadgeProps) {
  const Icon = ENTITY_TYPE_ICONS[type];
  return (
    <span
      className={`entity-type-badge ${compact ? "is-compact" : ""}`}
      data-entity-type={type}
      style={{
        borderColor: `var(--entity-${type})`,
        backgroundColor: `var(--entity-${type}-tint)`,
        color: `var(--entity-${type})`,
      }}
    >
      {showIcon && Icon && <Icon size={compact ? 10 : 11} aria-hidden="true" />}
      <span>{type}</span>
    </span>
  );
}
