import { useState } from "react";
import { createPortal } from "react-dom";
import { RefreshCw } from "lucide-react";
import { useSyncStore } from "../state/syncStore";
import { syncNow, testSyncConnection } from "../sync/syncEngine";

export function SyncModal() {
  const modalOpen = useSyncStore((s) => s.modalOpen);
  const setModalOpen = useSyncStore((s) => s.setModalOpen);
  const config = useSyncStore((s) => s.config);
  const status = useSyncStore((s) => s.status);
  const lastError = useSyncStore((s) => s.lastError);
  const lastMessage = useSyncStore((s) => s.lastMessage);
  const updateConfig = useSyncStore((s) => s.updateConfig);

  const [serverUrl, setServerUrl] = useState(config.serverUrl);
  const [token, setToken] = useState(config.token);
  const [autoSync, setAutoSync] = useState(config.autoSync);
  const [intervalSec, setIntervalSec] = useState(String(config.intervalSec));
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  if (!modalOpen) return null;

  const saveSettings = () => {
    updateConfig({
      serverUrl: serverUrl.trim(),
      token: token.trim(),
      autoSync,
      intervalSec: Math.max(5, Math.min(300, Number(intervalSec) || 20)),
    });
  };

  const handleTest = async () => {
    setTesting(true);
    setTestMsg(null);
    try {
      const res = await testSyncConnection(serverUrl, token);
      setTestMsg(res.ok ? `OK: ${res.message}` : `Error: ${res.message}`);
    } catch (err) {
      setTestMsg(err instanceof Error ? `Error: ${err.message}` : "Connection failed");
    } finally {
      setTesting(false);
    }
  };

  return createPortal(
    <div className="modal-backdrop" role="presentation" onClick={() => setModalOpen(false)}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Tailscale Sync Settings"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title">Tailscale Sync</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Close"
            onClick={() => setModalOpen(false)}
          >
            ✕
          </button>
        </div>

        <div className="modal-body">
          <p className="workspace-meta">
            Status: <strong>{status}</strong> · seq #{config.lastSyncedSeq} · device{" "}
            <code>{config.deviceId}</code>
          </p>
          {config.lastSyncAt && (
            <p className="workspace-meta">Last synced: {config.lastSyncAt}</p>
          )}
          {lastMessage && <p className="workspace-meta">{lastMessage}</p>}
          {lastError && (
            <p className="error-text" role="alert">
              {lastError}
              {/failed to fetch/i.test(lastError)
                ? " — check that Tailscale VPN is connected on this device."
                : ""}
            </p>
          )}
          {testMsg && <p className="workspace-meta">{testMsg}</p>}

          <label className="field-label" htmlFor="sync-url">
            Sync Server URL (Tailscale)
          </label>
          <input
            id="sync-url"
            type="text"
            className="text-input"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="https://ghelgenserver-1.taile8591e.ts.net:8446"
          />

          <label className="field-label" htmlFor="sync-token">
            Bearer Token
          </label>
          <input
            id="sync-token"
            type="password"
            className="text-input"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Token from /etc/nei-sync/token"
          />

          <label className="graph-filter-chip" style={{ marginTop: 8 }}>
            <input
              type="checkbox"
              checked={autoSync}
              onChange={(e) => setAutoSync(e.target.checked)}
            />
            <span>Enable automatic background sync</span>
          </label>

          <label className="field-label" htmlFor="sync-interval">
            Interval (seconds)
          </label>
          <input
            id="sync-interval"
            type="number"
            min={5}
            max={300}
            className="text-input"
            value={intervalSec}
            onChange={(e) => setIntervalSec(e.target.value)}
          />

          <div className="modal-actions" style={{ flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="btn-secondary"
              disabled={testing}
              onClick={() => void handleTest()}
            >
              {testing ? "Testing…" : "Test"}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                saveSettings();
                void syncNow("force_pull");
              }}
            >
              Force Pull
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                saveSettings();
                void syncNow("force_push");
              }}
            >
              Force Push
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                saveSettings();
                void syncNow("auto");
              }}
            >
              <RefreshCw size={13} aria-hidden="true" style={{ marginRight: 4 }} />
              Sync Now
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
