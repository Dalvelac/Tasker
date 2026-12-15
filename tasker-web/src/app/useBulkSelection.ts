import { useCallback, useState } from 'react'
import { getActivePaneRoot, getVisibleTaskCards } from '../features/navigation/focusManager'
import { bulkTasks, type BulkTaskAction, type BulkTaskError, type BulkTaskResult } from '../features/tasks/api'
import type { Task, TaskPriority } from '../features/tasks/types'
import { ApiError } from '../lib/api'
import type { ActivePane } from './useWorkspacePanes'

type UseBulkSelectionOptions = {
  activePane: ActivePane
  find: (id: number) => Task | undefined
  run: <T>(action: () => Promise<T>, refresh: () => Promise<unknown>) => Promise<T>
  rememberTokens: (tokens: string[], label: string) => void
  mergeTasksIntoCache: (incoming: Task[]) => void
  syncTasksByIds: (ids: number[]) => Promise<void>
  removeTasksFromCache: (ids: number[]) => void
  refreshSections: () => Promise<void>
  refreshStats?: () => Promise<void>
  refreshPlanner: () => Promise<void>
  setError: (msg: string | null) => void
}

function extractBulkErrors(cause: unknown): BulkTaskError[] {
  if (!(cause instanceof ApiError)) return []
  const raw = cause.body?.errors
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      id: Number(item.id),
      error: typeof item.error === 'string' ? item.error : 'Operation failed',
      status: typeof item.status === 'number' ? item.status : cause.status,
      retryable: typeof item.retryable === 'boolean' ? item.retryable : item.status !== 404,
      ...(item.current && typeof item.current === 'object' ? { current: item.current as Task } : {}),
    }))
    .filter((item) => Number.isInteger(item.id) && item.id > 0)
}

function formatBulkErrorMessage(
  count: number,
  errors: BulkTaskError[],
  find: (id: number) => Task | undefined,
): string {
  const details = errors
    .slice(0, 3)
    .map((item) => {
      const title = find(item.id)?.title
      return `${title ? `"${title}"` : `#${item.id}`} (${item.error})`
    })
    .join('; ')
  const more = errors.length > 3 ? ` (+${errors.length - 3} more)` : ''
  const hasConflicts = errors.some((item) => item.status === 409)
  const hint = hasConflicts ? ' Latest versions were loaded; review before retrying.' : ''
  if (count > 0) {
    return `Updated ${count} task${count === 1 ? '' : 's'}; ${errors.length} failed: ${details}${more}.${hint}`
  }
  return `Bulk operation failed for ${errors.length} task${errors.length === 1 ? '' : 's'}: ${details}${more}.${hint}`
}

export function useBulkSelection({
  activePane,
  find,
  run,
  rememberTokens,
  mergeTasksIntoCache,
  syncTasksByIds,
  removeTasksFromCache,
  refreshSections,
  refreshStats,
  refreshPlanner,
  setError,
}: UseBulkSelectionOptions) {
  const [selectionsByPane, setSelectionsByPane] = useState<Record<ActivePane, Set<number>>>(() => ({
    primary: new Set(),
    secondary: new Set(),
  }))
  const [bulkBusy, setBulkBusy] = useState(false)

  const selectedIds = selectionsByPane[activePane]

  const getSelectedIds = useCallback(
    (pane: ActivePane) => selectionsByPane[pane],
    [selectionsByPane],
  )

  const toggleSelectTask = useCallback(
    (id: number, pane: ActivePane = activePane) => {
      setSelectionsByPane((prev) => {
        const nextPane = new Set(prev[pane])
        if (nextPane.has(id)) nextPane.delete(id)
        else nextPane.add(id)
        return { ...prev, [pane]: nextPane }
      })
    },
    [activePane],
  )

  const removeManyFromSelection = useCallback((ids: number[]) => {
    if (!ids.length) return
    const removeSet = new Set(ids)
    setSelectionsByPane((prev) => {
      let primaryChanged = false
      let secondaryChanged = false
      const nextPrimary = new Set(prev.primary)
      const nextSecondary = new Set(prev.secondary)
      for (const id of removeSet) {
        if (nextPrimary.delete(id)) primaryChanged = true
        if (nextSecondary.delete(id)) secondaryChanged = true
      }
      if (!primaryChanged && !secondaryChanged) return prev
      return {
        primary: primaryChanged ? nextPrimary : prev.primary,
        secondary: secondaryChanged ? nextSecondary : prev.secondary,
      }
    })
  }, [])

  const removeFromSelection = useCallback(
    (id: number) => removeManyFromSelection([id]),
    [removeManyFromSelection],
  )

  const clearSelection = useCallback(
    (pane: ActivePane = activePane) => {
      setSelectionsByPane((prev) => {
        if (prev[pane].size === 0) return prev
        return { ...prev, [pane]: new Set() }
      })
    },
    [activePane],
  )

  const selectAllVisible = useCallback(
    (pane: ActivePane = activePane) => {
      const cards = getVisibleTaskCards(getActivePaneRoot(pane))
      const visibleIds = cards.map((c) => Number(c.dataset.taskId)).filter((n) => Number.isInteger(n) && n > 0)
      setSelectionsByPane((prev) => ({
        ...prev,
        [pane]: new Set(visibleIds),
      }))
    },
    [activePane],
  )

  const handleBulkAction = useCallback(
    async (
      action: BulkTaskAction,
      options: { date?: string; section_id?: number | null; priority?: TaskPriority } = {},
      explicitIds?: number[],
      pane: ActivePane = activePane,
    ) => {
      const ids = explicitIds ?? [...selectionsByPane[pane]]
      if (!ids.length || bulkBusy) return
      if (!explicitIds) {
        const visible = new Set(getVisibleTaskCards(getActivePaneRoot(pane)).map(card => Number(card.dataset.taskId)))
        if (ids.some(id => !visible.has(id))) {
          clearSelection(pane)
          setError('Selection cleared because some tasks are hidden. Select visible tasks and try again.')
          return
        }
      }
      setBulkBusy(true)
      const revisions: Record<number, number> = {}
      let hasRecurringComplete = false
      for (const id of ids) {
        const found = find(id)
        if (found) {
          revisions[id] = found.revision
          if (action === 'complete' && found.recurrence_type && found.status !== 'done') {
            hasRecurringComplete = true
          }
        }
      }
      try {
        let partialMessage: string | null = null
        let result: BulkTaskResult | null = null
        await run(
          async () => {
            const res = await bulkTasks(ids, action, { ...options, revisions })
            result = res
            if (res.undoTokens.length > 0) {
              rememberTokens(res.undoTokens, `${action} ${res.count} task${res.count === 1 ? '' : 's'}`)
            }
            const deleted404s = res.errors.filter((item) => item.status === 404).map((item) => item.id)
            const inlineCurrents = res.errors
              .map((item) => item.current)
              .filter((task): task is Task => Boolean(task))
            if (inlineCurrents.length) {
              mergeTasksIntoCache(inlineCurrents)
            }
            const globallyRemoved = action === 'delete' ? [...res.ids, ...deleted404s] : deleted404s
            if (globallyRemoved.length) {
              removeManyFromSelection(globallyRemoved)
            }
            if (res.errors.length > 0) {
              partialMessage = formatBulkErrorMessage(res.count, res.errors, find)
              if (!explicitIds) {
                const retryableIds = res.errors
                  .filter((item) => item.retryable !== false && item.status !== 404)
                  .map((item) => item.id)
                setSelectionsByPane((prev) => ({ ...prev, [pane]: new Set(retryableIds) }))
              }
            } else if (!explicitIds) {
              setSelectionsByPane((prev) => ({ ...prev, [pane]: new Set() }))
            }
          },
          async () => {
            if (!result) return
            const deleted404s = result.errors.filter((e) => e.status === 404).map((e) => e.id)
            const conflict409s = result.errors.filter((e) => e.status === 409).map((e) => e.id)
            if (deleted404s.length) removeTasksFromCache(deleted404s)
            if (hasRecurringComplete) {
              await refreshPlanner()
              if (conflict409s.length) await syncTasksByIds(conflict409s)
              return
            }
            if (action === 'delete') {
              removeTasksFromCache(result.ids)
              await Promise.all([
                ...(conflict409s.length ? [syncTasksByIds(conflict409s)] : []),
                refreshSections(),
                ...(refreshStats ? [refreshStats()] : []),
              ])
              return
            }
            if (action === 'duplicate') {
              const toSync = [...result.createdIds, ...conflict409s]
              await Promise.all([
                ...(toSync.length ? [syncTasksByIds(toSync)] : []),
                refreshSections(),
                ...(refreshStats ? [refreshStats()] : []),
              ])
              return
            }
            const toSync = [...result.ids, ...conflict409s]
            await Promise.all([
              ...(toSync.length ? [syncTasksByIds(toSync)] : []),
              ...(action === 'set_priority' && deleted404s.length === 0 ? [] : [refreshSections()]),
              ...(refreshStats && (action !== 'set_priority' || deleted404s.length > 0) ? [refreshStats()] : []),
            ])
          },
        )
        if (partialMessage) setError(partialMessage)
      } catch (cause) {
        const failedErrors = extractBulkErrors(cause)
        if (failedErrors.length > 0) {
          const deleted404s = failedErrors.filter((e) => e.status === 404).map((e) => e.id)
          const conflict409s = failedErrors.filter((e) => e.status === 409).map((e) => e.id)
          const inlineCurrents = failedErrors
            .map((item) => item.current)
            .filter((task): task is Task => Boolean(task))
          const retryableIds = failedErrors
            .filter((e) => e.retryable !== false && e.status !== 404)
            .map((e) => e.id)
          if (inlineCurrents.length) {
            mergeTasksIntoCache(inlineCurrents)
          }
          if (deleted404s.length) {
            removeTasksFromCache(deleted404s)
            removeManyFromSelection(deleted404s)
          }
          if (!explicitIds) {
            setSelectionsByPane((prev) => ({ ...prev, [pane]: new Set(retryableIds) }))
          }
          await Promise.all([
            ...(conflict409s.length ? [syncTasksByIds(conflict409s)] : []),
            ...(deleted404s.length ? [refreshSections()] : []),
            ...(deleted404s.length && refreshStats ? [refreshStats()] : []),
          ])
          setError(formatBulkErrorMessage(0, failedErrors, find))
        }
      } finally {
        setBulkBusy(false)
      }
    },
    [
      activePane,
      selectionsByPane,
      clearSelection,
      bulkBusy,
      find,
      run,
      rememberTokens,
      mergeTasksIntoCache,
      removeManyFromSelection,
      removeTasksFromCache,
      refreshPlanner,
      refreshSections,
      refreshStats,
      syncTasksByIds,
      setError,
    ],
  )

  return {
    selectedIds,
    primarySelectedIds: selectionsByPane.primary,
    secondarySelectedIds: selectionsByPane.secondary,
    getSelectedIds,
    bulkBusy,
    toggleSelectTask,
    removeFromSelection,
    clearSelection,
    selectAllVisible,
    handleBulkAction,
  }
}
