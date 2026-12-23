import { useState } from "react";
import { createPortal } from "react-dom";
import { Bell, Pause, Play, RotateCcw, Timer, Trash2, Volume2, VolumeX } from "lucide-react";
import { requestNotificationPermission } from "../notifications/notificationEngine";
import { formatCountdown, useRemindersStore } from "../state/remindersStore";

const PRESETS = [
  { label: "5m", sec: 5 * 60 },
  { label: "15m", sec: 15 * 60 },
  { label: "25m", sec: 25 * 60 },
  { label: "45m", sec: 45 * 60 },
];

export function RemindersModal() {
  const modalOpen = useRemindersStore((s) => s.modalOpen);
  const setModalOpen = useRemindersStore((s) => s.setModalOpen);
  const timers = useRemindersStore((s) => s.timers);
  const reminders = useRemindersStore((s) => s.reminders);
  const soundEnabled = useRemindersStore((s) => s.soundEnabled);
  const setSoundEnabled = useRemindersStore((s) => s.setSoundEnabled);
  const addTimer = useRemindersStore((s) => s.addTimer);
  const toggleTimer = useRemindersStore((s) => s.toggleTimer);
  const resetTimer = useRemindersStore((s) => s.resetTimer);
  const removeTimer = useRemindersStore((s) => s.removeTimer);
  const addReminder = useRemindersStore((s) => s.addReminder);
  const removeReminder = useRemindersStore((s) => s.removeReminder);

  const [tab, setTab] = useState<"timers" | "reminders">("timers");
  const [timerLabel, setTimerLabel] = useState("");
  const [customMin, setCustomMin] = useState("10");
  const [remTitle, setRemTitle] = useState("");
  const [remWhen, setRemWhen] = useState("");
  const [notifStatus, setNotifStatus] = useState<string | null>(null);

  if (!modalOpen) return null;

  const handleRequestNotif = async () => {
    const res = await requestNotificationPermission();
    setNotifStatus(`Notifications: ${res}`);
  };

  return createPortal(
    <div className="modal-backdrop" role="presentation" onClick={() => setModalOpen(false)}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Timers and Reminders"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Timer size={16} aria-hidden="true" />
            Timers &amp; Reminders
          </h2>
          <div style={{ display: "inline-flex", gap: 4 }}>
            <button
              type="button"
              className="icon-button"
              aria-label={soundEnabled ? "Mute alert sound" : "Enable alert sound"}
              onClick={() => setSoundEnabled(!soundEnabled)}
            >
              {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Close"
              onClick={() => setModalOpen(false)}
            >
              ✕
            </button>
          </div>
        </div>

        <div className="modal-body">
          <div className="filter-tabs" style={{ marginBottom: 8 }}>
            <button
              type="button"
              className={`filter-tab ${tab === "timers" ? "is-active" : ""}`}
              onClick={() => setTab("timers")}
            >
              <Timer size={13} aria-hidden="true" style={{ marginRight: 4 }} />
              Timers ({timers.length})
            </button>
            <button
              type="button"
              className={`filter-tab ${tab === "reminders" ? "is-active" : ""}`}
              onClick={() => setTab("reminders")}
            >
              <Bell size={13} aria-hidden="true" style={{ marginRight: 4 }} />
              Reminders ({reminders.filter((r) => !r.fired).length})
            </button>
            <button type="button" className="graph-btn" onClick={() => void handleRequestNotif()}>
              Enable OS Alerts
            </button>
          </div>
          {notifStatus && <p className="workspace-meta">{notifStatus}</p>}

          {tab === "timers" ? (
            <>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                {PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className="graph-btn"
                    onClick={() => addTimer(timerLabel || `${p.label} Focus`, p.sec, true)}
                  >
                    + {p.label}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
                <input
                  type="text"
                  className="text-input"
                  placeholder="Timer label"
                  value={timerLabel}
                  onChange={(e) => setTimerLabel(e.target.value)}
                />
                <input
                  type="number"
                  min={1}
                  max={240}
                  className="text-input"
                  style={{ width: 72 }}
                  value={customMin}
                  onChange={(e) => setCustomMin(e.target.value)}
                  aria-label="Custom minutes"
                />
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    const m = Math.max(1, Number(customMin) || 10);
                    addTimer(timerLabel || `${m}m Timer`, m * 60, true);
                    setTimerLabel("");
                  }}
                >
                  Start
                </button>
              </div>

              {timers.length === 0 ? (
                <p className="workspace-meta">No active timers.</p>
              ) : (
                <ul className="entity-list">
                  {timers.map((t) => (
                    <li key={t.id} className="entity-row">
                      <div className="entity-row-main">
                        <strong>{t.label}</strong>
                        <span className="workspace-meta" style={{ fontVariantNumeric: "tabular-nums" }}>
                          {formatCountdown(t.remainingSec)}
                          {t.fired ? " · Finished" : t.running ? " · Running" : " · Paused"}
                        </span>
                      </div>
                      <div className="entity-row-actions">
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={t.running ? "Pause timer" : "Start timer"}
                          onClick={() => toggleTimer(t.id)}
                        >
                          {t.running ? <Pause size={14} /> : <Play size={14} />}
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label="Reset timer"
                          onClick={() => resetTimer(t.id)}
                        >
                          <RotateCcw size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label="Delete timer"
                          onClick={() => removeTimer(t.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
                <input
                  type="text"
                  className="text-input"
                  placeholder="Remind me to…"
                  value={remTitle}
                  onChange={(e) => setRemTitle(e.target.value)}
                />
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    type="datetime-local"
                    className="text-input"
                    value={remWhen}
                    onChange={(e) => setRemWhen(e.target.value)}
                    aria-label="Reminder date and time"
                  />
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => {
                      const iso = remWhen
                        ? new Date(remWhen).toISOString()
                        : new Date(Date.now() + 15 * 60_000).toISOString();
                      addReminder(remTitle || "Reminder", iso);
                      setRemTitle("");
                      setRemWhen("");
                    }}
                  >
                    Add
                  </button>
                </div>
              </div>

              {reminders.length === 0 ? (
                <p className="workspace-meta">No reminders scheduled.</p>
              ) : (
                <ul className="entity-list">
                  {reminders.map((r) => (
                    <li key={r.id} className="entity-row">
                      <div className="entity-row-main">
                        <strong>{r.title}</strong>
                        <span className="workspace-meta">
                          {new Date(r.remindAt).toLocaleString()}
                          {r.fired ? " · Fired" : ""}
                        </span>
                      </div>
                      <div className="entity-row-actions">
                        <button
                          type="button"
                          className="icon-button"
                          aria-label="Delete reminder"
                          onClick={() => removeReminder(r.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
