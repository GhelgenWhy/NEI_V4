import { beforeEach, describe, expect, it } from "vitest";
import { formatCountdown, useRemindersStore } from "./remindersStore";

describe("remindersStore", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useRemindersStore.setState({ timers: [], reminders: [], alerts: [], soundEnabled: true });
  });

  it("ticks countdown timers and fires alert when finished", () => {
    const start = 1_700_000_000_000;
    useRemindersStore.getState().addTimer("Focus", 10, true);
    const id = useRemindersStore.getState().timers[0].id;
    useRemindersStore.setState((s) => ({
      timers: s.timers.map((t) => (t.id === id ? { ...t, endsAt: start + 10_000 } : t)),
    }));

    const mid = useRemindersStore.getState().tick(start + 4_000);
    expect(mid).toHaveLength(0);
    expect(useRemindersStore.getState().timers[0].remainingSec).toBe(6);
    expect(formatCountdown(6)).toBe("00:06");

    const done = useRemindersStore.getState().tick(start + 10_500);
    expect(done).toHaveLength(1);
    expect(done[0].kind).toBe("timer");
    expect(useRemindersStore.getState().alerts).toHaveLength(1);
  });

  it("fires due reminders and supports snooze", () => {
    const now = Date.now();
    useRemindersStore.getState().addReminder("Call", new Date(now - 1000).toISOString());
    const fired = useRemindersStore.getState().tick(now);
    expect(fired).toHaveLength(1);
    expect(fired[0].title).toBe("Call");

    const alertId = useRemindersStore.getState().alerts[0].id;
    useRemindersStore.getState().snoozeAlert(alertId, 10);
    expect(useRemindersStore.getState().alerts).toHaveLength(0);
    expect(useRemindersStore.getState().reminders.filter((r) => !r.fired)).toHaveLength(1);
  });
});
