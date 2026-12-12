# NEI v4 — Architecture

> **Status:** Planned target architecture (currently in Stage 0 bootstrap). This document defines the architectural contract from `AGENTS.md`; unimplemented components are marked as planned.

## 1. Modular Monolith Overview

NEI v4 is a local-first desktop application structured as a single modular monolith with a shared Rust domain core (`crates/nei-core`). Both the Tauri desktop backend (`src-tauri`) and the external agent interfaces (`crates/nei-cli` and stdio MCP server) call the same domain services.

```text
React UI (Vite / TS / @xyflow/react)
   │
   │ Tauri IPC commands (JSON DTOs)
   ▼
src-tauri (Desktop Host) ──┐
                           ├──► crates/nei-core (Domain Services)
crates/nei-cli ────────────┘       │
(CLI + MCP stdio)                  ├──► Validation, DAG checks, State Engine
                                   ├──► Transactions, Revisions, Change Sets
                                   └──► SQLite (WAL + FTS5) + Local Attachments
```

### Planned Workspace Boundaries

| Component | Path | Responsibility | Status |
|---|---|---|---|
| Shared Rust Core | `crates/nei-core` | Domain models, SQLite migrations, repositories, DAG/state rules, proposals, export/backup | Planned (Stage 1+) |
| CLI & MCP Adapter | `crates/nei-cli` | Local CLI commands and stdio MCP server over `nei-core` | Planned (Stage 5) |
| Desktop Host | `src-tauri` | Tauri 2 windowing, command bindings, local vault settings | Stage 0 bootstrap |
| Frontend UI | `src` | React 18/19 + TypeScript strict UI, React Flow canvas, Zustand transient state | Stage 0 bootstrap |

## 2. Database Choice: `rusqlite` over `sqlx`

NEI v4 uses **`rusqlite`** (with bundled SQLite) rather than `sqlx`:

- **Zero compile-time DB server / macro coupling:** `sqlx` compile-time query macros require an accessible database file or offline macro cache during builds, adding friction across workspaces and CI. `rusqlite` compiles directly against bundled SQLite with no external daemon or macro pre-step.
- **Bundled SQLite + FTS5 guarantees:** Bundling SQLite ensures consistent SQLite version and FTS5 full-text search availability on Windows 11 regardless of system libraries.
- **Synchronous embedded WAL access:** Local desktop and CLI operations run against a single local file; synchronous transactions with `busy_timeout = 5000` keep transactional logic (DAG cycle checks, revision increments, change-log writes) straightforward and deterministic.
- **Native Online Backup API:** `rusqlite::backup::Backup` exposes SQLite's online backup API directly, enabling safe consistent snapshots of an active WAL-mode database without copying raw `.db` / `-wal` / `-shm` files unsafely.

## 3. Single Source of Truth Invariant

- **SQLite is the sole source of truth** for entities, relations, task details, documents, attachment metadata, workspaces, canvas coordinates, change history, proposals, and settings.
- **Zustand stores only transient UI state** (active selection, modal/overlay state, filter drafts, panel collapse/widths, drag/hover state). React state must never act as a second persistent database or diverge from SQLite revisions.
- **One UUID, multiple views:** An entity has one canonical record and stable UUID. Displaying it on multiple boards or lists references that single entity rather than duplicating it. Board-specific coordinates (`canvas_positions`) and viewport state (`workspaces`) belong to the board, not the entity.
- **Markdown is an interchange/document format**, stored in `documents` or imported/exported, never the source of truth for project/task state.

## 4. Concurrency & External Agent Synchronization

Both the desktop app and external CLI/MCP processes may access the same vault SQLite file concurrently:

- **Connection pragmas on every connection:**
  - `PRAGMA foreign_keys = ON;`
  - `PRAGMA journal_mode = WAL;`
  - `PRAGMA busy_timeout = 5000;`
- **Shared service gate:** External agents interact exclusively through `crates/nei-core` services (via CLI or MCP stdio), never via arbitrary SQL or direct filesystem writes to the vault.
- **Optimistic concurrency:** Entity mutations accept `expected_revision`; stale revisions return a `CONFLICT` error instead of silently overwriting manual or concurrent edits.
- **UI sync via revision/change-set polling:** Because an external CLI or MCP process runs outside Tauri's process boundary, it cannot emit in-process Tauri events directly to the frontend. The UI polls the vault's latest revision / `change_sets` sequence periodically (e.g., every 1–2 seconds, and immediately on window focus) to refresh visible state cleanly.

## 5. Time & Date Representation

- **Timestamps in UTC:** All point-in-time timestamps (`created_at`, `updated_at`, `archived_at`, `due_at`, `scheduled_at`, `waiting_until`, `completed_at`, `change_sets.timestamp`, `proposals.created_at`, `proposals.applied_at`) are stored in UTC (ISO-8601 RFC 3339).
- **Separate date-only fields:** Calendar dates without a specific time of day (e.g., `task_details.due_date`) are stored separately from UTC timestamps (`due_at`) to avoid timezone midnight shifts across travel or DST changes.
- **Local conversion at display/rule evaluation:** The UI converts UTC timestamps to the user's local timezone for rendering and calendar boundary checks (such as Today / overdue evaluation).
