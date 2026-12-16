# Private-device offline tasks

Use a private, single-user deployment on its own HTTPS origin or localhost. This is an opt-in task list for trusted devices. Do not enable it for a public demo, a shared computer, or an origin serving multiple users. Browser storage remains accessible on the device after proxy logout.

## Host configuration

1. Set a unique `TASKER_OFFLINE_ID` in the Pages Functions environment. Use 16–128 letters, digits, underscores or hyphens. For example, generate a fresh value with `node -p "crypto.randomUUID()"`. Keep it stable for that one database and user. This identifier limits where changes can replay. Keep the existing authentication proxy in place.
2. Serve the production build at the origin root. For local testing, build from the repository root with `npm run build` and use Wrangler Pages with the existing D1 binding and a local `.dev.vars` file. The Vite development server does not install the offline shell.
3. Before replacing a database, changing the owner or moving to a different workspace, finish all device syncs and remove each local copy. Rotate the ID for the new workspace. If a device still has unsent work, reconnect it to its original database and scope before switching.

## Device use

Open Settings and select **Enable offline tasks** in the top toolbar. Confirm only on a trusted device. A secure context, service workers, Web Locks and available browser storage are required. Use the browser's install command to add Tasker to the device where supported.

After a successful sync, **Offline tasks** shows up to 250 active planner tasks with dated items first. The list opens automatically on connection loss, including after an offline reload. Add Inbox tasks, edit titles or queue completion there. A change is saved locally when it appears as queued. The rest of the planner, notes and external calendar still need a connection.

Changes sync on reconnect, on the next online launch or with **Sync now**. Keep the tab open during sync. Network and authentication failures leave the queue in place. A sent item is frozen until acknowledged. If the task changed on the server, compare the titles and either save the local title as a new task or confirm keeping the server version. Other queued tasks can still sync. Repeat sync after resolving a connection error.

Use **Remove offline copy** when the queue is empty to clear local task data and unregister the shell. Clearing site data manually, browser storage eviction and private browsing can remove unsent changes. If browser storage becomes corrupted or structurally unreadable (including malformed identifiers, impossible timestamps, or damaged nested entries), Tasker preserves the raw stored entry unchanged, blocks synchronization and snapshot overwrites so no pending edits are lost or sent malformed, keeps the rest of the application usable, and lets you download the raw JSON copy or clear it after explicit confirmation.

Cooperating Tasker tabs serialize offline updates through Web Locks, and every asynchronous sync, refresh, or enablement step rechecks the exact raw `localStorage` value before writing or sending additional mutations so out-of-band storage edits or external restores during an in-flight network request cannot be overwritten. Because the browser `localStorage` API does not provide cross-process atomic compare-and-swap, avoid editing `localStorage` manually while synchronization is actively writing; if an acknowledgement is interrupted after a server write succeeds, retrying the preserved queue entry replays the same idempotent receipt without duplicating tasks. Invalid responses from the server are reported as sync errors and never trigger deletion of a valid local queue.

The device copy is separate from database backups. The service worker caches compiled application files and icons only. The bounded task list, revision references and pending changes use browser local storage. Credentials, note bodies and Google events are excluded.
