import type { ViewId } from '../../app/navigation'
import type { TaskPriority, TaskStatus } from '../tasks/types'

export type KeybindingProfile = 'default' | 'vim' | 'i3'
export type InteractionMode = 'standard' | 'vim-modal'
export type ThemeMode = 'dark' | 'light'
export type DensityMode = 'comfortable' | 'compact'
export type FontScale = 'small' | 'normal' | 'large'

export type SmartWorkspaceFilter = {
  tags?: string[]
  sectionIds?: number[]
  priorities?: TaskPriority[]
  statuses?: TaskStatus[]
  dateWindow?: 'all' | 'overdue' | 'today' | 'week' | 'unscheduled' | 'dated'
  maxDurationMinutes?: number | null
  hasLinkedNote?: boolean
  query?: string
}

export type SmartWorkspace = {
  id: string
  name: string
  icon: string
  color: string
  filters: SmartWorkspaceFilter
  sortBy: 'default' | 'priority' | 'date' | 'duration' | 'title'
  groupBy: 'none' | 'section' | 'priority' | 'date'
}

export type DashboardWidgetId =
  | 'stats'
  | 'whatNext'
  | 'heatmap'
  | 'today'
  | 'quickCapture'
  | 'focusStats'
  | 'pendingSections'
  | 'nextTask'

export type WorkspaceLayout = {
  id: string
  name: string
  view: ViewId
  params: Record<string, string>
  workspace: TaskerConfig['workspace']
  sidebar: TaskerConfig['sidebar']
  activePane: 'primary' | 'secondary'
  showCompleted: boolean
}

export type TaskerConfig = {
  version: 1
  theme: ThemeMode
  accentColor: string
  density: DensityMode
  fontScale: FontScale
  keybindingProfile: KeybindingProfile
  interactionMode: InteractionMode
  keybindings: Record<string, string | null>
  sidebar: {
    collapsed: boolean
    density: DensityMode
    collapsedGroups: Record<string, boolean>
    hiddenViews: ViewId[]
    hiddenSectionIds: number[]
    viewOrder: ViewId[]
    showSections: boolean
    showSmartWorkspaces: boolean
  }
  workspace: {
    splitEnabled: boolean
    splitOrientation: 'horizontal' | 'vertical'
    splitRatio: number
    secondaryView: ViewId
    secondaryParams: Record<string, string>
  }
  layouts: WorkspaceLayout[]
  activeLayoutId: string | null
  smartWorkspaces: SmartWorkspace[]
  dashboard: {
    widgets: DashboardWidgetId[]
  }
}
