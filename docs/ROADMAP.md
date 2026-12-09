# Tasker — Development Roadmap & Progress Tracker

Last updated: 2026-12-09
Base commit: `6cc38eb` on branch `fix/obsidian-import`

## 1. Initial Codebase Assessment Summary

Exhaustive audit of `tasker-web/` (~11.2k LOC across React 19, TypeScript 6, Vite 8, Cloudflare Pages Functions, D1 SQLite) identified strong backend fundamentals (`taskWrites.ts` with `If-Match` optimistic concurrency, `Idempotency-Key`, transactional `task_changes` undo receipts, Obsidian import checkpointing) paired with major opportunities in DevEx, keyboard architecture, sidebar customization, inline editability, workspaces, config portability, and data ownership.

## 2. Workstream Status Matrix

| ID | Workstream | Priority | Dependencies | Status | Key Files |
|---|---|---|---|---|---|
| **A** | Frictionless Installation & Deployment | P0 | None | **Completed** | `package.json`, `scripts/{setup,dev,db-migrate,db-backup,db-restore,db-seed,lib}.mjs`, `Dockerfile`, `docker-compose.yml` |
| **B** | Keyboard-First Action Registry, Binding Engine & Focus | P0 | H (Config Store) | **Completed** | `src/features/actions/{registry,keyEngine,fuzzy}.ts`, `src/features/navigation/focusManager.ts`, `src/components/{WhichKeyPopup,StatusBar,ShortcutsOverlay}.tsx`, `src/views/ShortcutsView.tsx` |
| **C** | Universal Command Palette | P0 | B (Action Registry) | **Completed** | `src/components/CommandPalette.tsx` |
| **D** | Sidebar Workspace Bar & Section Context Menu | P0 | Migration 0007, H | **Completed** | `migrations/0007_workspace_customization.sql`, `functions/api/sections/*`, `src/components/Sidebar.tsx`, `src/views/{SectionWorkspaceView,SectionsView}.tsx` |
| **E** | Comprehensive Editability & Bulk Operations | P0/P1 | Bulk API, B | **Completed** | `functions/api/tasks/bulk.ts`, `src/components/{TaskCard,BulkActionBar}.tsx` |
| **F** | Advanced Workspaces (Split Panes, Smart Views, Dashboard Widgets) | P1 | H, B, D | **Completed** | `src/components/SplitWorkspace.tsx`, `src/views/{SmartWorkspaceView,DashboardView}.tsx`, `src/features/workspaces/smartFilter.ts` |
| **G** | Natural-Language Task Capture & Fast Scheduling | P1 | None | **Completed** | `shared/nlParser.ts`, `src/components/{TaskForm,QuickAddModal}.tsx` |
| **H** | Configuration-as-Code & Themes | P1 | None | **Completed** | `src/features/config/{types,store}.ts`, `src/views/SettingsView.tsx`, `src/styles/tokens.css` |
| **I** | Markdown Vault Improvements (Wikilinks & Backlinks) | P1 | None | **Completed** | `src/components/MarkdownPreview.tsx`, `src/features/notebooks/components/{NoteRecord,NotebookEditor}.tsx`, `src/views/ObsidianImportView.tsx` |
| **J** | Reliability & Data Ownership (Export/Import, Trash, Undo) | P1 | Backend Data API | **Completed** | `functions/api/data/{export,import}.ts`, `functions/api/tasks/{trash,[id]/restore}.ts`, `scripts/db-{backup,restore}.mjs` |
| **K** | Future Ecosystem (CLI, PWA, Offline) | P2 | A–J | **Evaluated / Deferred** | See ADR-005 below |

## 3. Architectural Decision Records (ADRs)

- **ADR-001 — Keep Wrangler local D1 + Node setup/dev orchestration (no dual backend)**:
  Wrangler's local D1 executes real SQLite with exact Cloudflare Pages Functions parity. Root `npm run setup` + `npm run dev` wrap Wrangler + Vite in a single command with Node/npm validation, writable `XDG_CONFIG_HOME` fallback, automatic idempotent migration tracking (`schema_migrations`), optional `--demo` seeding, and local backup/restore without maintaining two diverging backend implementations.
- **ADR-002 — Backward-compatible migration of legacy shortcuts & accessible contracts**:
  Legacy `tasker.shortcuts.v1` localStorage entries migrate automatically into `tasker.config.v1.keybindings`. Browser-conflicting defaults (`Ctrl+Shift+A`, `Ctrl+Shift+P`, `Ctrl+R`) are replaced with browser-safe defaults (`C`, `G P`, `R`) across `default`, `vim`, and `i3` profiles while preserving `?`, `Space`, `1`–`0`, and all existing dialog/button accessibility contracts.
- **ADR-003 — Non-destructive migration `0007_workspace_customization.sql`**:
  Adds `sort_order`, `pinned`, `hidden`, `archived` to `sections` and `sort_order` to `tasks`, plus `schema_migrations`. Existing installations upgrade in-place with full column and foreign-key parity against fresh `schema.sql` installs.
- **ADR-004 — Reusable Split-Pane Layout Architecture**:
  `SplitWorkspace` renders 1 or 2 generic pane slots with `horizontal`/`vertical` orientation, resizable ratio (`0.25`–`0.75`), independent secondary view selector, active pane focus tracking, and tiling WM keyboard bindings (`Alt+V`, `Alt+E`, `[`/`]` or `Alt+H/L`, `Alt+Shift+H/L`).
- **ADR-005 — P2 Ecosystem Evaluation**:
  - **Standalone CLI (`tasker`)**: Strong alignment with keyboard-first/Unix philosophy; recommended next phase using `shared/nlParser.ts` + REST `/api/*` once a personal API token / Cloudflare Access service-token auth pattern is chosen.
  - **Offline PWA / Sync Queue**: Deferred until conflict-resolution semantics beyond `If-Match` revision rejection are designed.
  - **Plugin runtime / Collaboration / AI assistant**: Explicitly rejected to protect privacy, determinism, security, and low maintenance burden.

## 4. Verification Results

- `npm run build` (`tsc -b && vite build`): **PASS** (0 errors)
- `npm run lint` (`eslint .`): **PASS** (0 errors, 0 warnings)
- `npm test`: **47 / 47 PASS** (34 baseline + 13 new tests covering NL parser, key engine/conflicts/config validation, migration 0007, sections metadata, bulk API + undo, trash restore, and data export/import)
- `npm run test:browser`: **18 / 18 PASS** (14 baseline + 4 new end-to-end Playwright journeys covering keyboard-only NL capture/Which-Key/inline edit/Space complete, Command Palette `+` capture & Bulk Action Bar, Sidebar section hide/restore/safe-delete, split panes, shortcut conflict detection, config JSON validation, Trash recovery, and Vault wikilinks/backlinks)
- Clean environment test (`scripts/setup.mjs --skip-install --demo --persist-to <tmp>` + `db-migrate` + `db-backup` + `db-restore`): **PASS**

## 5. Known Limitations & Recommended Next Steps

1. **Multi-pane >2 splits / persistent named layouts**: Currently supports 1 or 2 resizable tiling panes with persisted ratio/orientation/secondary view; extending to an N-node binary split tree is straightforward on top of `SplitWorkspace`.
2. **Standalone `tasker` CLI (Workstream K)**: Build a small Node CLI package in `cli/` reusing `tasker-web/shared/nlParser.ts` and calling `/api/*` with configurable `TASKER_URL` + optional Cloudflare Access Service Token headers.
3. **Interactive Drag-to-Resize Divider**: Split panes currently resize via keyboard (`Alt+Shift+H/L`) and pane header `−`/`+` buttons; adding pointer drag on `.split-divider` is a nice incremental UX polish.
4. **Triage Mode (Superhuman-style single-item Inbox/Overdue queue)**: Recommended high-leverage product enhancement from UX research using the existing Action Registry and NL parser.
