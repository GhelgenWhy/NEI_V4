# NEI v4 — Domain Model

> **Status:** Domain specification from `AGENTS.md` §4. Implementation of migrations, repositories, and state engine is scheduled for Stage 1.

## 1. Entity Types (15)

| Type | Meaning |
|---|---|
| `area` | Ongoing area of life or responsibility (non-completable) |
| `goal` | Desired outcome and criteria for achievement |
| `project` | Bounded outcome with an explicit status |
| `task` | Standalone executable action |
| `skill` | Competency and mastery level backed by evidence |
| `knowledge` | Concept, fact, or learning material |
| `note` | Freeform note or unstructured capture |
| `resource` | Link, book, file, or repository |
| `event` | Event anchored in time |
| `log` | Factual audit or historical record |
| `decision` | Decision, rationale, and consequences |
| `person` | Contact (optional, private) |
| `habit` | Recurring action |
| `metric` | Definition of a measurable indicator |
| `constraint` | Constraint, condition, deadline, or blocker |

Users are never forced to classify every capture immediately; `inbox` is a status/state for unprocessed items rather than a separate entity type.

## 2. Relation Types (10) & Graph Invariants

| Relation | Direction (`source_id` → `target_id`) | Semantics & Constraints |
|---|---|---|
| `contains` | Parent → Child entity | Structural hierarchy; **must be acyclic (DAG)**; multiple parents allowed without duplicating the entity |
| `contributes_to` | Project / Action → Goal | Alignment toward a goal |
| `depends_on` | Task → Prerequisite task | **Task-to-task only**; **must be acyclic (DAG)** |
| `relates_to` | Entity ↔ Entity | General semantic link (displayed symmetrically in UI; cycles allowed) |
| `requires` | Project → Skill / Resource / Constraint | Capability or prerequisite requirement |
| `uses` | Project / Task → Resource | Resource utilization |
| `evidence_for` | Log / Project → Skill or Knowledge/Fact | Supporting proof or observation |
| `recorded_in` | Event / Action → Log | Audit trail link |
| `decided_by` | Project / Task → Decision | Governing decision |
| `constrained_by` | Entity → Constraint | Explicit blocker or limiting condition |

### Graph Enforcement Rules

- **Transactional DAG checks:** Before inserting `contains` or `depends_on`, the domain service traverses the graph inside the transaction and rejects cycles with a `CYCLE` error.
- **Bounded traversal:** All graph queries use a `visited` set plus explicit depth and node-count limits.
- **Uniqueness:** `(source_id, target_id, type)` is unique in `relations`.

## 3. Lifecycle Statuses, Availability & Next Action

### Task Statuses (Manual / Stored)

`inbox`, `todo`, `in_progress`, `waiting`, `done`, `cancelled`

### Project Statuses (Manual / Stored)

`active`, `on_hold`, `waiting`, `completed`, `cancelled`, `archived`

- Project completion is always an explicit user action, never auto-triggered by completing child tasks.
- Task progress on a project is displayed as a count (e.g., `done / total`), not an artificial percentage of goal attainment.

### Computed Task Availability

Availability is derived from stored state, dependencies, constraints, and schedule—never stored as a second conflicting manual status:

| Computed State | Condition |
|---|---|
| `Archived` | Entity has `archived_at` set |
| `Done` | Status is `done` |
| `Cancelled` | Status is `cancelled` |
| `Inbox` | Status is `inbox` (not archived) |
| `Waiting` | Status is `waiting` (excluded from `Ready`; if `waiting_until` has passed, surface a check-in reminder without auto-completing) |
| `Blocked` | Status is `todo` or `in_progress`, and at least one `depends_on` prerequisite is not `done` (including `cancelled` prerequisites, which must be explicitly removed or replaced) OR an active `constrained_by` blocker exists |
| `ScheduledFuture` | Status is `todo` or `in_progress`, unblocked, and `scheduled_at` is in the future |
| `Ready` | Not archived, status is `todo` or `in_progress`, all `depends_on` prerequisites are `done`, no active blocker, and `scheduled_at` (if set) is reached |

Reopening a `done` task recalculates dependent availability; already-`done` dependents are not silently reopened (surface a warning instead).

### Deterministic Next Action Selection

For a project, the next action is either:
1. A user-selected `Ready` task, or
2. The first deterministic candidate from the project's `Ready` tasks ordered by:
   1. `priority ASC NULLS LAST` (where `1` is highest priority through `4`, unset `NULL` last)
   2. Effective deadline (`due_at` / `due_date`) `ASC NULLS LAST`
   3. `created_at ASC`
   4. `id ASC`

The UI explains why the candidate was chosen (or why none is available: blocked, waiting, or no tasks).

## 4. Core SQLite Schema (`AGENTS.md` §4.2)

Schema changes are applied via versioned migrations only.

| Table | Columns |
|---|---|
| `entities` | `id` PK, `type`, `title`, `description`, `status`, `priority`, `properties_json`, `created_at`, `updated_at`, `archived_at` (nullable), `revision` |
| `relations` | `id` PK, `source_id` FK, `target_id` FK, `type`, `properties_json`, `created_at` |
| `task_details` | `entity_id` PK/FK, `due_date`?, `due_at`?, `scheduled_at`?, `estimate_min`?, `waiting_reason`?, `waiting_until`?, `completed_at`? |
| `documents` | `entity_id` PK/FK, `markdown`, `revision` |
| `attachments` | `id` PK, `entity_id` FK, `relative_path`, `original_name`, `mime`, `size`, `sha256` |
| `workspaces` | `id` PK, `name`, `mode`, `root_entity_id`?, `query_json`, `viewport_json` |
| `canvas_positions` | `workspace_id` FK, `entity_id` FK, `x`, `y`, `width`?, `height`?, `pinned`, `PRIMARY KEY(workspace_id, entity_id)` |
| `change_sets` | `id` PK, `actor_type`, `actor_id`, `source_ref`?, `timestamp`, `summary` |
| `change_log` | `id` PK, `change_set_id` FK, `entity_or_relation_id`, `operation`, `before_json`, `after_json` |
| `proposals` | `id` PK, `actor_id`, `source_ref`?, `operations_json`, `status`, `created_at`, `applied_at`? |
| `settings` | `key` PK, `value_json` |

### Required Indexes & Constraints

- Index on `entities(type, status, archived_at)`
- Index on `relations(source_id, type)`
- Index on `relations(target_id, type)`
- Unique constraint on `relations(source_id, target_id, type)`
- Index on `task_details(due_at)`
- FTS5 virtual table / index for `entities.title`, `entities.description`, and `documents.markdown` (Stage 4)

Deferred extension tables (`metric_values`, `recurrences`, `habit_occurrences`, `agent_runs`, `saved_views`) will only be added in later stages alongside their active scenarios.
