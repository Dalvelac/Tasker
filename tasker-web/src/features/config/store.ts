import { navigationItems, routableViews, type ViewId } from '../../app/navigation.ts'
import { shortcutStorageKey, type ShortcutAction } from '../shortcuts.ts'
import type { TaskPriority, TaskStatus } from '../tasks/types'
import type {
  DashboardWidgetId,
  DensityMode,
  FontScale,
  InteractionMode,
  KeybindingProfile,
  SmartWorkspace,
  SmartWorkspaceFilter,
  TaskerConfig,
  ThemeMode,
  WorkspaceLayout,
} from './types'

export const configStorageKey = 'tasker.config.v1'

export const allDashboardWidgets: Array<{ id: DashboardWidgetId; label: string }> = [
  { id: 'stats', label: 'Overview Counters' },
  { id: 'whatNext', label: 'What Next? Recommendation' },
  { id: 'heatmap', label: 'Productivity Heatmap' },
  { id: 'today', label: 'Today Queue' },
  { id: 'quickCapture', label: 'Quick Capture Form' },
  { id: 'focusStats', label: 'Focus Summary' },
  { id: 'pendingSections', label: 'Pending by Section' },
  { id: 'nextTask', label: 'Next Timed Task' },
]

export const defaultSmartWorkspaces: SmartWorkspace[] = [
  {
    id: 'urgent-week',
    name: 'Urgent & High',
    icon: '⚡',
    color: '#F43F5E',
    filters: { priorities: ['urgent', 'high'], dateWindow: 'all' },
    sortBy: 'priority',
    groupBy: 'section',
  },
  {
    id: 'quick-wins',
    name: 'Quick Wins (≤30m)',
    icon: '⏱',
    color: '#22C55E',
    filters: { maxDurationMinutes: 30, dateWindow: 'all' },
    sortBy: 'duration',
    groupBy: 'none',
  },
  {
    id: 'linked-notes',
    name: 'Note-Linked Tasks',
    icon: '⊞',
    color: '#38BDF8',
    filters: { hasLinkedNote: true, dateWindow: 'all' },
    sortBy: 'date',
    groupBy: 'section',
  },
]

export function createDefaultConfig(): TaskerConfig {
  return {
    version: 1,
    theme: 'dark',
    accentColor: '#38bdf8',
    density: 'comfortable',
    fontScale: 'normal',
    keybindingProfile: 'default',
    interactionMode: 'standard',
    keybindings: {},
    sidebar: {
      collapsed: false,
      density: 'comfortable',
      collapsedGroups: {},
      hiddenViews: [],
      hiddenSectionIds: [],
      viewOrder: navigationItems.map((item) => item.id),
      showSections: true,
      showSmartWorkspaces: true,
    },
    workspace: {
      splitEnabled: false,
      splitOrientation: 'horizontal',
      splitRatio: 0.52,
      secondaryView: 'obsidian',
      secondaryParams: {},
    },
    layouts: [],
    activeLayoutId: null,
    smartWorkspaces: defaultSmartWorkspaces,
    dashboard: {
      widgets: ['stats', 'heatmap', 'today', 'quickCapture', 'focusStats', 'pendingSections', 'nextTask'],
    },
  }
}

const legacyActionMap: Record<ShortcutAction, string> = {
  showShortcuts: 'shortcuts.help',
  quickAdd: 'task.quickAdd',
  planMyDay: 'nav.plan',
  search: 'search.open',
  configureRecurrence: 'task.recurrence',
  undo: 'task.undo',
  toggleCompleted: 'task.toggleCompleted',
  completeHovered: 'task.complete',
  moveHoveredToday: 'task.moveToday',
  moveHoveredTomorrow: 'task.moveTomorrow',
  deleteHovered: 'task.delete',
}

function migrateLegacyShortcuts(): Record<string, string | null> {
  try {
    const raw = localStorage.getItem(shortcutStorageKey)
    if (!raw || !raw.trim().startsWith('{')) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const migrated: Record<string, string | null> = {}
    for (const [legacyKey, actionId] of Object.entries(legacyActionMap)) {
      const value = parsed[legacyKey]
      if (typeof value === 'string' && value.trim()) {
        migrated[actionId] = value.trim()
      }
    }
    return migrated
  } catch {
    return {}
  }
}

const validThemes = new Set<ThemeMode>(['dark', 'light'])
const validDensities = new Set<DensityMode>(['comfortable', 'compact'])
const validFontScales = new Set<FontScale>(['small', 'normal', 'large'])
const validProfiles = new Set<KeybindingProfile>(['default', 'vim', 'i3'])
const validModes = new Set<InteractionMode>(['standard', 'vim-modal'])
const validViews = new Set<string>(navigationItems.map((item) => item.id))
const validWidgets = new Set<string>(allDashboardWidgets.map((w) => w.id))
const validSortBy = new Set<SmartWorkspace['sortBy']>(['default', 'priority', 'date', 'duration', 'title'])
const validGroupBy = new Set<SmartWorkspace['groupBy']>(['none', 'section', 'priority', 'date'])
const validPriorities = new Set<TaskPriority>(['low', 'normal', 'high', 'urgent'])
const validStatuses = new Set<TaskStatus>(['pending', 'in_progress', 'done', 'cancelled', 'postponed'])
const validDateWindows = new Set<NonNullable<SmartWorkspaceFilter['dateWindow']>>([
  'all',
  'overdue',
  'today',
  'week',
  'unscheduled',
  'dated',
])

export const MAX_LAYOUTS = 32
export const MAX_LAYOUT_NAME = 64

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isRoute(value: unknown): value is ViewId {
  return typeof value === 'string' && routableViews.includes(value as ViewId)
}

function safeKey(key: string) {
  return key !== '__proto__' && key !== 'constructor' && key !== 'prototype'
}

// Save view filters, never the transient task editor or nested user data.
export function layoutParams(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {}
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] =>
      safeKey(entry[0]) && entry[0] !== 'task' && typeof entry[1] === 'string',
    ),
  )
}

function normalizeSidebar(raw: unknown, defaults: TaskerConfig['sidebar']): TaskerConfig['sidebar'] {
  const sidebar = isRecord(raw) ? raw : {}
  const views = (value: unknown) => Array.isArray(value)
    ? value.filter((v): v is ViewId => typeof v === 'string' && validViews.has(v))
    : []
  const groups = isRecord(sidebar.collapsedGroups) ? sidebar.collapsedGroups : {}
  const hidden = Array.isArray(sidebar.hiddenSectionIds)
    ? sidebar.hiddenSectionIds.filter((id): id is number => Number.isSafeInteger(id) && id > 0)
    : []
  return {
    collapsed: sidebar.collapsed === true,
    density: validDensities.has(sidebar.density as DensityMode) ? sidebar.density as DensityMode : defaults.density,
    collapsedGroups: Object.fromEntries(
      Object.entries(groups).filter((entry): entry is [string, boolean] => safeKey(entry[0]) && typeof entry[1] === 'boolean'),
    ),
    hiddenViews: [...new Set(views(sidebar.hiddenViews))],
    hiddenSectionIds: [...new Set(hidden)],
    viewOrder: [...new Set([...views(sidebar.viewOrder), ...defaults.viewOrder])],
    showSections: sidebar.showSections !== false,
    showSmartWorkspaces: sidebar.showSmartWorkspaces !== false,
  }
}

function normalizeWorkspace(raw: unknown, defaults: TaskerConfig['workspace']): TaskerConfig['workspace'] {
  const workspace = isRecord(raw) ? raw : {}
  const ratio = workspace.splitRatio
  return {
    splitEnabled: workspace.splitEnabled === true,
    splitOrientation: workspace.splitOrientation === 'vertical' ? 'vertical' : 'horizontal',
    splitRatio: typeof ratio === 'number' && Number.isFinite(ratio)
      ? Math.min(0.75, Math.max(0.25, ratio))
      : defaults.splitRatio,
    secondaryView: isRoute(workspace.secondaryView) ? workspace.secondaryView : defaults.secondaryView,
    secondaryParams: layoutParams(workspace.secondaryParams),
  }
}

function readLayouts(raw: unknown, defaults: TaskerConfig, errors: string[]): WorkspaceLayout[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > MAX_LAYOUTS) {
    errors.push(`layouts must be an array of up to ${MAX_LAYOUTS} layouts.`)
    return []
  }
  const layouts: WorkspaceLayout[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const [index, item] of raw.entries()) {
    const path = `layouts[${index}]`
    if (!isRecord(item)) {
      errors.push(`${path} must be an object.`)
      continue
    }
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const name = typeof item.name === 'string' ? item.name.trim().normalize('NFC') : ''
    if (!id || ids.has(id)) errors.push(`${path}.id must be a non-empty, unique string.`)
    if (!name || name.length > MAX_LAYOUT_NAME || names.has(name.toLowerCase())) {
      errors.push(`${path}.name must be unique and contain 1–${MAX_LAYOUT_NAME} characters.`)
    }
    ids.add(id)
    names.add(name.toLowerCase())
    if (!isRoute(item.view)) {
      errors.push(`${path}.view must be a valid Tasker view.`)
      continue
    }
    for (const key of ['params', 'workspace', 'sidebar']) {
      if (item[key] !== undefined && !isRecord(item[key])) errors.push(`${path}.${key} must be an object.`)
    }
    if (isRecord(item.workspace)) {
      const { secondaryView, secondaryParams } = item.workspace
      if (secondaryView !== undefined && !isRoute(secondaryView)) {
        errors.push(`${path}.workspace.secondaryView must be a valid Tasker view.`)
      }
      if (secondaryParams !== undefined && !isRecord(secondaryParams)) {
        errors.push(`${path}.workspace.secondaryParams must be an object.`)
      }
    }
    const workspace = normalizeWorkspace(item.workspace, defaults.workspace)
    layouts.push({
      id, name, view: item.view, params: layoutParams(item.params),
      workspace,
      sidebar: normalizeSidebar(item.sidebar, defaults.sidebar),
      activePane: workspace.splitEnabled && item.activePane === 'secondary' ? 'secondary' : 'primary',
      showCompleted: item.showCompleted !== false,
    })
  }
  return layouts
}

export function validateConfig(raw: unknown): { ok: true; config: TaskerConfig } | { ok: false; errors: string[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Configuration must be a JSON object.'] }
  }
  const input = raw as Record<string, unknown>
  const errors: string[] = []
  const defaults = createDefaultConfig()

  if (input.version !== undefined && input.version !== 1) {
    errors.push(`Unsupported config version: ${String(input.version)} (expected 1).`)
  }
  if (input.theme !== undefined && !validThemes.has(input.theme as ThemeMode)) {
    errors.push('theme must be "dark" or "light".')
  }
  if (input.accentColor !== undefined && (typeof input.accentColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(input.accentColor))) {
    errors.push('accentColor must be a 6-digit hex color like #38bdf8.')
  }
  if (input.density !== undefined && !validDensities.has(input.density as DensityMode)) {
    errors.push('density must be "comfortable" or "compact".')
  }
  if (input.fontScale !== undefined && !validFontScales.has(input.fontScale as FontScale)) {
    errors.push('fontScale must be "small", "normal", or "large".')
  }
  if (input.keybindingProfile !== undefined && !validProfiles.has(input.keybindingProfile as KeybindingProfile)) {
    errors.push('keybindingProfile must be "default", "vim", or "i3".')
  }
  if (input.interactionMode !== undefined && !validModes.has(input.interactionMode as InteractionMode)) {
    errors.push('interactionMode must be "standard" or "vim-modal".')
  }

  const keybindings: Record<string, string | null> = {}
  if (input.keybindings !== undefined) {
    if (typeof input.keybindings !== 'object' || input.keybindings === null || Array.isArray(input.keybindings)) {
      errors.push('keybindings must be an object mapping action IDs to key strings or null.')
    } else {
      for (const [k, v] of Object.entries(input.keybindings as Record<string, unknown>)) {
        if (v === null || (typeof v === 'string' && v.trim().length > 0)) {
          keybindings[k] = v === null ? null : v.trim()
        } else {
          errors.push(`keybindings["${k}"] must be a non-empty string or null.`)
        }
      }
    }
  }

  let smartWorkspaces: SmartWorkspace[] = defaults.smartWorkspaces
  if (input.smartWorkspaces !== undefined) {
    if (!Array.isArray(input.smartWorkspaces)) {
      errors.push('smartWorkspaces must be an array.')
    } else {
      const normalized: SmartWorkspace[] = []
      input.smartWorkspaces.forEach((item, index) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          errors.push(`smartWorkspaces[${index}] must be an object.`)
          return
        }
        const ws = item as Record<string, unknown>
        let hasItemError = false
        if (typeof ws.id !== 'string' || !ws.id.trim()) {
          errors.push(`smartWorkspaces[${index}].id must be a non-empty string.`)
          hasItemError = true
        }
        if (typeof ws.name !== 'string' || !ws.name.trim()) {
          errors.push(`smartWorkspaces[${index}].name must be a non-empty string.`)
          hasItemError = true
        }
        if (!ws.filters || typeof ws.filters !== 'object' || Array.isArray(ws.filters)) {
          errors.push(`smartWorkspaces[${index}].filters must be an object.`)
          hasItemError = true
        }
        if (hasItemError) return

        const fIn = ws.filters as Record<string, unknown>
        const knownFilterKeys = new Set([
          'tags',
          'sectionIds',
          'priorities',
          'statuses',
          'dateWindow',
          'maxDurationMinutes',
          'hasLinkedNote',
          'query',
        ])
        const filters: SmartWorkspaceFilter & Record<string, unknown> = {}
        for (const [k, v] of Object.entries(fIn)) {
          if (!knownFilterKeys.has(k) && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
            filters[k] = v
          }
        }
        if (fIn.tags !== undefined) {
          if (!Array.isArray(fIn.tags) || fIn.tags.some(t => typeof t !== 'string' || !t.trim() || t.length > 64)) {
            errors.push('Saved filter tags must be non-empty names of up to 64 characters.')
          } else filters.tags = [...new Set(fIn.tags.map(t => t.trim()))]
        }
        if (Array.isArray(fIn.sectionIds)) {
          filters.sectionIds = fIn.sectionIds.filter(
            (id): id is number => typeof id === 'number' && Number.isInteger(id),
          )
        }
        if (Array.isArray(fIn.priorities)) {
          filters.priorities = fIn.priorities.filter(
            (p): p is TaskPriority => typeof p === 'string' && validPriorities.has(p as TaskPriority),
          )
        }
        if (Array.isArray(fIn.statuses)) {
          filters.statuses = fIn.statuses.filter(
            (s): s is TaskStatus => typeof s === 'string' && validStatuses.has(s as TaskStatus),
          )
        }
        if (
          typeof fIn.dateWindow === 'string' &&
          validDateWindows.has(fIn.dateWindow as NonNullable<SmartWorkspaceFilter['dateWindow']>)
        ) {
          filters.dateWindow = fIn.dateWindow as SmartWorkspaceFilter['dateWindow']
        }
        if (typeof fIn.maxDurationMinutes === 'number' && Number.isFinite(fIn.maxDurationMinutes) && fIn.maxDurationMinutes >= 0) {
          filters.maxDurationMinutes = fIn.maxDurationMinutes
        } else if (fIn.maxDurationMinutes === null) {
          filters.maxDurationMinutes = null
        }
        if (typeof fIn.hasLinkedNote === 'boolean') {
          filters.hasLinkedNote = fIn.hasLinkedNote
        }
        if (typeof fIn.query === 'string') {
          filters.query = fIn.query
        }

        normalized.push({
          id: (ws.id as string).trim(),
          name: (ws.name as string).trim(),
          icon: typeof ws.icon === 'string' && ws.icon.trim() ? ws.icon.trim() : '◈',
          color: typeof ws.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(ws.color) ? ws.color : '#38BDF8',
          filters,
          sortBy:
            typeof ws.sortBy === 'string' && validSortBy.has(ws.sortBy as SmartWorkspace['sortBy'])
              ? (ws.sortBy as SmartWorkspace['sortBy'])
              : 'default',
          groupBy:
            typeof ws.groupBy === 'string' && validGroupBy.has(ws.groupBy as SmartWorkspace['groupBy'])
              ? (ws.groupBy as SmartWorkspace['groupBy'])
              : 'none',
        })
      })
      smartWorkspaces = normalized
    }
  }

  const layouts = readLayouts(input.layouts, defaults, errors)
  const activeLayoutId = typeof input.activeLayoutId === 'string' ? input.activeLayoutId.trim() : null
  if (input.activeLayoutId != null && !layouts.some((layout) => layout.id === activeLayoutId)) {
    errors.push('activeLayoutId must reference a saved layout or be null.')
  }
  if (errors.length > 0) return { ok: false, errors }

  const dashboardIn = isRecord(input.dashboard) ? input.dashboard : {}
  const widgetsRaw = Array.isArray(dashboardIn.widgets)
    ? dashboardIn.widgets.filter((w): w is DashboardWidgetId => typeof w === 'string' && validWidgets.has(w))
    : defaults.dashboard.widgets

  const config: TaskerConfig = {
    version: 1,
    theme: (input.theme as ThemeMode) ?? defaults.theme,
    accentColor: (input.accentColor as string) ?? defaults.accentColor,
    density: (input.density as DensityMode) ?? defaults.density,
    fontScale: (input.fontScale as FontScale) ?? defaults.fontScale,
    keybindingProfile: (input.keybindingProfile as KeybindingProfile) ?? defaults.keybindingProfile,
    interactionMode: (input.interactionMode as InteractionMode) ?? defaults.interactionMode,
    keybindings,
    sidebar: normalizeSidebar(input.sidebar, defaults.sidebar),
    workspace: normalizeWorkspace(input.workspace, defaults.workspace),
    layouts,
    activeLayoutId,
    smartWorkspaces,
    dashboard: {
      widgets: widgetsRaw.length > 0 ? widgetsRaw : defaults.dashboard.widgets,
    },
  }

  return { ok: true, config }
}

export function loadConfig(): TaskerConfig {
  try {
    const raw = localStorage.getItem(configStorageKey)
    if (!raw) {
      const migrated = migrateLegacyShortcuts()
      const defaults = createDefaultConfig()
      if (Object.keys(migrated).length > 0) {
        const next = { ...defaults, keybindings: migrated }
        saveConfig(next)
        return next
      }
      return defaults
    }
    const parsed = JSON.parse(raw)
    const validated = validateConfig(parsed)
    return validated.ok ? validated.config : createDefaultConfig()
  } catch {
    return createDefaultConfig()
  }
}

export function saveConfig(config: TaskerConfig) {
  try {
    localStorage.setItem(configStorageKey, JSON.stringify(config))
  } catch {
    /* Active session retains in-memory config when storage is unavailable. */
  }
}

function darkenHex(hex: string, amount = 0.14): string {
  const clean = hex.replace('#', '')
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * (1 - amount)))
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * (1 - amount)))
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * (1 - amount)))
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

export function applyConfigToDocument(config: TaskerConfig) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.theme = config.theme
  root.dataset.density = config.density
  root.dataset.sidebarDensity = config.sidebar.density
  root.dataset.fontScale = config.fontScale
  root.style.setProperty('--accent', config.accentColor)
  root.style.setProperty('--accent-hover', darkenHex(config.accentColor))
  const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (themeMeta) {
    themeMeta.content = config.theme === 'light' ? '#f4f6f9' : '#0b0f14'
  }
}
