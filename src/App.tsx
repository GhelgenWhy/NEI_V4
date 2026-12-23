import { useEffect, useRef } from "react";
import { TopBar } from "./components/TopBar";
import { Sidebar } from "./components/Sidebar";
import { MainWorkspace } from "./components/MainWorkspace";
import { Inspector } from "./components/Inspector";
import { CommandPalette } from "./components/CommandPalette";
import { VaultModal } from "./components/VaultModal";
import { QuickCaptureModal } from "./components/QuickCaptureModal";
import { ProposalsModal } from "./components/ProposalsModal";
import { RemindersModal } from "./components/RemindersModal";
import { SyncModal } from "./components/SyncModal";
import { MobileBottomNav } from "./components/MobileBottomNav";
import { ContextMenu } from "./components/ContextMenu";
import {
  dbRevision,
  formatApiError,
  getVaultStatus,
  historyRedoLatest,
  historyUndoLatest,
  isTauriRuntime,
  proposalList,
} from "./api/tauri";
import { useAppearanceStore } from "./state/appearanceStore";
import { useContextMenuStore } from "./state/contextMenuStore";
import { useRemindersStore } from "./state/remindersStore";
import { useSyncStore } from "./state/syncStore";
import { useUiStore } from "./state/uiStore";
import { useViewFiltersStore } from "./state/viewFiltersStore";
import { playChime, sendOsNotification } from "./notifications/notificationEngine";
import { syncNow } from "./sync/syncEngine";
import { applyAppearanceToDom } from "./theme/applyAppearance";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable ||
    Boolean(target.closest(".cm-editor"))
  );
}

export function App() {
  const theme = useUiStore((s) => s.theme);
  const appearanceConfig = useAppearanceStore((s) => s.config);
  const hydrateAppearanceFromVault = useAppearanceStore((s) => s.hydrateFromVault);
  const hydrateViewFiltersFromVault = useViewFiltersStore((s) => s.hydrateFromVault);
  const leftOpen = useUiStore((s) => s.leftOpen);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const leftWidth = useUiStore((s) => s.leftWidth);
  const rightWidth = useUiStore((s) => s.rightWidth);
  const setLeftWidth = useUiStore((s) => s.setLeftWidth);
  const setRightWidth = useUiStore((s) => s.setRightWidth);
  const toggleLeft = useUiStore((s) => s.toggleLeft);
  const toggleRight = useUiStore((s) => s.toggleRight);
  const setTheme = useUiStore((s) => s.setTheme);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setQuickCaptureOpen = useUiStore((s) => s.setQuickCaptureOpen);
  const setProposalsModalOpen = useUiStore((s) => s.setProposalsModalOpen);
  const setPendingProposalsCount = useUiStore((s) => s.setPendingProposalsCount);
  const setVaultModalOpen = useUiStore((s) => s.setVaultModalOpen);
  const setVaultInfo = useUiStore((s) => s.setVaultInfo);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);
  const toastMessage = useUiStore((s) => s.toastMessage);
  const setToastMessage = useUiStore((s) => s.setToastMessage);
  const vaultInfo = useUiStore((s) => s.vaultInfo);
  const vaultPath = vaultInfo?.path ?? null;
  const syncAutoEnabled = useSyncStore((s) => s.config.autoSync);
  const syncIntervalSec = useSyncStore((s) => s.config.intervalSec);
  const syncToken = useSyncStore((s) => s.config.token);
  const activeAlerts = useRemindersStore((s) => s.alerts);
  const snoozeAlert = useRemindersStore((s) => s.snoozeAlert);
  const dismissAlert = useRemindersStore((s) => s.dismissAlert);

  const draggingSideRef = useRef<"left" | "right" | null>(null);
  const startXRef = useRef(0);
  const startWidthRef = useRef(0);
  const prevSchemeRef = useRef(appearanceConfig.colorScheme);

  useEffect(() => {
    applyAppearanceToDom(appearanceConfig);
    if (prevSchemeRef.current !== appearanceConfig.colorScheme) {
      prevSchemeRef.current = appearanceConfig.colorScheme;
      if (useUiStore.getState().theme !== appearanceConfig.colorScheme) {
        setTheme(appearanceConfig.colorScheme);
      }
    }
  }, [appearanceConfig, setTheme]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    void hydrateAppearanceFromVault(Boolean(vaultPath));
    void hydrateViewFiltersFromVault(Boolean(vaultPath));
  }, [vaultPath, hydrateAppearanceFromVault, hydrateViewFiltersFromVault]);

  useEffect(() => {
    void getVaultStatus()
      .then((info) => {
        if (info) {
          setVaultInfo(info);
        }
      })
      .catch(() => {
        // Ignore when outside Tauri runtime.
      });
  }, [setVaultInfo]);

  useEffect(() => {
    if (!vaultPath || !isTauriRuntime() || !syncAutoEnabled || !syncToken) {
      return;
    }
    const ms = Math.max(5, Math.min(300, syncIntervalSec || 20)) * 1000;
    const initial = window.setTimeout(() => {
      void syncNow("auto");
    }, 1500);
    const timer = window.setInterval(() => {
      void syncNow("auto");
    }, ms);
    const onFocus = () => {
      void syncNow("auto");
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [vaultPath, syncAutoEnabled, syncIntervalSec, syncToken]);

  useEffect(() => {
    const isMobilePlatform =
      typeof navigator !== "undefined" && /android|iphone|ipad/i.test(navigator.userAgent);
    if (!vaultPath || !isTauriRuntime() || isMobilePlatform) {
      return;
    }

    let initialChecked = false;
    const syncRevision = async () => {
      try {
        const latestRev = await dbRevision();
        const current = useUiStore.getState().vaultInfo;
        const revChanged = Boolean(current && latestRev !== current.db_revision);
        if (current && revChanged) {
          setVaultInfo({ ...current, db_revision: latestRev });
          bumpDataVersion();
        }
        if (!initialChecked || revChanged) {
          initialChecked = true;
          const pending = await proposalList("pending");
          setPendingProposalsCount(pending.length);
        }
      } catch {
        // Ignore transient polling errors.
      }
    };

    void syncRevision();
    const timer = window.setInterval(() => {
      void syncRevision();
    }, 2500);
    const onFocus = () => {
      void syncRevision();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [vaultPath, setVaultInfo, setPendingProposalsCount, bumpDataVersion]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const fired = useRemindersStore.getState().tick(Date.now());
      if (fired.length > 0) {
        const soundOn = useRemindersStore.getState().soundEnabled;
        if (soundOn) playChime();
        for (const a of fired) {
          sendOsNotification(a.title, a.body);
        }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => {
      setToastMessage(null);
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [toastMessage, setToastMessage]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (useContextMenuStore.getState().open) {
          useContextMenuStore.getState().close();
          return;
        }
        const state = useUiStore.getState();
        if (
          state.commandPaletteOpen ||
          state.vaultModalOpen ||
          state.quickCaptureOpen ||
          state.proposalsModalOpen
        ) {
          setCommandPaletteOpen(false);
          setVaultModalOpen(false);
          setQuickCaptureOpen(false);
          setProposalsModalOpen(false);
        } else if (state.selectedEntityId) {
          setSelectedEntityId(null);
        }
        return;
      }

      if (isEditableTarget(e.target)) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(true);
      } else if (mod && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setQuickCaptureOpen(true);
      } else if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleLeft();
      } else if (mod && e.key === ".") {
        e.preventDefault();
        toggleRight();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "z") {
        if (!useUiStore.getState().vaultInfo) return;
        e.preventDefault();
        void historyRedoLatest()
          .then((cs) => {
            bumpDataVersion();
            setToastMessage(cs.summary);
          })
          .catch((err) => setToastMessage(formatApiError(err)));
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === "z") {
        if (!useUiStore.getState().vaultInfo) return;
        e.preventDefault();
        void historyUndoLatest()
          .then((cs) => {
            bumpDataVersion();
            setToastMessage(cs.summary);
          })
          .catch((err) => setToastMessage(formatApiError(err)));
      } else if (mod && e.key.toLowerCase() === "y") {
        if (!useUiStore.getState().vaultInfo) return;
        e.preventDefault();
        void historyRedoLatest()
          .then((cs) => {
            bumpDataVersion();
            setToastMessage(cs.summary);
          })
          .catch((err) => setToastMessage(formatApiError(err)));
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    setCommandPaletteOpen,
    setQuickCaptureOpen,
    setProposalsModalOpen,
    setVaultModalOpen,
    setSelectedEntityId,
    toggleLeft,
    toggleRight,
    bumpDataVersion,
    setToastMessage,
  ]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!draggingSideRef.current) return;
      const delta = e.clientX - startXRef.current;
      if (draggingSideRef.current === "left") {
        setLeftWidth(startWidthRef.current + delta);
      } else {
        setRightWidth(startWidthRef.current - delta);
      }
    };

    const onPointerUp = () => {
      draggingSideRef.current = null;
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [setLeftWidth, setRightWidth]);

  return (
    <div className="app-shell">
      <TopBar />

      <div className="shell-body">
        <Sidebar />

        {leftOpen && (
          <button
            type="button"
            className="resize-handle"
            aria-label="Resize navigation sidebar"
            onPointerDown={(e) => {
              draggingSideRef.current = "left";
              startXRef.current = e.clientX;
              startWidthRef.current = leftWidth;
            }}
          />
        )}

        <MainWorkspace />

        {rightOpen && (
          <button
            type="button"
            className="resize-handle"
            aria-label="Resize inspector panel"
            onPointerDown={(e) => {
              draggingSideRef.current = "right";
              startXRef.current = e.clientX;
              startWidthRef.current = rightWidth;
            }}
          />
        )}

        <Inspector />
      </div>

      <CommandPalette />
      <QuickCaptureModal />
      <ProposalsModal />
      <RemindersModal />
      <SyncModal />
      <VaultModal />
      <ContextMenu />
      <MobileBottomNav />

      {activeAlerts.length > 0 && (
        <div className="alert-banner-stack" role="alert" aria-live="assertive">
          {activeAlerts.map((a) => (
            <div key={a.id} className="alert-banner">
              <div className="alert-banner-main">
                <strong>{a.title}</strong>
                <span>{a.body}</span>
              </div>
              <div className="alert-banner-actions">
                {a.entityId && (
                  <button
                    type="button"
                    className="graph-btn"
                    onClick={() => {
                      setSelectedEntityId(a.entityId!);
                      dismissAlert(a.id);
                    }}
                  >
                    Open
                  </button>
                )}
                <button
                  type="button"
                  className="graph-btn"
                  onClick={() => snoozeAlert(a.id, 10)}
                >
                  +10m
                </button>
                <button
                  type="button"
                  className="graph-btn graph-btn-accent"
                  onClick={() => dismissAlert(a.id)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {toastMessage && (
        <div className="app-toast" role="status" aria-live="polite">
          {toastMessage}
        </div>
      )}
    </div>
  );
}

export default App;
