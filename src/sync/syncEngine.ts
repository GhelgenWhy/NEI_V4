import {
  attachmentListFiles,
  attachmentReadBytes,
  attachmentWriteBytes,
  dbRevision,
  exportJsonSnapshot,
  isTauriRuntime,
  syncApplySnapshot,
  type JsonSnapshot,
} from "../api/tauri";
import { useSyncStore } from "../state/syncStore";
import { useUiStore } from "../state/uiStore";
import { mergeSnapshots } from "./snapshotMerge";

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function authHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${token.trim()}`,
    ...(extra ?? {}),
  };
}

export interface SyncStateResponse {
  head_seq: number;
  snapshot_sha256: string | null;
  updated_at: string | null;
  device_id: string | null;
  attachments: string[];
}

export interface SyncSnapshotResponse {
  head_seq: number;
  snapshot_sha256: string | null;
  updated_at: string | null;
  device_id: string | null;
  snapshot: JsonSnapshot;
}

export async function testSyncConnection(
  serverUrl: string,
  token: string,
): Promise<{ ok: boolean; headSeq: number; attachmentsCount: number; message: string }> {
  const base = normalizeBaseUrl(serverUrl);
  if (!base) {
    return { ok: false, headSeq: 0, attachmentsCount: 0, message: "Server URL is empty" };
  }
  const healthRes = await fetch(`${base}/health`);
  if (!healthRes.ok) {
    return { ok: false, headSeq: 0, attachmentsCount: 0, message: `Health check failed (${healthRes.status})` };
  }
  const stateRes = await fetch(`${base}/v1/state`, {
    headers: authHeaders(token),
  });
  if (!stateRes.ok) {
    return {
      ok: false,
      headSeq: 0,
      attachmentsCount: 0,
      message: stateRes.status === 401 ? "Invalid sync token (401)" : `State failed (${stateRes.status})`,
    };
  }
  const state = (await stateRes.json()) as SyncStateResponse;
  return {
    ok: true,
    headSeq: state.head_seq,
    attachmentsCount: state.attachments.length,
    message: `Connected (seq #${state.head_seq}, ${state.attachments.length} attachment(s))`,
  };
}

async function syncAttachments(base: string, token: string, remoteFiles: string[]): Promise<number> {
  const localFiles = await attachmentListFiles();
  const localSet = new Set(localFiles);
  const remoteSet = new Set(remoteFiles);
  let transferred = 0;

  // Upload missing local -> server
  for (const name of localFiles) {
    if (remoteSet.has(name)) continue;
    const bytes = await attachmentReadBytes(name);
    const putRes = await fetch(`${base}/v1/attachments/${encodeURIComponent(name)}`, {
      method: "PUT",
      headers: authHeaders(token, { "Content-Type": "application/octet-stream" }),
      body: new Uint8Array(bytes),
    });
    if (putRes.ok) transferred += 1;
  }

  // Download missing server -> local
  for (const name of remoteFiles) {
    if (localSet.has(name)) continue;
    const getRes = await fetch(`${base}/v1/attachments/${encodeURIComponent(name)}`, {
      headers: authHeaders(token),
    });
    if (getRes.ok) {
      const buf = await getRes.arrayBuffer();
      await attachmentWriteBytes(name, Array.from(new Uint8Array(buf)));
      transferred += 1;
    }
  }

  return transferred;
}

let inFlight = false;

export async function syncNow(
  mode: "auto" | "force_push" | "force_pull" = "auto",
): Promise<boolean> {
  if (!isTauriRuntime() || inFlight) return false;

  const store = useSyncStore.getState();
  const { config } = store;
  const base = normalizeBaseUrl(config.serverUrl);
  if (!base || !config.token.trim()) {
    store.setStatus("offline", "Sync server URL or token is not configured");
    return false;
  }

  const vaultInfo = useUiStore.getState().vaultInfo;
  if (!vaultInfo) {
    return false;
  }

  inFlight = true;
  store.setStatus("syncing", null, "Syncing…");

  try {
    const stateRes = await fetch(`${base}/v1/state`, {
      headers: authHeaders(config.token),
    });
    if (!stateRes.ok) {
      const msg =
        stateRes.status === 401
          ? "Unauthorized: invalid sync token"
          : `Sync server returned HTTP ${stateRes.status}`;
      store.setStatus("error", msg);
      return false;
    }
    const remoteState = (await stateRes.json()) as SyncStateResponse;
    const localRev = await dbRevision();

    const localDirty = localRev !== config.lastSyncedLocalRev;
    const remoteDirty = remoteState.head_seq !== config.lastSyncedSeq;

    if (mode === "force_push") {
      const localSnap = await exportJsonSnapshot();
      const postRes = await fetch(`${base}/v1/snapshot`, {
        method: "POST",
        headers: authHeaders(config.token, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          base_seq: remoteState.head_seq,
          device_id: config.deviceId,
          snapshot: localSnap,
          force: true,
        }),
      });
      if (!postRes.ok) {
        store.setStatus("error", `Force push failed (${postRes.status})`);
        return false;
      }
      const pushed = (await postRes.json()) as { head_seq: number };
      const attCount = await syncAttachments(base, config.token, remoteState.attachments);
      useSyncStore.getState().updateConfig({
        lastSyncedSeq: pushed.head_seq,
        lastSyncedLocalRev: localRev,
        lastSyncAt: new Date().toISOString(),
      });
      useSyncStore
        .getState()
        .setStatus("synced", null, `Pushed seq #${pushed.head_seq}${attCount ? ` (+${attCount} files)` : ""}`);
      return true;
    }

    if (mode === "force_pull") {
      if (remoteState.head_seq === 0) {
        useSyncStore.getState().setStatus("synced", null, "Server has no snapshot yet");
        return true;
      }
      const snapRes = await fetch(`${base}/v1/snapshot`, {
        headers: authHeaders(config.token),
      });
      if (!snapRes.ok) {
        store.setStatus("error", `Force pull failed (${snapRes.status})`);
        return false;
      }
      const remoteData = (await snapRes.json()) as SyncSnapshotResponse;
      const nextVault = await syncApplySnapshot(remoteData.snapshot);
      await syncAttachments(base, config.token, remoteState.attachments);
      useUiStore.getState().setVaultInfo(nextVault);
      useUiStore.getState().bumpDataVersion();
      useSyncStore.getState().updateConfig({
        lastSyncedSeq: remoteData.head_seq,
        lastSyncedLocalRev: nextVault.db_revision,
        lastSyncAt: new Date().toISOString(),
      });
      useSyncStore.getState().setStatus("synced", null, `Pulled seq #${remoteData.head_seq}`);
      return true;
    }

    // Auto mode: handle 4 cases cleanly
    if (!localDirty && !remoteDirty && config.lastSyncedSeq > 0) {
      await syncAttachments(base, config.token, remoteState.attachments);
      useSyncStore.getState().updateConfig({ lastSyncAt: new Date().toISOString() });
      useSyncStore.getState().setStatus("synced", null, `Up to date (seq #${remoteState.head_seq})`);
      return true;
    }

    if (remoteState.head_seq === 0) {
      // Initial push from this device
      const localSnap = await exportJsonSnapshot();
      const postRes = await fetch(`${base}/v1/snapshot`, {
        method: "POST",
        headers: authHeaders(config.token, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          base_seq: 0,
          device_id: config.deviceId,
          snapshot: localSnap,
        }),
      });
      if (!postRes.ok) {
        store.setStatus("error", `Initial push failed (${postRes.status})`);
        return false;
      }
      const pushed = (await postRes.json()) as { head_seq: number };
      await syncAttachments(base, config.token, remoteState.attachments);
      useSyncStore.getState().updateConfig({
        lastSyncedSeq: pushed.head_seq,
        lastSyncedLocalRev: localRev,
        lastSyncAt: new Date().toISOString(),
      });
      useSyncStore.getState().setStatus("synced", null, `Initial sync pushed (seq #${pushed.head_seq})`);
      return true;
    }

    if (!localDirty && remoteDirty) {
      // Pull-only
      const snapRes = await fetch(`${base}/v1/snapshot`, {
        headers: authHeaders(config.token),
      });
      if (!snapRes.ok) {
        store.setStatus("error", `Pull failed (${snapRes.status})`);
        return false;
      }
      const remoteData = (await snapRes.json()) as SyncSnapshotResponse;
      const nextVault = await syncApplySnapshot(remoteData.snapshot);
      await syncAttachments(base, config.token, remoteState.attachments);
      useUiStore.getState().setVaultInfo(nextVault);
      useUiStore.getState().bumpDataVersion();
      useSyncStore.getState().updateConfig({
        lastSyncedSeq: remoteData.head_seq,
        lastSyncedLocalRev: nextVault.db_revision,
        lastSyncAt: new Date().toISOString(),
      });
      useSyncStore.getState().setStatus("synced", null, `Synced down seq #${remoteData.head_seq}`);
      return true;
    }

    if (localDirty && !remoteDirty) {
      // Push-only
      const localSnap = await exportJsonSnapshot();
      const postRes = await fetch(`${base}/v1/snapshot`, {
        method: "POST",
        headers: authHeaders(config.token, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          base_seq: remoteState.head_seq,
          device_id: config.deviceId,
          snapshot: localSnap,
        }),
      });
      if (postRes.status === 409) {
        // Concurrent update: fall through to merge
        const conflictBody = (await postRes.json()) as SyncSnapshotResponse;
        const merged = mergeSnapshots(localSnap, conflictBody.snapshot);
        const nextVault = await syncApplySnapshot(merged);
        const retryRes = await fetch(`${base}/v1/snapshot`, {
          method: "POST",
          headers: authHeaders(config.token, { "Content-Type": "application/json" }),
          body: JSON.stringify({
            base_seq: conflictBody.head_seq,
            device_id: config.deviceId,
            snapshot: merged,
          }),
        });
        if (!retryRes.ok) {
          store.setStatus("error", `Merge push failed (${retryRes.status})`);
          return false;
        }
        const pushed = (await retryRes.json()) as { head_seq: number };
        await syncAttachments(base, config.token, remoteState.attachments);
        useUiStore.getState().setVaultInfo(nextVault);
        useUiStore.getState().bumpDataVersion();
        useSyncStore.getState().updateConfig({
          lastSyncedSeq: pushed.head_seq,
          lastSyncedLocalRev: nextVault.db_revision,
          lastSyncAt: new Date().toISOString(),
        });
        useSyncStore.getState().setStatus("synced", null, `Merged & pushed seq #${pushed.head_seq}`);
        return true;
      }
      if (!postRes.ok) {
        store.setStatus("error", `Push failed (${postRes.status})`);
        return false;
      }
      const pushed = (await postRes.json()) as { head_seq: number };
      await syncAttachments(base, config.token, remoteState.attachments);
      useSyncStore.getState().updateConfig({
        lastSyncedSeq: pushed.head_seq,
        lastSyncedLocalRev: localRev,
        lastSyncAt: new Date().toISOString(),
      });
      useSyncStore.getState().setStatus("synced", null, `Pushed seq #${pushed.head_seq}`);
      return true;
    }

    // Both dirty (or first sync against populated server): merge local + remote
    const snapRes = await fetch(`${base}/v1/snapshot`, {
      headers: authHeaders(config.token),
    });
    if (!snapRes.ok) {
      store.setStatus("error", `Merge pull failed (${snapRes.status})`);
      return false;
    }
    const remoteData = (await snapRes.json()) as SyncSnapshotResponse;
    const localSnap = await exportJsonSnapshot();
    const merged = mergeSnapshots(localSnap, remoteData.snapshot);
    const nextVault = await syncApplySnapshot(merged);

    const postRes = await fetch(`${base}/v1/snapshot`, {
      method: "POST",
      headers: authHeaders(config.token, { "Content-Type": "application/json" }),
      body: JSON.stringify({
        base_seq: remoteData.head_seq,
        device_id: config.deviceId,
        snapshot: merged,
      }),
    });
    if (!postRes.ok) {
      store.setStatus("error", `Merge push failed (${postRes.status})`);
      return false;
    }
    const pushed = (await postRes.json()) as { head_seq: number };
    await syncAttachments(base, config.token, remoteState.attachments);
    useUiStore.getState().setVaultInfo(nextVault);
    useUiStore.getState().bumpDataVersion();
    useSyncStore.getState().updateConfig({
      lastSyncedSeq: pushed.head_seq,
      lastSyncedLocalRev: nextVault.db_revision,
      lastSyncAt: new Date().toISOString(),
    });
    useSyncStore.getState().setStatus("synced", null, `Merged & synced seq #${pushed.head_seq}`);
    return true;
  } catch (err) {
    useSyncStore
      .getState()
      .setStatus("error", err instanceof Error ? err.message : "Network error (check Tailscale)");
    return false;
  } finally {
    inFlight = false;
  }
}
