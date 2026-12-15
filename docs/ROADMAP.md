# Tasker — Development Roadmap & Progress Tracker

Last updated: 2026-12-15
Release target: `v0.2.4` (stabilization and reliability release following `v0.2.3` audit at `9c94a52`)

## 1. Codebase Assessment & Stabilization Summary

Tasker (`tasker-web/` + `scripts/`, React 19, TypeScript 6, Vite 8, Cloudflare Pages Functions, D1 SQLite) completed a comprehensive v0.2.4 stabilization phase resolving all 12 audit regression findings plus deployment, dependency, performance, and maintainability hardening:

- **Data integrity (P0)**: Strict pre-delete backup validation and atomic D1 replacement with Settings dry-run preview and recovery download; collision-safe merge identity mapping preserving section/task/note/tag/parent/recurrence relationships and distinguishing inserted vs skipped vs conflict counts; consistent single-snapshot `VACUUM INTO` SQLite + JSON backups with integrity/FK verification, explicit multi-DB disambiguation, and staged restore verification; baseline `schema_migrations` seeding in `schema.sql` and unified schema-inspected local/remote migration planning.
- **Markdown vault reliability (P1)**: Pre-import normalized filename collision detection with explicit `Keep both` / `Skip conflicts` / `Replace` policies, checkpoint persistence, and `If-Match` revision protection; vault-first exact-path wikilink and backlink resolution with explicit ambiguity chooser dialogs.
- **Keyboard & interaction reliability (P1/P2)**: Actual DOM focus transfer and active-pane scoping across Default/Vim/i3 profiles (including empty panes); synchronous cancel/save guards for inline title editing preserving unsaved input on error; per-item bulk revision checks with clear partial-failure alerts and retryable selection retention; lossless Smart Workspace filter editing (`hasLinkedNote`, `statuses`, multiple `sectionIds`, config-only fields); ordered Dashboard widget rendering synchronized with Settings controls.
- **Security, performance, maintainability & CI (P2)**: Patched all 25 dev/build dependency vulnerabilities (`npm audit` and `npm audit --omit=dev` both report 0 vulnerabilities); added `.dockerignore`, localhost-bound Docker Compose default (`127.0.0.1:8788:8788`), and authenticated remote deployment guidance; bounded planner startup payload (~99% reduction on 10,000 completed + 100 pending tasks), paginated completed history, on-demand Calendar month loading, and targeted single-record mutation refreshes; extracted six cohesive hooks from `App.tsx` (1,158 → 455 lines); added GitHub Actions CI.

## 2. Workstream Status Matrix

| ID | Workstream | Priority | Dependencies | Status | Key Files |
|---|---|---|---|---|---|
| **A** | Frictionless Installation & Deployment | P0 | None | **Completed** | `package.json`, `scripts/{setup,dev,db-migrate,db-backup,db-restore,db-seed,lib}.mjs`, `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `.github/workflows/ci.yml` |
| **B** | Keyboard-First Action Registry, Binding Engine & Focus | P0 | H (Config Store) | **Completed** | `src/features/actions/{registry,keyEngine,fuzzy}.ts`, `src/features/navigation/focusManager.ts`, `src/components/{WhichKeyPopup,StatusBar,ShortcutsOverlay}.tsx`, `src/views/ShortcutsView.tsx` |
| **C** | Universal Command Palette | P0 | B (Action Registry) | **Completed** | `src/components/CommandPalette.tsx` |
| **D** | Sidebar Workspace Bar & Section Context Menu | P0 | Migration 0007, H | **Completed** | `migrations/0007_workspace_customization.sql`, `functions/api/sections/*`, `src/components/Sidebar.tsx`, `src/views/{SectionWorkspaceView,SectionsView}.tsx` |
| **E** | Comprehensive Editability & Bulk Operations | P0/P1 | Bulk API, B | **Completed** | `functions/api/tasks/bulk.ts`, `src/components/{TaskCard,BulkActionBar}.tsx` |
| **F** | Advanced Workspaces (Split Panes, Smart Views, Dashboard Widgets) | P1 | H, B, D | **Completed** | `src/components/SplitWorkspace.tsx`, `src/views/{SmartWorkspaceView,DashboardView}.tsx`, `src/features/workspaces/smartFilter.ts` |
| **G** | Natural-Language Task Capture & Fast Scheduling | P1 | None | **Completed** | `shared/nlParser.ts`, `src/components/{TaskForm,QuickAddModal}.tsx` |
| **H** | Configuration-as-Code & Themes | P1 | None | **Completed** | `src/features/config/{types,store}.ts`, `src/views/SettingsView.tsx`, `src/styles/tokens.css` |
| **I** | Markdown Vault Improvements (Collisions, Wikilinks & Backlinks) | P1 | None | **Completed** | `src/features/import/obsidian.ts`, `src/features/notebooks/{actionCore,wikilinks}.ts`, `src/features/notebooks/components/NoteRecord.tsx`, `src/components/ObsidianDropzone.tsx` |
| **J** | Reliability & Data Ownership (Export/Import, Snapshots, Migrations, Trash, Undo) | P0/P1 | Backend Data API | **Completed** | `functions/api/data/{export,import}.ts`, `functions/api/tasks/{trash,[id]/restore}.ts`, `scripts/db-{backup,restore,migrate}.mjs`, `schema.sql` |
| **S** | v0.2.4 Audit Stabilization, Performance & Modularization | P0–P2 | A–J | **Completed** | `functions/api/tasks/index.ts`, `src/app/{App,useTaskerConfig,useUndoStack,useWorkspacePanes,useTaskMutations,useBulkSelection,useKeyboardController}.ts*`, `tests/db-reliability.test.ts`, `tests/browser/stabilization.test.mjs` |
| **K** | Future Ecosystem (CLI, Triage, Focus Sessions, Schedule Gaps) | P2 | S | **Planned / Evaluated** | See ADR-005 & Next Steps below |

## 3. Architectural Decision Records (ADRs)

- **ADR-001 — Keep Wrangler local D1 + Node setup/dev orchestration (no dual backend)**:
  Wrangler's local D1 executes real SQLite with exact Cloudflare Pages Functions parity. Root `npm run setup` + `npm run dev` wrap Wrangler + Vite in a single command with Node/npm validation (`>=22.19.0`), writable `XDG_CONFIG_HOME` fallback, unified schema-inspected local/remote migration tracking (`schema_migrations`), optional `--demo` seeding, and consistent `VACUUM INTO` snapshot backup/restore.
- **ADR-002 — Backward-compatible migration of legacy shortcuts & accessible contracts**:
  Legacy `tasker.shortcuts.v1` localStorage entries migrate automatically into `tasker.config.v1.keybindings`. Browser-conflicting defaults (`Ctrl+Shift+A`, `Ctrl+Shift+P`, `Ctrl+R`) are replaced with browser-safe defaults (`C`, `G P`, `R`) across `default`, `vim`, and `i3` profiles while preserving `?`, `Space`, `1`–`0`, and all existing dialog/button accessibility contracts.
- **ADR-003 — Non-destructive migrations & canonical `schema.sql` baseline**:
  `schema.sql` seeds `schema_migrations` with every baseline migration included in a fresh install (`0001`–`0007`), while `scripts/db-migrate.mjs` uses verified schema inspection for legacy or untracked databases (both local SQLite and remote D1) and refuses to overwrite partially applied states.
- **ADR-004 — Reusable Split-Pane Layout Architecture**:
  `SplitWorkspace` renders 1 or 2 focusable pane slots (`tabIndex={-1}`) with `horizontal`/`vertical` orientation, resizable ratio (`0.25`–`0.75`), independent secondary view selector, active-pane DOM focus transfer (`focusPane`), pane-scoped keyboard targeting, and tiling WM keyboard bindings (`Alt+V`, `Alt+E`, `[`/`]` or `Alt+H/L`, `Alt+Shift+H/L`).
- **ADR-005 — P2 Ecosystem Evaluation**:
  - **Standalone CLI (`tasker`)**: Strong alignment with keyboard-first/Unix philosophy; recommended once a personal API token / Cloudflare Access service-token auth pattern is chosen.
  - **Offline PWA / Sync Queue**: Deferred until conflict-resolution semantics beyond `If-Match` revision rejection are designed.
  - **Plugin runtime / Collaboration / AI assistant**: Explicitly rejected to protect privacy, determinism, security, and low maintenance burden.
- **ADR-006 — Bounded Planner Startup & Targeted Cache Synchronization**:
  Startup loads active tasks, future postponed tasks, and a bounded recent-completion window (`completedSince` + `completedLimit`) with summary excerpts. Calendar loads visible date ranges on demand, completed history paginates via `limit`/`offset`, and individual mutations sync only affected task IDs via `GET /api/tasks?kind=planner&summary=true&ids=...`.

## 4. Verification Results (v0.2.4)

- `npm run lint` (`eslint .`): **PASS** (0 errors, 0 warnings)
- `npm run build` (`tsc -b && vite build`): **PASS** (0 errors)
- `npm test`: **66 / 66 PASS** (53 baseline + 13 stabilization, backup/merge validation, SQLite snapshot/restore, migration reliability, wikilinks, smart-filter round-trip, bulk revision, and bounded planner tests)
- `npm run test:browser`: **29 / 29 PASS** (21 baseline + 8 end-to-end Playwright stabilization tests covering all 7 browser audit scenarios plus Settings backup replace validation, multi-profile pane focus, retryable bulk conflict retention, and ambiguous wikilink disambiguation)
- `npm audit` / `npm audit --omit=dev`: **0 vulnerabilities** (down from 25 dev/build vulnerabilities at v0.2.3)
- Isolated clean environment verification (`scripts/setup.mjs --skip-install --demo --persist-to <tmp>` + repeat `db-migrate` + `db-backup` + JSON/SQLite `db-restore`): **PASS**

## 5. Known Limitations & Recommended Next Steps

1. **Keyboard Triage Mode for Inbox & Overdue**: Single-item processing flow (schedule, file, defer, complete, skip) reusing the Action Registry, NL date parser, and transactional undo.
2. **Task-Linked Focus Sessions**: Extend `PomodoroView` with task association, optional breaks, and a local session log comparing focused minutes against task estimates.
3. **Available-Time Awareness in Plan My Day**: Subtract overlapping timed blocks once and surface remaining free capacity alongside task duration estimates.
4. **Standalone `tasker` CLI (Workstream K)** and **Pointer Drag-to-Resize Split Divider**: Incremental ergonomics built on the stabilized API and workspace hooks.
