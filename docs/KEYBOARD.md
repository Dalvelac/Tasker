# Tasker Keyboard Interaction Specification

Tasker treats keyboard interaction as a first-class architectural layer rather than scattered event handlers.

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
| Cycle Priority | `P` | `P` | `P` |
| Recurrence | `R` | `R` | `R` |
| Duplicate | `Shift+D` | `Y Y` | `Shift+D` |
| Delete | `Delete` | `D D` | `Delete` |
| Reorder Up / Down | `Alt+ArrowUp` / `Alt+ArrowDown` | `Alt+K` / `Alt+J` | `Alt+Shift+K` / `Alt+Shift+J` |
| Select Task / All / Clear | `X` / `Shift+A` / `Escape` | `Shift+V` / `Shift+A` / `Escape` | `X` / `Shift+A` / `Escape` |
| Split Pane Toggle / Flip | `Alt+V` / `Alt+E` | `Alt+V` / `Alt+E` | `Alt+V` / `Alt+E` |
| Focus Pane 1 / Pane 2 | `[` / `]` | `Alt+H` / `Alt+L` | `Alt+H` / `Alt+L` |
| Resize Pane Shrink / Grow | `Alt+Shift+H` / `Alt+Shift+L` | `Alt+Shift+H` / `Alt+Shift+L` | `Alt+Shift+H` / `Alt+Shift+L` |
| Go to Views | `G D`, `G T`, `G P`, `G I`, `G C`, `G S`, `G V`, `G ,` + digits `1`–`0` | Same | Same |

## 3. Optional Vim Modal Indicator

Users can opt into `interactionMode: "vim-modal"` in **Shortcuts** (`#/shortcuts`) or `tasker.config.json`. This surfaces `NORMAL` / `VISUAL` / `INSERT` mode indicators in the i3-style bottom status bar without forcing modal editing on standard users.
