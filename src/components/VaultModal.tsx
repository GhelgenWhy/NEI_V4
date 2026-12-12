import { useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  backupCreateVerified,
  formatApiError,
  isTauriRuntime,
  openOrCreateVault,
} from "../api/tauri";
import { useUiStore } from "../state/uiStore";

export function VaultModal() {
  const open = useUiStore((s) => s.vaultModalOpen);
  const vaultInfo = useUiStore((s) => s.vaultInfo);
  const vaultError = useUiStore((s) => s.vaultError);
  const setOpen = useUiStore((s) => s.setVaultModalOpen);
  const setVaultInfo = useUiStore((s) => s.setVaultInfo);
  const setVaultError = useUiStore((s) => s.setVaultError);

  const [pathInput, setPathInput] = useState("");
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setPathInput(vaultInfo?.path ?? "");
      setBackupStatus(null);
      setVaultError(null);
      inputRef.current?.focus();
    }
  }, [open, vaultInfo?.path, setVaultError]);

  if (!open) {
    return null;
  }

  const handleBrowse = async () => {
    if (!isTauriRuntime()) {
      setVaultError("Folder picker is available in the Tauri desktop app.");
      return;
    }
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "Select NEI Vault Folder",
      });
      if (typeof selected === "string" && selected.length > 0) {
        setPathInput(selected);
        setVaultError(null);
      }
    } catch (err) {
      setVaultError(formatApiError(err));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = pathInput.trim();
    if (!trimmed) {
      setVaultError("Enter a vault folder path.");
      return;
    }

    setBusy(true);
    setVaultError(null);
    try {
      const info = await openOrCreateVault(trimmed, true);
      setVaultInfo(info);
      setOpen(false);
    } catch (err) {
      setVaultError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => setOpen(false)}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Open or create vault"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title">Vault Storage</h2>
          <button
            type="button"
            className="icon-button"
            onClick={() => setOpen(false)}
            aria-label="Close vault dialog"
          >
            Esc
          </button>
        </div>

        <form className="modal-body" onSubmit={handleSubmit}>
          <label className="field-label" htmlFor="vault-path-input">
            Vault directory path (stores <code>nei.db</code> and <code>attachments/</code>)
          </label>
          <div className="field-row">
            <input
              ref={inputRef}
              id="vault-path-input"
              type="text"
              className="text-input"
              placeholder="D:\NEI_Vault"
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
            />
            <button
              type="button"
              className="btn-secondary"
              onClick={handleBrowse}
              disabled={busy}
            >
              Browse...
            </button>
          </div>

          {vaultError && (
            <p className="error-text" role="alert">
              {vaultError}
            </p>
          )}

          <div className="modal-actions">
            {vaultInfo && isTauriRuntime() && (
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={async () => {
                  try {
                    const dest = await openDialog({
                      directory: true,
                      multiple: false,
                      title: "Select Empty Folder for Verified Backup",
                    });
                    if (typeof dest === "string" && dest.length > 0) {
                      setBusy(true);
                      const manifest = await backupCreateVerified(dest);
                      setBackupStatus(
                        `Verified backup created (${manifest.files.length} attachment(s), sha256 ${manifest.db_sha256.slice(0, 12)})`,
                      );
                    }
                  } catch (err) {
                    setVaultError(formatApiError(err));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Create Verified Backup...
              </button>
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? "Opening..." : "Open / Create Vault"}
            </button>
          </div>
          {backupStatus && <p className="workspace-meta">{backupStatus}</p>}
        </form>
      </div>
    </div>
  );
}
