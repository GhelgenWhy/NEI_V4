import { create } from "zustand";

const STORAGE_KEY = "nei_v4_reminders_v1";

export interface TimerItem {
  id: string;
  label: string;
  durationSec: number;
  remainingSec: number;
  endsAt: number | null;
  running: boolean;
  fired: boolean;
  entityId?: string | null;
}

export interface ReminderItem {
  id: string;
  title: string;
  remindAt: string; // ISO UTC
  fired: boolean;
  entityId?: string | null;
}

export interface ActiveAlert {
  id: string;
  kind: "timer" | "reminder";
  title: string;
  body: string;
  entityId?: string | null;
}

interface PersistedReminders {
  timers: TimerItem[];
  reminders: ReminderItem[];
  soundEnabled: boolean;
}

function loadState(): PersistedReminders {
  const empty: PersistedReminders = { timers: [], reminders: [], soundEnabled: true };
  if (typeof window === "undefined") return empty;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<PersistedReminders>;
    return {
      timers: Array.isArray(parsed.timers) ? parsed.timers : [],
      reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
      soundEnabled: parsed.soundEnabled !== false,
    };
  } catch {
    return empty;
  }
}

function persist(timers: TimerItem[], reminders: ReminderItem[], soundEnabled: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ timers, reminders, soundEnabled }));
  } catch {
    // ignore storage errors
  }
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

interface RemindersStoreState {
  timers: TimerItem[];
  reminders: ReminderItem[];
  alerts: ActiveAlert[];
  soundEnabled: boolean;
  modalOpen: boolean;
  setModalOpen: (open: boolean) => void;
  setSoundEnabled: (enabled: boolean) => void;
  addTimer: (label: string, durationSec: number, autoStart?: boolean, entityId?: string | null) => void;
  toggleTimer: (id: string) => void;
  resetTimer: (id: string) => void;
  removeTimer: (id: string) => void;
  addReminder: (title: string, remindAtIso: string, entityId?: string | null) => void;
  removeReminder: (id: string) => void;
  snoozeAlert: (alertId: string, minutes?: number) => void;
  dismissAlert: (alertId: string) => void;
  pushAlert: (alert: ActiveAlert) => void;
  tick: (nowMs?: number) => ActiveAlert[];
}

const initial = loadState();

export const useRemindersStore = create<RemindersStoreState>((set, get) => ({
  timers: initial.timers,
  reminders: initial.reminders,
  alerts: [],
  soundEnabled: initial.soundEnabled,
  modalOpen: false,

  setModalOpen: (open) => set({ modalOpen: open }),
  setSoundEnabled: (enabled) =>
    set((s) => {
      persist(s.timers, s.reminders, enabled);
      return { soundEnabled: enabled };
    }),

  addTimer: (label, durationSec, autoStart = true, entityId = null) =>
    set((s) => {
      const safeSec = Math.max(5, Math.round(durationSec));
      const now = Date.now();
      const item: TimerItem = {
        id: uid("tmr"),
        label: label.trim() || `${Math.round(safeSec / 60)}m Timer`,
        durationSec: safeSec,
        remainingSec: safeSec,
        endsAt: autoStart ? now + safeSec * 1000 : null,
        running: autoStart,
        fired: false,
        entityId,
      };
      const timers = [item, ...s.timers];
      persist(timers, s.reminders, s.soundEnabled);
      return { timers };
    }),

  toggleTimer: (id) =>
    set((s) => {
      const now = Date.now();
      const timers = s.timers.map((t) => {
        if (t.id !== id) return t;
        if (t.running) {
          const rem = t.endsAt ? Math.max(0, Math.ceil((t.endsAt - now) / 1000)) : t.remainingSec;
          return { ...t, running: false, endsAt: null, remainingSec: rem };
        }
        const rem = t.remainingSec > 0 ? t.remainingSec : t.durationSec;
        return { ...t, running: true, fired: false, remainingSec: rem, endsAt: now + rem * 1000 };
      });
      persist(timers, s.reminders, s.soundEnabled);
      return { timers };
    }),

  resetTimer: (id) =>
    set((s) => {
      const timers = s.timers.map((t) =>
        t.id === id
          ? { ...t, running: false, fired: false, endsAt: null, remainingSec: t.durationSec }
          : t,
      );
      persist(timers, s.reminders, s.soundEnabled);
      return { timers };
    }),

  removeTimer: (id) =>
    set((s) => {
      const timers = s.timers.filter((t) => t.id !== id);
      persist(timers, s.reminders, s.soundEnabled);
      return { timers };
    }),

  addReminder: (title, remindAtIso, entityId = null) =>
    set((s) => {
      const item: ReminderItem = {
        id: uid("rem"),
        title: title.trim() || "Reminder",
        remindAt: remindAtIso,
        fired: false,
        entityId,
      };
      const reminders = [...s.reminders, item].sort((a, b) => a.remindAt.localeCompare(b.remindAt));
      persist(s.timers, reminders, s.soundEnabled);
      return { reminders };
    }),

  removeReminder: (id) =>
    set((s) => {
      const reminders = s.reminders.filter((r) => r.id !== id);
      persist(s.timers, reminders, s.soundEnabled);
      return { reminders };
    }),

  pushAlert: (alert) =>
    set((s) => {
      if (s.alerts.some((a) => a.id === alert.id)) return s;
      return { alerts: [alert, ...s.alerts] };
    }),

  dismissAlert: (alertId) =>
    set((s) => ({ alerts: s.alerts.filter((a) => a.id !== alertId) })),

  snoozeAlert: (alertId, minutes = 10) => {
    const target = get().alerts.find((a) => a.id === alertId);
    if (!target) return;
    const nextIso = new Date(Date.now() + minutes * 60_000).toISOString();
    set((s) => {
      const reminders = [
        ...s.reminders,
        {
          id: uid("rem"),
          title: target.title,
          remindAt: nextIso,
          fired: false,
          entityId: target.entityId ?? null,
        },
      ];
      persist(s.timers, reminders, s.soundEnabled);
      return {
        reminders,
        alerts: s.alerts.filter((a) => a.id !== alertId),
      };
    });
  },

  tick: (nowMs = Date.now()) => {
    const s = get();
    const newlyFired: ActiveAlert[] = [];
    let changed = false;

    const timers = s.timers.map((t) => {
      if (!t.running || !t.endsAt) return t;
      const rem = Math.max(0, Math.ceil((t.endsAt - nowMs) / 1000));
      if (rem === 0) {
        changed = true;
        if (!t.fired) {
          newlyFired.push({
            id: `alert-${t.id}-${nowMs}`,
            kind: "timer",
            title: t.label,
            body: "Timer finished",
            entityId: t.entityId ?? null,
          });
        }
        return { ...t, running: false, endsAt: null, remainingSec: 0, fired: true };
      }
      if (rem !== t.remainingSec) {
        changed = true;
        return { ...t, remainingSec: rem };
      }
      return t;
    });

    const reminders = s.reminders.map((r) => {
      if (r.fired) return r;
      const ts = Date.parse(r.remindAt);
      if (Number.isFinite(ts) && ts <= nowMs) {
        changed = true;
        newlyFired.push({
          id: `alert-${r.id}`,
          kind: "reminder",
          title: r.title,
          body: "Scheduled reminder",
          entityId: r.entityId ?? null,
        });
        return { ...r, fired: true };
      }
      return r;
    });

    if (changed || newlyFired.length > 0) {
      persist(timers, reminders, s.soundEnabled);
      set({
        timers,
        reminders,
        alerts: newlyFired.length > 0 ? [...newlyFired, ...s.alerts] : s.alerts,
      });
    }
    return newlyFired;
  },
}));

export function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
