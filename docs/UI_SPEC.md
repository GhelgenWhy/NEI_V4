# NEI v4 — UI Specification

> **Status:** Design & interaction specification from `AGENTS.md` §5. Desktop shell bootstrap happens in Stage 0; graph canvas, Today view, and editors follow in Stages 2–4.

## 1. Minimalism & Product Boundaries

Minimalism in NEI v4 is a functional requirement to reduce cognitive load while reconstructing context:

- **No RPG or gamification mechanics:** No XP, character levels, stats, streaks, badges, productivity scores, or motivational fluff.
- **Clean visual surface:** No gradients, glassmorphism cards, oversized hero headers, decorative illustrations, or heavy animations.
- **CSS variables & lightweight primitives:** Built with CSS variables and a small set of custom components without adding Tailwind or external UI kits.
- **Non-color status cues:** Every status or availability state must pair color with text, icon, or shape so color is never the sole indicator.
- **Honest empty states:** Empty vaults explain directly how to create an object without forcing a mandatory onboarding wizard.

## 2. Theme Tokens

Dark neutral theme is the default; an optional light theme is supported via semantic CSS variable overrides.

### Default Dark Theme

| Token Role | Hex | Usage |
|---|---|---|
| Background (`--bg-base`) | `#15171A` | Primary app background & canvas surface |
| Panel (`--bg-panel`) | `#1B1E22` | Top bar, sidebar, inspector, cards, menus |
| Border (`--border-default`) | `#30343A` | Panel dividers, node outlines, input borders |
| Text Primary (`--text-primary`) | `#E5E7EB` | Headings, body copy, active labels |
| Text Secondary (`--text-secondary`) | `#9CA3AF` | Metadata, timestamps, muted labels |
| Accent (`--accent`) | `#7896C8` | Primary focus rings, active selection, primary CTA |

### Typography & Spacing Scale

- **Font stack:** System UI font stack (`system-ui`, `-apple-system`, `Segoe UI`, sans-serif).
- **Font sizes:** `13–14px` body, `16–20px` headings, `12px` metadata.
- **Grid & radii:** `4px` / `8px` spacing grid; `4px`–`8px` border radius.

## 3. Desktop Shell Layout

Minimum supported viewport: **1280×720** and above.

```text
┌──────────────────────────────────────────────────────────────────────────┐ (44px)
│ NEI   Workspace / Breadcrumb          Search (Ctrl+K)     View · Filter │
├───────────────┬──────────────────────────────────────────┬───────────────┤
│ Today         │                                          │ Inspector     │
│ Graph         │                                          │               │
│ Projects      │                                          │ Title         │
│ Inbox         │             Main Workspace               │ Type / Status │
│ Timeline      │      (Graph Canvas / List / View)        │ Next action   │
│ Knowledge     │                                          │ Relations     │
│ Skills        │                                          │ Notes         │
│ Archive       │                                          │ History       │
└───────────────┴──────────────────────────────────────────┴───────────────┘
   200–240px                    flex-1                        300–360px
  (default 220)                                              (default 320)
```

- **Top bar:** Fixed `44px` height containing app identity, workspace/focus breadcrumb, quick search trigger (`Ctrl+K`), and view/filter controls.
- **Left navigation sidebar:** `200–240px` width (default `220px`), collapsible and resizable. Houses core views (`Today`, `Graph`, `Projects`, `Inbox`, `Timeline`, `Knowledge`, `Skills`, `Archive`).
- **Center workspace:** Occupies remaining width (`flex-1`), hosting the active view (Graph canvas, Today command center, lists, or editors).
- **Right Inspector:** `300–360px` width (default `320px`), collapsible and resizable. Switches to an **overlay drawer** when viewport width is under `1024px`.

## 4. Graph & Alternative Views

- **Graph Canvas (`@xyflow/react`):** Compact nodes (short title, type/status indicator, open-task count when relevant); full details stay in the Inspector.
- **Global vs. Focus Graph:** Global graph defaults to areas, goals, and active projects (avoiding historical clutter). Double-clicking a project opens its Focus graph with breadcrumb & Back navigation preserving the prior viewport.
- **Positions & Auto-layout:** Manual/pinned node coordinates persist per board (`canvas_positions`); ELK.js auto-layout runs only on explicit user command and supports undo. Filters never delete entities or coordinates.
- **Non-graph parity:** Today, Projects, Inbox, and Search expose the same entities, statuses, and CRUD actions without forcing users to stay exclusively in the graph.

## 5. Keyboard Shortcuts & Accessibility

| Shortcut | Behavior |
|---|---|
| `Ctrl+K` | Open command palette / global search |
| `Ctrl+N` | Open quick capture |
| `Esc` | Clear selection or close active modal/overlay |
| `Delete` | Prompt to archive or delete selected object(s) |
| `Ctrl+Z` | Context-appropriate undo |

- **Editor isolation:** When focus is inside a text input, textarea, or CodeMirror editor, standard editing shortcuts (`Ctrl+Z`, `Delete`, `Backspace`, etc.) must not be intercepted by global canvas handlers.
- **Accessibility:** Clear `:focus-visible` outlines on all interactive controls, semantic labels/ARIA names, tooltips on icon-only buttons, and flat CRUD actions (no buried multi-level menus).
