import { create } from "zustand";
import {
  formatApiError,
  isTauriRuntime,
  settingGet,
  settingSet,
  type EntityType,
  type RelationType,
} from "../api/tauri";
import {
  applyAppearanceToDom,
  normalizeAppearanceConfig,
  normalizeHexColor,
  parseImportedAppearanceJson,
} from "../theme/applyAppearance";
import type {
  AppearanceConfig,
  ColorScheme,
  EdgeAppearanceConfig,
  GraphBehaviorConfig,
  NodeAppearanceConfig,
  SurfacePalette,
  ThemePresetId,
} from "../theme/appearanceTypes";
import { createDefaultAppearance, THEME_PRESETS } from "../theme/presets";

export const APPEARANCE_STORAGE_KEY = "nei_v4_appearance_v1";
export const APPEARANCE_VAULT_KEY = "appearance_config";

function readLocalAppearance(): { config: AppearanceConfig; hasLocal: boolean } {
  if (typeof window === "undefined") {
    return { config: createDefaultAppearance("graphite"), hasLocal: false };
  }
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) {
      return { config: createDefaultAppearance("graphite"), hasLocal: false };
    }
    return {
      config: normalizeAppearanceConfig(JSON.parse(raw)),
      hasLocal: true,
    };
  } catch {
    return { config: createDefaultAppearance("graphite"), hasLocal: false };
  }
}

function writeLocalAppearance(config: AppearanceConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

const initial = readLocalAppearance();
if (typeof document !== "undefined") {
  applyAppearanceToDom(initial.config);
}

let vaultPersistTimer: number | null = null;

interface AppearanceState {
  config: AppearanceConfig;
  lastDarkPreset: "midnight" | "graphite";
  vaultConnected: boolean;
  vaultHydrated: boolean;
  saveStatus: "idle" | "saving" | "saved" | "error";
  saveError: string | null;
  applyPreset: (preset: ThemePresetId) => void;
  syncColorScheme: (scheme: ColorScheme) => void;
  setPaletteColor: (key: keyof SurfacePalette, color: string) => void;
  setEntityColor: (type: EntityType, color: string) => void;
  setRelationColor: (type: RelationType, color: string) => void;
  updateNodeConfig: (patch: Partial<NodeAppearanceConfig>) => void;
  updateEdgeConfig: (patch: Partial<Omit<EdgeAppearanceConfig, "colors">>) => void;
  updateGraphConfig: (patch: Partial<GraphBehaviorConfig>) => void;
  importFromJson: (rawText: string) => { ok: true } | { ok: false; error: string };
  resetCurrentPreset: () => void;
  resetAllDefaults: () => void;
  hydrateFromVault: (connected: boolean) => Promise<void>;
  setConfigAndPersist: (next: AppearanceConfig, immediate?: boolean) => void;
}

async function persistToVault(config: AppearanceConfig, set: (partial: Partial<AppearanceState>) => void) {
  if (!isTauriRuntime()) return;
  set({ saveStatus: "saving", saveError: null });
  try {
    await settingSet(APPEARANCE_VAULT_KEY, config);
    set({ saveStatus: "saved", saveError: null });
  } catch (err) {
    set({ saveStatus: "error", saveError: formatApiError(err) });
  }
}

export const useAppearanceStore = create<AppearanceState>((set, get) => ({
  config: initial.config,
  lastDarkPreset: initial.config.preset === "midnight" ? "midnight" : "graphite",
  vaultConnected: false,
  vaultHydrated: false,
  saveStatus: "idle",
  saveError: null,

  setConfigAndPersist: (next, immediate = false) => {
    const normalized = normalizeAppearanceConfig(next);
    applyAppearanceToDom(normalized);
    writeLocalAppearance(normalized);

    const lastDarkPreset =
      normalized.colorScheme === "dark" &&
      (normalized.preset === "midnight" || normalized.preset === "graphite")
        ? normalized.preset
        : get().lastDarkPreset;

    set({ config: normalized, lastDarkPreset });

    if (!get().vaultConnected || !isTauriRuntime()) {
      return;
    }

    if (vaultPersistTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(vaultPersistTimer);
      vaultPersistTimer = null;
    }

    if (immediate || typeof window === "undefined") {
      void persistToVault(normalized, set);
    } else {
      set({ saveStatus: "saving", saveError: null });
      vaultPersistTimer = window.setTimeout(() => {
        vaultPersistTimer = null;
        void persistToVault(get().config, set);
      }, 450);
    }
  },

  applyPreset: (preset) => {
    const current = get().config;
    const presetDef = THEME_PRESETS[preset];
    const next: AppearanceConfig = {
      ...current,
      preset: presetDef.id,
      colorScheme: presetDef.colorScheme,
      palette: { ...presetDef.palette },
      entityColors: { ...presetDef.entityColors },
      edge: {
        ...current.edge,
        colors: { ...presetDef.relationColors },
      },
    };
    get().setConfigAndPersist(next, true);
  },

  syncColorScheme: (scheme) => {
    const current = get().config;
    if (current.colorScheme === scheme) return;
    const targetPreset: ThemePresetId =
      scheme === "light" ? "light" : get().lastDarkPreset;
    get().applyPreset(targetPreset);
  },

  setPaletteColor: (key, color) => {
    const current = get().config;
    const normalized = normalizeHexColor(color, current.palette[key]);
    get().setConfigAndPersist({
      ...current,
      palette: {
        ...current.palette,
        [key]: normalized,
      },
    });
  },

  setEntityColor: (type, color) => {
    const current = get().config;
    const normalized = normalizeHexColor(color, current.entityColors[type]);
    get().setConfigAndPersist({
      ...current,
      entityColors: {
        ...current.entityColors,
        [type]: normalized,
      },
    });
  },

  setRelationColor: (type, color) => {
    const current = get().config;
    const normalized = normalizeHexColor(color, current.edge.colors[type]);
    get().setConfigAndPersist({
      ...current,
      edge: {
        ...current.edge,
        colors: {
          ...current.edge.colors,
          [type]: normalized,
        },
      },
    });
  },

  updateNodeConfig: (patch) => {
    const current = get().config;
    get().setConfigAndPersist(
      {
        ...current,
        node: {
          ...current.node,
          ...patch,
        },
      },
      true,
    );
  },

  updateEdgeConfig: (patch) => {
    const current = get().config;
    const immediate = "style" in patch || "showLabels" in patch || "highlightConnected" in patch;
    get().setConfigAndPersist(
      {
        ...current,
        edge: {
          ...current.edge,
          ...patch,
        },
      },
      immediate,
    );
  },

  updateGraphConfig: (patch) => {
    const current = get().config;
    get().setConfigAndPersist(
      {
        ...current,
        graph: {
          ...current.graph,
          ...patch,
        },
      },
      true,
    );
  },

  importFromJson: (rawText) => {
    try {
      const parsed = parseImportedAppearanceJson(rawText);
      get().setConfigAndPersist(parsed, true);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  resetCurrentPreset: () => {
    const current = get().config;
    const presetDef = THEME_PRESETS[current.preset];
    get().setConfigAndPersist(
      {
        ...current,
        colorScheme: presetDef.colorScheme,
        palette: { ...presetDef.palette },
        entityColors: { ...presetDef.entityColors },
        edge: {
          ...current.edge,
          colors: { ...presetDef.relationColors },
        },
      },
      true,
    );
  },

  resetAllDefaults: () => {
    get().setConfigAndPersist(createDefaultAppearance("graphite"), true);
  },

  hydrateFromVault: async (connected) => {
    set({ vaultConnected: connected });
    if (!connected || !isTauriRuntime()) {
      set({ vaultHydrated: false });
      return;
    }

    try {
      const stored = await settingGet(APPEARANCE_VAULT_KEY);
      if (stored && typeof stored === "object") {
        const normalized = normalizeAppearanceConfig(stored);
        applyAppearanceToDom(normalized);
        writeLocalAppearance(normalized);
        set({
          config: normalized,
          lastDarkPreset:
            normalized.preset === "midnight" ? "midnight" : "graphite",
          vaultHydrated: true,
          saveStatus: "saved",
          saveError: null,
        });
      } else {
        set({ vaultHydrated: true });
      }
    } catch (err) {
      set({
        vaultHydrated: true,
        saveStatus: "error",
        saveError: formatApiError(err),
      });
    }
  },
}));
