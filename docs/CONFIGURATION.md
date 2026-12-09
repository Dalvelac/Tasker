# Tasker Configuration-as-Code Format (`tasker.config.v1`)

Tasker stores user personalization in a documented, versioned JSON format persisted in browser `localStorage` under `tasker.config.v1`. Every setting can be edited via the graphical UI (`#/settings` and `#/shortcuts`) or directly as validated JSON with import/export support.

## Legacy Migration

Existing `tasker.shortcuts.v1` bindings are automatically migrated into `tasker.config.v1.keybindings` on first load so existing customizations are preserved without user intervention.

## Schema Reference

```json
{
  "version": 1,
  "theme": "dark",
  "accentColor": "#38bdf8",
  "density": "comfortable",
  "fontScale": "normal",
  "keybindingProfile": "default",
  "interactionMode": "standard",
  "keybindings": {
    "task.quickAdd": "C",
    "task.delete": null
  },
  "sidebar": {
    "density": "comfortable",
    "collapsedGroups": {},
    "hiddenViews": [],
    "viewOrder": ["dashboard", "today", "plan", "focus", "planner", "calendar", "upcoming", "overdue", "inbox", "unscheduled", "obsidian", "sections", "shortcuts", "settings"],
    "showSections": true,
    "showSmartWorkspaces": true
  },
  "workspace": {
    "splitEnabled": false,
    "splitOrientation": "horizontal",
    "splitRatio": 0.52,
    "secondaryView": "obsidian",
    "secondaryParams": {}
  },
  "smartWorkspaces": [
    {
      "id": "urgent-week",
      "name": "Urgent & High",
      "icon": "⚡",
      "color": "#F43F5E",
      "filters": { "priorities": ["urgent", "high"], "dateWindow": "all" },
      "sortBy": "priority",
      "groupBy": "section"
    }
  ],
  "dashboard": {
    "widgets": ["stats", "heatmap", "today", "quickCapture", "focusStats", "pendingSections", "nextTask"]
  }
}
```

## Field Notes

- `keybindings`: Maps any `ActionId` to a key chord/sequence string (e.g. `"Ctrl+K"`, `"G T"`, `"D D"`) or `null` to explicitly disable that shortcut.
- `theme`: `"dark"` or `"light"`.
- `accentColor`: Any 6-digit hex color (`#RRGGBB`).
- `density` / `sidebar.density`: `"comfortable"` or `"compact"`.
- `fontScale`: `"small"`, `"normal"`, or `"large"`.
- `keybindingProfile`: `"default"`, `"vim"`, or `"i3"`.
- `interactionMode`: `"standard"` or `"vim-modal"`.
- `workspace.splitRatio`: Clamped to `0.25`–`0.75`.
- Invalid JSON or invalid fields are rejected cleanly with actionable validation messages; existing active configuration is never corrupted.
