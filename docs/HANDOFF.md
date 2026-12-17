# Tasker engineering handoff

The local development commits follow 1d40b6a (filing, sidebar, calendar, shortcut profiles), 80474e7 (layout), 0b61316 (branding) and 574550c (Node 22 test runner). The refinement commit incorporates work present in the checkout when this session began. No push, tag, release, deployment or production database operations were performed.

## Verification and continuation

All milestones through the private offline task list are committed locally. The final production build, lint, 101 unit/API tests and 54 Chromium and local Pages tests passed. Seven README screenshots were regenerated from the final build using disposable demo data and visually inspected.

Start with [keyboard controls](KEYBOARD.md). Use Alt+I for triage, Alt+W for layouts, Alt+G to cycle saved filters and Shift+F to focus on a task. Setup guides cover [Google Calendar](GOOGLE-CALENDAR.md), [the CLI](CLI.md) and [offline tasks](OFFLINE.md).

### Remaining checks

- Start Docker Compose against a disposable volume and verify persistence after restart. No container runtime was available here.
- Check Google consent and incremental refresh with a test calendar. Verify CLI authentication through a private test proxy. Automated tests used simulated Google responses and a local Pages backend.
- Exercise completion in Zsh and Fish where installed. Bash syntax was checked locally.
- Verify installation and storage persistence across device restarts on target browsers. Chromium covered offline reload, reconnection, lost acknowledgements and conflicts.

### Reproducing verification

Run npm test, npm run lint and npm run test:browser from the repository root. The browser runner builds first and shares one isolated local Wrangler instance, restoring the initial workspace before every test. Do not rebuild dist concurrently. Set TASKER_SHOTS to an existing absolute scratch directory to capture feature screenshots. Use npm run demo:capture after building for the README images. Keep the existing public demo separate from personal data. Do not enable private integrations there.

## Data safety · `6e731d7`

SQLite staging now takes a consistent snapshot of the source and rejects unsupported future or custom schemas. JSON exports preserve validated import mappings for repeat merges on restore. Vault replacement consent expires when a client resumes an import or a collision changes. Existing decomposed filenames participate in conflict detection. Completion pages use a timestamp and ID cursor with legacy offset support. Inbox uses IS NULL. Bulk actions cancel if the selection includes hidden items. Verified 86 unit/API checks and the three targeted planner browser regressions locally.

## Refinement complete · `14d54c5`

The follow-up refinement commit includes the existing onboarding, self-hosting and seed work, plus mobile and keyboard fixes, isolated browser fixtures and seven inspected captures. On this checkout all eight extra regressions, 86 unit/API tests, 42 browser tests, lint and build passed. Docker execution remains unverified.

## Inbox triage · `ed652c0`

Alt+I or the palette opens a stable queue of actionable unfiled tasks. The modal uses effective registry sequences, the existing bulk API and per-task revision checks. Tag assignment uses the existing tags and task_tags schema, an atomic D1 batch, and undo receipts. Partial batch successes are grouped on the existing ten-entry undo stack. A pass ends after one decision per item. Reopen to process remaining unfiled items again. No schema change. Unit/API 90/90, lint, build and both focused Chromium workflows passed. Inspected the queue screenshot.
The full Chromium regression run passed 44/44.

## Named workspace layouts · `4c0123c`

The layout manager uses explicit snapshots in version 1 configuration. Alt+W manages them, Alt+[ and Alt+] switch, and palette search matches layout names. Settings export/import includes snapshots. Planner and Calendar store filters in per-pane route parameters. The active layout restores at root, with explicit links taking precedence. Switches use the existing navigation guard, clear both selections, and refocus the saved pane. Hidden sections here affect only sidebar visibility, independent of global database flags. No migration needed. Inspected Chromium capture and tested 375px layout management, startup, switching, filters and deep links. 92 unit/API tests, lint and build passed.
The full Chromium regression run passed 46/46.

## Tags and Smart Views · `ea8d8c8`

Task details now support adding, reusing and removing tags with optional color on creation. Smart Views combine all required tag names, one or more sections (including Inbox), statuses, dates, priority, duration, note link and keyword. Alt+G cycles filters. Overrides work through the registry. The normal planner startup is unchanged. Explicit history statuses also load matching summaries, so a large archive costs more to open. No schema change. 93 unit/API checks, build, lint and targeted tag/filter browser workflow passed. Examined the filter editor capture.
The full Chromium regression run passed 47/47. The follow-up deterministic overdue-date fix passed its focused test and lint.

## Task-linked Pomodoro · `1afbd62`

Shift+F or Focus starts work linked by task ID and creation timestamp. Existing tasker.focus.v1 sessions remain readable. Clock-based deadlines survive sleep, and completed sessions settle once when next observed. Interruptions count only elapsed work. Breaks and pauses do not add to work totals. History, task totals and timer preferences remain local to the browser. No titles are persisted. When storage fails, current-tab fallback shows a warning. A database export does not transfer timer history. Both focused browser tests, including reload, pause, break, interruption and aggregate checks, passed. Inspected full history screenshot.
Verified 94 unit/API tests, 48 Chromium tests, lint and production build.

## Optional Google Calendar · `ed652df`

Browser token client, explicit calendar selection, read-only month sync and incremental refresh are opt-in. No client secret, persistent credential, new dependency or database write. The app keeps one synced grid per tab, uses per-calendar sync tokens and rebuilds on HTTP 410. See docs/GOOGLE-CALENDAR.md. The stubbed Chromium test verifies two calendars, GET-only access, duplicate handling, cancellation, zone conversion and disconnect. Unit coverage includes pagination and cursor expiry. Inspected the calendar connection capture. No live OAuth consent or real calendar was used. Publication and unattended sync are intentionally excluded.
Verified 95 unit/API tests, lint, production build and 49/49 Chromium tests on the final build. Bulk conflict test now awaits the actual alert. Do not rebuild dist concurrently with browser tests.

## Conflict detection and time suggestions · `95321d1`

Calendar and Plan My Day share interval calculations, including busy all-day events, local times, adjacent intervals and nested overlaps. Plan My Day suggests up to five non-overlapping slots for a chosen date, using local working hours and deadline/priority order. Enter accepts through the revision-checked task mutation and preserves the deadline. Undo is supported. These suggestions do not reserve external time. Unit tests cover the interval algorithm. The browser test exercises keyboard acceptance, overlapping meetings, deadline preservation and undo. Visually inspected the suggested-times panel.
Verified 97 unit/API checks and 50 Chromium tests, lint and production build.

## Markdown review · `5b22805`

The existing vault toolbar now offers Review files using the same Markdown and ZIP parser. This transaction path is for an existing folder and at most 20 files / 1 MB. Full bodies are loaded for comparisons. Conflicts default to skip. Merge appends, copies get unique filenames, and the same transaction creates undo receipts. A guard on the receipt's non-null task_id aborts stale D1 batches. Matching planner titles are informational and limited to loaded records. The existing resumable path still handles larger imports, new vaults and drag-and-drop. Atomic rollback and Chromium compare/merge/undo tests passed, with inspected screenshot.
Verified 98 unit/API checks and 51 Chromium tests, lint and production build.

## Standalone CLI · `65011ec`

bin/tasker.mjs runs with Node alone. Commands include add, inbox, today, list, search, schedule, done, focus and completion. CLI focus emits its own result, separate from browser history. HTTP is limited to unauthenticated loopback. HTTPS uses a private bearer file for a validating proxy or Cloudflare Access service credentials. See docs/CLI.md. Automated checks cover argument validation, secret handling, idempotent creation and optimistic conflicts against isolated Pages. No remote auth service was used.
Verified 100 unit/API checks and 52 Chromium/local Pages tests, plus lint. Bash completion syntax passed. Zsh and Fish are unavailable here.

## Replay boundary · `a436fd5`

Before enabling offline changes, added a host-defined private workspace scope and receipt-checked writes. With no TASKER_OFFLINE_ID configured the endpoint is disabled. Change requests must match the workspace and the original task ID, creation time and revision. Immutable payload retries reuse the existing task creation key or change journal receipt. Existing data and schemas remain unchanged. Unit/API suite 101/101, build and lint verified. The scoped endpoint is for a private single-user origin. A host must rotate the scope when changing users or replacing the database.

## Private offline tasks · `025d5df`

The opt-in device copy uses the existing manifest, a network-first shell-only service worker and Web Locks around local browser queue updates. It stores up to 250 active task summaries without note bodies, and supports Inbox creation, title editing and completion. A failed response leaves the original payload immutable until retry succeeds. A stale change is isolated for explicit resolution. Launch or reconnect with a tab open, or use Sync now. See docs/OFFLINE.md for scope rotation, storage limitations and removal. The remaining app features require the network. Tested offline reload with four changes and conflict resolution and inspected a screenshot.
Final suite passed 101 unit/API tests, 54 Chromium and local Pages tests, lint and production build. Lost acknowledgement followed by retry created a single server row.

## v0.3.0-beta.1 pre-release stabilization

Addressed all confirmed findings from the independent v0.3 QA audit (`213f328`):

- **Docker CA certificates & smoke test (`a55460c`)**: Installed `ca-certificates` cleanly in `Dockerfile` (removing apt lists, preserving TLS validation), excluded `demo-seed.sql` in `.dockerignore`, added `scripts/docker-smoke.mjs` (`npm run test:docker`), wired `docker-smoke` into `.github/workflows/ci.yml`, and added static Docker hardening assertions in `tests/db-reliability.test.ts`. Live Docker execution still requires a Docker-enabled host or GitHub Actions CI run (no container runtime is installed on this workstation).
- **Authoritative scheduling concurrency guard (`2d0f62b`)**: Added atomic `requireAvailable: true` overlap checking inside `db.batch()` in `functions/_shared/taskWrites.ts` (ignoring deleted, note, completed, and cancelled tasks; preserving intentional manual overlaps, `If-Match`, `preserveDeadline`, and undo receipts), aligned `schedule.ts` to skip completed tasks, updated `TimeSuggestions.tsx` to revalidate working hours / calendar / clock and refresh commitments before showing conflict status, and integrated `stale-suggestion.test.mjs` plus 12 concurrency/edge-case tests across unit and browser suites.
- **WCAG 2.2 AA accent contrast (`d09eac9`)**: Added `src/features/config/accent.ts` to derive accessible `--accent-fg` (>= 4.8:1 across bare and composited soft/hover backgrounds), `--accent-strong` (>= 3.25:1 for focus/active borders), and `--accent-on-solid` (>= 4.5:1) tokens for all six built-in presets and arbitrary custom accents in both Light and Dark themes; applied initial theme synchronously in `main.tsx` (`useLayoutEffect` in `useTaskerConfig.ts`) to prevent dark-to-light FOUC; added unit and real-Chromium composited contrast regression tests (`tests/accent-contrast.test.ts`, `tests/browser/accessibility.test.mjs`) and visually inspected desktop/mobile screenshots.
- **UI pluralization & wording (`0f3e41b`)**: Added `src/lib/format.ts` (`plural`) and fixed singular/plural wording across `MarkdownReview`, `OfflineTasks`, `BulkActionBar`, `ObsidianDropzone`, `CommandPalette`, `StackedPlannerView`, `InboxView`, `SectionsView`, `ShortcutsView`, `SettingsView`, `NotebookSidebar`, and `NotebookEditor`.
- **Dialog lifecycle & mobile layout readiness (`abbe4e4`)**: Switched `Dialog.tsx` to `useLayoutEffect` with open-state and pointer-detail (`event.detail > 0`) backdrop guards, added `aria-haspopup`/`aria-expanded` on the Layouts button, and waited for observable `Today Command Center` readiness in `tests/browser/layouts.test.mjs`. Passed 16/16 pre-fix and 20/20 post-fix concurrent stress runs.
- **Release-readiness integration coverage (`6f932bf`)**: Added isolated localhost HTTPS proxy Bearer/Cloudflare-Access/redirect-block and `bash` completion execution checks in `tests/cli.test.ts`, Google Calendar failed-refresh snapshot preservation and token expiry checks in `tests/browser/calendar-sync.test.mjs`, and corrupted local offline queue alerting in `OfflineTasks.tsx` + `tests/browser/offline.test.mjs`.

## v0.3.0-beta.1 re-audit stabilization (post-`f553739`)

Addressed all three findings from the independent re-audit of commit `f553739`:

- **Docker CI smoke test (`f47dcc9`)**: Updated all three vault note queries in `scripts/docker-smoke.mjs` via shared exported constants (`VAULT_NOTES_QUERY = '/api/tasks?kind=vault&summary=true&includeDone=true'`), strengthened post-restart and post-recreation persistence assertions (exact counts, duplicate detection, task ID/title, tag ID/name/color & task association, full note body, and clean non-demo empty workspace), hardened container/volume/network cleanup on failure and signals, verified `.github/workflows/ci.yml` `docker-smoke` job configuration, and added live local-API integration coverage executing the exported smoke helpers in `tests/db-reliability.test.ts`. Live Docker Compose execution still requires a Docker-enabled host or GitHub Actions CI runner (no `docker`/`podman` binary is installed on this workstation).
- **Overnight & multi-day scheduling conflicts (`32eaf99`)**: Added pure Gregorian wall-clock calendar math in `tasker-web/shared/schedule.ts`, updated `src/features/calendar/schedule.ts` to clip overnight and multi-day commitments onto subsequent planning days, replaced the single-day predicate in `functions/_shared/taskWrites.ts` with an atomic two-branch `UNION ALL` `NOT EXISTS (...)` overlap guard inside `db.batch()` (bounded `idx_tasks_date` range plus active-only multi-day branch), and added 16+ unit, API, and Chromium browser regressions (including real Quick Add `Overnight train 2036-11-10 23:30 90m` -> Plan My Day `2036-11-11` and stale midnight suggestion rejection). Visually inspected the Plan My Day screenshots.
- **Offline storage corruption recovery (`7189625`)**: Added centralized strict runtime validation (`parseDevice`, `validateDevice`, `OfflineStorageError`) in `src/features/offline/device.ts` covering root fields, every cached `Row`, every queued `Change` (including nested `base`, `conflict`, field types, and duplicate IDs/keys), plus `readRawDevice()` and lock-verified `clearCorruptedDevice()`. Hardened `src/components/OfflineTasks.tsx` so corrupted snapshots (reload, offline reload, cross-tab `storage` events, or in-place mutation before sync/refresh) keep the main application usable, preserve `localStorage['tasker.offline.v1']` byte-for-byte, block sync/snapshot/re-enable writes, provide raw backup download and explicit-confirmation clear actions, and resume normal operation if valid storage returns. Added 5 unit tests (`tests/offline-device.test.ts`) and 3 new Chromium browser test suites in `tests/browser/offline.test.mjs`, and visually inspected Today and Settings recovery screenshots.

Verified locally on Node `v26.15.0`: `npm run lint`, `npm run build`, `116/116` unit/API tests (`npm test`), and `66/66` Playwright Chromium tests (`npm run test:browser`), with `git diff --check` clean. Unverified locally: live `npm run test:docker` on a Docker host and CI execution on Node 22.

## v0.3.0-beta.1 final pre-release stabilization (post-`e2a9d72`)

Addressed all three findings from the independent re-audit of commit `e2a9d72`:

- **Stale-snapshot detection during in-flight offline sync (`6c0e123`)**: Added centralized `createStorageSession()` (`verify()`/`commit()`) and `OfflineStorageChangedError` in `src/features/offline/device.ts` so `synchronize()`, `updateSnapshot()`, `enableDevice()`, `disableDevice()`, `queueChange()`, `resolveChange()`, and `clearCorruptedDevice(expectedRaw)` verify the exact raw `localStorage['tasker.offline.v1']` string across every asynchronous boundary (initial GET, POST, post-POST ack GET, conflict GET, service worker registration). Out-of-band modifications, corruption, replacements, or removals abort immediately without writing or issuing subsequent mutations, preserving damaged storage byte-for-byte and keeping idempotent replay safe. Separated malformed server responses from `OfflineStorageError` so bad server payloads never offer deletion of a valid local queue. Hardened `src/components/OfflineTasks.tsx` against stale async callbacks overwriting corruption state. Added 2 controlled-promise unit test suites (`tests/offline-device.test.ts`) and 4 Chromium browser suites (`tests/browser/offline.test.mjs`, including real two-tab delayed-response `race.mjs` reproduction).
- **Canonical offline UUID, timestamp, and workspace validation (`7c8c0b4`)**: Added pure shared `tasker-web/shared/offlineValidation.ts` enforcing canonical RFC 4122/9562 UUIDs (versions 1–8, RFC variant `[89ab]`, rejecting 36 hyphens and nil/max UUIDs), strict Gregorian SQLite/D1 and ISO 8601 timestamps (preserving exact strings verbatim for optimistic concurrency and replay hashes), and 64-char lowercase SHA-256 workspace digests across both `src/features/offline/device.ts` and `functions/api/offline.ts` (HTTP `400` with zero DB writes on malformed API payloads). Added unit, API, and browser coverage matching `malformed.mjs`.
- **Overnight & multi-day calendar visualization (`ffd126a`)**: Added `timedTaskSpanOnDay()` and `formatMinuteClock()` in `shared/schedule.ts`, memoized O(N) per-day `buildCalendarDayMap()` in `src/features/calendar/schedule.ts`, bounded `includeSpillover=true` range loading in `functions/api/tasks/index.ts`, and updated `src/views/CalendarView.tsx` + `src/styles/components.css` so overnight and multi-day tasks render on every occupied day with independent per-day `Overlap` indicators, accurate counts, carryover Day summary labels (`Continues tomorrow` / `From previous day`), original task links, filter support, and responsive mobile/light/dark layout. Added unit, API, and browser coverage matching `calendar-check.mjs`.
- **Offline sync confirmation, warning persistence & audit hardening (`9ec0b05`, `987125d`)**: Required validated POST mutation confirmations in `src/features/offline/device.ts` (`isValidOfflineTaskId(id)` for creates, `ok === true` for edits/completions) and guarded `load()` against empty `204`/`200 {}`/`null` GET envelopes before acknowledging or refreshing queued items, preserving drafts and idempotency keys for safe retry. Fixed `OfflineTasks.tsx` so background `updateSnapshot()` refreshes preserve unresolved `check sync` warnings while queued items remain unsynchronized, only clearing snapshot-refresh errors on refresh success or clearing all warnings once the queue drains / storage is removed, and distinguishing `OfflineStorageError` from `SecurityError`. Tightened negative UTC offset bounds (`-12:00..+14:00`) in `shared/offlineValidation.ts`, aligned `ROUND(...)` / `${effDurSql}` / inverted-range guard in `functions/api/tasks/index.ts`, and strengthened `tests/offline-api.test.ts` (persisted SQLite `created_at`/`revision`, exact error-message assertions, and positive control) plus Chromium browser coverage for proxy-stripped 204/200 responses and background refresh warning preservation.

Verified locally on Node `v26.15.0`: `npm run lint`, `npm run build`, `123/123` unit/API tests (`npm test`), `73/73` Playwright Chromium tests (`npm run test:browser`), all three independent audit probes (`race.mjs`, `malformed.mjs`, `calendar-check.mjs`), visually inspected Dark, Light, and 375px Mobile screenshots, and `git diff --check` clean. Unverified locally: live `npm run test:docker` (Docker Compose unavailable on this host; container persistence was verified under Podman during the `e2a9d72` audit) and clean `npm --prefix tasker-web ci` / test execution under Node 22 (host has Node `v26.15.0`).
