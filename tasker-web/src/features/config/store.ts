import { navigationItems, type ViewId } from '../../app/navigation.ts'
import { shortcutStorageKey, type ShortcutAction } from '../shortcuts.ts'
import type {
  DashboardWidgetId,
  DensityMode,
  FontScale,
  InteractionMode,
  KeybindingProfile,
  SmartWorkspace,
  TaskerConfig,
  ThemeMode,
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
      density: 'comfortable',
      collapsedGroups: {},
      hiddenViews: [],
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
  if (input.keybindings !== undefined && (typeof input.keybindings !== 'object' || input.keybindings === null || Array.isArray(input.keybindings))) {
    errors.push('keybindings must be an object mapping action IDs to key strings or null.')
  }

  if (errors.length > 0) return { ok: false, errors }

  const keybindings: Record<string, string | null> = {}
  if (input.keybindings && typeof input.keybindings === 'object') {
    for (const [k, v] of Object.entries(input.keybindings as Record<string, unknown>)) {
      if (v === null || (typeof v === 'string' && v.trim().length > 0)) {
        keybindings[k] = v === null ? null : v.trim()
      }
    }
  }

  const sidebarIn = (input.sidebar && typeof input.sidebar === 'object' ? input.sidebar : {}) as Record<string, unknown>
  const workspaceIn = (input.workspace && typeof input.workspace === 'object' ? input.workspace : {}) as Record<string, unknown>
  const dashboardIn = (input.dashboard && typeof input.dashboard === 'object' ? input.dashboard : {}) as Record<string, unknown>

  const ratioRaw = typeof workspaceIn.splitRatio === 'number' ? workspaceIn.splitRatio : defaults.workspace.splitRatio
  const splitRatio = Math.min(0.75, Math.max(0.25, Number.isFinite(ratioRaw) ? ratioRaw : 0.52))

  const viewOrderRaw = Array.isArray(sidebarIn.viewOrder)
    ? sidebarIn.viewOrder.filter((v): v is ViewId => typeof v === 'string' && validViews.has(v))
    : defaults.sidebar.viewOrder
  const viewOrder = [...new Set([...viewOrderRaw, ...defaults.sidebar.viewOrder])]

  const hiddenViews = Array.isArray(sidebarIn.hiddenViews)
    ? sidebarIn.hiddenViews.filter((v): v is ViewId => typeof v === 'string' && validViews.has(v))
    : []

  const smartWorkspaces = Array.isArray(input.smartWorkspaces)
    ? (input.smartWorkspaces.filter(
        (ws): ws is SmartWorkspace =>
          Boolean(ws) && typeof ws === 'object' && typeof (ws as SmartWorkspace).id === 'string' && typeof (ws as SmartWorkspace).name === 'string',
      ))
    : defaults.smartWorkspaces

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
    sidebar: {
      density: validDensities.has(sidebarIn.density as DensityMode)
        ? (sidebarIn.density as DensityMode)
        : defaults.sidebar.density,
      collapsedGroups:
        sidebarIn.collapsedGroups && typeof sidebarIn.collapsedGroups === 'object' && !Array.isArray(sidebarIn.collapsedGroups)
          ? (sidebarIn.collapsedGroups as Record<string, boolean>)
          : {},
      hiddenViews,
      viewOrder,
      showSections: typeof sidebarIn.showSections === 'boolean' ? sidebarIn.showSections : true,
      showSmartWorkspaces: typeof sidebarIn.showSmartWorkspaces === 'boolean' ? sidebarIn.showSmartWorkspaces : true,
    },
    workspace: {
      splitEnabled: Boolean(workspaceIn.splitEnabled),
      splitOrientation: workspaceIn.splitOrientation === 'vertical' ? 'vertical' : 'horizontal',
      splitRatio,
      secondaryView:
        typeof workspaceIn.secondaryView === 'string' && validViews.has(workspaceIn.secondaryView)
          ? (workspaceIn.secondaryView as ViewId)
          : defaults.workspace.secondaryView,
      secondaryParams:
        workspaceIn.secondaryParams && typeof workspaceIn.secondaryParams === 'object' && !Array.isArray(workspaceIn.secondaryParams)
          ? Object.fromEntries(
              Object.entries(workspaceIn.secondaryParams as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
            )
          : {},
    },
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
}
