import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, RotateCcw, Upload } from "lucide-react";
import { useAppearanceStore } from "../../state/appearanceStore";
import {
  exportAppearanceJson,
  getNodeDimensionsForSize,
  isValidHexColor,
} from "../../theme/applyAppearance";
import {
  ALL_ENTITY_TYPES,
  ALL_RELATION_TYPES,
  ENTITY_TYPE_LABELS,
  PALETTE_LABELS,
  type EdgeStyle,
  type LayoutDirection,
  type NodeDensity,
  type NodeShape,
  type NodeSize,
} from "../../theme/appearanceTypes";
import { THEME_PRESET_GROUPS, THEME_PRESETS } from "../../theme/presets";
import { EntityTypeBadge } from "../EntityTypeBadge";

function previewEdgePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  style: EdgeStyle,
): string {
  if (style === "straight") {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  if (style === "orthogonal") {
    const midX = Math.round((x1 + x2) / 2);
    return `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;
  }
  const dx = Math.max(36, Math.abs(x2 - x1) * 0.45);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function HexColorField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: string;
  onCommit: (hex: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(value);
    }
  }, [value, focused]);

  return (
    <input
      type="text"
      className="color-hex-input"
      aria-label={`${label} hex`}
      value={focused ? draft : value}
      onFocus={() => {
        setFocused(true);
        setDraft(value);
      }}
      onBlur={() => {
        setFocused(false);
        setDraft(value);
      }}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        if (isValidHexColor(next)) {
          onCommit(next);
        }
      }}
    />
  );
}

export function AppearanceView() {
  const config = useAppearanceStore((s) => s.config);
  const vaultConnected = useAppearanceStore((s) => s.vaultConnected);
  const saveStatus = useAppearanceStore((s) => s.saveStatus);
  const saveError = useAppearanceStore((s) => s.saveError);

  const applyPreset = useAppearanceStore((s) => s.applyPreset);
  const setPaletteColor = useAppearanceStore((s) => s.setPaletteColor);
  const setEntityColor = useAppearanceStore((s) => s.setEntityColor);
  const setRelationColor = useAppearanceStore((s) => s.setRelationColor);
  const updateNodeConfig = useAppearanceStore((s) => s.updateNodeConfig);
  const updateEdgeConfig = useAppearanceStore((s) => s.updateEdgeConfig);
  const updateGraphConfig = useAppearanceStore((s) => s.updateGraphConfig);
  const importFromJson = useAppearanceStore((s) => s.importFromJson);
  const resetCurrentPreset = useAppearanceStore((s) => s.resetCurrentPreset);
  const resetAllDefaults = useAppearanceStore((s) => s.resetAllDefaults);

  const [jsonText, setJsonText] = useState("");
  const [importFeedback, setImportFeedback] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const previewDims = getNodeDimensionsForSize(config.node.size, config.node.density);
  const previewScale =
    config.node.size === "compact" ? 0.92 : config.node.size === "large" ? 1.04 : 1;

  const handleExportDownload = () => {
    const json = exportAppearanceJson(config);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nei-theme-${config.preset}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyJson = async () => {
    const json = exportAppearanceJson(config);
    setJsonText(json);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleApplyJson = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setImportFeedback({ kind: "error", text: "Paste theme JSON or select a .json file first." });
      return;
    }
    const res = importFromJson(trimmed);
    if (res.ok) {
      setImportFeedback({ kind: "ok", text: "Theme configuration imported and applied." });
    } else {
      setImportFeedback({ kind: "error", text: res.error });
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setJsonText(text);
    handleApplyJson(text);
    e.target.value = "";
  };

  const statusText = vaultConnected
    ? saveStatus === "saving"
      ? "Saving to Vault..."
      : saveStatus === "error"
        ? `Save error: ${saveError ?? "unknown"}`
        : "Persisted to Vault + Local Cache"
    : "Persisted to Local Cache (open a vault to sync with nei.db)";

  return (
    <div className="appearance-page" aria-label="Appearance settings">
      <div className="appearance-status-bar">
        <div className="appearance-status-info">
          <span className="status-badge">Preset: {THEME_PRESETS[config.preset].name}</span>
          <span className="workspace-meta">{statusText}</span>
        </div>
        <div className="appearance-actions-row">
          <button
            type="button"
            className="graph-btn"
            onClick={resetCurrentPreset}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>Reset Preset Colors</span>
          </button>
          <button
            type="button"
            className="graph-btn"
            onClick={resetAllDefaults}
          >
            Reset All Defaults
          </button>
        </div>
      </div>

      {/* Live Preview */}
      <section className="appearance-section" aria-label="Live preview">
        <div className="appearance-section-header">
          <div>
            <h2 className="appearance-section-title">Live Preview</h2>
            <p className="appearance-section-desc">
              Real-time preview of canvas background, node geometry, semantic entity badges, and edge routing.
            </p>
          </div>
          <span className="workspace-meta">
            Node box ~{previewDims.layoutWidth}×{previewDims.layoutHeight}px · {config.edge.style}
          </span>
        </div>

        <div
          className="appearance-preview-canvas"
          style={{
            backgroundColor: config.palette.bgApp,
            backgroundImage: `radial-gradient(${config.palette.canvasGrid} 1px, transparent 1px)`,
            backgroundSize: "18px 18px",
            borderColor: config.palette.borderSubtle,
          }}
        >
          <svg
            className="appearance-preview-svg"
            viewBox="0 0 640 190"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              d={previewEdgePath(178, 56, 250, 56, config.edge.style)}
              fill="none"
              stroke={config.edge.colors.contains}
              strokeWidth={config.edge.strokeWidth}
              strokeOpacity={config.edge.opacity}
            />
            <path
              d={previewEdgePath(412, 56, 468, 56, config.edge.style)}
              fill="none"
              stroke={config.edge.colors.depends_on}
              strokeWidth={config.edge.strokeWidth + 0.35}
              strokeOpacity={config.edge.opacity}
            />
            <path
              d={previewEdgePath(332, 94, 468, 140, config.edge.style)}
              fill="none"
              stroke={config.edge.colors.decided_by}
              strokeWidth={config.edge.strokeWidth}
              strokeOpacity={config.edge.opacity}
            />
          </svg>

          <div
            className="appearance-preview-nodes"
            style={{ transform: `scale(${previewScale})` }}
          >
            <div
              className={`nei-node shape-${config.node.shape} preview-node`}
              style={{ left: 16, top: 20, borderLeftColor: "var(--entity-area)" }}
            >
              <div className="nei-node-header">
                <EntityTypeBadge type="area" showIcon={config.node.showTypeIcon} compact />
                <span className="nei-node-status">active</span>
              </div>
              <div className="nei-node-title">Продукт и дизайн</div>
            </div>

            <div
              className={`nei-node shape-${config.node.shape} preview-node is-selected`}
              style={{
                left: 248,
                top: 20,
                borderLeftColor: "var(--entity-project)",
                boxShadow: "0 0 0 2px var(--entity-project)",
              }}
            >
              <div className="nei-node-header">
                <EntityTypeBadge type="project" showIcon={config.node.showTypeIcon} compact />
                <span className="nei-node-status">active</span>
              </div>
              <div className="nei-node-title">Переработка дизайна карточек</div>
              <div className="nei-node-meta">
                <span className="nei-node-pill">P1</span>
                <span className="nei-node-pill">3 open</span>
              </div>
            </div>

            <div
              className={`nei-node shape-${config.node.shape} preview-node`}
              style={{ left: 466, top: 14, borderLeftColor: "var(--entity-task)" }}
            >
              <div className="nei-node-header">
                <EntityTypeBadge type="task" showIcon={config.node.showTypeIcon} compact />
                <span className="nei-node-status state-ready">ready</span>
              </div>
              <div className="nei-node-title">Обновить палитру узлов</div>
            </div>

            <div
              className={`nei-node shape-${config.node.shape} preview-node`}
              style={{ left: 466, top: 108, borderLeftColor: "var(--entity-decision)" }}
            >
              <div className="nei-node-header">
                <EntityTypeBadge type="decision" showIcon={config.node.showTypeIcon} compact />
                <span className="nei-node-status">active</span>
              </div>
              <div className="nei-node-title">Три встроенные темы</div>
            </div>
          </div>
        </div>
      </section>

      {/* Theme Presets */}
      <section className="appearance-section" aria-label="Built-in theme presets">
        <div className="appearance-section-header">
          <div>
            <h2 className="appearance-section-title">Theme Presets</h2>
            <p className="appearance-section-desc">
              NEI built-in themes, VS Code ports (Andromeda, Kawaii, GitHub, Monokai), and DSH / Codex UI themes.
            </p>
          </div>
        </div>
        {THEME_PRESET_GROUPS.map((group) => (
          <div key={group.id} className="preset-group">
            <h3 className="preset-group-title">{group.label}</h3>
            <div className="preset-grid">
              {group.presets.map((presetId) => {
                const p = THEME_PRESETS[presetId];
                const active = config.preset === presetId;
                return (
                  <button
                    key={presetId}
                    type="button"
                    className={`preset-card ${active ? "is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => applyPreset(presetId)}
                  >
                    <div className="preset-card-top">
                      <strong>{p.name}</strong>
                      <span className="preset-card-badges">
                        <span className="status-badge">{p.colorScheme}</span>
                        {active && <Check size={14} aria-hidden="true" />}
                      </span>
                    </div>
                    <p className="preset-card-desc">{p.description}</p>
                    <div className="preset-swatches" aria-hidden="true">
                      <span style={{ backgroundColor: p.palette.bgApp }} title="App background" />
                      <span style={{ backgroundColor: p.palette.bgPanel }} title="Panel surface" />
                      <span style={{ backgroundColor: p.palette.accent }} title="Accent" />
                      <span style={{ backgroundColor: p.palette.textPrimary }} title="Text" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </section>

      {/* Surface & Accent Palette */}
      <section className="appearance-section" aria-label="Surface and accent colors">
        <div className="appearance-section-header">
          <div>
            <h2 className="appearance-section-title">Surface & Accent Colors</h2>
            <p className="appearance-section-desc">
              Adjust backgrounds, panels, text hierarchy, borders, accent, and canvas dot grid.
            </p>
          </div>
        </div>
        <div className="color-token-grid">
          {PALETTE_LABELS.map(({ key, label }) => (
            <label key={key} className="color-token-item">
              <span className="color-token-label">{label}</span>
              <div className="color-token-controls">
                <input
                  type="color"
                  aria-label={`${label} color`}
                  value={config.palette[key]}
                  onChange={(e) => setPaletteColor(key, e.target.value)}
                />
                <HexColorField
                  label={label}
                  value={config.palette[key]}
                  onCommit={(hex) => setPaletteColor(key, hex)}
                />
              </div>
            </label>
          ))}
        </div>
      </section>

      {/* Semantic Entity Colors */}
      <section className="appearance-section" aria-label="Semantic entity colors">
        <div className="appearance-section-header">
          <div>
            <h2 className="appearance-section-title">Entity Type Colors</h2>
            <p className="appearance-section-desc">
              Distinct semantic colors used on graph node stripes, type badges, and list indicators.
            </p>
          </div>
        </div>
        <div className="entity-color-grid">
          {ALL_ENTITY_TYPES.map((t) => (
            <label key={t} className="entity-color-item">
              <EntityTypeBadge type={t} showIcon={config.node.showTypeIcon} />
              <div className="color-token-controls">
                <input
                  type="color"
                  aria-label={`${ENTITY_TYPE_LABELS[t]} color`}
                  value={config.entityColors[t]}
                  onChange={(e) => setEntityColor(t, e.target.value)}
                />
                <span className="color-hex-readout">{config.entityColors[t]}</span>
              </div>
            </label>
          ))}
        </div>
      </section>

      {/* Node Appearance */}
      <section className="appearance-section" aria-label="Node appearance">
        <div className="appearance-section-header">
          <div>
            <h2 className="appearance-section-title">Node Size, Density & Shape</h2>
            <p className="appearance-section-desc">
              Tune graph card dimensions, internal padding, corner radius, and detail visibility.
            </p>
          </div>
        </div>

        <div className="appearance-controls-grid">
          <div className="control-group">
            <span className="control-label">Size</span>
            <div className="segmented-control">
              {(["compact", "medium", "large"] as NodeSize[]).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  className={`segment-btn ${config.node.size === sz ? "is-active" : ""}`}
                  aria-pressed={config.node.size === sz}
                  onClick={() => updateNodeConfig({ size: sz })}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>

          <div className="control-group">
            <span className="control-label">Density</span>
            <div className="segmented-control">
              {(["compact", "comfortable", "spacious"] as NodeDensity[]).map((dn) => (
                <button
                  key={dn}
                  type="button"
                  className={`segment-btn ${config.node.density === dn ? "is-active" : ""}`}
                  aria-pressed={config.node.density === dn}
                  onClick={() => updateNodeConfig({ density: dn })}
                >
                  {dn}
                </button>
              ))}
            </div>
          </div>

          <div className="control-group">
            <span className="control-label">Shape</span>
            <div className="segmented-control">
              {(["rounded", "sharp", "pill"] as NodeShape[]).map((sh) => (
                <button
                  key={sh}
                  type="button"
                  className={`segment-btn ${config.node.shape === sh ? "is-active" : ""}`}
                  aria-pressed={config.node.shape === sh}
                  onClick={() => updateNodeConfig({ shape: sh })}
                >
                  {sh}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="appearance-toggles-row">
          <label className="graph-filter-chip">
            <input
              type="checkbox"
              checked={config.node.showTypeIcon}
              onChange={(e) => updateNodeConfig({ showTypeIcon: e.target.checked })}
            />
            <span>Show entity type icons on cards and badges</span>
          </label>
          <label className="graph-filter-chip">
            <input
              type="checkbox"
              checked={config.node.showDescriptionAtNearZoom}
              onChange={(e) =>
                updateNodeConfig({ showDescriptionAtNearZoom: e.target.checked })
              }
            />
            <span>Show description snippet on near zoom</span>
          </label>
        </div>
      </section>

      {/* Edge & Graph Engine */}
      <section className="appearance-section" aria-label="Edge and graph engine">
        <div className="appearance-section-header">
          <div>
            <h2 className="appearance-section-title">Edges & Graph Engine</h2>
            <p className="appearance-section-desc">
              Configure edge routing geometry, stroke transparency & thickness, port selection, and Auto Layout behavior.
            </p>
          </div>
        </div>

        <div className="appearance-controls-grid">
          <div className="control-group">
            <span className="control-label">Edge style</span>
            <div className="segmented-control">
              {(["bezier", "straight", "orthogonal"] as EdgeStyle[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`segment-btn ${config.edge.style === st ? "is-active" : ""}`}
                  aria-pressed={config.edge.style === st}
                  onClick={() => updateEdgeConfig({ style: st })}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="control-group">
            <span className="control-label">Default Auto Layout</span>
            <div className="segmented-control">
              {(["horizontal", "vertical"] as LayoutDirection[]).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  className={`segment-btn ${config.graph.layoutDirection === dir ? "is-active" : ""}`}
                  aria-pressed={config.graph.layoutDirection === dir}
                  onClick={() => updateGraphConfig({ layoutDirection: dir })}
                >
                  {dir}
                </button>
              ))}
            </div>
          </div>

          <label className="control-group">
            <span className="control-label">
              Edge opacity ({Math.round(config.edge.opacity * 100)}%)
            </span>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              aria-label="Edge opacity"
              value={config.edge.opacity}
              onChange={(e) => updateEdgeConfig({ opacity: Number(e.target.value) })}
            />
          </label>

          <label className="control-group">
            <span className="control-label">
              Edge thickness ({config.edge.strokeWidth.toFixed(1)}px)
            </span>
            <input
              type="range"
              min={1}
              max={4}
              step={0.2}
              aria-label="Edge thickness"
              value={config.edge.strokeWidth}
              onChange={(e) =>
                updateEdgeConfig({ strokeWidth: Number(e.target.value) })
              }
            />
          </label>

          <label className="control-group">
            <span className="control-label">
              Detailed card zoom (&ge; {Math.round(config.graph.nearZoomThreshold * 100)}%)
            </span>
            <input
              type="range"
              min={0.6}
              max={1.8}
              step={0.05}
              aria-label="Detailed card zoom threshold"
              value={config.graph.nearZoomThreshold}
              onChange={(e) => {
                const nextNear = Number(e.target.value);
                updateGraphConfig({
                  nearZoomThreshold: Math.max(
                    nextNear,
                    Number((config.graph.farZoomThreshold + 0.1).toFixed(2)),
                  ),
                });
              }}
            />
          </label>

          <label className="control-group">
            <span className="control-label">
              Compact overview zoom (&lt; {Math.round(config.graph.farZoomThreshold * 100)}%)
            </span>
            <input
              type="range"
              min={0.25}
              max={0.85}
              step={0.05}
              aria-label="Compact zoom threshold"
              value={config.graph.farZoomThreshold}
              onChange={(e) => {
                const nextFar = Number(e.target.value);
                const minNear = Number((nextFar + 0.1).toFixed(2));
                updateGraphConfig({
                  farZoomThreshold: nextFar,
                  ...(config.graph.nearZoomThreshold < minNear
                    ? { nearZoomThreshold: minNear }
                    : {}),
                });
              }}
            />
          </label>
        </div>

        <div className="appearance-toggles-row">
          <label className="graph-filter-chip">
            <input
              type="checkbox"
              checked={config.edge.showLabels}
              onChange={(e) => updateEdgeConfig({ showLabels: e.target.checked })}
            />
            <span>Show edge relation labels</span>
          </label>
          <label className="graph-filter-chip">
            <input
              type="checkbox"
              checked={config.edge.highlightConnected}
              onChange={(e) =>
                updateEdgeConfig({ highlightConnected: e.target.checked })
              }
            />
            <span>Highlight connections of selected node</span>
          </label>
          <label className="graph-filter-chip">
            <input
              type="checkbox"
              checked={config.graph.autoPortSelection}
              onChange={(e) =>
                updateGraphConfig({ autoPortSelection: e.target.checked })
              }
            />
            <span>Auto-select optimal handle ports</span>
          </label>
          <label className="graph-filter-chip">
            <input
              type="checkbox"
              checked={config.graph.minimizeCrossings}
              onChange={(e) =>
                updateGraphConfig({ minimizeCrossings: e.target.checked })
              }
            />
            <span>Minimize crossings in ELK Auto Layout</span>
          </label>
          <label className="graph-filter-chip">
            <input
              type="checkbox"
              checked={config.graph.semanticZoom}
              onChange={(e) => updateGraphConfig({ semanticZoom: e.target.checked })}
            />
            <span>Adaptive Semantic Zoom</span>
          </label>
        </div>

        <div className="entity-color-grid">
          {ALL_RELATION_TYPES.map((rt) => (
            <label key={rt} className="entity-color-item">
              <span className="color-token-label">{rt}</span>
              <div className="color-token-controls">
                <input
                  type="color"
                  aria-label={`Relation ${rt} color`}
                  value={config.edge.colors[rt]}
                  onChange={(e) => setRelationColor(rt, e.target.value)}
                />
                <span className="color-hex-readout">{config.edge.colors[rt]}</span>
              </div>
            </label>
          ))}
        </div>
      </section>

      {/* Import & Export */}
      <section className="appearance-section" aria-label="Import and export theme JSON">
        <div className="appearance-section-header">
          <div>
            <h2 className="appearance-section-title">Import & Export Theme JSON</h2>
            <p className="appearance-section-desc">
              Share or back up your complete theme tokens and graph appearance configuration as JSON.
            </p>
          </div>
          <div className="appearance-actions-row">
            <button type="button" className="graph-btn" onClick={handleExportDownload}>
              <Download size={13} aria-hidden="true" />
              <span>Export JSON</span>
            </button>
            <button type="button" className="graph-btn" onClick={handleCopyJson}>
              {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
              <span>{copied ? "Copied" : "Copy JSON"}</span>
            </button>
            <button
              type="button"
              className="graph-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={13} aria-hidden="true" />
              <span>Import File</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: "none" }}
              aria-label="Upload theme JSON file"
              onChange={handleFileChange}
            />
          </div>
        </div>

        <textarea
          className="inspector-textarea appearance-json-textarea"
          aria-label="Theme JSON input"
          placeholder="Paste exported NEI theme JSON here to preview and apply..."
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
        />
        <div className="appearance-actions-row">
          <button
            type="button"
            className="btn-primary"
            onClick={() => handleApplyJson(jsonText)}
          >
            Apply JSON
          </button>
          {importFeedback && (
            <span
              role="status"
              className={
                importFeedback.kind === "error" ? "error-text" : "workspace-meta"
              }
            >
              {importFeedback.text}
            </span>
          )}
        </div>
      </section>
    </div>
  );
}
