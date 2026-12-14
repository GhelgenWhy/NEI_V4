import type { EntityType, RelationType } from "../api/tauri";

export type ThemePresetId =
  | "midnight"
  | "graphite"
  | "light"
  | "andromeda"
  | "kawaii"
  | "github-dark"
  | "github-light"
  | "monokai"
  | "dsh-default"
  | "codex-dark"
  | "claude-dark"
  | "claude-light";

export type ThemePresetGroup = "built-in" | "vscode" | "dsh";
export type ColorScheme = "dark" | "light";

export type NodeSize = "compact" | "medium" | "large";
export type NodeDensity = "compact" | "comfortable" | "spacious";
export type NodeShape = "rounded" | "sharp" | "pill";

export type EdgeStyle = "bezier" | "straight" | "orthogonal";
export type LayoutDirection = "horizontal" | "vertical";

export interface SurfacePalette {
  bgApp: string;
  bgPanel: string;
  bgElevated: string;
  bgHover: string;
  borderSubtle: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentText: string;
  canvasGrid: string;
}

export type EntityColors = Record<EntityType, string>;
export type RelationColors = Record<RelationType, string>;

export interface NodeAppearanceConfig {
  size: NodeSize;
  density: NodeDensity;
  shape: NodeShape;
  showTypeIcon: boolean;
  showDescriptionAtNearZoom: boolean;
}

export interface EdgeAppearanceConfig {
  style: EdgeStyle;
  opacity: number;
  strokeWidth: number;
  showLabels: boolean;
  highlightConnected: boolean;
  colors: RelationColors;
}

export interface GraphBehaviorConfig {
  layoutDirection: LayoutDirection;
  minimizeCrossings: boolean;
  autoPortSelection: boolean;
  semanticZoom: boolean;
  farZoomThreshold: number;
  nearZoomThreshold: number;
}

export interface AppearanceConfig {
  version: 1;
  preset: ThemePresetId;
  colorScheme: ColorScheme;
  palette: SurfacePalette;
  entityColors: EntityColors;
  node: NodeAppearanceConfig;
  edge: EdgeAppearanceConfig;
  graph: GraphBehaviorConfig;
}

export const ALL_ENTITY_TYPES: EntityType[] = [
  "area",
  "goal",
  "project",
  "task",
  "skill",
  "knowledge",
  "note",
  "resource",
  "event",
  "log",
  "decision",
  "person",
  "habit",
  "metric",
  "constraint",
];

export const ALL_RELATION_TYPES: RelationType[] = [
  "contains",
  "contributes_to",
  "depends_on",
  "relates_to",
  "requires",
  "uses",
  "evidence_for",
  "recorded_in",
  "decided_by",
  "constrained_by",
];

export const ENTITY_TYPE_LABELS: Record<EntityType, string> = {
  area: "Area",
  goal: "Goal",
  project: "Project",
  task: "Task",
  skill: "Skill",
  knowledge: "Knowledge",
  note: "Note",
  resource: "Resource",
  event: "Event",
  log: "Log",
  decision: "Decision",
  person: "Person",
  habit: "Habit",
  metric: "Metric",
  constraint: "Constraint",
};

export const RELATION_TYPE_LABELS: Record<RelationType, string> = {
  contains: "contains",
  contributes_to: "contributes_to",
  depends_on: "depends_on",
  relates_to: "relates_to",
  requires: "requires",
  uses: "uses",
  evidence_for: "evidence_for",
  recorded_in: "recorded_in",
  decided_by: "decided_by",
  constrained_by: "constrained_by",
};

export const PALETTE_LABELS: Array<{ key: keyof SurfacePalette; label: string }> = [
  { key: "bgApp", label: "App Background" },
  { key: "bgPanel", label: "Panel Surface" },
  { key: "bgElevated", label: "Elevated Surface" },
  { key: "bgHover", label: "Hover Surface" },
  { key: "borderSubtle", label: "Subtle Border" },
  { key: "borderStrong", label: "Strong Border" },
  { key: "textPrimary", label: "Primary Text" },
  { key: "textSecondary", label: "Secondary Text" },
  { key: "textMuted", label: "Muted Text" },
  { key: "accent", label: "Accent" },
  { key: "accentText", label: "Accent Text" },
  { key: "canvasGrid", label: "Canvas Grid" },
];
