import { useCallback, useEffect, useState } from "react";
import {
  entityCreate,
  entityList,
  formatApiError,
  habitListOccurrences,
  habitRecordOccurrence,
  metricListValues,
  metricRecordValue,
  reviewsDue,
  skillsOverview,
  skillUpdateAssessment,
  type Entity,
  type HabitOccurrence,
  type MetricValueRecord,
  type ReviewDueItem,
  type SkillLevel,
  type SkillOverviewItem,
} from "../../api/tauri";
import { useUiStore } from "../../state/uiStore";
import { useViewFiltersStore, type KbTab } from "../../state/viewFiltersStore";

const SKILL_LEVELS: SkillLevel[] = [
  "unknown",
  "familiar",
  "understood",
  "applied",
  "independent",
];

function todayDateStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function MetricSparkline({ values }: { values: MetricValueRecord[] }) {
  if (values.length < 2) {
    return null;
  }
  const nums = values.map((v) => v.value);
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min || 1;
  const w = 180;
  const h = 42;
  const points = nums
    .map((v, i) => {
      const x = (i / (nums.length - 1)) * (w - 8) + 4;
      const y = h - 4 - ((v - min) / span) * (h - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg width={w} height={h} aria-label="Metric trend chart" role="img">
      <polyline
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2"
        points={points}
      />
    </svg>
  );
}

export function SkillsView() {
  const dataVersion = useUiStore((s) => s.dataVersion);
  const setSelectedEntityId = useUiStore((s) => s.setSelectedEntityId);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const tab = useViewFiltersStore((s) => s.filters.skillsTab);
  const setTab = useViewFiltersStore((s) => s.setSkillsTab);
  const [skills, setSkills] = useState<SkillOverviewItem[]>([]);
  const [habits, setHabits] = useState<Entity[]>([]);
  const [habitLogs, setHabitLogs] = useState<Record<string, HabitOccurrence[]>>({});
  const [metrics, setMetrics] = useState<Entity[]>([]);
  const [metricLogs, setMetricLogs] = useState<Record<string, MetricValueRecord[]>>({});
  const [metricDrafts, setMetricDrafts] = useState<Record<string, string>>({});
  const [decisions, setDecisions] = useState<Entity[]>([]);
  const [dueReviews, setDueReviews] = useState<ReviewDueItem[]>([]);
  const [peopleAndResources, setPeopleAndResources] = useState<Entity[]>([]);

  const [newTitle, setNewTitle] = useState("");
  const [newKind, setNewKind] = useState<"skill" | "habit" | "metric" | "decision" | "constraint" | "person" | "resource">("skill");
  const [newUnit, setNewUnit] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [sk, hb, mt, dc, due, pr] = await Promise.all([
        skillsOverview(),
        entityList({ types: ["habit"], limit: 200 }),
        entityList({ types: ["metric"], limit: 200 }),
        entityList({ types: ["decision", "constraint"], limit: 200 }),
        reviewsDue(),
        entityList({ types: ["person", "resource"], limit: 200 }),
      ]);
      setSkills(sk);
      setHabits(hb);
      setMetrics(mt);
      setDecisions(dc);
      setDueReviews(due);
      setPeopleAndResources(pr);

      const hEntries = await Promise.all(
        hb.map(async (h) => [h.id, await habitListOccurrences(h.id, 14)] as const),
      );
      setHabitLogs(Object.fromEntries(hEntries));

      const mEntries = await Promise.all(
        mt.map(async (m) => [m.id, await metricListValues(m.id, 30)] as const),
      );
      setMetricLogs(Object.fromEntries(mEntries));
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    setErrorMsg(null);
    try {
      const props =
        newKind === "metric" && newUnit.trim()
          ? { unit: newUnit.trim() }
          : undefined;
      const created = await entityCreate({
        type: newKind,
        title,
        properties_json: props,
      });
      setNewTitle("");
      setNewUnit("");
      setSelectedEntityId(created.id);
      bumpDataVersion();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  };

  const tabDefs: Array<{ id: KbTab; label: string }> = [
    { id: "skills", label: `Skills (${skills.length})` },
    { id: "habits", label: `Habits (${habits.length})` },
    { id: "metrics", label: `Metrics (${metrics.length})` },
    { id: "decisions", label: `Decisions & Constraints (${decisions.length})` },
    { id: "people", label: `People & Resources (${peopleAndResources.length})` },
  ];

  return (
    <div className="view-stack">
      <div className="view-toolbar">
        <div className="filter-tabs" role="tablist" aria-label="Knowledge base domains">
          {tabDefs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`filter-tab ${tab === t.id ? "is-active" : ""}`}
              onClick={() => {
                setTab(t.id);
                if (t.id === "skills") setNewKind("skill");
                else if (t.id === "habits") setNewKind("habit");
                else if (t.id === "metrics") setNewKind("metric");
                else if (t.id === "decisions") setNewKind("decision");
                else setNewKind("resource");
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <form className="field-row" onSubmit={handleCreate}>
        <select
          className="graph-select"
          value={newKind}
          onChange={(e) => setNewKind(e.target.value as typeof newKind)}
          aria-label="New KB item type"
        >
          <option value="skill">skill</option>
          <option value="habit">habit</option>
          <option value="metric">metric</option>
          <option value="decision">decision</option>
          <option value="constraint">constraint</option>
          <option value="person">person</option>
          <option value="resource">resource</option>
        </select>
        <input
          className="text-input"
          placeholder={`Add ${newKind}...`}
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          aria-label="New KB item title"
        />
        {newKind === "metric" && (
          <input
            className="graph-input"
            placeholder="unit (e.g. hrs)"
            value={newUnit}
            onChange={(e) => setNewUnit(e.target.value)}
          />
        )}
        <button type="submit" className="btn-primary">
          + Add
        </button>
      </form>

      {errorMsg && (
        <p className="error-text" role="alert">
          {errorMsg}
        </p>
      )}

      {tab === "skills" && (
        <ul className="entity-list">
          {skills.length === 0 ? (
            <p className="workspace-meta">No skills recorded yet.</p>
          ) : (
            skills.map((item) => (
              <li key={item.skill.id} className="entity-row">
                <div className="entity-row-main">
                  <button
                    type="button"
                    className="entity-title-btn"
                    onClick={() => setSelectedEntityId(item.skill.id)}
                  >
                    {item.skill.title}
                  </button>
                  <div className="entity-meta-row">
                    <span className="status-badge">{item.level}</span>
                    {item.assessed_at && (
                      <span className="workspace-meta">assessed {item.assessed_at.slice(0, 10)}</span>
                    )}
                    <span className="workspace-meta">{item.evidence.length} evidence link(s)</span>
                  </div>
                  {item.evidence.length > 0 && (
                    <div className="entity-reasons">
                      Evidence: {item.evidence.map((e) => e.title).join(", ")}
                    </div>
                  )}
                </div>
                <div className="entity-row-actions">
                  <select
                    className="graph-select"
                    value={item.level}
                    aria-label={`Skill level for ${item.skill.title}`}
                    onChange={async (e) => {
                      try {
                        await skillUpdateAssessment(
                          item.skill.id,
                          e.target.value as SkillLevel,
                          item.skill.revision,
                        );
                        bumpDataVersion();
                      } catch (err) {
                        setErrorMsg(formatApiError(err));
                      }
                    }}
                  >
                    {SKILL_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                </div>
              </li>
            ))
          )}
        </ul>
      )}

      {tab === "habits" && (
        <ul className="entity-list">
          {habits.length === 0 ? (
            <p className="workspace-meta">No habits defined yet.</p>
          ) : (
            habits.map((habit) => {
              const logs = habitLogs[habit.id] ?? [];
              return (
                <li key={habit.id} className="entity-row">
                  <div className="entity-row-main">
                    <button
                      type="button"
                      className="entity-title-btn"
                      onClick={() => setSelectedEntityId(habit.id)}
                    >
                      {habit.title}
                    </button>
                    <div className="entity-reasons">
                      Recent: {logs.length === 0
                        ? "no occurrences logged"
                        : logs
                            .slice(0, 5)
                            .map((l) => `${l.occurred_date}:${l.status}`)
                            .join(", ")}
                    </div>
                  </div>
                  <div className="entity-row-actions">
                    <button
                      type="button"
                      className="graph-btn graph-btn-accent"
                      onClick={async () => {
                        await habitRecordOccurrence(habit.id, todayDateStr(), "done");
                        bumpDataVersion();
                      }}
                    >
                      Done Today
                    </button>
                    <button
                      type="button"
                      className="graph-btn"
                      onClick={async () => {
                        await habitRecordOccurrence(habit.id, todayDateStr(), "skipped");
                        bumpDataVersion();
                      }}
                    >
                      Skip
                    </button>
                  </div>
                </li>
              );
            })
          )}
        </ul>
      )}

      {tab === "metrics" && (
        <ul className="entity-list">
          {metrics.length === 0 ? (
            <p className="workspace-meta">No metrics defined yet.</p>
          ) : (
            metrics.map((metric) => {
              const vals = metricLogs[metric.id] ?? [];
              const unit =
                typeof metric.properties_json.unit === "string"
                  ? metric.properties_json.unit
                  : "";
              const latest = vals[vals.length - 1];
              return (
                <li key={metric.id} className="entity-row">
                  <div className="entity-row-main">
                    <button
                      type="button"
                      className="entity-title-btn"
                      onClick={() => setSelectedEntityId(metric.id)}
                    >
                      {metric.title} {unit ? `(${unit})` : ""}
                    </button>
                    <div className="entity-meta-row">
                      <span className="workspace-meta">
                        {latest
                          ? `Latest: ${latest.value}${unit ? ` ${unit}` : ""} (${latest.source})`
                          : "No measurements recorded"}
                      </span>
                    </div>
                    <MetricSparkline values={vals} />
                  </div>
                  <form
                    className="entity-row-actions"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const num = Number(metricDrafts[metric.id]);
                      if (!Number.isFinite(num)) return;
                      await metricRecordValue(metric.id, num, "manual");
                      setMetricDrafts((prev) => ({ ...prev, [metric.id]: "" }));
                      bumpDataVersion();
                    }}
                  >
                    <input
                      className="graph-input"
                      style={{ width: "80px" }}
                      placeholder="Value"
                      value={metricDrafts[metric.id] ?? ""}
                      onChange={(e) =>
                        setMetricDrafts((prev) => ({
                          ...prev,
                          [metric.id]: e.target.value,
                        }))
                      }
                      aria-label={`Log value for ${metric.title}`}
                    />
                    <button type="submit" className="graph-btn">
                      Log
                    </button>
                  </form>
                </li>
              );
            })
          )}
        </ul>
      )}

      {tab === "decisions" && (
        <div className="view-stack">
          {dueReviews.length > 0 && (
            <section className="view-section" aria-label="Due reviews">
              <h2 className="view-section-title">Reviews Due ({dueReviews.length})</h2>
              <ul className="entity-list">
                {dueReviews.map((d) => (
                  <li key={d.entity.id} className="entity-row">
                    <div className="entity-row-main">
                      <button
                        type="button"
                        className="entity-title-btn"
                        onClick={() => setSelectedEntityId(d.entity.id)}
                      >
                        [{d.entity.type}] {d.entity.title}
                      </button>
                      <div className="entity-meta-row">
                        <span className="status-badge state-waiting">review due</span>
                        {d.source && <span className="workspace-meta">source: {d.source}</span>}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <ul className="entity-list">
            {decisions.map((item) => (
              <li key={item.id} className="entity-row">
                <div className="entity-row-main">
                  <button
                    type="button"
                    className="entity-title-btn"
                    onClick={() => setSelectedEntityId(item.id)}
                  >
                    [{item.type}] {item.title}
                  </button>
                  {item.description && (
                    <div className="entity-reasons">{item.description}</div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === "people" && (
        <ul className="entity-list">
          {peopleAndResources.length === 0 ? (
            <p className="workspace-meta">No contacts or resources recorded yet.</p>
          ) : (
            peopleAndResources.map((item) => (
              <li key={item.id} className="entity-row">
                <div className="entity-row-main">
                  <button
                    type="button"
                    className="entity-title-btn"
                    onClick={() => setSelectedEntityId(item.id)}
                  >
                    [{item.type}] {item.title}
                  </button>
                  {item.description && (
                    <div className="entity-reasons">{item.description}</div>
                  )}
                </div>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
