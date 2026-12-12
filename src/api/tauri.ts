import { invoke } from "@tauri-apps/api/core";

export interface VaultInfo {
  path: string;
  db_path: string;
  schema_version: number;
  db_revision: number;
}

export interface ApiError {
  code: string;
  message: string;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function formatApiError(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    const e = err as { code?: unknown; message?: unknown };
    return e.code ? `[${String(e.code)}] ${String(e.message)}` : String(e.message);
  }
  return String(err);
}

export async function getVaultStatus(): Promise<VaultInfo | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<VaultInfo | null>("vault_status");
}

export async function openOrCreateVault(
  path: string,
  createIfMissing = true,
): Promise<VaultInfo> {
  if (!isTauriRuntime()) {
    throw new Error("Vault persistence requires the Tauri desktop runtime.");
  }
  return invoke<VaultInfo>("vault_open_or_create", {
    path,
    createIfMissing,
  });
}
