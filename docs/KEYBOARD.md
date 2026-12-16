# Tasker Keyboard Interaction Specification

Press `?` for the active shortcuts. Choose **Default**, **Vim** or **i3** in the dialog to switch profiles immediately. **Customize** opens the keymap editor. Profile choices and individual overrides persist in this browser.

In an empty Inbox, Today or Dashboard, the quickstart shows the current keys for capture, palette, split panes and help. Choose **Add first task** and try `Review PR tomorrow 14:00 30m !high`. Dismissal is saved in this browser.

## 1. Architecture

- **Centralized Action Registry** (`tasker-web/src/features/actions/registry.ts`): Every major application command (`palette.open`, `task.complete`, `task.moveToday`, `pane.toggleSplit`, `nav.today`, etc.) is defined once with its title, description, category, scope, keywords, and per-profile default bindings.
- **Keyboard Binding Engine** (`tasker-web/src/features/actions/keyEngine.ts`):
  - Normalizes keyboard chords consistently across platforms (`Cmd` on macOS maps to `Ctrl`; physical `event.code` is used with modifiers so macOS Option+letter works reliably; layout-independent printable triggers `?`, `/`, `,`, `[`, `]` use `event.key`).
  - Supports **single keys**, **modifier chords**, and **multi-key sequences** (e.g., `G T`, `G D`, `D D`, `Y Y`).
  - **Conflict Detection**: Detects both exact duplicate bindings and prefix conflicts (e.g., binding `G` when `G T` exists), plus conflicts against quick workspace digits `1`–`0`.
  - **Browser-Reserved Linter**: Warns users when assigning browser/OS-reserved combos such as `Ctrl+W`, `Ctrl+T`, `Ctrl+N`, `Ctrl+R`, `Ctrl+Shift+A`, or `Ctrl+Shift+P`.
  - **Which-Key Popup** (`src/components/WhichKeyPopup.tsx`): Displays available follow-up keys whenever a multi-key prefix is pending (`Esc` cancels).
- **Focus Management** (`tasker-web/src/features/navigation/focusManager.ts`):
  - Every `TaskCard` is keyboard-focusable (`tabIndex={0}`) with a high-contrast focus ring.
  - `j` / `k` navigate tasks within the active workspace pane; `g g` / `Shift+G` jump to first/last task.
  - Task actions operate on the focused task, active bulk selection, or hovered task (backward-compatible).
- **Safe Input Guarding**:
  - Shortcuts never fire while typing inside `input`, `textarea`, `select`, `contentEditable`, or during IME composition (`event.isComposing`), or while a native `<dialog open>` is active — except the Command Palette trigger (`Ctrl+K` / `Alt+D`) which opens cleanly on demand.
  - `Space` and `Enter` never hijack native `<button>` or `<a>` activation.

## 2. Built-in Profiles

Single letters are unshifted unless `Shift` is written explicitly. For a sequence like `G I`, press `g`, release it and press `i`. Press `Escape` to cancel a pending sequence.

| Action | Default (Linear/Todoist) | Vim-inspired | i3 / dwm-inspired |
|---|---|---|---|
| Command Palette | `Ctrl+K` | `Ctrl+K` | `Alt+D` |
| Quick Add (NL) | `C` | `O` | `Alt+Enter` |
| Search | `/` | `/` | `/` |
| Shortcut Help | `?` | `?` | `?` |
| Undo | `Ctrl+Z` | `U` | `Ctrl+Z` |
| Focus Next / Prev | `J` / `K` | `J` / `K` | `J` / `K` |
| Focus First / Last | `G G` / `Shift+G` | `G G` / `Shift+G` | `G G` / `Shift+G` |
| Complete / Reopen | `Space` | `Space` | `Space` |
| Inline Edit Title | `E` | `I` | `E` |
| Open Details | `Enter` | `Enter` | `Enter` |
| Today / Tomorrow | `T` / `M` | `T` / `M` | `T` / `M` |
| File in section or Inbox | `S` | `S` | `S` |
| Clear schedule | `Shift+U` | `Shift+U` | `Shift+U` |
| Show or hide completed | `V` | `Shift+C` | `V` |
| Cycle Priority | `P` | `P` | `P` |
| Recurrence | `R` | `R` | `R` |
| Duplicate | `Shift+D` | `Y Y` | `Shift+D` |
| Delete | `Delete` | `D D` | `Delete` |
| Reorder Up / Down | `Alt+ArrowUp` / `Alt+ArrowDown` | `Alt+K` / `Alt+J` | `Alt+Shift+K` / `Alt+Shift+J` |
| Select Task / All / Clear | `X` / `Shift+A` / `Escape` | `Shift+V` / `Shift+A` / `Escape` | `X` / `Shift+A` / `Escape` |
| Toggle sidebar | `Alt+S` | `Alt+S` | `Alt+S` |
| Toggle compact density | `Alt+B` | `Alt+B` | `Alt+B` |
| Toggle dark or light theme | `Alt+T` | `Alt+T` | `Alt+T` |
| Split Pane Toggle / Flip | `Alt+V` / `Alt+E` | `Alt+V` / `Alt+E` | `Alt+V` / `Alt+E` |
| Focus Pane 1 / Pane 2 | `[` / `]` | `Alt+H` / `Alt+L` | `Alt+H` / `Alt+L` |
| Resize Pane Shrink / Grow | `Alt+Shift+H` / `Alt+Shift+L` | `Alt+Shift+H` / `Alt+Shift+L` | `Alt+Shift+H` / `Alt+Shift+L` |
| Go to Views | `G D`, `G T`, `G P`, `G I`, `G C`, `G S`, `G V`, `G ,` + digits `1`–`0` | Same | Same |

## 3. Filing and navigation

- **File tasks.** Focus a task with `J` or `K`, or select several tasks in the active pane. Press `S`, type part of the destination name, then use `↑` or `↓` and `Enter`. Choose **Inbox (Unassigned)** to remove a section assignment. `Escape` closes the picker without moving anything.
- **Browse the calendar.** Press `G C`, then focus a day. `←` and `→` select the previous or next day. `↑` and `↓` move by one week, including across month boundaries. These keys apply only to focused day buttons.
- **Recover space.** `Alt+S` hides or restores the sidebar. The collapsed state survives reloads. Its toggle button shows the current binding in the tooltip.

## 4. Optional Vim Modal Indicator

Users can opt into `interactionMode: "vim-modal"` in **Shortcuts** (`#/shortcuts`) or `tasker.config.json`. This surfaces `NORMAL` / `VISUAL` / `INSERT` mode indicators in the i3-style bottom status bar without forcing modal editing on standard users.

## Inbox triage

Open **Triage inbox** in the palette, press Alt+I or use the Inbox button. The session snapshots the current actionable Inbox. J and K move through it. X marks a task and advances. With marks present, actions apply only to the marked tasks (up to 200). Escape clears marks, then closes the dialog. Use T or M for today or tomorrow, P to cycle priority, S to focus the section selector, Space to complete and Delete to trash. Tab to the tag field and press Enter to apply a new or existing tag. Escape returns from a field to the queue.

Each action advances. Scheduling, prioritising and tagging leave the task in Inbox for a future pass. Ctrl+Z reverses the last triage batch while the dialog is open. The ten most recent undo groups are shared with the planner. Changes are checked per task, so a stale item can stay in the queue while the successful changes remain undoable. Keys above use the default profile. The dialog follows shortcut overrides and profile-specific sequences.

## Named layouts

Use Alt+W to capture the current workspace. Alt+[ and Alt+] switch to the previous or next snapshot. You can also search by layout name in the command palette. All three actions can be rebound. Each snapshot stores the primary route, secondary view and filters, split ratio, orientation, active pane, completed-task visibility and sidebar choices. Stacked Planner section and history filters, smart views and Calendar dates stay with their pane.

Open **Sidebar visibility** in the layout manager to choose views and sections. **Save layout** creates a snapshot. **Update** replaces a saved snapshot with the current workspace after confirmation. Switching discards temporary arrangement changes. Deleting a snapshot leaves the underlying tasks, sections and notes intact. Task detail dialogs, undo groups and bulk selections are temporary.

The last active layout loads when opening Tasker without a route. Direct links still open their target. Up to 32 layouts are stored in the browser's version 1 configuration. Use Settings configuration export/import to move them. A layout references section and smart view IDs in that workspace and does not include their data.

## Tags and saved filters

Press Enter on a task to open details. Choose a reusable tag or enter a new name and color. The × button removes that tag from the current task. Tag names are case-sensitive. Undo from the planner after closing details. Triage can apply the same tags to multiple tasks.

Alt+G cycles through saved Smart Views. Choose one by name in the sidebar or palette. **New smart view** and **Edit filter** combine any selected sections (including Inbox), any priorities, any selected statuses, all required tags, the date window, keyword, note link, and duration limit. Without a status selection only actionable tasks match. A postponed task becomes pending on its scheduled day. Selecting completed or cancelled explicitly loads those summaries outside the normal startup window. Filters use tag names so they survive a database merge that remaps tag IDs.

## Focus timer

Use Shift+F on a focused task or its **Focus** button to start a linked work session. Alt+P starts, pauses or resumes the timer, Alt+Shift+B starts a break and Alt+Shift+X ends the session after confirmation. Pick a preset or set a custom work duration. **Start break** remembers the break duration. Starting another task prompts before interrupting active work.

The timer continues across navigation, reload and sleep. Session history records finished and interrupted work and breaks. **Time by task** counts elapsed work, excluding pauses and breaks. Focus history stays in the browser's local storage, separate from database backups. It stores a task ID and creation time, without copying titles or notes. Older or removed tasks outside the planner cache appear by number. Nothing is sent to a timer service.

## Find a time

In Plan My Day, expand **Suggested times**. Choose a planning date and working hours. Tab to a Schedule button and press Enter to accept a slot. Undo returns the original schedule. Calendar marks overlapping work, and the suggestions panel names the affected tasks.

Suggestions consider unplanned tasks due or scheduled on or before that date, plus undated tasks. Earlier deadlines come first, then higher priority. The first five that fit use their estimates, defaulting to 30 minutes. Existing active timed work (excluding completed, cancelled and deleted tasks) and busy calendar events block slots. Adjacent intervals can touch. Only the latest manually synced Google window is available. If calendars are selected, sync the relevant month first. After disconnect, planning uses Tasker alone. Accepting a suggested slot validates working hours locally and enforces an atomic server-side availability check against saved Tasker tasks (refreshing suggestions on conflict without blocking deliberate manual overlaps). Google Calendar busy periods remain read-only and browser-tab local.
