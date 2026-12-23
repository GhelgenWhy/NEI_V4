import { create } from "zustand";

const STORAGE_KEY = "nei_v4_sync_config_v1";

export type SyncStatus = "idle" | "syncing" | "synced" | "error" | "offline";

export interface SyncConfig {
  serverUrl: string;
  token: string;
  autoSync: boolean;
  intervalSec: number;
  deviceId: string;
  lastSyncedSeq: number;
  lastSyncedLocalRev: number;
  lastSyncAt: string | null;
}

function generateDeviceId(): string {
  const isAndroid =
    typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
  const prefix = isAndroid ? "android" : "desktop";
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rand}`;
}

function defaultConfig(): SyncConfig {
  const envUrl = (import.meta.env.VITE_NEI_SYNC_URL ?? "").trim();
  const envToken = (import.meta.env.VITE_NEI_SYNC_TOKEN ?? "").trim();
  return {
    serverUrl: envUrl || "https://ghelgenserver-1.taile8591e.ts.net:8446",
    token: envToken,
    autoSync: Boolean(envUrl || envToken),
    intervalSec: 20,
    deviceId: generateDeviceId(),
    lastSyncedSeq: 0,
    lastSyncedLocalRev: 0,
    lastSyncAt: null,
  };
}

function readStoredConfig(): SyncConfig {
  const base = defaultConfig();
  if (typeof window === "undefined") return base;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<SyncConfig>;
    return {
      ...base,
      ...parsed,
      serverUrl:
        typeof parsed.serverUrl === "string" && parsed.serverUrl.trim().length > 0
          ? parsed.serverUrl.trim()
          : base.serverUrl,
      token:
        typeof parsed.token === "string" && parsed.token.trim().length > 0
          ? parsed.token.trim()
          : base.token,
      deviceId:
        typeof parsed.deviceId === "string" && parsed.deviceId.trim().length > 0
          ? parsed.deviceId.trim()
          : base.deviceId,
    };
  } catch {
    return base;
  }
}

function writeStoredConfig(cfg: SyncConfig) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage errors
  }
}

interface SyncStoreState {
  config: SyncConfig;
  status: SyncStatus;
  lastError: string | null;
  lastMessage: string | null;
  modalOpen: boolean;
  updateConfig: (patch: Partial<SyncConfig>) => void;
  setStatus: (status: SyncStatus, error?: string | null, message?: string | null) => void;
  setModalOpen: (open: boolean) => void;
}

export const useSyncStore = create<SyncStoreState>((set) => ({
  config: readStoredConfig(),
  status: "idle",
  lastError: null,
  lastMessage: null,
  modalOpen: false,
  updateConfig: (patch) =>
    set((state) => {
      const next: SyncConfig = { ...state.config, ...patch };
      writeStoredConfig(next);
      return { config: next };
    }),
  setStatus: (status, error = null, message = null) =>
    set({ status, lastError: error, lastMessage: message }),
  setModalOpen: (open) => set({ modalOpen: open }),
}));
