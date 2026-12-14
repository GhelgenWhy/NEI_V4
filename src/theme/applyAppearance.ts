import type { EntityType, RelationType } from "../api/tauri";
import {
  ALL_ENTITY_TYPES,
  ALL_RELATION_TYPES,
  type AppearanceConfig,
  type NodeDensity,
  type NodeShape,
  type NodeSize,
  type SurfacePalette,
  type ThemePresetId,
} from "./appearanceTypes";
import { createDefaultAppearance, THEME_PRESETS } from "./presets";

const HEX_COLOR_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

export function isValidHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_RE.test(value.trim());
}

export function normalizeHexColor(value: unknown, fallback: string): string {
  if (!isValidHexColor(value)) return fallback;
  const trimmed = value.trim();
  if (trimmed.length === 4) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return trimmed.toLowerCase();
}

export function hexToRgba(hex: string, alpha: number): string {
  const normalized = normalizeHexColor(hex, "#7896c8");
  const r = parseInt(normalized.slice(1, 3), 16);
  const g = parseInt(normalized.slice(3, 5), 16);
  const b = parseInt(normalized.slice(5, 7), 16);
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${clamped})`;
}

export function getNodeDimensionsForSize(
  size: NodeSize,
  density: NodeDensity,
): { minWidth: number; maxWidth: number; layoutWidth: number; layoutHeight: number } {
  const widthMap: Record<NodeSize, { min: number; max: number; layout: number }> = {
    compact: { min: 165, max: 215, layout: 195 },
    medium: { min: 200, max: 265, layout: 235 },
    large: { min: 235, max: 320, layout: 275 },
  };
  const heightMap: Record<NodeDensity, number> = {
    compact: 68,
    comfortable: 88,
    spacious: 108,
  };
  const w = widthMap[size];
  return {
    minWidth: w.min,
    maxWidth: w.max,
    layoutWidth: w.layout,
    layoutHeight: heightMap[density],
  };
}

function getNodeRadiusCss(shape: NodeShape): string {
  if (shape === "sharp") return "2px";
  if (shape === "pill") return "16px";
  return "8px";
}

function getNodeMetricsCss(size: NodeSize, density: NodeDensity) {
  const dims = getNodeDimensionsForSize(size, density);
  const fontBySize: Record<NodeSize, { title: string; meta: string }> = {
    compact: { title: "12px", meta: "10px" },
    medium: { title: "13px", meta: "11px" },
    large: { title: "14px", meta: "11px" },
  };
  const padByDensity: Record<NodeDensity, { py: string; px: string; gap: string }> = {
    compact: { py: "6px", px: "9px", gap: "3px" },
    comfortable: { py: "9px", px: "12px", gap: "5px" },
    spacious: { py: "12px", px: "14px", gap: "7px" },
  };
  return {
    minWidth: `${dims.minWidth}px`,
    maxWidth: `${dims.maxWidth}px`,
    titleSize: fontBySize[size].title,
    metaSize: fontBySize[size].meta,
    padY: padByDensity[density].py,
    padX: padByDensity[density].px,
    gap: padByDensity[density].gap,
  };
}

export function applyAppearanceToDom(config: AppearanceConfig): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", config.colorScheme);
  root.setAttribute("data-theme-preset", config.preset);

  const s = root.style;
  const p = config.palette;
  s.setProperty("--bg-app", p.bgApp);
  s.setProperty("--bg-panel", p.bgPanel);
  s.setProperty("--bg-elevated", p.bgElevated);
  s.setProperty("--bg-hover", p.bgHover);
  s.setProperty("--bg-active", hexToRgba(p.accent, config.colorScheme === "light" ? 0.12 : 0.15));
  s.setProperty("--border-subtle", p.borderSubtle);
  s.setProperty("--border-strong", p.borderStrong);
  s.setProperty("--text-primary", p.textPrimary);
  s.setProperty("--text-secondary", p.textSecondary);
  s.setProperty("--text-muted", p.textMuted);
  s.setProperty("--accent", p.accent);
  s.setProperty("--accent-text", p.accentText);
  s.setProperty("--focus-ring", p.accent);
  s.setProperty("--canvas-grid", p.canvasGrid);

  const tintAlpha = config.colorScheme === "light" ? 0.1 : 0.14;
  for (const entityType of ALL_ENTITY_TYPES) {
    const color = config.entityColors[entityType];
    s.setProperty(`--entity-${entityType}`, color);
    s.setProperty(`--entity-${entityType}-tint`, hexToRgba(color, tintAlpha));
  }

  for (const relType of ALL_RELATION_TYPES) {
    s.setProperty(`--edge-${relType}`, config.edge.colors[relType]);
  }
  s.setProperty("--edge-opacity", String(config.edge.opacity));
  s.setProperty("--edge-stroke-width", `${config.edge.strokeWidth}px`);

  const nodeMetrics = getNodeMetricsCss(config.node.size, config.node.density);
  s.setProperty("--node-min-width", nodeMetrics.minWidth);
  s.setProperty("--node-max-width", nodeMetrics.maxWidth);
  s.setProperty("--node-title-size", nodeMetrics.titleSize);
  s.setProperty("--node-meta-size", nodeMetrics.metaSize);
  s.setProperty("--node-pad-y", nodeMetrics.padY);
  s.setProperty("--node-pad-x", nodeMetrics.padX);
  s.setProperty("--node-gap", nodeMetrics.gap);
  s.setProperty("--node-radius", getNodeRadiusCss(config.node.shape));
}

function isPresetId(value: unknown): value is ThemePresetId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(THEME_PRESETS, value);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function normalizeAppearanceConfig(raw: unknown): AppearanceConfig {
  if (!raw || typeof raw !== "object") {
    return createDefaultAppearance("graphite");
  }
  const obj = raw as Record<string, unknown>;
  const preset: ThemePresetId = isPresetId(obj.preset) ? obj.preset : "graphite";
  const base = createDefaultAppearance(preset);
  const presetDef = THEME_PRESETS[preset];

  const colorScheme =
    obj.colorScheme === "light" || obj.colorScheme === "dark"
      ? obj.colorScheme
      : presetDef.colorScheme;

  const paletteRaw = (obj.palette && typeof obj.palette === "object"
    ? obj.palette
    : {}) as Record<string, unknown>;
  const palette: SurfacePalette = {
    bgApp: normalizeHexColor(paletteRaw.bgApp, base.palette.bgApp),
    bgPanel: normalizeHexColor(paletteRaw.bgPanel, base.palette.bgPanel),
    bgElevated: normalizeHexColor(paletteRaw.bgElevated, base.palette.bgElevated),
    bgHover: normalizeHexColor(paletteRaw.bgHover, base.palette.bgHover),
    borderSubtle: normalizeHexColor(paletteRaw.borderSubtle, base.palette.borderSubtle),
    borderStrong: normalizeHexColor(paletteRaw.borderStrong, base.palette.borderStrong),
    textPrimary: normalizeHexColor(paletteRaw.textPrimary, base.palette.textPrimary),
    textSecondary: normalizeHexColor(paletteRaw.textSecondary, base.palette.textSecondary),
    textMuted: normalizeHexColor(paletteRaw.textMuted, base.palette.textMuted),
    accent: normalizeHexColor(paletteRaw.accent, base.palette.accent),
    accentText: normalizeHexColor(paletteRaw.accentText, base.palette.accentText),
    canvasGrid: normalizeHexColor(paletteRaw.canvasGrid, base.palette.canvasGrid),
  };

  const entityRaw = (obj.entityColors && typeof obj.entityColors === "object"
    ? obj.entityColors
    : {}) as Record<string, unknown>;
  const entityColors = { ...base.entityColors } as Record<EntityType, string>;
  for (const t of ALL_ENTITY_TYPES) {
    entityColors[t] = normalizeHexColor(entityRaw[t], base.entityColors[t]);
  }

  const nodeRaw = (obj.node && typeof obj.node === "object"
    ? obj.node
    : {}) as Record<string, unknown>;
  const edgeRaw = (obj.edge && typeof obj.edge === "object"
    ? obj.edge
    : {}) as Record<string, unknown>;
  const edgeColorsRaw = (edgeRaw.colors && typeof edgeRaw.colors === "object"
    ? edgeRaw.colors
    : {}) as Record<string, unknown>;
  const edgeColors = { ...base.edge.colors } as Record<RelationType, string>;
  for (const rt of ALL_RELATION_TYPES) {
    edgeColors[rt] = normalizeHexColor(edgeColorsRaw[rt], base.edge.colors[rt]);
  }

  const graphRaw = (obj.graph && typeof obj.graph === "object"
    ? obj.graph
    : {}) as Record<string, unknown>;

  return {
    version: 1,
    preset,
    colorScheme,
    palette,
    entityColors,
    node: {
      size:
        nodeRaw.size === "compact" || nodeRaw.size === "medium" || nodeRaw.size === "large"
          ? nodeRaw.size
          : base.node.size,
      density:
        nodeRaw.density === "compact" ||
        nodeRaw.density === "comfortable" ||
        nodeRaw.density === "spacious"
          ? nodeRaw.density
          : base.node.density,
      shape:
        nodeRaw.shape === "rounded" || nodeRaw.shape === "sharp" || nodeRaw.shape === "pill"
          ? nodeRaw.shape
          : base.node.shape,
      showTypeIcon:
        typeof nodeRaw.showTypeIcon === "boolean" ? nodeRaw.showTypeIcon : base.node.showTypeIcon,
      showDescriptionAtNearZoom:
        typeof nodeRaw.showDescriptionAtNearZoom === "boolean"
          ? nodeRaw.showDescriptionAtNearZoom
          : base.node.showDescriptionAtNearZoom,
    },
    edge: {
      style:
        edgeRaw.style === "bezier" ||
        edgeRaw.style === "straight" ||
        edgeRaw.style === "orthogonal"
          ? edgeRaw.style
          : base.edge.style,
      opacity: clampNumber(edgeRaw.opacity, 0.15, 1, base.edge.opacity),
      strokeWidth: clampNumber(edgeRaw.strokeWidth, 1, 4, base.edge.strokeWidth),
      showLabels:
        typeof edgeRaw.showLabels === "boolean" ? edgeRaw.showLabels : base.edge.showLabels,
      highlightConnected:
        typeof edgeRaw.highlightConnected === "boolean"
          ? edgeRaw.highlightConnected
          : base.edge.highlightConnected,
      colors: edgeColors,
    },
    graph: (() => {
      const farZoomThreshold = clampNumber(
        graphRaw.farZoomThreshold,
        0.25,
        0.85,
        base.graph.farZoomThreshold,
      );
      const nearZoomThreshold = clampNumber(
        graphRaw.nearZoomThreshold,
        Math.max(0.6, Number((farZoomThreshold + 0.1).toFixed(2))),
        1.8,
        base.graph.nearZoomThreshold,
      );
      return {
        layoutDirection:
          graphRaw.layoutDirection === "horizontal" || graphRaw.layoutDirection === "vertical"
            ? graphRaw.layoutDirection
            : base.graph.layoutDirection,
        minimizeCrossings:
          typeof graphRaw.minimizeCrossings === "boolean"
            ? graphRaw.minimizeCrossings
            : base.graph.minimizeCrossings,
        autoPortSelection:
          typeof graphRaw.autoPortSelection === "boolean"
            ? graphRaw.autoPortSelection
            : base.graph.autoPortSelection,
        semanticZoom:
          typeof graphRaw.semanticZoom === "boolean"
            ? graphRaw.semanticZoom
            : base.graph.semanticZoom,
        farZoomThreshold,
        nearZoomThreshold,
      };
    })(),
  };
}

export function exportAppearanceJson(config: AppearanceConfig): string {
  return JSON.stringify(config, null, 2);
}

export function parseImportedAppearanceJson(rawText: string): AppearanceConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Theme JSON must be a configuration object.");
  }

  const obj = parsed as Record<string, unknown>;
  if (
    !("palette" in obj) &&
    !("preset" in obj) &&
    !("entityColors" in obj) &&
    !("node" in obj) &&
    !("edge" in obj) &&
    !("graph" in obj)
  ) {
    throw new Error(
      "Theme JSON does not contain recognizable NEI appearance fields (preset, palette, entityColors, node, edge, or graph).",
    );
  }

  return normalizeAppearanceConfig(obj);
}
