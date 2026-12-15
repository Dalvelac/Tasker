# Tasker engineering handoff

The last committed UI baseline is 1d40b6a (filing, sidebar, calendar, shortcut profiles), following 80474e7 (layout), 0b61316 (branding) and 574550c (Node 22 test runner). This checkout also had uncommitted onboarding, self-hosting, demo seed and capture work. Keep the public demo separate from personal data. Do not publish, push, tag or migrate remote databases.

## Verification and continuation

The earlier 9ef4191 baseline passed the two independent regression packs (20 checks) and 74 unit/API tests. Further isolated checks found interrupted vault consent, legacy path normalization, source WAL, newer SQLite schema, JSON merge identity, hidden selections and two history paging defects. Recheck on the current checkout. Use temporary Wrangler directories for all test databases. Run npm test, npm run lint and npm run test:browser from the repository root, and npm run demo:capture after building.

Current work covers refinement and regression fixes. Next deliver the Inbox triage and named layouts milestones. Keep the existing action registry, versioned configuration, SQLite migration safety and draft guards. Docker is unavailable on this machine. No remote services have been changed.

## Data safety

SQLite staging now takes a consistent snapshot of the source and rejects unsupported future or custom schemas. JSON exports preserve validated import mappings for repeat merges on restore. Vault replacement consent expires when a client resumes an import or a collision changes. Existing decomposed filenames participate in conflict detection. Completion pages use a timestamp and ID cursor with legacy offset support. Inbox uses IS NULL. Bulk actions cancel if the selection includes hidden items. Verified 86 unit/API checks and the three targeted planner browser regressions locally.
