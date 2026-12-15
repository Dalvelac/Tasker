import { effectiveStatus, isActionable } from '../../../shared/planner.ts'
import { taskTags } from '../tasks/tags.ts'
import type { SmartWorkspace, SmartWorkspaceFilter } from '../config/types'
import type { Task, TaskPriority } from '../tasks/types'
import { getTaskDurationMinutes, sortTasks } from '../tasks/utils.ts'
import { addDays, todayKey } from '../../lib/dates.ts'

const priorityOrder: Record<TaskPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 }

export const MULTIPLE_SECTIONS_VALUE = '__multiple__'

export type SmartWorkspaceFilterDraft = {
  dateWindow: NonNullable<SmartWorkspaceFilter['dateWindow']>
  priorities: TaskPriority[]
  sectionSelection?: string
  sectionIds?: number[]
  statuses?: Task['status'][]
  tags?: string[]
  maxDurationMinutes: string
  query: string
  hasLinkedNote: boolean
}

export function buildUpdatedSmartFilters(
  baseFilters: SmartWorkspaceFilter | undefined,
  draft: SmartWorkspaceFilterDraft,
): SmartWorkspaceFilter {
  const next: SmartWorkspaceFilter & Record<string, unknown> = { ...(baseFilters ?? {}) }
  next.dateWindow = draft.dateWindow

  if (draft.priorities.length > 0) {
    next.priorities = [...draft.priorities]
  } else {
    delete next.priorities
  }

  if (draft.statuses) {
    if (draft.statuses.length) next.statuses = [...draft.statuses]
    else delete next.statuses
  }
  if (draft.tags) {
    if (draft.tags.length) next.tags = [...draft.tags]
    else delete next.tags
  }
  if (draft.sectionIds) {
    if (draft.sectionIds.length) next.sectionIds = [...draft.sectionIds]
    else delete next.sectionIds
  } else if (draft.sectionSelection === MULTIPLE_SECTIONS_VALUE) {
    if (baseFilters?.sectionIds?.length) {
      next.sectionIds = [...baseFilters.sectionIds]
    }
  } else if (draft.sectionSelection) {
    const id = Number(draft.sectionSelection)
    if (Number.isInteger(id) && id > 0) next.sectionIds = [id]
  } else {
    delete next.sectionIds
  }

  if (draft.maxDurationMinutes.trim()) {
    const parsed = Number(draft.maxDurationMinutes)
    if (Number.isFinite(parsed) && parsed > 0) {
      next.maxDurationMinutes = parsed
    }
  } else if (baseFilters?.maxDurationMinutes === null) {
    next.maxDurationMinutes = null
  } else {
    delete next.maxDurationMinutes
  }

  if (draft.hasLinkedNote) {
    next.hasLinkedNote = true
  } else if (baseFilters?.hasLinkedNote === false) {
    next.hasLinkedNote = false
  } else {
    delete next.hasLinkedNote
  }

  if (draft.query.trim()) {
    next.query = draft.query.trim()
  } else {
    delete next.query
  }

  return next
}

export function evaluateSmartWorkspace(tasks: Task[], ws: SmartWorkspace, today = todayKey()): Task[] {
  const f = ws.filters
  const weekEnd = addDays(today, 6)
  const filtered = tasks.filter((task) => {
    if (task.kind === 'note') return false
    if (f.statuses?.length ? !f.statuses.includes(effectiveStatus(task, today)) : !isActionable(task, today)) return false
    if (f.sectionIds?.length && !f.sectionIds.includes(task.section_id ?? -1)) return false
    if (f.priorities?.length && !f.priorities.includes(task.priority)) return false
    if (f.tags?.length) {
      const names = new Set(taskTags(task).map(t => t.name))
      if (!f.tags.every(tag => names.has(tag))) return false
    }
    if (f.hasLinkedNote && !task.linked_note_id) return false
    if (f.maxDurationMinutes != null) {
      const mins = getTaskDurationMinutes(task)
      if (!mins || mins > f.maxDurationMinutes) return false
    }
    if (f.dateWindow && f.dateWindow !== 'all') {
      if (f.dateWindow === 'overdue' && (!task.date || task.date >= today)) return false
      if (f.dateWindow === 'today' && task.date !== today) return false
      if (f.dateWindow === 'week' && (!task.date || task.date < today || task.date > weekEnd)) return false
      if (f.dateWindow === 'unscheduled' && task.date !== null) return false
      if (f.dateWindow === 'dated' && task.date === null) return false
    }
    if (f.query?.trim()) {
      const q = f.query.trim().toLowerCase()
      const hay = `${task.title} ${task.notes ?? ''} ${task.section_name ?? ''}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  if (ws.sortBy === 'priority') {
    return [...filtered].sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority] || b.id - a.id)
  }
  if (ws.sortBy === 'date') {
    return [...filtered].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'))
  }
  if (ws.sortBy === 'duration') {
    return [...filtered].sort(
      (a, b) => (getTaskDurationMinutes(a) ?? 9999) - (getTaskDurationMinutes(b) ?? 9999),
    )
  }
  if (ws.sortBy === 'title') {
    return [...filtered].sort((a, b) => a.title.localeCompare(b.title))
  }
  return sortTasks(filtered)
}
