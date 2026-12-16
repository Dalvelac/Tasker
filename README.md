![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)
![Built with React](https://img.shields.io/badge/React-19-38BDF8)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6)
![Cloudflare Pages](https://img.shields.io/badge/Cloudflare-Pages-F38020)
[![Live Preview](https://img.shields.io/badge/Live%20Preview-Try%20Tasker-38BDF8?style=flat&logo=cloudflare&logoColor=white)](https://danielalves.xyz/tasker)

# Tasker

Tasker is an open-source, self-hosted, **keyboard-first personal productivity command center** inspired by **i3**, **dwm**, and **Vim**. It combines task management, daily planning, calendar views, a Pomodoro focus timer, tiling split-pane workspaces, and a Markdown/Obsidian vault in one private dashboard backed by Cloudflare Pages Functions and D1 (SQLite).

> The application source code lives inside [`tasker-web/`](./tasker-web). Architecture and contributor docs live in [`AGENTS.md`](./AGENTS.md), [`docs/ROADMAP.md`](./docs/ROADMAP.md), [`docs/KEYBOARD.md`](./docs/KEYBOARD.md), and [`docs/CONFIGURATION.md`](./docs/CONFIGURATION.md).

## Quick start (Local)

Requires **Node.js 22.19+** and **npm**.

```bash
git clone https://github.com/Dalvelac/Tasker.git
cd Tasker
npm run setup        # checks environment, installs deps, initializes & migrates local D1
npm run dev          # starts local API (127.0.0.1:8788) + web UI (127.0.0.1:5173) in one command
```

Pass `-- --demo` to seed sample tasks and Markdown notes (`npm run setup:demo`), or run with Docker:

```bash
docker compose up --build
```

Useful root commands:

- `npm run db:migrate` — Detect and apply any pending SQL migrations safely (`npm run db:migrate:remote` for Cloudflare D1).
- `npm run db:backup` / `npm run db:restore -- <file>` — Back up (SQLite + portable JSON) and safely restore local data.
- `npm test` / `npm run test:browser` — Run unit/API/migration tests and Playwright browser end-to-end tests.

## Core keyboard highlights

- `Alt+I` starts Inbox triage. Mark tasks with `X`, apply a batch action, and undo it with `Ctrl+Z`.
- `Alt+W` saves pane layouts and sidebar choices. Cycle them with `Alt+[` and `Alt+]`.

- `S` files the focused task or selection. `Alt+S` toggles the sidebar. Use arrow keys to move between calendar days and `?` to switch keyboard profiles.

- `Ctrl+K` (`Alt+D` in i3 profile) — Universal Command Palette (`>` commands, `#` sections, `/` tasks & notes, `+` natural-language capture)
- `c` — Quick add with offline natural-language parsing (`Study networking tomorrow 14:00 45m #universidad !high`)
- `j` / `k`, `g g` / `Shift+G` — Focus navigation across tasks; `e` inline rename; `Space` complete; `x` bulk select
- `g` + key — Multi-key view jumps with live **Which-Key** hints (`g t` Today, `g i` Inbox, `g v` Vault, `g ,` Settings)
- `Alt+V` / `Alt+E` / `[` `]` — Toggle tiling split-pane workspaces, flip orientation, and switch active pane
- `?` — Full keyboard shortcut reference (`#/shortcuts` for Default / Vim / i3 profiles & conflict detection)

## Application preview

![Tasker showing Today beside a Markdown vault](docs/assets/split-vault-dark.png)

[Today in dark mode](docs/assets/today-dark.png) · [Light mode](docs/assets/today-light.png) · [Dashboard](docs/assets/dashboard-dark.png) · [Command palette](docs/assets/palette-dark.png) · [Keyboard help](docs/assets/shortcuts-dark.png) · [Mobile](docs/assets/mobile-today-dark.png)

To reproduce the screenshots, install Chromium with `cd tasker-web && npx playwright install chromium`, return to the repository root and run `npm run build && npm run demo:capture`. The capture script seeds a temporary database and removes it on exit.

## Live preview

[Try Tasker in your browser](https://danielalves.xyz/tasker). The public demo is shared and requires no sign-in. Use sample information only. For personal tasks and notes, use a private installation.

## Table of contents

- [Overview](#overview)
- [Current features](#current-features)
- [Application views](#application-views)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Data model](#data-model)
- [API overview](#api-overview)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Local setup](#local-setup)
- [Database setup](#database-setup)
- [Running locally](#running-locally)
- [Deployment](#deployment)
- [Privacy and security](#privacy-and-security)
- [Development workflow](#development-workflow)
- [Design system](#design-system)
- [Troubleshooting](#troubleshooting)
- [Roadmap](#roadmap)

---

## Overview

Tasker is built around a simple idea: tasks, schedules, and notes should be fast to capture and organize entirely from the keyboard without losing structure or data ownership.

The application currently supports:

- a **centralized Action Registry & keyboard binding engine** with Default, Vim, and i3 profiles, multi-key sequences, Which-Key hints, and conflict detection;
- a **Universal Command Palette** (`Ctrl+K` / `Alt+D`) for commands, view/section jumps, full-text search, and inline natural-language capture;
- **offline natural-language task capture** (dates, times, durations, `#section`, `!priority`, and recurrence);
- **configurable sections** managed directly from the sidebar workspace bar (pin, hide, archive, reorder, rename, icon/color, safe delete);
- **tasks, events, and time blocks** with inline title editing, bulk multi-select operations, optimistic concurrency (`If-Match`), soft-delete Trash, and transactional Undo;
- **daily & multi-day planning** via Dashboard, Today, Plan My Day, Stacked Planner, Calendar, Next 7 Days, Overdue, Inbox, Unscheduled, Section Workspaces, and saved **Smart Workspaces**;
- **tiling split-pane workspaces** inspired by i3/dwm for viewing any two views side by side or stacked;
- a **Pomodoro Focus Timer**, productivity statistics, and a GitHub-style completion heatmap;
- **Markdown vault & Obsidian importer** with resumable ZIP/folder imports, pre-import collision detection (`Keep both` / `Skip` / `Replace`), vault-scoped `[[wikilinks]]` with explicit disambiguation, aligned **Backlinks**, and note-to-task linking;
- **Dark & Light themes**, custom accent colors, density/font scaling, versioned **config-as-code** (`tasker.config.v1`), and full JSON data backup/restore.

Tasker is intended to be deployed privately. The source code can remain public, while the deployed app can be protected behind Cloudflare Access or another authentication layer. Zero telemetry and zero mandatory external AI services are used.

---

## Current features

### Task management & fast capture

- Create, update, duplicate, reorder, soft-delete, complete, and reopen tasks.
- **Offline natural-language Quick Add** (`c`): parse dates (`today`, `tomorrow`, weekdays, `YYYY-MM-DD`), times (`14:00`), durations (`45m`, `1.5h`), sections (`#universidad`), priorities (`!high`, `!urgent`), and recurrence directly in the title.
- **Inline editing**: rename tasks directly in place (`e`) with Escape-to-cancel, or open full details (`Enter`).
- **Bulk operations**: select multiple tasks (`x` or `Shift+A`) scoped strictly to the active workspace pane to complete, reopen, reschedule, change priority, move between sections, duplicate, or soft-delete together with per-item revision protection, automatic refresh of HTTP 409 conflicts before manual retry, removal of HTTP 404 records, partial-failure alerts, and undo support.
- Set optional dates, start/end times, duration estimates, all-day flags, and day periods (`morning`, `afternoon`, `night`).
- Classify items by type (`task`, `event`, `time_block`), priority (`low`, `normal`, `high`, `urgent`), and status (`pending`, `in_progress`, `done`, `cancelled`, `postponed`).
- Transactional **Undo** (`Ctrl+Z`) backed by `task_changes`, plus a recoverable **Trash** in Settings.

### Sidebar workspace bar & sections

- Create sections with name, slug, color, icon, and description.
- Manage sections directly from the sidebar via accessible **context menus** (rename, edit description/icon/color, pin/unpin, reorder, hide from sidebar, archive, or delete).
- Customize sidebar density, built-in view ordering/visibility, collapsed groups, and Smart Workspaces.
- Deleting a section safely preserves its tasks (moved to Inbox/unassigned) and vault notes (moved to Unfiled notes).
- Sections display actionable task counts separately from vault note counts.

### Planning views & tiling workspaces

- **Customizable Dashboard** with reorderable/toggleable widgets (stats, heatmap, Today queue, quick capture, focus stats, section overview, and "What Next?").
- **Today Command Center**, **Plan My Day**, **Stacked Planner**, **Calendar**, **Next 7 Days**, **Overdue**, **Inbox**, and **Unscheduled**.
- **Section Workspaces**: dedicated per-section workspace view combining filtered tasks, quick capture, and section notes.
- **Smart Workspaces**: user-defined saved filter views (by priority, status, section, required tags, date window and duration, with sorting and grouping).
- **Split-pane workspaces**: tile any two views side by side or stacked (`Alt+V`), flip orientation (`Alt+E`), switch active pane (`[` / `]`), and resize panes (`Alt+Shift+H` / `Alt+Shift+L`).
- **Focus Timer** (Pomodoro work/break sessions linked to tasks).

### Statistics

- GitHub-style productivity heatmap based on completed tasks.
- Completed tasks today and in the last 7 local calendar days.
- Total pending tasks, current completion streak, and section-level completed/pending counts.

### Recurring tasks

Tasker supports recurring tasks with configurable intervals and optional end dates:

- daily;
- weekly (including custom weekdays);
- monthly.

When a recurring task is completed, the backend creates the next pending instance automatically as long as the recurrence has not reached its optional `recurrence_until` date.

### Markdown vault & Obsidian integration

- Import Markdown folders or ZIP archives with resumable checkpoints, NFC Unicode-normalized filename collision detection, `create_only` protection against concurrent/stale-tab overwrites, and explicit `Keep both`, `Skip conflicts`, or `Replace` (`If-Match` revision-checked) resolution.
- Clickable `[[wikilinks]]` inside rendered Markdown previews prioritizing exact paths and the current vault, explicit chooser prompts for ambiguous links, and vault-consistent **Backlinks** showing referencing notes.
- **Create task from note** to spawn a planner task linked back to its source note, with **Linked Planner Tasks** displayed on the note.
- Unsaved draft protection in `sessionStorage` with navigation guards before leaving modified notes.

### Personalization & data ownership

- **Dark and Light themes**, custom accent color, comfortable/compact UI & sidebar density, and small/normal/large font scale.
- Versioned **config-as-code** (`tasker.config.v1`) editable in the UI or via validated JSON import/export.
- Full database JSON export/import from **Settings** (`/api/data/export`, `/api/data/import`) with pre-confirmation validation, count previews, recovery backup downloads, atomic replacement, and idempotent collision-safe merge identity mapping — plus CLI SQLite/JSON snapshot backups (`npm run db:backup` / `npm run db:restore`) with exclusive offline locking, full canonical schema verification, and transactional in-place restoration.

---

## Application views

The sidebar navigation is grouped into four areas (**Daily**, **Planning**, **Organize**, and **System**), followed by **Smart Workspaces** and pinned/visible **Sections**.

### Dashboard

The customizable landing overview. Widgets can be enabled, disabled, or reordered from **Settings** or directly in the dashboard configuration, including:

- task summary counters;
- GitHub-style productivity heatmap;
- Today task preview;
- inline Quick Capture;
- Focus Timer summary;
- pending counts by section;
- **"What Next?"** recommendation card.

### Today

The Today Command Center focuses on the current local day: see overdue and today's items, complete or reschedule with single-key shortcuts, or jump into daily planning.

### Plan My Day

A dedicated planning workflow for organizing today into **Morning**, **Afternoon**, and **Night** lanes. Assign untimed tasks to a period without setting a clock time, move timed blocks while preserving duration estimates, or postpone tasks to a future local date.

### Focus Timer

A built-in Pomodoro timer with configurable focus/break intervals, session tracking, and active task association—well suited for running in a secondary split pane alongside Today or a note.

### Stacked Planner

Groups scheduled tasks chronologically by day as a scannable vertical list so upcoming workloads stay clear at a glance. Toggling **Show done** reveals a reverse-chronological **Completed history** section (including past dated completions and undated completed tasks) with section-aware **Load older completed** pagination.

### Calendar

A monthly visual summary of scheduled tasks, events, and time blocks color-coded by section.

### Next 7 Days

A near-term planning queue showing tasks scheduled over the coming week.

### Overdue

Isolates past-due actionable tasks so you can quickly complete, reschedule, or bulk-triage them.

### Inbox

Fast-capture triage area for unassigned tasks created without a section or scheduled date.

### Unscheduled

Backlog for undated and postponed tasks that matter but are not yet committed to a specific day.

### Markdown Vault & Obsidian Import

Browse, edit, search, and organize Markdown notes inside Tasker. Import individual `.md` files, folders, or an Obsidian vault ZIP archive; interrupted imports can resume in the same folder. Supports live Markdown preview with clickable `[[wikilinks]]`, automatic **Backlinks**, **Create task from note**, draft persistence per tab, and safe folder deletion (moving notes to **Unfiled notes**).

### Sections & Section Workspaces

Manage organizational areas (`Universidad`, `Cybersecurity`, `Gym`, `Personal`, `Trabajo`, `Proyectos`, `Erasmus`, `Salud`, `Finanzas`, or your own custom sections) from either the **Sections** view or the sidebar context menu. Clicking any section in the sidebar opens its dedicated **Section Workspace** with section-scoped tasks and notes.

### Smart Workspaces

Create and save filtered views (for example, *Urgent & High*, *Quick Wins ≤30m*, or section-specific queues) with custom filters, sorting, and grouping directly from the sidebar.

### Shortcuts

Interactive keyboard configuration view powered by the centralized Action Registry. Switch between **Default**, **Vim**, and **i3** profiles, record single keys or multi-key sequences, search/filter actions, disable individual bindings, inspect conflict warnings and browser-reserved shortcut alerts, toggle the optional `vim-modal` status indicator, and import/export keymaps.

### Settings

Central configuration view for **Appearance** (Dark/Light theme, accent color, density, font scale), **Sidebar & Dashboard** customization, **Config-as-Code JSON** editor/import/export (`tasker.config.v1`), **Data Backup & Restore** (`/api/data/export` and `/api/data/import`), and **Recoverable Trash** for restoring soft-deleted tasks.

---

## Tech stack

Tasker is built with:

- **React 19** for the UI;
- **TypeScript 6** for strict type safety across frontend, shared logic, and API functions;
- **Vite 8** for development and production builds;
- **Cloudflare Pages Functions** for backend API routes;
- **Cloudflare D1 (SQLite)** as the database;
- **Wrangler 4** for local Cloudflare tooling and deployment;
- **CSS design tokens** supporting Dark & Light themes, custom accent colors, density modes, and font scaling;
- **Node.js `node:test` + `node:sqlite`** and **Playwright** for unit, API, migration, and browser end-to-end testing.

The app is intentionally lightweight and does not require a traditional always-on Node.js server when deployed to Cloudflare Pages.

---

## Project structure

```txt
.
├── AGENTS.md                        # Architecture invariants & contributor guide
├── Dockerfile                       # Containerized self-hosted deployment
├── docker-compose.yml               # Local Docker Compose setup with persistent volume
├── package.json                     # Root DevEx & DB scripts (setup, dev, build, test, db:*)
├── README.md
├── docs/
│   ├── CONFIGURATION.md             # tasker.config.v1 schema & migration guide
│   ├── KEYBOARD.md                  # Action Registry, binding engine & profiles spec
│   └── ROADMAP.md                   # Workstream status tracker & ADRs
├── scripts/
│   ├── setup.mjs                    # Single-command env check, install, DB init & migrate
│   ├── dev.mjs                      # Unified Wrangler Pages API + Vite dev runner
│   ├── db-migrate.mjs               # Idempotent SQL migration runner (local & --remote)
│   ├── db-backup.mjs                # Local D1 SQLite copy + portable JSON backup
│   ├── db-restore.mjs               # Safe local restore with automatic safety backup
│   ├── db-seed.mjs                  # Optional demonstration data seeder
│   └── lib.mjs                      # Shared CLI & Wrangler helpers
└── tasker-web/
    ├── shared/                      # Pure TS shared by frontend & Cloudflare Functions
    │   ├── nlParser.ts              # Offline natural-language task parser
    │   ├── notePathKey.ts           # Unicode-aware vault note path keys
    │   └── planner.ts               # Actionable / effectiveStatus semantics
    ├── functions/
    │   ├── _shared/
    │   │   ├── db.ts
    │   │   ├── http.ts
    │   │   ├── notePaths.ts
    │   │   ├── planner.ts
    │   │   ├── recurrence.ts
    │   │   ├── taskModel.ts
    │   │   ├── taskWrites.ts
    │   │   └── validation.ts
    │   └── api/
    │       ├── dashboard/           # GET /api/dashboard/today
    │       ├── data/                # GET /api/data/export, POST /api/data/import
    │       ├── sections/            # Section CRUD + workspace metadata
    │       ├── stats/               # Productivity overview & heatmap
    │       ├── tasks/               # Task CRUD, toggle, bulk, trash & restore
    │       └── undo/                # POST /api/undo/:token
    ├── migrations/                  # Ordered non-destructive SQL migrations (0001..0008)
    ├── public/
    ├── src/
    │   ├── app/                     # App.tsx, navigation.ts, routes.ts
    │   ├── components/              # AppShell, Sidebar, CommandPalette, SplitWorkspace, StatusBar, ...
    │   ├── features/                # actions, config, import, navigation, notebooks, sections, stats, tasks, workspaces
    │   ├── lib/                     # api.ts, dates.ts, useResource.ts
    │   ├── styles/                  # tokens.css, layout.css, components.css
    │   └── views/                   # Dashboard, Today, PlanMyDay, Pomodoro, Calendar, Vault, Settings, ...
    ├── tests/                       # Unit, API, migration & Playwright browser tests
    ├── schema.sql                   # Canonical fresh-install D1 SQLite schema
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    └── wrangler.toml
```

### Important folders

#### `scripts/`

Zero-dependency Node.js DevEx scripts powering the root commands (`npm run setup`, `npm run dev`, `npm run db:migrate`, `npm run db:backup`, `npm run db:restore`, `npm run db:seed`).

#### `tasker-web/shared/`

Pure TypeScript modules shared between the React frontend and Cloudflare Pages Functions: offline natural-language parsing (`nlParser.ts`), Unicode vault path keys (`notePathKey.ts`), and planner semantics (`planner.ts`).

#### `tasker-web/functions/`

Cloudflare Pages Functions forming the backend API layer. `_shared/` contains D1 types (`db.ts`), HTTP helpers (`http.ts`), input validation (`validation.ts`), recurrence expansion (`recurrence.ts`), task serialization (`taskModel.ts`), and transactional writes with optimistic concurrency and undo receipts (`taskWrites.ts`).

#### `tasker-web/src/app/`

Application root, routing, and navigation layout. `App.tsx` coordinates API data loading, task/section/bulk mutations, the keyboard binding engine, Command Palette, Which-Key popup, SplitWorkspace, BulkActionBar, StatusBar, Quick Add, Recurrence, Search, and Shortcut overlays.

#### `tasker-web/src/features/`

Domain-specific frontend modules:

- `actions/`: centralized Action Registry, multi-key binding engine, conflict detector, and fuzzy matcher;
- `config/`: versioned `tasker.config.v1` store, validation, and legacy shortcut migration;
- `navigation/`: keyboard focus manager across task cards and panes;
- `workspaces/`: Smart Workspace filter, sort, and grouping engine;
- `tasks/`, `sections/`, `stats/`: typed API clients, search hooks, and domain helpers;
- `notebooks/` & `import/`: Markdown vault state, backlinks, wikilink resolution, and resumable Obsidian importer.

#### `tasker-web/src/views/`

Top-level views rendered inside `AppShell` and `SplitWorkspace`: `DashboardView`, `TodayView`, `PlanMyDayView`, `PomodoroView`, `StackedPlannerView`, `CalendarView`, `UpcomingView`, `OverdueView`, `InboxView`, `UnscheduledView`, `ObsidianImportView`, `SectionsView`, `SectionWorkspaceView`, `SmartWorkspaceView`, `ShortcutsView`, and `SettingsView`.

#### `tasker-web/src/styles/`

Global stylesheets (`tokens.css`, `layout.css`, `components.css`) implementing Dark and Light palettes, custom accent overrides, density modes, focus rings, and tiling split-pane layouts.

---

## Data model

The canonical fresh-install database schema is defined in [`tasker-web/schema.sql`](./tasker-web/schema.sql), and incremental upgrades live in [`tasker-web/migrations/`](./tasker-web/migrations) (`0001`–`0008`).

### `sections`

Stores organizational areas and vault folders.

| Column | Description |
| --- | --- |
| `id` | Primary key. |
| `name` | Human-readable section name. |
| `slug` | Unique URL-safe identifier generated from the name. |
| `is_vault` | `1` if created as an imported Markdown vault folder, otherwise `0`. |
| `create_key` | Optional idempotency key for safe retries. |
| `color` | Section accent color used by the UI. |
| `icon` | Optional icon identifier. |
| `description` | Optional description. |
| `sort_order` | Custom display order in the sidebar workspace bar. |
| `pinned` | `1` if pinned to the top of the sidebar section list. |
| `hidden` | `1` if hidden from the sidebar workspace bar. |
| `archived` | `1` if archived (kept intact without cluttering active views). |
| `created_at` | Creation timestamp. |
| `updated_at` | Last update timestamp. |

### `tasks`

Stores planner tasks, events, time blocks, and Markdown vault entries.

| Column | Description |
| --- | --- |
| `id` | Primary key. |
| `title` | Required task or note title. |
| `notes` | Optional Markdown body. |
| `source_path` | Original relative path for imported Markdown notes. |
| `source_path_key` | Normalized Unicode path key for idempotent vault re-imports. |
| `kind` | `task` (planner item), `note` (vault entry), or `review` (historical entry awaiting classification). |
| `revision` | Monotonic version used with `If-Match` to detect conflicting updates. |
| `change_token` | Token referencing the latest undo receipt in `task_changes`. |
| `create_key` | Optional unique idempotency key (`Idempotency-Key` header). |
| `deleted` | Soft-delete flag (`0` active, `1` in Trash). |
| `sort_order` | Custom manual ordering within task lists. |
| `linked_note_id` | Source vault note ID when a task was created from a note. |
| `spawned_by` | Previous recurring task ID that generated this successor. |
| `anchor_day` | Original day-of-month anchor for monthly recurrence stability. |
| `section_id` | Optional section reference (`ON DELETE SET NULL`). |
| `date` | Optional scheduled date (`YYYY-MM-DD`). |
| `due_date` | Mirrors the scheduled date for compatibility/querying. |
| `start_time` | Optional start time (`HH:MM`). |
| `end_time` | Optional end time (`HH:MM`). |
| `duration_minutes` | Optional or calculated duration in minutes. |
| `priority` | `low`, `normal`, `high`, or `urgent`. |
| `status` | `pending`, `in_progress`, `done`, `cancelled`, or `postponed`. |
| `type` | `task`, `event`, or `time_block`. |
| `is_all_day` | Whether the item is treated as all-day. |
| `day_period` | `morning`, `afternoon`, or `night`. |
| `recurrence_rule` | Reserved recurrence rule field. |
| `recurrence_type` | `daily`, `weekly`, or `monthly`. |
| `recurrence_interval` | Recurrence interval (e.g., every 2 weeks). |
| `recurrence_days` | Weekly recurrence weekdays (`0` = Sunday .. `6` = Saturday). |
| `recurrence_until` | Optional recurrence end date. |
| `parent_task_id` | Parent task ID for generated recurring instances. |
| `created_at` | Creation timestamp. |
| `updated_at` | Last update timestamp. |
| `completed_at` | Completion timestamp. |

### `task_changes`, `import_identities`, `schema_migrations`, `migration_0006_unresolved`, `tags`, and `task_tags`

- **`task_changes`**: stores transactional before-state JSON snapshots and generated successor IDs so `POST /api/undo/:token` can cleanly revert task creations, edits, toggles, bulk changes, and deletions.
- **`import_identities`**: stores deterministic SHA-256 provenance mappings (`(entity_type, fingerprint) -> target_id`) for merged backup records so re-importing the same keyless backup after numeric ID remapping creates zero duplicates while keeping distinct workspaces and legitimate identical-looking records separate (cleared automatically on full `mode: "replace"`).
- **`schema_migrations`**: tracks applied SQL migration files (`0001`–`0008`) for idempotent upgrades via `npm run db:migrate`.
- **`migration_0006_unresolved`**: preserves audit pointers if a pre-0006 database contained references to previously deleted records.
- **`tags` and `task_tags`**: schema support for cross-section tagging (e.g., `study`, `deep-work`, `urgent-admin`, `errand`).

---

## API overview

The frontend talks to the backend through relative `/api/...` routes.

All successful API responses use a JSON envelope:

```json
{
  "data": {}
}
```

The frontend helper in `tasker-web/src/lib/api.ts` unwraps `data` and throws an error when the response is not successful.

### Task & undo endpoints

| Method | Route | Description |
| --- | --- | --- |
| `GET` | `/api/tasks` | List tasks or vault notes. Supports filters and `summary=true`. |
| `GET` | `/api/tasks/:id` | Fetch the full record and its current `revision`. |
| `POST` | `/api/tasks` | Create a task or note. Retry safely with `Idempotency-Key`. |
| `PATCH` | `/api/tasks/:id` | Update a task or note (supports `If-Match` revision check). |
| `DELETE` | `/api/tasks/:id` | Soft-delete a task (`deleted = 1`, recoverable via Undo or Trash). |
| `PATCH` | `/api/tasks/:id/toggle` | Complete or reopen a task (auto-spawns next recurring instance). |
| `POST` | `/api/tasks/bulk` | Apply bulk operations (`complete`, `reopen`, `delete`, `reschedule`, `move_section`, `set_priority`, `set_status`, `clear_date`, `duplicate`) with undo tokens. |
| `GET` | `/api/tasks/trash` | List soft-deleted tasks available for recovery. |
| `POST` | `/api/tasks/:id/restore` | Restore a soft-deleted task from Trash. |
| `POST` | `/api/undo/:token` | Revert a previous mutation using its returned `undoToken`. |

Use `If-Match` with the displayed revision for a conditional edit or deletion. A conflicting revision or a later change to a recurring successor returns HTTP `409`.

`GET /api/tasks` supports `kind=planner` and `kind=vault`, `summary=true` for lightweight excerpts, bounded startup loading (`includePostponed=true`, `completedSince`, `completedLimit`), pagination (`limit`, `offset`), targeted refreshes (`ids`), `q` for full-text search, and filters including `sectionId`, `status`, `priority`, `date`, `from`, `to`, `inbox=true`, `unscheduled=true`, and `includeDone=true`.

### Section endpoints

| Method | Route | Description |
| --- | --- | --- |
| `GET` | `/api/sections` | List sections ordered by pin/sort order with actionable task and vault note counts. |
| `POST` | `/api/sections` | Create a section (supports `Idempotency-Key`). |
| `PATCH` | `/api/sections/:id` | Update section metadata (`name`, `color`, `icon`, `description`, `sort_order`, `pinned`, `hidden`, `archived`). |
| `DELETE` | `/api/sections/:id` | Delete a section while preserving its tasks (`section_id = NULL`) and notes (Unfiled notes). |

### Dashboard, stats & data portability endpoints

| Method | Route | Description |
| --- | --- | --- |
| `GET` | `/api/dashboard/today` | Return today's dashboard snapshot. |
| `GET` | `/api/stats/overview?days=180` | Return heatmap data, 7-day/today completions, streak, pending totals, and section stats (`days` capped to a safe range). |
| `GET` | `/api/data/export` | Export a portable JSON snapshot of all sections, tasks, notes, and tags. |
| `POST` | `/api/data/import` | Validate (`dryRun: true`) and atomically restore (`mode: "replace"`) or collision-safe merge (`mode: "merge"`) a JSON export snapshot. |

---

## Keyboard shortcuts

Tasker uses a centralized **Action Registry** and multi-key **Keyboard Binding Engine** with three built-in profiles (**Default**, **Vim**, and **i3**). See [`docs/KEYBOARD.md`](./docs/KEYBOARD.md) for the full specification and cross-profile comparison.

Shortcuts never hijack typing inside inputs, textareas, selects, `contentEditable` editors, or IME composition—except the Command Palette trigger (`Ctrl+K` / `Alt+D`).

### Global & personalization (Default profile)

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` | Open Universal Command Palette (`Alt+D` in i3 profile). |
| `/` | Full-text search across tasks and Markdown notes. |
| `C` | Quick add task with natural-language parsing (`O` in Vim, `Alt+Enter` in i3). |
| `?` | Show keyboard shortcut reference overlay. |
| `Ctrl+Z` | Undo last task change (`U` in Vim). |
| `V` | Show/hide completed tasks (`Shift+C` in Vim). |
| `Alt+B` | Toggle compact UI density. |
| `Alt+T` | Toggle Dark / Light theme. |

### Navigation (`1`–`0` & `g` sequences)

Press digits `1`–`0` to jump to the first ten visible sidebar views, or press `g` to open the live **Which-Key** popup:

| Shortcut | View | Shortcut | View |
| --- | --- | --- | --- |
| `G D` | Dashboard | `G O` | Overdue |
| `G T` | Today | `G I` | Inbox |
| `G P` | Plan My Day | `G N` | Unscheduled |
| `G F` | Focus Timer | `G V` | Markdown Vault |
| `G L` | Stacked Planner | `G S` | Sections |
| `G C` | Calendar | `G K` | Shortcuts |
| `G U` | Next 7 Days | `G ,` | Settings & Config |

### Focused task & bulk selection (Default profile)

Task actions operate on the keyboard-focused task, active bulk selection, or hovered task:

| Shortcut | Action |
| --- | --- |
| `J` / `K` | Focus next / previous visible task. |
| `G G` / `Shift+G` | Focus first / last visible task. |
| `Space` | Complete or reopen task. |
| `E` | Inline edit task title (`I` in Vim). |
| `Enter` | Open full task details modal. |
| `T` / `M` / `Shift+U` | Move task to Today / Tomorrow / Unscheduled. |
| `P` | Cycle priority (`low` → `normal` → `high` → `urgent`). |
| `R` | Configure recurrence. |
| `Shift+D` | Duplicate task (`Y Y` in Vim). |
| `Delete` | Soft-delete task (`D D` in Vim). |
| `Alt+ArrowUp` / `Alt+ArrowDown` | Reorder task up / down (`Alt+K` / `Alt+J` in Vim). |
| `X` / `Shift+A` / `Escape` | Toggle select (`Shift+V` in Vim) / Select all visible / Clear selection. |

### Split-pane workspaces

| Shortcut | Action |
| --- | --- |
| `Alt+V` | Toggle tiling split-pane layout. |
| `Alt+E` | Flip split orientation (side-by-side / stacked). |
| `[` / `]` | Focus primary / secondary pane (`Alt+H` / `Alt+L` in Vim & i3). |
| `Alt+Shift+H` / `Alt+Shift+L` | Shrink / grow primary pane width or height. |

All shortcuts can be customized, disabled, or reset in **Shortcuts** (`#/shortcuts`) and are persisted in `tasker.config.v1` in browser `localStorage` (legacy `tasker.shortcuts.v1` bindings migrate automatically). Optional `vim-modal` mode adds `NORMAL` / `VISUAL` / `INSERT` status indicators to the bottom status bar.

---

## Local setup

For low-level schema upgrade notes and Playwright test details, also see [`tasker-web/README.md`](./tasker-web/README.md).

### Requirements

- **Node.js 22.19+** (required for built-in `node:sqlite` tests, Vite 8, and Wrangler 4);
- **npm**;
- A Cloudflare account is **not** required for local development (Wrangler runs D1 locally in SQLite), only when deploying to Cloudflare Pages/D1.

### Clone and initialize (recommended)

From the repository root:

```bash
git clone https://github.com/Dalvelac/Tasker.git
cd Tasker
npm run setup
```

`npm run setup` checks your Node/npm versions, installs dependencies in `tasker-web/`, initializes the local D1 database, and applies all pending migrations idempotently.

Optional flags:

- `npm run setup:demo` (or `node scripts/setup.mjs --demo`) — also seeds demonstration tasks and Markdown notes.
- `node scripts/setup.mjs --non-interactive` — suitable for CI or scripted installs.

### Verify the build & tests

```bash
npm run build
npm test
```

`npm run build` runs TypeScript checks (`tsc -b`) across both the React app and Pages Functions, then builds the Vite bundle into `tasker-web/dist/`.

---

## Database setup

Tasker uses Cloudflare D1 with a binding named `DB` configured in `tasker-web/wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "tasker-db"
```

### Local database (automatic)

`npm run setup` initializes and migrates the local D1 database automatically. After pulling updates that add new SQL migrations, upgrade your local database safely without losing data:

```bash
npm run db:migrate
```

Create or restore local backups at any time (both `.sqlite` and `.json` files are generated from the same verified `VACUUM INTO` snapshot):

```bash
npm run db:backup
# Stop `npm run dev` (Ctrl+C) and close any open database connections before restoring:
npm run db:restore -- backups/<backup-file>
```

**Safe restore procedure & guarantees:**

1. **Stop running processes first:** `npm run db:restore` coordinates with `npm run dev` via a lockfile (`.tasker-db.lock`) and acquires an exclusive SQLite lock (`PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;`). If the dev server or any active WAL/SQLite connection is still open, restore refuses cleanly before modifying anything so acknowledged writes can never be silently lost. Active `-wal` and `-shm` files are never deleted manually.
2. **Staged migration & full schema validation:** Before touching the active database, restore stages the backup in a temporary directory, runs any pending supported migrations (preserving legitimate legacy upgrades), and validates every required table, column, primary key, foreign key, unique constraint, and essential index against canonical `schema.sql` independently of `schema_migrations`. Incomplete or incompatible files are rejected with actionable errors while leaving the active database untouched.
3. **Safety backup & atomic in-place swap:** While holding the exclusive database lock, restore writes a pre-restore safety backup (`SQLite + JSON`) and applies the validated database atomically in-place inside a single SQLite transaction.
4. **Explicit database selection:** If multiple SQLite files exist in a persistence directory, pass `--db <path-to-sqlite>` explicitly to avoid selecting the wrong database.

**Backup merge behavior (`/api/data/import` with `mode: "merge"`):**

- Resolves section, tag, note, and task identities in dependency order before linking `parent_task_id`, `linked_note_id`, `spawned_by`, and `task_tags`.
- Treats distinct non-null `create_key` values and differing mapped relationships as distinct records rather than silently discarding colliding numeric IDs.
- Records stable SHA-256 provenance in `import_identities` (`0008_import_identities.sql`) so repeatedly merging the same keyless backup creates zero duplicates while preserving legitimate identical-looking tasks with different source IDs.
- Rejects ambiguous identities or conflicting vault note paths with structured HTTP `409` conflict details, with `dryRun: true` matching actual merge outcomes.

### Remote Cloudflare D1 (for production deployment)

Create your own remote D1 database once:

```bash
cd tasker-web
npx wrangler login
npx wrangler d1 create tasker-db
```

Put the returned `database_id` into `tasker-web/wrangler.toml`.

For a brand-new remote database, apply the canonical schema (which also records all baseline migrations in `schema_migrations`):

```bash
cd tasker-web
npx wrangler d1 execute tasker-db --remote --file=./schema.sql
```

For an existing remote database (including legacy databases without migration history), run the schema-verified migration runner from the repository root:

```bash
npm run db:migrate:remote
```

---

## Running locally

### 1. Single-command development mode (recommended)

From the repository root:

```bash
npm run dev
```

This starts both the local Cloudflare Pages Functions API (`http://127.0.0.1:8788`) and Vite with hot module reload (`http://127.0.0.1:5173`) in a single terminal. Open `http://127.0.0.1:5173` in your browser.

### 2. Docker Compose (Local & Authenticated Self-Hosting)

```bash
docker compose up --build
```

Copy [.env.example](.env.example) to `.env` for optional Compose settings. Set `TASKER_PORT` to change the published port. To populate an empty volume, set `TASKER_SEED_DEMO=1`. The health check calls `/api/sections`. Use `docker compose ps` to inspect startup and `docker compose logs tasker` for errors. Stop with `docker compose down` and keep the volume for the next start.

For local development use `npm run dev -- --port 5174 --api-port 8789` to avoid busy ports. The development script reads shell variables separately from Compose.

Compose runs a containerized build (`node:22-slim` with `ca-certificates` for TLS verification) with a persistent `tasker_data:/data` volume for local D1 state and `.dockerignore` exclusions for local databases, secrets, `.wrangler`, and build artifacts. To run the automated disposable Compose smoke test (fresh `--no-cache` build, demo/non-demo startup, persistence across restart and recreate), run `npm run test:docker`.

By default, `docker-compose.yml` binds strictly to localhost (`127.0.0.1:8788:8788`) so local deployments remain private without requiring external authentication services. Open `http://127.0.0.1:8788` on the host machine.

**Authenticated remote Docker deployment:** Tasker intentionally does not ship built-in multi-user auth. To expose a Docker deployment beyond `localhost`, keep the container bound to `127.0.0.1:8788` (or a private Docker network) and place an authenticated TLS reverse proxy or zero-trust tunnel in front of it, such as:

- **Cloudflare Tunnel + Cloudflare Access** pointing to `http://127.0.0.1:8788` with an allowlisted email/IdP policy;
- **Caddy / Nginx / Traefik** with TLS and forward-auth (Authelia, Authentik, OAuth2 Proxy) or strong Basic Auth;
- **Tailscale / WireGuard** private mesh access bound to your tailnet interface (`TASKER_BIND_HOST=<tailnet-ip> docker compose up -d`).

Never expose port `8788` directly to `0.0.0.0` on a public host without authentication in front of it.

### 3. Full Cloudflare Pages local preview (production bundle)

From the repository root:

```bash
npm run build
cd tasker-web && npx wrangler pages dev dist
```

Stop `npm run dev` first if port `8788` is already in use. This mode serves the built production frontend directly through Wrangler Pages Functions and local D1.

If D1 is not available locally, make sure:

1. `wrangler.toml` exists in `tasker-web/` with binding `DB`;
2. `npm run setup` (or `npm run db:migrate`) has been executed.

---

## Deployment

Tasker does not require a traditional server if it is deployed to Cloudflare Pages.

This is recommended if you do not have your own server running 24/7.

Cloudflare Pages can host:

- the static Vite frontend;
- the backend API through Pages Functions;
- the database through Cloudflare D1 bindings.

This means you can run the whole application without maintaining a VPS, reverse proxy, SSL certificates, system services or a continuously running Node.js process.

### Deploy with Wrangler Direct Upload

From `tasker-web/`:

```bash
npm run build
npx wrangler pages deploy dist --project-name tasker-web
```

After deployment, Cloudflare will provide a `*.pages.dev` URL.

### Add a custom domain

In Cloudflare:

```txt
Workers & Pages
→ tasker-web
→ Custom domains
→ Add custom domain
```

Example custom domain:

```txt
tasker.m4cro.dev
```

If the domain is managed by Cloudflare, the DNS record can usually be created automatically.

If it must be created manually, use a CNAME record:

```txt
Type: CNAME
Name: tasker
Target: tasker-web.pages.dev
Proxy: enabled
TTL: Auto
```

### Update an existing deployment

Whenever the code changes:

```bash
npm run build
npx wrangler pages deploy dist --project-name tasker-web
```

### Optional: GitHub Actions deployment

If Cloudflare's GitHub integration is not used, GitHub Actions can deploy through Wrangler Direct Upload.

A typical workflow is:

1. push to `main`;
2. install dependencies;
3. run `npm run build`;
4. run `wrangler pages deploy dist` using Cloudflare secrets.

Required GitHub Actions secrets usually include:

- `CLOUDFLARE_API_TOKEN`;
- `CLOUDFLARE_ACCOUNT_ID`.

Do not commit Cloudflare API tokens to the repository.

---

## Privacy and security

This repository can be public, but the deployed app should be protected if it contains personal tasks or calendar data.

### Recommended production protection

Use Cloudflare Access in front of the deployed app.

Recommended setup:

```txt
tasker.m4cro.dev
→ Cloudflare Access
→ allow only your email or identity provider account
→ Tasker app
```

For a private personal deployment, use one of these:

- Cloudflare Access with email OTP allowlisted to your exact email;
- Cloudflare Access with GitHub/Google login;
- Cloudflare Access combined with strong 2FA/passkeys on the identity provider;
- Cloudflare WARP/device posture checks for stricter device-based access.

### Protect the Pages domain too

If the app is available at both:

```txt
tasker.m4cro.dev
tasker-web.pages.dev
```

make sure the `*.pages.dev` hostname is also protected or disabled where possible.

Otherwise, the custom domain may be protected while the raw Pages URL remains accessible.

### Do not commit secrets

Never commit:

- `.env`;
- `.dev.vars`;
- Cloudflare API tokens;
- session secrets;
- OAuth client secrets;
- production database dumps;
- local SQLite files;
- private notes or real exported task data.

Recommended `.gitignore` entries:

```gitignore
node_modules
dist
backups
.env
.dev.vars
.wrangler
*.db
*.sqlite
*.sqlite3
```

The D1 `database_id` in Wrangler config is not a password by itself, but Cloudflare API tokens and account credentials must always remain private.

---

## Development workflow

Run all common tasks from the repository root:

```bash
npm run dev           # local API + Vite frontend with HMR
npm test              # unit, API, parser, and migration tests
npm run lint          # ESLint across tasker-web
npm run build         # TypeScript check + production Vite bundle
npm run test:browser  # Playwright end-to-end tests against Wrangler Pages Dev
```

For production deployment to Cloudflare Pages:

```bash
npm run db:migrate:remote
npm run build
cd tasker-web && npx wrangler pages deploy dist --project-name tasker-web
```

---

## Design system

Tasker ships with **Dark** (default) and **Light** themes, customizable accent colors (`#RRGGBB`), comfortable/compact UI and sidebar density, and small/normal/large typography scaling—configured in **Settings** (`#/settings`) or via [`tasker.config.v1`](./docs/CONFIGURATION.md).

Core tokens:

| Token | Dark (default) | Light |
| --- | --- | --- |
| Background | `#0b0f14` | `#f4f6f9` |
| Secondary background | `#111827` | `#ffffff` |
| Card | `#161e2e` | `#ffffff` |
| Card hover | `#1e293b` | `#f1f5f9` |
| Border | `#2a3441` | `#d5dce6` |
| Primary text | `#e5e7eb` | `#0f172a` |
| Secondary text | `#9ca3af` | `#475569` |
| Accent (customizable) | `#38bdf8` | `#38bdf8` |
| Success | `#22c55e` | `#22c55e` |
| Warning | `#f59e0b` | `#f59e0b` |
| Danger | `#ef4444` | `#ef4444` |
| Urgent | `#f43f5e` | `#f43f5e` |

Fonts:

- `Inter` for the main interface;
- `JetBrains Mono` for technical metadata, dates, times, keycap hints, and statistics.

The productivity heatmap uses GitHub-style contribution colors.

---

## Troubleshooting

### `npm run build` fails

Check from the repository root:

```bash
npm run setup
npm run lint
npm run build
```

Common causes:

- Node.js version older than `22.19`;
- missing dependencies in `tasker-web/`;
- TypeScript errors or outdated imports.

### API requests fail locally

Make sure you started Tasker with `npm run dev` from the repository root (which runs both Vite and the local Pages Functions API on `127.0.0.1:8788`), or test the built bundle directly with Wrangler:

```bash
npm run build
cd tasker-web && npx wrangler pages dev dist
```

### D1 binding is missing

Make sure:

- `wrangler.toml` is inside `tasker-web/`;
- the binding is named `DB`;
- for production, the database exists in Cloudflare and `database_id` matches;
- Wrangler commands run from `tasker-web/` (or through the root `npm run db:*` scripts).

### Tables do not exist or schema is behind

Run the idempotent migration runner from the repository root:

```bash
npm run db:migrate          # local D1
npm run db:migrate:remote   # remote Cloudflare D1
```

For a clean local reinstall, re-run `npm run setup`.

### Custom domain works but is not private

Add a Cloudflare Access application for the custom domain.

Also check the raw Pages domain:

```txt
tasker-web.pages.dev
```

If it loads without authentication, protect that hostname too.

### Changes are not visible after deployment

Run from `tasker-web/`:

```bash
npm run build
npx wrangler pages deploy dist --project-name tasker-web
```

Then hard refresh the browser or clear the Cloudflare/browser cache if needed.

---

## Roadmap

See [`docs/ROADMAP.md`](./docs/ROADMAP.md) for the live workstream status table, architectural decision records (ADRs), and verification status.

Possible future improvements (P2):

- standalone `tasker` CLI reusing `shared/nlParser.ts` and `/api/*`;
- multi-pane (>2) binary split trees and pointer drag-to-resize dividers;
- Triage Mode for rapid single-item Inbox/Overdue processing;
- drag-and-drop task scheduling across calendar days and richer week/day calendar views;
- tag UI and tag-based filtering (building on existing `tags`/`task_tags` tables);
- reminders, notifications, and optional offline PWA sync;
- optional external calendar integration and Cloudflare Access identity display.

---

## License

AGPL-3.0

---

## Author

Built by [Daniel Alves](https://github.com/Dalvelac).

See [optional read-only Google Calendar setup](docs/GOOGLE-CALENDAR.md) for private deployments.

### Review a Markdown import

In an existing Markdown folder, choose **Review files** for a transaction covering up to 20 files and 1 MB of reviewed content. Compare full incoming and existing notes, see matching titles in the loaded planner, then choose Skip, Replace, Merge or Create under a new name. Merge appends Markdown after a horizontal rule and preserves the original title. Repeated incoming paths can be skipped or copied. Task records are never overwritten by a Markdown import.

A stale revision or new collision cancels the entire reviewed transaction. Reload and review again if the connection drops before you receive confirmation. Undo groups the changes. For larger sets, new vaults or interrupted transfers, **Add files** and drag-and-drop continue to use resumable per-file checkpoints. Those transfers can save some files before interruption.

The [standalone CLI](docs/CLI.md) supports keyboard capture, scheduling, completion, search and JSON scripting with Node.js alone.

[Private-device offline tasks](docs/OFFLINE.md) support queued capture, title editing and completion on explicitly enabled single-user deployments.
