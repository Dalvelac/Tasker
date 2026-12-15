import type { KeybindingProfile } from '../config/types'

export type ActionCategory = 'Global' | 'Navigation' | 'Task' | 'Selection' | 'Workspace' | 'System'
export type ActionScope = 'global' | 'task' | 'selection' | 'workspace'

export type ActionId =
  | 'palette.open'
  | 'search.open'
  | 'shortcuts.help'
  | 'task.focusSession'
  | 'focus.toggle'
  | 'focus.stop'
  | 'focus.break'
  | 'smart.next'
  | 'layout.manage'
  | 'layout.next'
  | 'layout.previous'
  | 'inbox.triage'
  | 'task.quickAdd'
  | 'task.undo'
  | 'task.toggleCompleted'
  | 'task.focusNext'
  | 'task.focusPrev'
  | 'task.focusFirst'
  | 'task.focusLast'
  | 'task.complete'
  | 'task.editTitle'
  | 'task.openDetail'
  | 'task.moveToday'
  | 'task.moveTomorrow'
  | 'task.moveSection'
  | 'task.clearDate'
  | 'task.priorityCycle'
  | 'task.recurrence'
  | 'task.duplicate'
  | 'task.delete'
  | 'task.moveUp'
  | 'task.moveDown'
  | 'selection.toggle'
  | 'selection.all'
  | 'selection.clear'
  | 'nav.dashboard'
  | 'nav.today'
  | 'nav.plan'
  | 'nav.focus'
  | 'nav.planner'
  | 'nav.calendar'
  | 'nav.upcoming'
  | 'nav.overdue'
  | 'nav.inbox'
  | 'nav.unscheduled'
  | 'nav.obsidian'
  | 'nav.sections'
  | 'nav.shortcuts'
  | 'nav.settings'
  | 'pane.toggleSplit'
  | 'pane.toggleOrientation'
  | 'pane.focusNext'
  | 'pane.focusPrev'
  | 'pane.resizeGrow'
  | 'pane.resizeShrink'
  | 'sidebar.toggle'
  | 'sidebar.toggleDensity'
  | 'theme.toggle'

export type ActionDefinition = {
  id: ActionId
  title: string
  description: string
  category: ActionCategory
  scope: ActionScope
  keywords: string[]
  bindings: Record<KeybindingProfile, string | null>
}

export const actionRegistry: ActionDefinition[] = [
  // Global
  {
    id: 'task.focusSession', title: 'Focus on task', description: 'Start a linked Pomodoro session',
    scope: 'task', category: 'Task', keywords: ['focus', 'timer', 'work'],
    bindings: { default: 'Shift+F', vim: 'Shift+F', i3: 'Shift+F' },
  },
  {
    id: 'focus.toggle', title: 'Start or pause timer', description: 'Toggle the current work or break timer',
    scope: 'global', category: 'Global', keywords: ['focus', 'pomodoro', 'resume'],
    bindings: { default: 'Alt+P', vim: 'Alt+P', i3: 'Alt+P' },
  },
  {
    id: 'focus.stop', title: 'End timer', description: 'Stop the timer and save elapsed time',
    scope: 'global', category: 'Global', keywords: ['focus', 'pomodoro', 'stop'],
    bindings: { default: 'Alt+Shift+X', vim: 'Alt+Shift+X', i3: 'Alt+Shift+X' },
  },
  {
    id: 'focus.break', title: 'Start break', description: 'Start a break using the last break duration',
    scope: 'global', category: 'Global', keywords: ['focus', 'pomodoro', 'rest'],
    bindings: { default: 'Alt+Shift+B', vim: 'Alt+Shift+B', i3: 'Alt+Shift+B' },
  },
  {
    id: 'smart.next',
    title: 'Next saved filter',
    description: 'Cycle through Smart Views or create a new filter',
    category: 'Workspace',
    scope: 'workspace',
    keywords: ['filter', 'smart', 'tag'],
    bindings: { default: 'Alt+G', vim: 'Alt+G', i3: 'Alt+G' },
  },
  {
    id: 'layout.manage',
    title: 'Manage workspace layouts',
    description: 'Save, update or switch pane arrangements and sidebar visibility',
    category: 'Workspace',
    scope: 'workspace',
    keywords: ['layout', 'name', 'split', 'switch'],
    bindings: { default: 'Alt+W', vim: 'Alt+W', i3: 'Alt+W' },
  },
  {
    id: 'layout.previous',
    title: 'Previous workspace layout',
    description: 'Restore the previous saved layout',
    category: 'Workspace',
    scope: 'workspace',
    keywords: ['layout', 'switch'],
    bindings: { default: 'Alt+[', vim: 'Alt+[', i3: 'Alt+[' },
  },
  {
    id: 'layout.next',
    title: 'Next workspace layout',
    description: 'Restore the next saved layout',
    category: 'Workspace',
    scope: 'workspace',
    keywords: ['layout', 'switch'],
    bindings: { default: 'Alt+]', vim: 'Alt+]', i3: 'Alt+]' },
  },
  {
    id: 'inbox.triage',
    title: 'Triage inbox',
    description: 'Work through unfiled tasks individually or in batches',
    category: 'Global',
    scope: 'global',
    keywords: ['organize', 'inbox', 'batch', 'queue'],
    bindings: { default: 'Alt+I', vim: 'Alt+I', i3: 'Alt+I' },
  },
  {
    id: 'palette.open',
    title: 'Open Command Palette',
    description: 'Run commands, jump to views/sections, or search tasks & notes',
    category: 'Global',
    scope: 'global',
    keywords: ['command', 'palette', 'actions', 'menu', 'dmenu', 'run'],
    bindings: { default: 'Ctrl+K', vim: 'Ctrl+K', i3: 'Alt+D' },
  },
  {
    id: 'search.open',
    title: 'Search tasks and notes',
    description: 'Full-text search across planner tasks and Markdown vault',
    category: 'Global',
    scope: 'global',
    keywords: ['find', 'search', 'query', 'grep', 'notes'],
    bindings: { default: '/', vim: '/', i3: '/' },
  },
  {
    id: 'task.quickAdd',
    title: 'Quick add task',
    description: 'Capture a task with natural-language dates, priority and section',
    category: 'Global',
    scope: 'global',
    keywords: ['new', 'create', 'capture', 'add', 'task'],
    bindings: { default: 'C', vim: 'O', i3: 'Alt+Enter' },
  },
  {
    id: 'shortcuts.help',
    title: 'Show keyboard shortcuts',
    description: 'Open quick keyboard shortcut reference dialog',
    category: 'Global',
    scope: 'global',
    keywords: ['help', 'keys', 'bindings', 'cheatsheet'],
    bindings: { default: '?', vim: '?', i3: '?' },
  },
  {
    id: 'task.undo',
    title: 'Undo last change',
    description: 'Revert the most recent task create, edit, completion or deletion',
    category: 'Global',
    scope: 'global',
    keywords: ['undo', 'revert', 'back'],
    bindings: { default: 'Ctrl+Z', vim: 'U', i3: 'Ctrl+Z' },
  },
  {
    id: 'task.toggleCompleted',
    title: 'Toggle completed tasks',
    description: 'Show or hide completed tasks in planner lists',
    category: 'Global',
    scope: 'global',
    keywords: ['done', 'completed', 'filter', 'hide', 'show'],
    bindings: { default: 'V', vim: 'Shift+C', i3: 'V' },
  },

  // Focus & Task Navigation
  {
    id: 'task.focusNext',
    title: 'Focus next task',
    description: 'Move keyboard focus to the next visible task card',
    category: 'Task',
    scope: 'global',
    keywords: ['down', 'next', 'navigate', 'vim', 'j'],
    bindings: { default: 'J', vim: 'J', i3: 'J' },
  },
  {
    id: 'task.focusPrev',
    title: 'Focus previous task',
    description: 'Move keyboard focus to the previous visible task card',
    category: 'Task',
    scope: 'global',
    keywords: ['up', 'previous', 'navigate', 'vim', 'k'],
    bindings: { default: 'K', vim: 'K', i3: 'K' },
  },
  {
    id: 'task.focusFirst',
    title: 'Focus first task',
    description: 'Jump keyboard focus to the first visible task card',
    category: 'Task',
    scope: 'global',
    keywords: ['top', 'first', 'gg'],
    bindings: { default: 'G G', vim: 'G G', i3: 'G G' },
  },
  {
    id: 'task.focusLast',
    title: 'Focus last task',
    description: 'Jump keyboard focus to the last visible task card',
    category: 'Task',
    scope: 'global',
    keywords: ['bottom', 'last', 'end'],
    bindings: { default: 'Shift+G', vim: 'Shift+G', i3: 'Shift+G' },
  },

  // Task Manipulation (focused or hovered task)
  {
    id: 'task.complete',
    title: 'Complete or reopen task',
    description: 'Toggle completion state for focused or hovered task',
    category: 'Task',
    scope: 'task',
    keywords: ['done', 'finish', 'check', 'reopen', 'toggle'],
    bindings: { default: 'Space', vim: 'Space', i3: 'Space' },
  },
  {
    id: 'task.editTitle',
    title: 'Inline edit task title',
    description: 'Edit the focused task title directly without opening a modal',
    category: 'Task',
    scope: 'task',
    keywords: ['edit', 'rename', 'title', 'inline'],
    bindings: { default: 'E', vim: 'I', i3: 'E' },
  },
  {
    id: 'task.openDetail',
    title: 'Open task details',
    description: 'Open full details modal for the focused task',
    category: 'Task',
    scope: 'task',
    keywords: ['open', 'inspect', 'detail', 'view'],
    bindings: { default: 'Enter', vim: 'Enter', i3: 'Enter' },
  },
  {
    id: 'task.moveToday',
    title: 'Schedule task for today',
    description: 'Move focused task (or selection) to today',
    category: 'Task',
    scope: 'task',
    keywords: ['today', 'schedule', 'date', 'move'],
    bindings: { default: 'T', vim: 'T', i3: 'T' },
  },
  {
    id: 'task.moveTomorrow',
    title: 'Schedule task for tomorrow',
    description: 'Move focused task (or selection) to tomorrow',
    category: 'Task',
    scope: 'task',
    keywords: ['tomorrow', 'defer', 'schedule', 'move'],
    bindings: { default: 'M', vim: 'M', i3: 'M' },
  },
  {
    id: 'task.moveSection',
    title: 'Move task to section',
    description: 'Assign focused task (or selection) to a section or Inbox via fuzzy picker',
    category: 'Task',
    scope: 'task',
    keywords: ['section', 'project', 'move', 'file', 'triage', 'inbox'],
    bindings: { default: 'S', vim: 'S', i3: 'S' },
  },
  {
    id: 'task.clearDate',
    title: 'Remove task date',
    description: 'Move focused task to Unscheduled',
    category: 'Task',
    scope: 'task',
    keywords: ['unschedule', 'clear', 'date', 'someday'],
    bindings: { default: 'Shift+U', vim: 'Shift+U', i3: 'Shift+U' },
  },
  {
    id: 'task.priorityCycle',
    title: 'Cycle task priority',
    description: 'Cycle focused task priority (low → normal → high → urgent)',
    category: 'Task',
    scope: 'task',
    keywords: ['priority', 'urgent', 'high', 'importance'],
    bindings: { default: 'P', vim: 'P', i3: 'P' },
  },
  {
    id: 'task.recurrence',
    title: 'Configure recurrence',
    description: 'Set daily, weekly or monthly repeat rule on focused task',
    category: 'Task',
    scope: 'task',
    keywords: ['repeat', 'recurring', 'schedule', 'rrule'],
    bindings: { default: 'R', vim: 'R', i3: 'R' },
  },
  {
    id: 'task.duplicate',
    title: 'Duplicate task',
    description: 'Create a copy of the focused task',
    category: 'Task',
    scope: 'task',
    keywords: ['copy', 'clone', 'duplicate'],
    bindings: { default: 'Shift+D', vim: 'Y Y', i3: 'Shift+D' },
  },
  {
    id: 'task.delete',
    title: 'Delete task',
    description: 'Soft-delete focused task (recoverable via Undo or Trash)',
    category: 'Task',
    scope: 'task',
    keywords: ['remove', 'delete', 'trash'],
    bindings: { default: 'Delete', vim: 'D D', i3: 'Delete' },
  },
  {
    id: 'task.moveUp',
    title: 'Move task up',
    description: 'Reorder focused task upward in its list',
    category: 'Task',
    scope: 'task',
    keywords: ['reorder', 'sort', 'up'],
    bindings: { default: 'Alt+ArrowUp', vim: 'Alt+K', i3: 'Alt+Shift+K' },
  },
  {
    id: 'task.moveDown',
    title: 'Move task down',
    description: 'Reorder focused task downward in its list',
    category: 'Task',
    scope: 'task',
    keywords: ['reorder', 'sort', 'down'],
    bindings: { default: 'Alt+ArrowDown', vim: 'Alt+J', i3: 'Alt+Shift+J' },
  },

  // Bulk Selection
  {
    id: 'selection.toggle',
    title: 'Toggle task selection',
    description: 'Add or remove focused task from bulk selection',
    category: 'Selection',
    scope: 'task',
    keywords: ['select', 'bulk', 'multi', 'mark', 'visual'],
    bindings: { default: 'X', vim: 'Shift+V', i3: 'X' },
  },
  {
    id: 'selection.all',
    title: 'Select all visible tasks',
    description: 'Select all tasks rendered in the active view for bulk operations',
    category: 'Selection',
    scope: 'global',
    keywords: ['select all', 'bulk'],
    bindings: { default: 'Shift+A', vim: 'Shift+A', i3: 'Shift+A' },
  },
  {
    id: 'selection.clear',
    title: 'Clear selection',
    description: 'Deselect all selected tasks',
    category: 'Selection',
    scope: 'selection',
    keywords: ['deselect', 'clear', 'cancel'],
    bindings: { default: 'Escape', vim: 'Escape', i3: 'Escape' },
  },

  // Navigation (multi-key g-sequences)
  {
    id: 'nav.dashboard',
    title: 'Go to Dashboard',
    description: 'Open overview dashboard and productivity heatmap',
    category: 'Navigation',
    scope: 'global',
    keywords: ['home', 'dashboard', 'overview', 'stats'],
    bindings: { default: 'G D', vim: 'G D', i3: 'G D' },
  },
  {
    id: 'nav.today',
    title: 'Go to Today',
    description: 'Open Today Command Center',
    category: 'Navigation',
    scope: 'global',
    keywords: ['today', 'daily', 'now'],
    bindings: { default: 'G T', vim: 'G T', i3: 'G T' },
  },
  {
    id: 'nav.plan',
    title: 'Go to Plan My Day',
    description: 'Open daily planning lanes (Morning, Afternoon, Night)',
    category: 'Navigation',
    scope: 'global',
    keywords: ['plan', 'day', 'morning', 'afternoon'],
    bindings: { default: 'G P', vim: 'G P', i3: 'G P' },
  },
  {
    id: 'nav.focus',
    title: 'Go to Focus Timer',
    description: 'Open Pomodoro focus session timer',
    category: 'Navigation',
    scope: 'global',
    keywords: ['pomodoro', 'timer', 'focus'],
    bindings: { default: 'G F', vim: 'G F', i3: 'G F' },
  },
  {
    id: 'nav.planner',
    title: 'Go to Stacked Planner',
    description: 'Open multi-day stacked schedule view',
    category: 'Navigation',
    scope: 'global',
    keywords: ['stacked', 'planner', 'agenda'],
    bindings: { default: 'G L', vim: 'G L', i3: 'G L' },
  },
  {
    id: 'nav.calendar',
    title: 'Go to Calendar',
    description: 'Open monthly calendar view',
    category: 'Navigation',
    scope: 'global',
    keywords: ['calendar', 'month', 'dates'],
    bindings: { default: 'G C', vim: 'G C', i3: 'G C' },
  },
  {
    id: 'nav.upcoming',
    title: 'Go to Next 7 Days',
    description: 'Open upcoming week queue',
    category: 'Navigation',
    scope: 'global',
    keywords: ['upcoming', 'week', 'next'],
    bindings: { default: 'G U', vim: 'G U', i3: 'G U' },
  },
  {
    id: 'nav.overdue',
    title: 'Go to Overdue',
    description: 'Open overdue recovery queue',
    category: 'Navigation',
    scope: 'global',
    keywords: ['overdue', 'late', 'past'],
    bindings: { default: 'G O', vim: 'G O', i3: 'G O' },
  },
  {
    id: 'nav.inbox',
    title: 'Go to Inbox',
    description: 'Open unassigned quick-capture inbox',
    category: 'Navigation',
    scope: 'global',
    keywords: ['inbox', 'triage', 'capture'],
    bindings: { default: 'G I', vim: 'G I', i3: 'G I' },
  },
  {
    id: 'nav.unscheduled',
    title: 'Go to Unscheduled',
    description: 'Open undated backlog and postponed tasks',
    category: 'Navigation',
    scope: 'global',
    keywords: ['unscheduled', 'backlog', 'someday', 'postponed'],
    bindings: { default: 'G N', vim: 'G N', i3: 'G N' },
  },
  {
    id: 'nav.obsidian',
    title: 'Go to Markdown Vault',
    description: 'Open Markdown vault and Obsidian importer',
    category: 'Navigation',
    scope: 'global',
    keywords: ['obsidian', 'vault', 'notes', 'markdown'],
    bindings: { default: 'G V', vim: 'G V', i3: 'G V' },
  },
  {
    id: 'nav.sections',
    title: 'Go to Sections',
    description: 'Manage areas, projects and vaults',
    category: 'Navigation',
    scope: 'global',
    keywords: ['sections', 'projects', 'areas', 'folders'],
    bindings: { default: 'G S', vim: 'G S', i3: 'G S' },
  },
  {
    id: 'nav.shortcuts',
    title: 'Go to Shortcuts',
    description: 'Configure keybindings, profiles and presets',
    category: 'Navigation',
    scope: 'global',
    keywords: ['shortcuts', 'keybindings', 'keymap'],
    bindings: { default: 'G K', vim: 'G K', i3: 'G K' },
  },
  {
    id: 'nav.settings',
    title: 'Go to Settings & Config',
    description: 'Themes, config-as-code JSON, backup/restore and trash recovery',
    category: 'Navigation',
    scope: 'global',
    keywords: ['settings', 'preferences', 'config', 'theme', 'backup', 'trash'],
    bindings: { default: 'G ,', vim: 'G ,', i3: 'G ,' },
  },

  // Split-pane tiling workspace
  {
    id: 'pane.toggleSplit',
    title: 'Toggle split-pane layout',
    description: 'Split workspace into two tiling panes (or return to single pane)',
    category: 'Workspace',
    scope: 'workspace',
    keywords: ['split', 'pane', 'tile', 'i3', 'dwm', 'window'],
    bindings: { default: 'Alt+V', vim: 'Alt+V', i3: 'Alt+V' },
  },
  {
    id: 'pane.toggleOrientation',
    title: 'Flip split orientation',
    description: 'Switch split panes between side-by-side and stacked layout',
    category: 'Workspace',
    scope: 'workspace',
    keywords: ['orientation', 'horizontal', 'vertical', 'layout'],
    bindings: { default: 'Alt+E', vim: 'Alt+E', i3: 'Alt+E' },
  },
  {
    id: 'pane.focusPrev',
    title: 'Focus primary pane',
    description: 'Move active focus to the primary workspace pane',
    category: 'Workspace',
    scope: 'workspace',
    keywords: ['pane', 'left', 'focus', 'window'],
    bindings: { default: '[', vim: 'Alt+H', i3: 'Alt+H' },
  },
  {
    id: 'pane.focusNext',
    title: 'Focus secondary pane',
    description: 'Move active focus to the secondary workspace pane',
    category: 'Workspace',
    scope: 'workspace',
    keywords: ['pane', 'right', 'focus', 'window'],
    bindings: { default: ']', vim: 'Alt+L', i3: 'Alt+L' },
  },
  {
    id: 'pane.resizeGrow',
    title: 'Grow primary pane',
    description: 'Increase primary split-pane width/height by 5%',
    category: 'Workspace',
    scope: 'workspace',
    keywords: ['resize', 'wider', 'grow', 'pane'],
    bindings: { default: 'Alt+Shift+L', vim: 'Alt+Shift+L', i3: 'Alt+Shift+L' },
  },
  {
    id: 'pane.resizeShrink',
    title: 'Shrink primary pane',
    description: 'Decrease primary split-pane width/height by 5%',
    category: 'Workspace',
    scope: 'workspace',
    keywords: ['resize', 'narrower', 'shrink', 'pane'],
    bindings: { default: 'Alt+Shift+H', vim: 'Alt+Shift+H', i3: 'Alt+Shift+H' },
  },

  // System / Personalization
  {
    id: 'sidebar.toggle',
    title: 'Toggle sidebar visibility',
    description: 'Show or collapse the navigation sidebar',
    category: 'System',
    scope: 'global',
    keywords: ['sidebar', 'collapse', 'expand', 'navigation', 'panel'],
    bindings: { default: 'Alt+S', vim: 'Alt+S', i3: 'Alt+S' },
  },
  {
    id: 'sidebar.toggleDensity',
    title: 'Toggle compact density',
    description: 'Switch between compact and comfortable UI density',
    category: 'System',
    scope: 'global',
    keywords: ['compact', 'density', 'sidebar', 'ui'],
    bindings: { default: 'Alt+B', vim: 'Alt+B', i3: 'Alt+B' },
  },
  {
    id: 'theme.toggle',
    title: 'Toggle dark / light theme',
    description: 'Switch between dark and light color palettes',
    category: 'System',
    scope: 'global',
    keywords: ['theme', 'dark', 'light', 'colors'],
    bindings: { default: 'Alt+T', vim: 'Alt+T', i3: 'Alt+T' },
  },
]

export const actionMap: Record<ActionId, ActionDefinition> = Object.fromEntries(
  actionRegistry.map((action) => [action.id, action]),
) as Record<ActionId, ActionDefinition>

export function resolveEffectiveBindings(
  profile: KeybindingProfile,
  overrides: Record<string, string | null>,
): Record<ActionId, string | null> {
  const result = {} as Record<ActionId, string | null>
  for (const action of actionRegistry) {
    if (Object.prototype.hasOwnProperty.call(overrides, action.id)) {
      result[action.id] = overrides[action.id]
    } else {
      result[action.id] = action.bindings[profile]
    }
  }
  return result
}
