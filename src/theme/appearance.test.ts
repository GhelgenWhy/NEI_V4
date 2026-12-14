import { beforeEach, describe, expect, it, vi } from "vitest";
import * as tauriApi from "../api/tauri";
import {
  applyAppearanceToDom,
  exportAppearanceJson,
  parseImportedAppearanceJson,
} from "./applyAppearance";
import { createDefaultAppearance, THEME_PRESETS } from "./presets";
import { APPEARANCE_STORAGE_KEY, APPEARANCE_VAULT_KEY, useAppearanceStore } from "../state/appearanceStore";

describe("Theme & Appearance Engine", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAppearanceStore.getState().resetAllDefaults();
  });

  it("supports Midnight, Graphite, and Light built-in presets and applies CSS variables to DOM", () => {
    const store = useAppearanceStore.getState();

    store.applyPreset("midnight");
    let cfg = useAppearanceStore.getState().config;
    expect(cfg.preset).toBe("midnight");
    expect(cfg.colorScheme).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme-preset")).toBe("midnight");
    expect(document.documentElement.style.getPropertyValue("--bg-app")).toBe(
      THEME_PRESETS.midnight.palette.bgApp,
    );

    store.applyPreset("light");
    cfg = useAppearanceStore.getState().config;
    expect(cfg.preset).toBe("light");
    expect(cfg.colorScheme).toBe("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(document.documentElement.getAttribute("data-theme-preset")).toBe("light");
    expect(document.documentElement.style.getPropertyValue("--bg-panel")).toBe(
      THEME_PRESETS.light.palette.bgPanel,
    );

    store.applyPreset("graphite");
    cfg = useAppearanceStore.getState().config;
    expect(cfg.preset).toBe("graphite");
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe(
      THEME_PRESETS.graphite.palette.accent,
    );
  });

  it("applies all VS Code and DSH ported theme presets cleanly and preserves lastDarkPreset across light toggle", () => {
    const store = useAppearanceStore.getState();
    const portedIds = [
      "andromeda",
      "kawaii",
      "github-dark",
      "github-light",
      "monokai",
      "dsh-default",
      "codex-dark",
      "claude-dark",
      "claude-light",
    ] as const;

    for (const id of portedIds) {
      store.applyPreset(id);
      const cfg = useAppearanceStore.getState().config;
      expect(cfg.preset).toBe(id);
      expect(cfg.colorScheme).toBe(THEME_PRESETS[id].colorScheme);
      expect(document.documentElement.getAttribute("data-theme-preset")).toBe(id);
      expect(document.documentElement.style.getPropertyValue("--bg-app")).toBe(
        THEME_PRESETS[id].palette.bgApp,
      );
      expect(document.documentElement.style.getPropertyValue("--accent")).toBe(
        THEME_PRESETS[id].palette.accent,
      );
    }

    store.applyPreset("monokai");
    store.syncColorScheme("light");
    expect(useAppearanceStore.getState().config.preset).toBe("light");
    store.syncColorScheme("dark");
    expect(useAppearanceStore.getState().config.preset).toBe("monokai");
  });

  it("writes custom entity colors, edge metrics, and node geometry tokens to CSS variables", () => {
    const cfg = createDefaultAppearance("midnight");
    cfg.entityColors.project = "#12ab34";
    cfg.node.shape = "pill";
    cfg.node.size = "large";
    cfg.edge.opacity = 0.6;
    cfg.edge.strokeWidth = 2.8;

    applyAppearanceToDom(cfg);

    const style = document.documentElement.style;
    expect(style.getPropertyValue("--entity-project")).toBe("#12ab34");
    expect(style.getPropertyValue("--entity-project-tint")).toContain("rgba(18, 171, 52");
    expect(style.getPropertyValue("--node-radius")).toBe("16px");
    expect(style.getPropertyValue("--node-min-width")).toBe("235px");
    expect(style.getPropertyValue("--edge-opacity")).toBe("0.6");
    expect(style.getPropertyValue("--edge-stroke-width")).toBe("2.8px");
  });

  it("exports and re-imports valid theme JSON and rejects malformed JSON", () => {
    const store = useAppearanceStore.getState();
    store.applyPreset("midnight");
    store.setPaletteColor("accent", "#ff7733");
    store.setEntityColor("decision", "#aa44dd");
    store.updateNodeConfig({ shape: "sharp", size: "compact", density: "spacious" });
    store.updateEdgeConfig({ style: "orthogonal", opacity: 0.7, strokeWidth: 2.4 });
    store.updateGraphConfig({ layoutDirection: "vertical" });

    const json = exportAppearanceJson(useAppearanceStore.getState().config);
    const parsed = parseImportedAppearanceJson(json);

    expect(parsed.preset).toBe("midnight");
    expect(parsed.palette.accent).toBe("#ff7733");
    expect(parsed.entityColors.decision).toBe("#aa44dd");
    expect(parsed.node.shape).toBe("sharp");
    expect(parsed.node.size).toBe("compact");
    expect(parsed.node.density).toBe("spacious");
    expect(parsed.edge.style).toBe("orthogonal");
    expect(parsed.edge.opacity).toBe(0.7);
    expect(parsed.edge.strokeWidth).toBe(2.4);
    expect(parsed.graph.layoutDirection).toBe("vertical");

    const okResult = store.importFromJson(json);
    expect(okResult).toEqual({ ok: true });

    const badSyntax = store.importFromJson("{not-json");
    expect(badSyntax.ok).toBe(false);

    const unrecognized = store.importFromJson(JSON.stringify({ unrelated: 123 }));
    expect(unrecognized.ok).toBe(false);
  });

  it("persists appearance settings to localStorage and supports resetting", () => {
    const store = useAppearanceStore.getState();
    store.applyPreset("light");
    store.setPaletteColor("bgApp", "#fefefe");
    store.updateEdgeConfig({ style: "straight" });

    const saved = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    expect(saved).toBeTruthy();
    const parsed = JSON.parse(saved!);
    expect(parsed.preset).toBe("light");
    expect(parsed.palette.bgApp).toBe("#fefefe");
    expect(parsed.edge.style).toBe("straight");

    vi.restoreAllMocks();
    store.resetAllDefaults();
    const resetCfg = useAppearanceStore.getState().config;
    expect(resetCfg.preset).toBe("graphite");
    expect(resetCfg.edge.style).toBe("bezier");
  });

  it("hydrates persisted appearance settings from vault SQLite settings and saves updates back", async () => {
    const savedCfg = createDefaultAppearance("midnight");
    savedCfg.edge.style = "orthogonal";
    savedCfg.node.shape = "sharp";
    savedCfg.palette.accent = "#33ddaa";

    const isTauriSpy = vi.spyOn(tauriApi, "isTauriRuntime").mockReturnValue(true);
    const getSpy = vi.spyOn(tauriApi, "settingGet").mockResolvedValue(savedCfg);
    const setSpy = vi.spyOn(tauriApi, "settingSet").mockResolvedValue(savedCfg);

    await useAppearanceStore.getState().hydrateFromVault(true);

    expect(getSpy).toHaveBeenCalledWith(APPEARANCE_VAULT_KEY);
    expect(useAppearanceStore.getState().config.preset).toBe("midnight");
    expect(useAppearanceStore.getState().config.edge.style).toBe("orthogonal");
    expect(useAppearanceStore.getState().config.node.shape).toBe("sharp");
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("#33ddaa");

    useAppearanceStore.getState().applyPreset("light");
    expect(setSpy).toHaveBeenCalledWith(
      APPEARANCE_VAULT_KEY,
      expect.objectContaining({ preset: "light", colorScheme: "light" }),
    );

    isTauriSpy.mockRestore();
    getSpy.mockRestore();
    setSpy.mockRestore();
  });

  it("normalizes and preserves semantic zoom threshold bounds across JSON round-trip", () => {
    const raw = JSON.stringify({
      preset: "graphite",
      graph: {
        farZoomThreshold: 0.45,
        nearZoomThreshold: 1.35,
      },
    });
    const parsed = parseImportedAppearanceJson(raw);
    expect(parsed.graph.farZoomThreshold).toBe(0.45);
    expect(parsed.graph.nearZoomThreshold).toBe(1.35);

    const invalidBounds = parseImportedAppearanceJson(
      JSON.stringify({
        preset: "graphite",
        graph: { farZoomThreshold: 0.85, nearZoomThreshold: 0.5 },
      }),
    );
    expect(invalidBounds.graph.farZoomThreshold).toBe(0.85);
    expect(invalidBounds.graph.nearZoomThreshold).toBeGreaterThanOrEqual(0.95);
  });
});
