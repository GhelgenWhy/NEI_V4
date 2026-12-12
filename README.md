# NEI v4

**NEI v4** is a local-first **Personal Knowledge & Execution Graph** built with **Tauri 2**, **React**, **TypeScript**, **Rust**, and **SQLite**. It unifies knowledge, projects, tasks, events, decisions, logs, and skills on a single graph-backed data model so both the user and authorized external AI agents operate on the same source of truth.

> **Project Status:** Stage 0 (Bootstrap). Core architecture and specifications are documented in `docs/`; application scaffolding and stages are being implemented incrementally.

## Architecture at a Glance

- **Modular Monolith:** React UI → Tauri IPC commands → shared Rust core (`crates/nei-core`) → SQLite (WAL + FTS5) + local attachments.
- **Single Source of Truth:** All persistent state lives in SQLite; React/Zustand holds transient UI state only.
- **Minimalist Desktop UI:** Neutral dark-first interface (`1280×720+`), infinite graph canvas (`@xyflow/react`) alongside list/Today views, without gamification or RPG mechanics.
- **Agent-Ready by Design (Stage 5):** Local CLI (`crates/nei-cli`) and stdio MCP server share the same `nei-core` domain services with revision checks and reviewable proposals.

See `docs/ARCHITECTURE.md`, `docs/DOMAIN_MODEL.md`, `docs/UI_SPEC.md`, and `docs/IMPLEMENTATION_STATUS.md` for full details.

## Prerequisites (Windows 11 Target)

- **Node.js** (LTS) and **pnpm**
- **Rust toolchain** (`rustup`, `cargo`, `rustc`)
- **Microsoft C++ Build Tools** (MSVC / Windows SDK) for compiling Rust and Tauri native binaries
- **Microsoft Edge WebView2 Runtime** (pre-installed on Windows 11)

## Planned Workspace Layout

```text
NEI_V4/
├── crates/
│   ├── nei-core/        # Shared Rust domain services, SQLite migrations, state engine
│   └── nei-cli/         # Local CLI & MCP stdio adapter
├── src-tauri/           # Tauri 2 desktop host & IPC commands
├── src/                 # React + TypeScript (strict) + Vite frontend
├── docs/                # Living architecture, domain, UI, and status docs
├── AGENTS.md            # Product & implementation contract
└── README.md
```

## Development Commands

> Note: Frontend and Cargo workspace manifests are created as part of Stage 0 bootstrap.

```sh
# Install frontend dependencies
pnpm install

# Run Vite frontend dev server
pnpm dev

# Typecheck, lint, and build frontend
pnpm typecheck
pnpm lint
pnpm build

# Run frontend tests
pnpm test

# Run Rust workspace tests
cargo test --workspace

# Run Tauri desktop app in development mode
pnpm tauri dev

# Build Tauri desktop application bundle
pnpm tauri build
```
