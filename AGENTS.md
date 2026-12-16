# AGENTS.md — Tasker Architecture & Engineering Guide

> Persistent reference for human contributors and AI coding agents working on Tasker.

## 1. Vision & Philosophy

Tasker is an open-source, self-hosted, **keyboard-first personal productivity command center** inspired by **i3**, **dwm**, and **Vim**. It combines task management, daily planning, calendar views, a Pomodoro focus timer, and a Markdown/Obsidian vault in one private dashboard backed by Cloudflare Pages Functions and D1 (SQLite).

Core principles:
- **Minimal mouse dependency**: every primary workflow works via keyboard with explicit focus states.
- **Tactile density & speed**: low interaction overhead, inline edits, fast navigation, tiling split-pane workspaces.
- **Configurability & portability**: versioned config-as-code (`tasker.config.v1`), customizable keybinding profiles (`default`, `vim`, `i3`), configurable sidebar workspace bar, and full JSON data export/restore.
- **Privacy & data ownership**: zero external telemetry, zero mandatory AI services, non-destructive migrations, soft-delete + undo journal.

## 2. Repository Layout

```text
Tasker/
├── AGENTS.md                  # This file — architecture, invariants, handover context
├── package.json               # Root wrapper scripts (setup, dev, build, test, db:*)
├── scripts/                   # Zero-dependency Node.js DevEx & DB scripts
│   ├── setup.mjs              # Single-command install, env check, DB init & migrations
│   ├── dev.mjs                # Unified Wrangler Pages API + Vite dev runner
│   ├── db-migrate.mjs         # Idempotent D1/SQLite migration runner (local & --remote)
│   ├── db-backup.mjs          # Consistent VACUUM INTO SQLite + JSON snapshot backup
│   ├── db-restore.mjs         # Exclusive in-place verified restore with pre-restore backup
│   └── db-seed.mjs            # Optional demonstration data seeder
├── Dockerfile                 # Containerized self-hosted deployment
├── docker-compose.yml         # Local Docker Compose setup with persistent volume
├── docs/
│   ├── ROADMAP.md             # Dependency-aware roadmap, progress tracker & ADRs
│   ├── KEYBOARD.md            # Keyboard interaction & binding engine specification
│   └── CONFIGURATION.md       # Versioned config-as-code schema & migration guide
└── tasker-web/                # Application workspace (React 19 + TS 6 + Vite 8 + CF Pages)
    ├── schema.sql             # Canonical fresh-install D1 SQLite schema
    ├── migrations/            # Ordered non-destructive SQL migrations (0001..0008+)
    ├── shared/                # Pure TS shared between frontend & Cloudflare Functions
    │   ├── planner.ts         # isActionable / effectiveStatus semantics
    │   ├── schedule.ts        # Cross-day wall-clock [start, end) scheduling & calendar span math
    │   ├── offlineValidation.ts # Shared canonical UUID, timestamp, and offline payload validators
    │   ├── notePathKey.ts     # NFC Unicode-normalized vault note path keys
    │   └── nlParser.ts        # Deterministic offline natural-language task parser
    ├── functions/             # Cloudflare Pages Functions API (/api/*)
    │   ├── _shared/           # DB types, HTTP helpers, validation, taskModel, taskWrites
    │   └── api/               # REST endpoints (tasks, sections, dashboard, stats, undo, data)
    ├── src/                   # React 19 SPA
    │   ├── app/               # App.tsx, navigation.ts, routes.ts, modular app hooks (useTaskerConfig, useTaskMutations, useBulkSelection, useUndoStack, useWorkspacePanes, useKeyboardController)
    │   ├── features/
    │   │   ├── actions/       # Centralized Action Registry & Keyboard Binding Engine
    │   │   ├── config/        # Versioned config-as-code store (tasker.config.v1)
    │   │   ├── navigation/    # Focus manager & directional keyboard navigation
    │   │   ├── workspaces/    # Split-pane tiling layout & Smart Workspaces (saved filters)
    │   │   ├── tasks/         # Task types, API client, search hook, sorting/grouping utils
    │   │   ├── sections/      # Section types & API client
    │   │   ├── notebooks/     # Markdown vault actions, components, backlinks
    │   │   ├── stats/         # Productivity statistics & heatmap
    │   │   └── import/        # Obsidian ZIP/folder importer with resume checkpoints
    │   ├── components/        # Reusable UI (AppShell, Sidebar, CommandPalette, StatusBar, etc.)
    │   ├── views/             # Page views (Dashboard, Today, Plan, Calendar, Section, Settings, etc.)
    │   └── styles/            # tokens.css, layout.css, components.css
    └── tests/                 # Unit/API tests (node:test + node:sqlite) & Playwright browser tests
```

## 3. Critical Architectural Invariants (DO NOT BREAK)

1. **Dual-runtime compatibility**:
   - `tasker-web/functions/` runs on Cloudflare Pages Functions (WebWorker runtime, extensionless TS imports).
   - `tasker-web/tests/` loads real handlers in-memory using `tests/support/functionHarness.ts` and Node's built-in `node:sqlite`. Never add external npm imports inside `functions/` unless strictly needed and supported by the harness.
   - `shared/` files may be imported with `.ts` extensions because both `tsconfig.app.json` and `tsconfig.functions.json` enable `allowImportingTsExtensions: true`.
2. **Database, Restore & Migration Safety**:
   - `schema.sql` must always represent the latest full schema for fresh installs, seed `schema_migrations` with every baseline migration included in it (`0001`–`0008`), AND remain structurally identical to running `migrations/0001..000N` sequentially (verified by `verifyCanonicalSchema`, `tests/planner-migration.test.ts`, and `tests/db-reliability.test.ts`).
   - Schema validation (`verifyCanonicalSchema` in `scripts/db-migrate.mjs`) validates required tables, columns, primary keys, foreign keys, unique constraints, and essential indexes directly against canonical `schema.sql`, completely independently of `schema_migrations`.
   - `scripts/db-restore.mjs` coordinates with `scripts/dev.mjs` via `.tasker-db.lock` (`scripts/lib.mjs`), acquires an exclusive SQLite lock (`PRAGMA busy_timeout = 0; PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;`), refuses live WAL/active connections, never manually deletes `-wal` or `-shm` files, creates a pre-restore safety backup while holding the exclusive lock, and restores atomically in-place inside a single transaction.
   - All migrations must be **non-destructive** and never drop/lose user tasks or notes.
   - `import_identities` (migration `0008`) stores deterministic SHA-256 provenance mappings (`(entity_type, fingerprint) -> target_id`) so repeated JSON merges of remapped keyless records remain idempotent without modifying task rows or falsely collapsing distinct records. `mode: "replace"` clears `import_identities` atomically alongside the replaced tables.
   - `sections` deletion MUST preserve tasks (`section_id = NULL` -> Inbox) and vault notes (`section_id = NULL` -> Unfiled notes).
   - Tasks use soft deletion (`deleted = 1`), revision numbers (`If-Match` optimistic concurrency), idempotency keys (`Idempotency-Key` / `create_key`), and transactional undo receipts in `task_changes`.
3. **Summary-first bounded loading, Vault conflict safety, Pane isolation & Draft protection**:
   - Startup loads bounded planner summaries (`kind=planner&summary=true&includePostponed=true&completedSince=...&completedLimit=100`), loads Calendar date ranges and older completed pages on demand (rendered in `StackedPlannerView`'s `Completed history` section with pagination reset on cache replacement), refreshes individual mutations via targeted `ids=...` queries, and loads vault notes only when needed (`kind=vault`). Full notes are fetched via `GET /api/tasks/:id` on demand.
   - All new-file Markdown vault imports MUST send `kind: 'note', create_only: true` and normalize paths via `shared/notePathKey.ts` (Unicode NFC + locale-independent lowercase). Server HTTP 409 path conflicts refresh the vault and require explicit `Keep both`, `Skip conflicts`, or `Replace` (with `If-Match` revision validation).
   - Bulk task selection state is strictly scoped per workspace pane (`primary` vs `secondary` in `useBulkSelection.ts`), cleared when a pane closes or navigates, and every bulk action refreshes HTTP 409 conflicts (both partial and complete failures) and prunes HTTP 404 items before allowing explicit retries.
   - `NoteRecord` guards unsaved drafts via `tasker:before-navigation` and `sessionStorage` (`tasker.draft.<id>`). Preserve this behavior.
   - Plan My Day time suggestions (`TimeSuggestions.tsx`) pass `requireAvailable: true` on `PATCH /api/tasks/:id`; `shared/schedule.ts` and `functions/_shared/taskWrites.ts` compute half-open `[start, end)` intervals across calendar boundaries (supporting overnight and multi-day commitments across month, leap-year, year, and DST boundaries), enforcing an atomic two-branch SQLite/D1 `NOT EXISTS` overlap predicate inside `db.batch()` (ignoring deleted, note, completed, and cancelled tasks while preserving deliberate manual overlaps when `requireAvailable` is omitted) and returning structured HTTP `409` `SLOT_CONFLICT`. `CalendarView.tsx` shares `buildCalendarDayMap()` (`src/features/calendar/schedule.ts`) and bounded `includeSpillover=true` range loading (`functions/api/tasks/index.ts`) so overnight and multi-day commitments render on every occupied day with independent per-day conflict badges and carryover timing summaries.
   - Private offline storage (`shared/offlineValidation.ts` + `src/features/offline/device.ts` + `functions/api/offline.ts` + `src/components/OfflineTasks.tsx`) validates canonical RFC 4122/9562 UUIDs (rejecting nil/max/36-hyphen keys), strict Gregorian SQLite/ISO 8601 timestamps (preserving exact strings verbatim), SHA-256 workspace digests, and the full nested snapshot (`rows`, `queue`, `base`, `conflict`, field types, and duplicate IDs/keys) consistently across client and server. Locked async operations track the exact raw `localStorage['tasker.offline.v1']` string across every asynchronous boundary (`verify()`/`commit()`) and abort immediately without writing or issuing further mutations if out-of-band modifications, corruption, replacements, or removals occur (note: browser `localStorage` does not offer cross-process atomic CAS, so Web Locks serialize cooperating tabs while stale-snapshot checks close all async windows). Malformed server snapshots throw standard errors rather than `OfflineStorageError` so valid local queues are never misclassified as corrupted. Corrupted local storage preserves `localStorage['tasker.offline.v1']` byte-for-byte, blocks sync/snapshot/re-enable writes, keeps the main app usable, surfaces raw backup download and explicit-confirmation clear actions, and resumes cleanly if valid data returns.
   - Accent theming (`src/features/config/accent.ts` + `store.ts` + `tokens.css`) preserves the exact user-selected hex on `--accent` while deriving WCAG 2.2 AA foreground (`--accent-fg`, >= 4.5:1 across bare and composited soft/hover surfaces), focus/control (`--accent-strong`, >= 3:1), and solid-badge (`--accent-on-solid`, >= 4.5:1) tokens synchronously on startup (`main.tsx`) and theme changes (`useLayoutEffect`).
4. **Browser Test Accessibility Contracts**:
   - Keep existing accessible roles/names intact:
     - `Search` button opens dialog `"Search tasks and notes"` with textbox and Enter-to-open behavior.
     - `?` opens dialog `"Keyboard shortcuts"` (focus trapped & restored on Escape).
     - `Quick add` button opens dialog `"Quick add task"`.
     - `TaskCard` buttons: `Done`/`Reopen`, `Edit`/`Close`, `Make block`/`Remove block`, `Delete`, `Save details`.
     - Sidebar nav links retain accessible names ending in `Inbox`, `Focus Timer`, `Obsidian Import`, etc.
5. **Wrangler Config Directory in Restricted Environments**:
   - Wrangler writes logs/config to `$XDG_CONFIG_HOME/.wrangler` (default `~/.config/.wrangler`). In sandboxes/CI where `~/.config` is read-only, set `XDG_CONFIG_HOME` to a writable directory (handled automatically by `scripts/` and `tests/browser/fixtures.mjs`).

## 4. Common Commands

From repository root (`Tasker/`):
- `npm run setup` — Check Node/npm, install `tasker-web` dependencies, initialize local D1 DB, apply pending migrations (add `--demo` for sample data, `--non-interactive` for CI).
- `npm run dev` — Start local Cloudflare Pages API (127.0.0.1:8788) + Vite frontend (localhost:5173) in one terminal.
- `npm run build` — Typecheck (`tsc -b`) and build production frontend bundle.
- `npm test` — Run all unit, API, parser, migration, and integration tests (`node:test`).
- `npm run test:browser` — Build and run Playwright end-to-end tests against live Wrangler Pages Dev.
- `npm run lint` — Run ESLint across `tasker-web`.
- `npm run db:migrate` — Apply pending migrations locally (pass `--remote` for production D1).
- `npm run db:backup` / `npm run db:restore` — Back up and restore local D1 database.

## 5. Current Status & Handover Context

See [docs/ROADMAP.md](./docs/ROADMAP.md) for the live workstream status table, completed batches, architectural decisions, test results, and exact recommended next steps.
