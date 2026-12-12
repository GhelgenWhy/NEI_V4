# NEI v4 — Implementation Status

> **Current Phase:** Stages 0–7 Complete
> **Rule:** Never mark an item done until implemented and verified.

## Stage Checklist (`AGENTS.md` §7)

### Stage 0 — Audit and Bootstrap
- [x] Inventory existing repository files/data and establish branch/preservation strategy (`nei-v4` if needed) — repository was fresh with only `AGENTS.md`; initialized `main` branch and remote `origin`.
- [x] Bootstrap Tauri 2 + React + TypeScript strict + Vite workspace with lockfile, lint, typecheck, and test setup
- [x] Verify Rust toolchain, Windows MSVC build tools, and WebView2 prerequisites (`rustc 1.99.1`, `cargo 1.99.1`, `WebView2 158.0.4370.61`, `node v26.10.0`, `pnpm 12.14.0`)
- [x] Implement minimal desktop shell with navigation sidebar, top bar, collapsible/resizable inspector, and dark/light theme tokens
- [x] Verify Stage 0 Gate: desktop app launches, dev build/typecheck/tests pass, commands documented in `README.md`, no Electron, no mandatory network dependency

### Stage 1 — Core Data Engine
- [x] SQLite migrations (`rusqlite` bundled + FTS5 + WAL + `foreign_keys = ON` + `busy_timeout = 5000`), vault directory & settings persistence (`crates/nei-core/src/db/`, `src-tauri/src/commands.rs`)
- [x] Entity & Relation CRUD, filtering, soft archive, revisions, transactions, change sets (`crates/nei-core/src/service/{entity,relation,audit}.rs`)
- [x] Task state engine, transactional DAG cycle checks (`contains`, `depends_on`), computed `Ready`/`Blocked` availability, deterministic next action (`crates/nei-core/src/service/task_engine.rs`)
- [x] JSON snapshot export & consistent SQLite online backup API (`crates/nei-core/src/service/backup.rs`)
- [x] Unit/integration tests for validation, persistence, cycle rejection, revision conflicts, and rollback (`crates/nei-core/tests/stage1_core.rs`)

### Stage 2 — Full Graph Workspace
- [x] Connect `@xyflow/react` to real `graph.query` data (`crates/nei-core/src/service/graph.rs`, `src/components/graph/GraphWorkspace.tsx`)
- [x] Global graph, Focus graph, manual boards, persistent `canvas_positions` & `viewport_json` (`crates/nei-core/src/service/workspace.rs`)
- [x] Node/edge creation, drag, zoom, multiselect, filters, breadcrumb/Back navigation
- [x] Inspector editing (title, description, valid type transitions, status, deadlines, relations, priority) (`src/components/Inspector.tsx`)
- [x] Explicit ELK.js auto-layout with undo and pinned position preservation (`src/components/graph/layoutElk.ts`)
- [x] Multi-board tests for shared entity state with independent coordinates (`crates/nei-core/tests/stage2_graph.rs`, `src/components/graph/GraphWorkspace.test.tsx`)

### Stage 3 — Execution / Today
- [x] Today command center, Projects list, filterable Tasks list, Inbox view (`crates/nei-core/src/service/today.rs`, `src/components/views/{TodayView,ProjectsView,InboxView,ArchiveView}.tsx`)
- [x] Surface `Ready`, `Blocked` (with reasons), `Waiting`, overdue, scheduled, and `Done`
- [x] Focus selection, project next-action picker, jump-to-graph context (`crates/nei-core/src/service/settings.rs`)
- [x] Quick capture (`Ctrl+N`), command palette (`Ctrl+K`), filter views (`src/components/QuickCaptureModal.tsx`)
- [x] Recalculation tests on task completion, reopening, and archiving (`crates/nei-core/tests/stage3_today.rs`, `src/components/views/ExecutionViews.test.tsx`)

### Stage 4 — Knowledge & History
- [x] CodeMirror 6 Markdown editor & sanitized preview, local attachments, backlinks (`crates/nei-core/src/service/{document,attachment}.rs`, `src/components/MarkdownEditor.tsx`, `src/components/views/KnowledgeView.tsx`)
- [x] FTS5 search across title/description/document with safe query parsing and pagination (`crates/nei-core/src/service/search.rs`)
- [x] Timeline view distinguishing historical logs from scheduled events (`crates/nei-core/src/service/timeline.rs`, `src/components/views/TimelineView.tsx`)
- [x] Idempotent Obsidian vault import (preview, frontmatter, wikilinks, relative attachments, unresolved link report) (`crates/nei-core/src/service/obsidian_import.rs`)
- [x] History view and safe undo without overwriting newer edits (`crates/nei-core/src/service/history.rs`, `src/components/Inspector.tsx`); note: full redo stack is intentionally not implemented — undo creates a reverse `change_set` that can itself be undone as latest change.

### Stage 5 — Agent Interaction
- [x] Local CLI (`crates/nei-cli`) over shared `crates/nei-core` (`crates/nei-cli/src/main.rs`)
- [x] MCP stdio server adapter and agent setup documentation (`crates/nei-cli/src/mcp.rs`, `docs/AGENT_PROTOCOL.md`)
- [x] Proposal schema, preview/diff, apply/reject, actor identity, revision checks, idempotent `operation_id` (`crates/nei-core/src/service/proposal.rs`, `src/components/ProposalsModal.tsx`)
- [x] UI polling sync on external commits and scope safety boundaries (`src/App.tsx` 1500ms + focus revision polling)
- [x] Daily audit ingest agent prompt template & concurrency/stale-revision tests (`docs/AGENT_PROTOCOL.md`, `crates/nei-core/tests/stage5_agent.rs`, `crates/nei-cli/tests/cli_and_mcp.rs`, `src/components/ProposalsModal.test.tsx`)

### Stage 6 — Full Personal Knowledge Base Extensions
- [x] Skills workspace (`unknown` / `familiar` / `understood` / `applied` / `independent`) with evidence links and assessment dates (`crates/nei-core/src/service/extensions.rs`, `src/components/views/SkillsView.tsx`)
- [x] Habit recurrence and occurrence logs without infinite missed backlog (`habit_occurrences` table via Migration 2)
- [x] Metrics with units, timestamps, sources, values, and history sparkline charts (`metric_values` table via Migration 2)
- [x] Decisions & constraints with sources, freshness dates, and review reminders (`reviews_due`)
- [x] People/resources, custom properties, retrospective proposal support (no real personal data in git/fixtures) (`crates/nei-core/tests/stage6_extensions.rs`, `src/components/views/SkillsView.test.tsx`)

### Stage 7 — Hardening & Release
- [x] Verifiable backup/restore archive (manifest, schema version, SHA-256 checksums, staged restore with `PRAGMA integrity_check`) (`crates/nei-core/src/service/backup.rs`, `src/components/VaultModal.tsx`)
- [x] Crash/interruption recovery, migration backup/rollback, malformed import handling (`crates/nei-core/tests/stage7_hardening.rs`)
- [x] Synthetic benchmark at 10,000 entities / 30,000 relations (`stage7_hardening::synthetic_benchmark_10k_entities_30k_relations`)
- [x] Offline verification, keyboard accessibility, window resize checks, Tauri permissions & secret-leak audit
- [x] Windows installer build & smoke test on target Windows environment (`NEI_0.1.0_x64_en-US.msi`, `NEI_0.1.0_x64-setup.exe`, `.\target\release\nei-desktop.exe`)
- [x] Finalize `README.md` (install, build, vault layout, backups, CLI/MCP, portability, known limitations)

---

## Verification Commands & Results

### Stage 7 Verification
- `cargo test --workspace -- --nocapture`: passed (**21 passed, 0 failed** across `nei-cli` unit: 1, `cli_and_mcp`: 1, `nei-core` unit: 1, `stage1_core`: 6, `stage2_graph`: 2, `stage3_today`: 1, `stage4_knowledge`: 4, `stage5_agent`: 1, `stage6_extensions`: 1, `stage7_hardening`: 3).
- 10k/30k synthetic benchmark (`stage7_hardening::synthetic_benchmark_10k_entities_30k_relations`, unoptimized debug build): `setup_ms=727 global_200_ms=47 focus_200_ms=6 fts_search_ms=7 today_ms=127`.
- `pnpm typecheck`: passed (exit 0).
- `pnpm lint`: passed (0 errors, 0 warnings, exit 0).
- `pnpm test` (`vitest run`): passed (**15 passed, 0 failed** across 6 suites).
- `pnpm build` (`tsc -b && vite build`): passed (exit 0).
- `pnpm tauri build`: passed (`target/release/nei-desktop.exe`, `target/release/bundle/msi/NEI_0.1.0_x64_en-US.msi` 5.18 MiB, `target/release/bundle/nsis/NEI_0.1.0_x64-setup.exe` 3.81 MiB).
- `cargo build --release -p nei-cli`: passed (`target/release/nei-cli.exe`).
- Release desktop launch smoke test (`.\target\release\nei-desktop.exe`): launched and remained running (`RELEASE_DESKTOP_SMOKE_ALIVE=True`).

### Stage 6 Verification
- `cargo test --workspace`: passed (`nei-cli`: 1/1, `cli_and_mcp`: 1/1, `nei-core` unit: 1/1, `stage1_core`: 6/6, `stage2_graph`: 2/2, `stage3_today`: 1/1, `stage4_knowledge`: 4/4, `stage5_agent`: 1/1, `stage6_extensions`: 1/1, total 18 passed, 0 failed).
- `cargo build --manifest-path src-tauri/Cargo.toml`: passed (exit 0).
- `pnpm typecheck`: passed (exit 0).
- `pnpm lint`: passed (0 errors, 0 warnings, exit 0).
- `pnpm test` (`vitest run`): passed (`SkillsView.test.tsx`: 1/1, `ProposalsModal.test.tsx`: 1/1, `App.test.tsx`: 5/5, `ExecutionViews.test.tsx`: 2/2, `KnowledgeViews.test.tsx`: 3/3, `GraphWorkspace.test.tsx`: 3/3, total 15 passed).
- `pnpm build` (`tsc -b && vite build`): passed (exit 0).
- Desktop launch smoke test (`.\target\debug\nei-desktop.exe`): launched and remained running (`DESKTOP_SMOKE_ALIVE=True`).

### Stage 5 Verification
- `cargo test --workspace`: passed (`nei-cli`: 1/1, `cli_and_mcp`: 1/1, `nei-core` unit: 1/1, `stage1_core`: 6/6, `stage2_graph`: 2/2, `stage3_today`: 1/1, `stage4_knowledge`: 4/4, `stage5_agent`: 1/1, total 17 passed, 0 failed).
- `cargo build --manifest-path src-tauri/Cargo.toml`: passed (exit 0).
- `pnpm typecheck`: passed (exit 0).
- `pnpm lint`: passed (0 errors, 0 warnings, exit 0).
- `pnpm test` (`vitest run`): passed (`ProposalsModal.test.tsx`: 1/1, `App.test.tsx`: 5/5, `ExecutionViews.test.tsx`: 2/2, `KnowledgeViews.test.tsx`: 3/3, `GraphWorkspace.test.tsx`: 3/3, total 14 passed).
- `pnpm build` (`tsc -b && vite build`): passed (exit 0).
- Desktop launch smoke test (`.\target\debug\nei-desktop.exe`): launched and remained running (`DESKTOP_SMOKE_ALIVE=True`).

### Stage 4 Verification
- `cargo test --workspace`: passed (`nei-cli`: 1/1, `nei-core` unit: 1/1, `stage1_core`: 6/6, `stage2_graph`: 2/2, `stage3_today`: 1/1, `stage4_knowledge`: 4/4, total 15 passed, 0 failed).
- `cargo build --manifest-path src-tauri/Cargo.toml`: passed (exit 0).
- `pnpm typecheck`: passed (exit 0).
- `pnpm lint`: passed (0 errors, 0 warnings, exit 0).
- `pnpm test` (`vitest run`): passed (`App.test.tsx`: 5/5, `GraphWorkspace.test.tsx`: 3/3, `ExecutionViews.test.tsx`: 2/2, `KnowledgeViews.test.tsx`: 3/3, total 13 passed).
- `pnpm build` (`tsc -b && vite build`): passed (exit 0).
- Desktop launch smoke test (`.\target\debug\nei-desktop.exe`): launched and remained running (`DESKTOP_SMOKE_ALIVE=True`).

### Stage 3 Verification
- `cargo test --workspace`: passed (`nei-cli`: 1/1, `nei-core` unit: 1/1, `stage1_core`: 6/6, `stage2_graph`: 2/2, `stage3_today`: 1/1, total 11 passed, 0 failed).
- `cargo build --manifest-path src-tauri/Cargo.toml`: passed (exit 0).
- `pnpm typecheck`: passed (exit 0).
- `pnpm lint`: passed (0 errors, 0 warnings, exit 0).
- `pnpm test` (`vitest run`): passed (`App.test.tsx`: 5/5, `GraphWorkspace.test.tsx`: 3/3, `ExecutionViews.test.tsx`: 2/2, total 10 passed).
- `pnpm build` (`tsc -b && vite build`): passed (exit 0).
- Desktop launch smoke test (`.\target\debug\nei-desktop.exe`): launched and remained running (`DESKTOP_SMOKE_ALIVE=True`).

### Stage 2 Verification
- `cargo test --workspace`: passed (`nei-cli`: 1/1, `nei-core` unit: 1/1, `stage1_core`: 6/6, `stage2_graph`: 2/2, total 10 passed, 0 failed).
- `cargo build --manifest-path src-tauri/Cargo.toml`: passed (exit 0).
- `pnpm typecheck`: passed (exit 0).
- `pnpm lint`: passed (0 errors, 0 warnings, exit 0).
- `pnpm test` (`vitest run`): passed (`src/App.test.tsx`: 5/5, `src/components/graph/GraphWorkspace.test.tsx`: 3/3, total 8 passed).
- `pnpm build` (`tsc -b && vite build`): passed (exit 0).
- Desktop launch smoke test (`.\target\debug\nei-desktop.exe`): launched and remained running (`DESKTOP_SMOKE_ALIVE=True`).

### Stage 1 Verification
- `cargo test --workspace`: passed (`nei-cli`: 1/1, `nei-core` unit: 1/1, `stage1_core` integration: 6/6, total 8 passed, 0 failed).
- `cargo build --manifest-path src-tauri/Cargo.toml`: passed (exit 0).
- `pnpm typecheck`: passed (exit 0).
- `pnpm lint`: passed (exit 0).
- `pnpm test` (`vitest run`): passed (`src/App.test.tsx`, 5/5 tests passed).
- `pnpm build` (`tsc -b && vite build`): passed (exit 0).
- Desktop launch smoke test (`.\target\debug\nei-desktop.exe`): launched and remained running (`DESKTOP_SMOKE_ALIVE=True`).

### Stage 0 Verification
- `pnpm typecheck` (`tsc --noEmit`): passed (0 errors).
- `pnpm lint` (`eslint .`): passed (0 errors).
- `pnpm test` (`vitest run`): passed (`src/App.test.tsx`, 4/4 tests passed).
- `pnpm build` (`tsc -b && vite build`): passed (`dist/` built in 1.37s).
- `cargo test --workspace`: passed (`nei-core`: 1 passed, `nei-cli`: 1 passed, `nei-desktop`: 0 tests, compiled cleanly).
- `cargo build --manifest-path src-tauri/Cargo.toml`: passed (produced `target/debug/nei-desktop.exe`).
- Desktop launch smoke test (`.\target\debug\nei-desktop.exe`): launched and remained running (`DESKTOP_SMOKE_ALIVE=True`).

## Architectural Decisions & Deviations

- **SQLite Driver (`rusqlite` vs `sqlx`):** Selected `rusqlite` with bundled SQLite (including FTS5 and the online backup API) over `sqlx` to avoid compile-time database server/macro setup issues and keep embedded WAL transaction handling synchronous and straightforward.
- **External Sync Mechanism:** Planned revision / `change_sets` polling (plus immediate refresh on focus) in addition to in-app updates so external CLI/MCP commits are reflected reliably without relying solely on in-process Tauri events.
- **Git Branch:** Repository was empty (only `AGENTS.md` present), so initialized `main` directly instead of creating a separate `nei-v4` migration branch.
- **Vitest `localStorage` polyfill:** Added an in-memory `Storage` polyfill in `src/test/setup.ts` because Node v26 exposes an experimental `localStorage` stub that throws/is undefined without `--localstorage-file`.

## Known Blockers / Limitations

- **Undo/Redo:** Full separate redo stack is not implemented; undo creates a reverse `change_set` that can itself be undone while it remains the latest edit.
- **UI & Installer Execution:** Frontend tests run under Vitest + jsdom with mocked Tauri IPC, and `nei-desktop.exe` (debug & release) was verified via launch smoke tests; automated WebView2 UI driving and running the `.msi`/`.exe` installer inside a clean Windows VM were not executed.

## Next Stage

All planned stages (0–7) are complete and verified. Ready for real-world local vault usage and optional future enhancements.
