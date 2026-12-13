import type {
  AppearanceConfig,
  ColorScheme,
  EntityColors,
  RelationColors,
  SurfacePalette,
  ThemePresetId,
} from "./appearanceTypes";

export interface ThemePresetDefinition {
  id: ThemePresetId;
  name: string;
  description: string;
  colorScheme: ColorScheme;
  palette: SurfacePalette;
  entityColors: EntityColors;
  relationColors: RelationColors;
}

const DARK_ENTITY_COLORS: EntityColors = {
  area: "#5b8def",
  goal: "#c99b42",
  project: "#4fa88f",
  task: "#7896c8",
  skill: "#9b7be0",
  knowledge: "#4ca6b8",
  note: "#94a3b8",
  resource: "#65a3c2",
  event: "#d4845a",
  log: "#7e8b9b",
  decision: "#c47bb5",
  person: "#69b07f",
  habit: "#7db364",
  metric: "#5ab3b0",
  constraint: "#cf6d6d",
};

const LIGHT_ENTITY_COLORS: EntityColors = {
  area: "#315fc4",
  goal: "#9f6c16",
  project: "#1f7a62",
  task: "#3b66b0",
  skill: "#6e4ec4",
  knowledge: "#1c7b8f",
  note: "#5a6575",
  resource: "#2d6f91",
  event: "#b4572c",
  log: "#5e6875",
  decision: "#9b488b",
  person: "#2d7b48",
  habit: "#4c8032",
  metric: "#1f7e7b",
  constraint: "#b54242",
};

const DARK_RELATION_COLORS: RelationColors = {
  contains: "#64748b",
  contributes_to: "#c99b42",
  depends_on: "#7aa2f7",
  relates_to: "#6d7889",
  requires: "#9b7be0",
  uses: "#4ca6b8",
  evidence_for: "#69b07f",
  recorded_in: "#7e8b9b",
  decided_by: "#c47bb5",
  constrained_by: "#cf6d6d",
};

const LIGHT_RELATION_COLORS: RelationColors = {
  contains: "#6e7a8a",
  contributes_to: "#9f6c16",
  depends_on: "#3b66b0",
  relates_to: "#798392",
  requires: "#6e4ec4",
  uses: "#1c7b8f",
  evidence_for: "#2d7b48",
  recorded_in: "#5e6875",
  decided_by: "#9b488b",
  constrained_by: "#b54242",
};

export const THEME_PRESETS: Record<ThemePresetId, ThemePresetDefinition> = {
  midnight: {
    id: "midnight",
    name: "Midnight",
    description: "Deep cool navy-slate with crisp indigo accent and low-glare contrast.",
    colorScheme: "dark",
    palette: {
      bgApp: "#0f1218",
      bgPanel: "#161b24",
      bgElevated: "#1e2430",
      bgHover: "#252d3c",
      borderSubtle: "#2b3342",
      borderStrong: "#3e495e",
      textPrimary: "#e8ecf3",
      textSecondary: "#9ba6b8",
      textMuted: "#6c778b",
      accent: "#7aa2f7",
      accentText: "#0f1218",
      canvasGrid: "#232a38",
    },
    entityColors: { ...DARK_ENTITY_COLORS },
    relationColors: { ...DARK_RELATION_COLORS },
  },
  graphite: {
    id: "graphite",
    name: "Graphite",
    description: "Neutral architectural charcoal with balanced slate surfaces and soft steel accent.",
    colorScheme: "dark",
    palette: {
      bgApp: "#15171a",
      bgPanel: "#1b1e22",
      bgElevated: "#22262b",
      bgHover: "#272b31",
      borderSubtle: "#30343a",
      borderStrong: "#424852",
      textPrimary: "#e5e7eb",
      textSecondary: "#9ca3af",
      textMuted: "#6b7280",
      accent: "#7896c8",
      accentText: "#15171a",
      canvasGrid: "#2b3038",
    },
    entityColors: { ...DARK_ENTITY_COLORS },
    relationColors: { ...DARK_RELATION_COLORS },
  },
  light: {
    id: "light",
    name: "Light",
    description: "Clean daylight paper surfaces with high-legibility ink and saturated semantic cues.",
    colorScheme: "light",
    palette: {
      bgApp: "#f5f7fa",
      bgPanel: "#ffffff",
      bgElevated: "#eef1f5",
      bgHover: "#e4e9f0",
      borderSubtle: "#d4dbe3",
      borderStrong: "#b1bcc9",
      textPrimary: "#181c22",
      textSecondary: "#4f5866",
      textMuted: "#737d8c",
      accent: "#3b66b0",
      accentText: "#ffffff",
      canvasGrid: "#d5dce6",
    },
    entityColors: { ...LIGHT_ENTITY_COLORS },
    relationColors: { ...LIGHT_RELATION_COLORS },
  },
};

export function createDefaultAppearance(preset: ThemePresetId = "graphite"): AppearanceConfig {
  const def = THEME_PRESETS[preset];
  return {
    version: 1,
    preset: def.id,
    colorScheme: def.colorScheme,
    palette: { ...def.palette },
    entityColors: { ...def.entityColors },
    node: {
      size: "medium",
      density: "comfortable",
      shape: "rounded",
      showTypeIcon: true,
      showDescriptionAtNearZoom: true,
    },
    edge: {
      style: "bezier",
      opacity: 0.85,
      strokeWidth: 1.6,
      showLabels: true,
      highlightConnected: true,
      colors: { ...def.relationColors },
    },
    graph: {
      layoutDirection: "horizontal",
      minimizeCrossings: true,
      autoPortSelection: true,
      semanticZoom: true,
    },
  };
}
