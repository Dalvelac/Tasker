# Tasker local development

> **Recommended:** Run `npm run setup` and `npm run dev` from the repository root (`../`) to install dependencies, initialize and migrate local D1 automatically, and launch both the local Pages Functions API (`127.0.0.1:8788`) and Vite (`127.0.0.1:5173`) in one command. See the root [`README.md`](../README.md) for the full guide.

## Working directly inside `tasker-web/`

For a new local database initialized manually from this directory, run `npm run db:init` once (local D1 only).
For an existing database, run `npm run db:migrate` from the repository root (`npm run db:migrate:remote` for production) to apply only pending SQL migrations in `migrations/`. `schema.sql` is for fresh installs and does not upgrade existing tables.

To run the two dev servers manually from `tasker-web/`:

1. Start the local Pages Functions API in one terminal: `npm run dev:api` (`127.0.0.1:8788`).
2. Start Vite in a second terminal: `npm run dev` (`http://localhost:5173`, proxying `/api` to `127.0.0.1:8788`).

Both servers are required for API mutations and importing/saving notes. No frontend build is required for this workflow.

Run `npm test`, `npm run lint`, and `npm run build` to verify changes.

### Verifying planner changes

Requires **Node.js 22.13+** (for built-in `node:sqlite`; verified on Node 26.14). The build type-checks both the React application (`tsconfig.app.json`) and the Cloudflare Pages Functions (`tsconfig.functions.json`). To run unit/API/migration and desktop/touch Playwright browser tests from this directory:

```bash
npm ci
npx playwright install chromium
npm test
npm run lint
npm run test:browser
```

The browser command builds the production bundle and starts a local Pages server on a free loopback port. It creates and removes its own D1 database in the system temporary directory. Tests cover failed saves, retry and undo, stale edits, vault recovery, wikilinks and backlinks, keyboard navigation, command palette, natural-language capture, bulk actions, split panes, sidebar customization, trash recovery, config-as-code validation, touch layouts, recurrence, and the local clock.

### Upgrading the planner database

Prefer the idempotent migration runner from the repository root, which records applied migrations in `schema_migrations`:

```bash
npm run db:backup           # local SQLite + portable JSON safety backup
npm run db:migrate          # apply pending migrations (0001..0007) locally
npm run db:migrate:remote   # apply pending migrations to remote Cloudflare D1
```

#### Migration `0007_workspace_customization.sql`

Non-destructively adds sidebar workspace metadata (`sort_order`, `pinned`, `hidden`, `archived`) to `sections`, manual ordering (`sort_order`) to `tasks`, and the `schema_migrations` tracking table. Existing tasks, notes, and sections are preserved in place.

#### Migration `0006_planner_integrity.sql`

For databases running schemas through `0005`, `0006` preserves task and note IDs, tag assignments, recurring parents, and completion timestamps while adding `kind`, `revision`, `change_token`, `create_key`, `deleted`, `linked_note_id`, `spawned_by`, `anchor_day`, and `task_changes`. Historical installations that retained pointers to previously deleted objects record those original pointers in `migration_0006_unresolved` while keeping surviving records usable. After applying `0006` manually, verify foreign keys with:

```bash
npx wrangler d1 execute tasker-db --local --command="PRAGMA foreign_key_check"
```

Imported Markdown files appear in the vault. Entries from mixed historical imports appear there for review and retain their planner history until classified. Open one and choose **Keep as task** or **Keep as note**. **Create task from note** creates a separate planner task that links back to the file. Deleting a folder moves its files to **Unfiled notes**.

For a rollout smoke test, create and undo a task, complete a recurring item, import two Markdown files, and navigate away with an unsaved note. Verify the same task IDs, the expected successor date, the vault file count, and draft recovery before releasing the build.

### Upgrading Obsidian path keys (`0004` / `0005`)

For legacy databases without `tasks.source_path_key`, apply `migrations/0004_obsidian_path_key.sql`. It preserves existing notes, including duplicates, and leaves their derived keys empty for Unicode-aware matching by the API on import. Existing duplicate copies remain accessible and editable by ID; imports reuse the oldest matching note instead of creating another copy.

If an earlier version of `0004` added the column but failed to create its unique index, apply only the repair migration:

```bash
npx wrangler d1 execute tasker-db --local --file=./migrations/0005_repair_obsidian_path_keys.sql
```

This resets only derived keys and creates the index if missing. It does not delete or merge notes, change their paths, or alter their contents. It is safe to rerun. For production, apply the same repair with `--remote` before deploying the new API. Avoid imports during the migration/deployment window. Do not rerun `0004` on a database where the column already exists.
