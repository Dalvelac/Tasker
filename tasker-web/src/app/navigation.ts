export type ViewId =
  | 'dashboard'
  | 'today'
  | 'planner'
  | 'plan'
  | 'focus'
  | 'calendar'
  | 'upcoming'
  | 'overdue'
  | 'inbox'
  | 'unscheduled'
  | 'obsidian'
  | 'sections'
  | 'shortcuts'
  | 'settings'
  | 'section'
  | 'smart'

export type NavigationItem = {
  id: ViewId
  label: string
}

export type NavigationGroup = {
  id: string
  label: string
  items: NavigationItem[]
}

export const navigationGroups: NavigationGroup[] = [
  {
    id: 'daily',
    label: 'Daily',
    items: [
      { id: 'dashboard', label: 'Dashboard' },
      { id: 'today', label: 'Today' },
      { id: 'plan', label: 'Plan My Day' },
      { id: 'focus', label: 'Focus Timer' },
    ],
  },
  {
    id: 'planning',
    label: 'Planning',
    items: [
      { id: 'planner', label: 'Stacked Planner' },
      { id: 'calendar', label: 'Calendar' },
      { id: 'upcoming', label: 'Next 7 Days' },
      { id: 'overdue', label: 'Overdue' },
    ],
  },
  {
    id: 'organize',
    label: 'Organize',
    items: [
      { id: 'inbox', label: 'Inbox' },
      { id: 'unscheduled', label: 'Unscheduled' },
      { id: 'obsidian', label: 'Obsidian Import' },
      { id: 'sections', label: 'Sections' },
    ],
  },
  {
    id: 'system',
    label: 'System',
    items: [
      { id: 'shortcuts', label: 'Shortcuts' },
      { id: 'settings', label: 'Settings' },
    ],
  },
]

export const navigationItems = navigationGroups.flatMap((group) => group.items)

export const routableViews: ViewId[] = [...navigationItems.map((item) => item.id), 'section', 'smart']

export const navigationShortcuts = navigationItems
  .slice(0, 10)
  .map((item, index) => ({ item, key: String((index + 1) % 10) }))
