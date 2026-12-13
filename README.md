# NEI v4

**NEI v4** is a local-first **Personal Knowledge & Execution Graph** built with **Tauri 2**, **React**, **TypeScript**, **Rust**, and **SQLite**. It unifies knowledge, projects, tasks, events, decisions, logs, and skills on a single graph-backed data model so both the user and authorized external AI agents operate on the same source of truth.

> **Project Status:** Stages 0–7 implemented and verified on Windows 11.

## Architecture at a Glance

- **Modular Monolith:** React UI → Tauri IPC commands → shared Rust core (`crates/nei-core`) → SQLite (WAL + FTS5 + `foreign_keys = ON` + `busy_timeout = 5000`) + local attachments.
- **Single Source of Truth:** All persistent state lives in SQLite (`nei.db`); React/Zustand holds transient UI state only.
- **Minimalist Desktop UI:** Neutral dark-first interface (`1280×720+`) with optional light theme, infinite graph canvas (`@xyflow/react` + ELK.js auto-layout with undo & pinned coordinates), Today command center, Projects, Inbox, Timeline, Knowledge (CodeMirror 6 + DOMPurify sanitized preview), Skills/Habits/Metrics/Decisions, and Archive.
- **Agent-Ready by Design:** Local CLI (`crates/nei-cli`) and stdio MCP server share `crates/nei-core`, enforce optimistic revision checks, and stage agent changes as diffed `proposals` reviewed by the user.

See `docs/ARCHITECTURE.md`, `docs/DOMAIN_MODEL.md`, `docs/UI_SPEC.md`, `docs/AGENT_PROTOCOL.md`, and `docs/IMPLEMENTATION_STATUS.md`.

## Prerequisites (Windows 11 Target)

- **Node.js** and **pnpm**
- **Rust toolchain** (`rustup`, `cargo`, `rustc`)
- **Microsoft C++ Build Tools** (MSVC / Windows SDK)
- **Microsoft Edge WebView2 Runtime** (pre-installed on Windows 11)

## Workspace Layout

```text
NEI_V4/
├── crates/
│   ├── nei-core/        # Shared Rust domain services, SQLite migrations (v2), state engine
│   └── nei-cli/         # Local CLI & MCP stdio adapter
├── src-tauri/           # Tauri 2 desktop host & IPC commands
├── src/                 # React + TypeScript (strict) + Vite frontend
├── docs/                # Architecture, domain, UI, agent protocol, and status docs
├── AGENTS.md            # Product & implementation contract
└── README.md
```

## Vault Location, Portability & Backups

- A **vault** is any local directory chosen by the user containing:
  - `nei.db` (SQLite WAL database, schema v2)
  - `attachments/` (content-hashed files referenced by entities)
- **Last opened vault** path is saved in the OS app config directory (`settings.json`).
- **Verified Backups:** Use `Vault -> Create Verified Backup...` (or `nei-core` `create_verified_backup` / `verify_and_restore_backup`) to create a WAL-safe SQLite Online Backup alongside `attachments/` and a SHA-256 `manifest.json`. Restoring verifies every SHA-256 checksum and runs `PRAGMA integrity_check` in a staged directory before use.
- **Portable JSON Snapshots:** `export_json_snapshot` / `restore_json_snapshot` export and restore all tables in a vendor-neutral JSON format.
- **Obsidian Import:** Read-only on source directory; supports YAML frontmatter, `[[wikilinks]]`, relative attachments, unresolved-link reporting, and idempotent re-import by `source_identity` + SHA-256 `source_hash`.

## CLI & MCP Stdio Usage

Build release CLI: `cargo build --release -p nei-cli` (`target/release/nei-cli.exe`).

```sh
nei-cli --vault "D:\NEI_Vault" entity search --query React --json
nei-cli --vault "D:\NEI_Vault" graph query --root <uuid> --depth 2 --json
nei-cli --vault "D:\NEI_Vault" tasks available --json
nei-cli --vault "D:\NEI_Vault" today --json
nei-cli --vault "D:\NEI_Vault" proposal create --file changes.json --actor "agent"
nei-cli --vault "D:\NEI_Vault" proposal preview <proposal_id>
nei-cli --vault "D:\NEI_Vault" mcp-stdio
```

See `docs/AGENT_PROTOCOL.md` for MCP client configuration and the Daily Audit Ingest prompt template, and `docs/skills/nei/SKILL.md` for the portable AI agent skill (installed globally at `%USERPROFILE%\.agents\skills\nei\SKILL.md`).

## Development & Release Commands

```sh
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm build
cargo test --workspace
cargo build --release -p nei-cli
pnpm tauri dev
pnpm tauri build
pnpm build:local
pnpm install:local
```

`pnpm build:local` builds both the Tauri desktop release (`pnpm tauri build --no-bundle`, which enables `custom-protocol` and embeds `dist/`) and `nei-cli.exe` (`cargo build --release -p nei-cli`). Do **not** build `nei-desktop.exe` directly with plain `cargo build --release --manifest-path src-tauri/Cargo.toml`, because omitting `custom-protocol` makes the standalone binary try to connect to `http://localhost:1420`.

`pnpm install:local` copies `nei-cli.exe` and `nei-desktop.exe` to `%LOCALAPPDATA%\NEI\bin`, writes the `nei.cmd` desktop launcher (run `nei` from any new terminal to launch the desktop app detached), and adds `%LOCALAPPDATA%\NEI\bin` to the Windows User `PATH`.

## Synthetic Scale Benchmark (10,000 Entities / 30,000 Relations)

Measured via `cargo test --workspace -- --nocapture` (`stage7_hardening::synthetic_benchmark_10k_entities_30k_relations`, debug build):
- Global graph query (bounded 200 nodes): **47 ms**
- Focus subgraph query (depth 2, bounded <= 200 nodes): **6 ms**
- FTS5 search across 10,000 items: **7 ms**
- Today summary evaluation: **127 ms**

## Known Limitations

- **Redo Stack:** Undo creates a safe reverse `change_set` (blocking stale reverts with `CONFLICT`); a separate forward redo stack is not implemented (the undo change set itself can be undone while it remains latest).
- **UI Verification Scope:** Frontend tests run in Vitest + jsdom with mocked Tauri IPC (`15` tests across `6` suites), alongside live Windows desktop launch smoke tests of both debug and release `nei-desktop.exe` binaries; full end-to-end WebView2 UI driving (e.g., Playwright/WebDriver) was not executed separately.
- **Installer Execution:** Windows installers (`NEI_0.1.0_x64_en-US.msi` and `NEI_0.1.0_x64-setup.exe`) were built and `nei-desktop.exe` release binary was smoke-launched; silent MSI/NSIS installation onto a clean VM was not executed.
