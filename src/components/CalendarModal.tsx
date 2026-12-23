import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar, Download, Upload } from "lucide-react";
import {
  calendarExportIcs,
  calendarImportIcs,
  calendarSyncUrl,
  formatApiError,
  type CalendarSyncReport,
} from "../api/tauri";
import { useUiStore } from "../state/uiStore";

const CAL_STORAGE_KEY = "nei_v4_gcal_config_v1";

interface SavedCalConfig {
  icsUrl: string;
  calendarName: string;
  lastSyncAt: string | null;
}

function loadCalConfig(): SavedCalConfig {
  if (typeof window === "undefined") {
    return { icsUrl: "", calendarName: "Google Calendar", lastSyncAt: null };
  }
  try {
    const raw = window.localStorage.getItem(CAL_STORAGE_KEY);
    if (!raw) return { icsUrl: "", calendarName: "Google Calendar", lastSyncAt: null };
    return JSON.parse(raw) as SavedCalConfig;
  } catch {
    return { icsUrl: "", calendarName: "Google Calendar", lastSyncAt: null };
  }
}

function saveCalConfig(cfg: SavedCalConfig) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CAL_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function buildGoogleCalendarTemplateUrl(title: string, details?: string): string {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    ...(details ? { details } : {}),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function CalendarModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);
  const initial = loadCalConfig();

  const [icsUrl, setIcsUrl] = useState(initial.icsUrl);
  const [calendarName, setCalendarName] = useState(initial.calendarName || "Google Calendar");
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(initial.lastSyncAt);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<CalendarSyncReport | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const handleSyncUrl = async () => {
    const url = icsUrl.trim();
    if (!url) {
      setErrorMsg("Paste your Google Calendar secret iCal (.ics) URL first.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setReport(null);
    try {
      const res = await calendarSyncUrl(url, calendarName.trim() || "Google Calendar");
      const now = new Date().toISOString();
      setLastSyncAt(now);
      setReport(res);
      saveCalConfig({ icsUrl: url, calendarName: calendarName.trim() || "Google Calendar", lastSyncAt: now });
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (file: File) => {
    setBusy(true);
    setErrorMsg(null);
    setReport(null);
    try {
      const text = await file.text();
      const res = await calendarImportIcs(text, calendarName.trim() || "Google Calendar");
      setReport(res);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExportIcs = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const ics = await calendarExportIcs();
      const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "nei-calendar.ics";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Google Calendar Integration"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Calendar size={16} aria-hidden="true" />
            Google Calendar
          </h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="modal-body">
          <p className="workspace-meta">
            In Google Calendar: <strong>Settings → your calendar → Integrate calendar → Secret address in iCal format</strong>.
          </p>
          {lastSyncAt && <p className="workspace-meta">Last synced: {lastSyncAt}</p>}
          {errorMsg && (
            <p className="error-text" role="alert">
              {errorMsg}
            </p>
          )}
          {report && (
            <p className="workspace-meta">
              Synced: {report.parsed} parsed · {report.created} created · {report.updated} updated ·{" "}
              {report.skipped} unchanged
            </p>
          )}

          <label className="field-label" htmlFor="gcal-name">
            Calendar Label
          </label>
          <input
            id="gcal-name"
            type="text"
            className="text-input"
            value={calendarName}
            onChange={(e) => setCalendarName(e.target.value)}
            placeholder="Google Calendar"
          />

          <label className="field-label" htmlFor="gcal-url">
            Secret iCal (.ics) URL
          </label>
          <input
            id="gcal-url"
            type="text"
            className="text-input"
            value={icsUrl}
            onChange={(e) => setIcsUrl(e.target.value)}
            placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
          />

          <input
            ref={fileRef}
            type="file"
            accept=".ics,text/calendar"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportFile(f);
              e.target.value = "";
            }}
          />

          <div className="modal-actions" style={{ flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={13} aria-hidden="true" style={{ marginRight: 4 }} />
              Import .ics
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => void handleExportIcs()}
            >
              <Download size={13} aria-hidden="true" style={{ marginRight: 4 }} />
              Export .ics
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => void handleSyncUrl()}
            >
              {busy ? "Syncing…" : "Sync Google Calendar"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
