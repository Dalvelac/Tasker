# Tasker — Development Roadmap & Progress Tracker

Last updated: 2026-12-17
Release: `v0.3.0` (stable release following `v0.3.0-beta.1` and three rounds of independent QA & reliability stabilization)

## 1. Codebase Assessment & Stabilization Summary

Tasker (`tasker-web/` + `scripts/`, React 19, TypeScript 6, Vite 8, Cloudflare Pages Functions, D1 SQLite) completed both the `v0.2.4` audit stabilization phase (all 12 original findings) and the `v0.2.5` follow-up re-audit stabilization phase (all 8 additional findings):

- **v0.2.5 Follow-up Reliability & Integrity Fixes (P0–P2)**:
  - **Exclusive in-place SQLite restore (P0)**: Coordinated `scripts/db-restore.mjs` and `scripts/dev.mjs` with `.tasker-db.lock` (`scripts/lib.mjs`) and exclusive SQLite locking (`PRAGMA busy_timeout = 0; PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;`). Live WAL/active database connections are refused safely before modifying anything, active `-wal`/`-shm` files are never manually deleted, safety backups are taken while holding the exclusive lock, and restores apply atomically in-place inside a single transaction.
  - **Complete canonical SQLite schema verification (P0)**: Added `verifyCanonicalSchema` in `scripts/db-migrate.mjs` validating required tables, columns, primary keys, foreign keys, unique constraints, and essential indexes directly against `tasker-web/schema.sql`, completely independently of `schema_migrations`. Applied during `db:restore`, `db:migrate`, and `db:backup` while preserving legitimate legacy `0001..0005` upgrades.
  - **Stale-client Markdown vault overwrite protection (P0)**: Enforced `kind: 'note', create_only: true` on all new-file imports in `actionCore.ts`, added Unicode NFC normalization to `shared/notePathKey.ts`, returned structured HTTP `409` `PATH_CONFLICT` metadata from `taskWrites.ts`, and updated `ObsidianDropzone.tsx` to refresh conflicting vault records and present explicit `Keep both` / `Skip conflicts` / `Replace` (`If-Match` revision-checked) controls while preserving interrupted import checkpoints.
  - **Merge identity, relationships & idempotent re-imports (P0/P1)**: Added non-destructive migration `0008_import_identities.sql` (`import_identities` provenance table), updated `functions/api/data/import.ts` to resolve records in topological dependency order, compare `create_key`, all persisted fields, and mapped relationships (`parent_task_id`, `linked_note_id`, `spawned_by`, `task_tags`), reject ambiguous identities with structured HTTP `409` conflicts, keep `dryRun: true` aligned with actual merges, and make repeated merges of remapped keyless backups idempotent with zero duplicates.
  - **Split-pane selection isolation (P1)**: Scoped task selection state per pane (`primary` vs `secondary`) in `useBulkSelection.ts`, restricted keyboard actions, `BulkActionBar`, `StatusBar`, and `CommandPalette` to the active pane across Default/Vim/i3 profiles, and cleared selections on pane close or navigation.
  - **Completed task history & pagination (P1)**: Added reverse-chronological `Completed history` rendering in `StackedPlannerView` (including dated past completions and undated completed tasks), scoped completed pagination by section with cache-replacement resets, deduplication, and explicit loading/empty/error states.
  - **Complete bulk conflict refreshes (P2)**: Included current task summaries on HTTP `409` items from `functions/api/tasks/bulk.ts` and updated `useBulkSelection.ts` to refresh all HTTP `409` records and prune HTTP `404` records across every bulk action (including `delete`, `duplicate`, and complete failures) before allowing explicit manual retries.
- **v0.2.4 Foundation Preserved**: All 12 original audit fixes, 0 npm audit vulnerabilities, Docker hardening (`.dockerignore`, localhost-bound Compose), bounded planner startup (~99.16% reduction on 10,000 completed + 100 pending tasks), modularized `App.tsx` hooks, and GitHub Actions CI.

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
| **S** | v0.2.4, v0.2.5 & v0.3.0 Audit Stabilization, Reliability & Modularization | P0–P2 | A–J | **Completed** | `migrations/0008_import_identities.sql`, `shared/{schedule,offlineValidation}.ts`, `functions/api/{data/import,tasks/index,tasks/bulk,offline}.ts`, `scripts/{db-backup,db-restore,db-migrate,docker-smoke}.mjs`, `src/app/*`, `src/features/{config/accent,calendar/schedule,offline/device}.ts`, `tests/*` |
| **K** | v0.3.0 Ecosystem (Inbox Triage, Named Layouts, Tags & Smart Views, Task-Linked Focus, Google Calendar, Scheduling Guard, Markdown Review, Standalone CLI, Private Offline Tasks) | P1–P2 | S | **Completed** | `bin/tasker.mjs`, `functions/api/{tags,markdown,offline}.ts`, `src/components/{TriageDialog,LayoutsDialog,TagEditor,TimeSuggestions,MarkdownReview,OfflineTasks}.tsx`, `src/features/{calendar,focus,offline}/*`, `docs/{CLI,GOOGLE-CALENDAR,OFFLINE}.md` |

## 3. Architectural Decision Records (ADRs)

- **ADR-001 — Keep Wrangler local D1 + Node setup/dev orchestration (no dual backend)**:
  Wrangler's local D1 executes real SQLite with exact Cloudflare Pages Functions parity. Root `npm run setup` + `npm run dev` wrap Wrangler + Vite in a single command with Node/npm validation (`>=22.19.0`), writable `XDG_CONFIG_HOME` fallback, unified schema-inspected local/remote migration tracking (`schema_migrations`), optional `--demo` seeding, and consistent `VACUUM INTO` snapshot backup/restore.
- **ADR-002 — Backward-compatible migration of legacy shortcuts & accessible contracts**:
  Legacy `tasker.shortcuts.v1` localStorage entries migrate automatically into `tasker.config.v1.keybindings`. Browser-conflicting defaults (`Ctrl+Shift+A`, `Ctrl+Shift+P`, `Ctrl+R`) are replaced with browser-safe defaults (`C`, `G P`, `R`) across `default`, `vim`, and `i3` profiles while preserving `?`, `Space`, `1`–`0`, and all existing dialog/button accessibility contracts.
- **ADR-003 — Non-destructive migrations & canonical `schema.sql` baseline**:
  `schema.sql` seeds `schema_migrations` with every baseline migration included in a fresh install (`0001`–`0008`), while `scripts/db-migrate.mjs` uses verified schema inspection for legacy or untracked databases (both local SQLite and remote D1), validates complete structural parity via `verifyCanonicalSchema` independently of `schema_migrations`, and refuses to overwrite partially applied states.
- **ADR-004 — Reusable Split-Pane Layout Architecture**:
  `SplitWorkspace` renders 1 or 2 focusable pane slots (`tabIndex={-1}`) with `horizontal`/`vertical` orientation, resizable ratio (`0.25`–`0.75`), independent secondary view selector, active-pane DOM focus transfer (`focusPane`), pane-scoped keyboard targeting, and tiling WM keyboard bindings (`Alt+V`, `Alt+E`, `[`/`]` or `Alt+H/L`, `Alt+Shift+H/L`).
- **ADR-005 — P2 Ecosystem Evaluation**:
  - **Standalone CLI (`tasker`)**: Strong alignment with keyboard-first/Unix philosophy; recommended once a personal API token / Cloudflare Access service-token auth pattern is chosen.
  - **Offline PWA / Sync Queue**: Deferred until conflict-resolution semantics beyond `If-Match` revision rejection are designed.
  - **Plugin runtime / Collaboration / AI assistant**: Explicitly rejected to protect privacy, determinism, security, and low maintenance burden.
- **ADR-006 — Bounded Planner Startup & Targeted Cache Synchronization**:
  Startup loads active tasks, future postponed tasks, and a bounded recent-completion window (`completedSince` + `completedLimit`) with summary excerpts. Calendar loads visible date ranges on demand, completed history paginates via `limit`/`offset` into `StackedPlannerView`'s `Completed history` section (resetting pagination cleanly whenever the task cache is replaced), and individual mutations sync only affected task IDs via `GET /api/tasks?kind=planner&summary=true&ids=...`.
- **ADR-007 — Exclusive In-Place Restore & Deterministic Merge Provenance (`import_identities`)**:
  Local SQLite restoration refuses live connections via `.tasker-db.lock` + SQLite `EXCLUSIVE` locking, never deletes active `-wal`/`-shm` sidecars, and applies validated snapshots transactionally in-place after taking a pre-restore safety backup under the same lock. JSON merge mode stores deterministic SHA-256 source-record fingerprints (`source_id` + canonical persisted fields + topologically resolved relationships) in `import_identities` (`0008_import_identities.sql`) so repeated imports of remapped keyless archives create zero duplicates without modifying exported task rows.

## 4. Verification Results (v0.3.0)

- `npm run lint` (`eslint .`): **PASS** (0 errors, 0 warnings)
- `npm run build` (`tsc -b && vite build`): **PASS** (0 errors)
- `npm test`: **123 / 123 PASS** (unit, API, migration, backup/restore, overnight scheduling, CLI HTTPS proxy, WCAG contrast, Docker smoke helper, and offline validation/stale-snapshot/confirmation tests)
- `npm run test:browser`: **73 / 73 PASS** (Playwright Chromium against production build + isolated Wrangler Pages Dev covering keyboard workflows, triage, named layouts, tags, focus, Google Calendar sync/expiry, overnight Plan My Day & Calendar carryover, Markdown review, vault import, accessibility contrast, mobile viewports, and offline queue/corruption/two-tab/confirmation/background-refresh resilience)
- Independent audit probes (`race.mjs`, `malformed.mjs`, `calendar-check.mjs`, plus Podman container smoke checks on `Dockerfile` & `scripts/docker-smoke.mjs`): **PASS**
- `git diff --check`: **PASS** (0 whitespace/conflict issues)

## 5. Known Limitations & Notes

1. **Private-Device Offline Mode**: Opt-in per trusted device via `TASKER_OFFLINE_ID` on single-user deployments. Cooperating tabs serialize via Web Locks and stale-snapshot checks close all async network windows, though browser `localStorage` does not offer cross-process atomic CAS.
2. **Google Calendar Integration**: Read-only, tab-local access tokens, explicit per-month refresh.
3. **Standalone CLI & Focus**: Focus session history stays browser-local; CLI focus outputs independent timer results. Bash completion syntax is verified in automated tests; Zsh/Fish runtimes depend on host shell environments.
4. **Docker Compose Verification**: Image build, CA certificates, migrations, demo seeding, restart/recreation persistence, and empty-volume startup were verified under rootless Podman; live Docker Compose orchestration runs via GitHub Actions `docker-smoke`.
