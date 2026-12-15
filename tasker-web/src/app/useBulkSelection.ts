import { useCallback, useState } from 'react'
import { getActivePaneRoot, getVisibleTaskCards } from '../features/navigation/focusManager'
import { bulkTasks, type BulkTaskAction, type BulkTaskResult } from '../features/tasks/api'
import type { Task, TaskPriority } from '../features/tasks/types'
import type { ActivePane } from './useWorkspacePanes'

type UseBulkSelectionOptions = {
  find: (id: number) => Task | undefined
  run: <T>(action: () => Promise<T>, refresh: () => Promise<unknown>) => Promise<T>
  rememberTokens: (tokens: string[], label: string) => void
  syncTasksByIds: (ids: number[]) => Promise<void>
  removeTasksFromCache: (ids: number[]) => void
  refreshSections: () => Promise<void>
  refreshStats?: () => Promise<void>
  refreshPlanner: () => Promise<void>
  setError: (msg: string | null) => void
}

export function useBulkSelection({
  find,
  run,
  rememberTokens,
  syncTasksByIds,
  removeTasksFromCache,
  refreshSections,
  refreshStats,
  refreshPlanner,
  setError,
}: UseBulkSelectionOptions) {
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [bulkBusy, setBulkBusy] = useState(false)

  const toggleSelectTask = useCallback((id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const removeFromSelection = useCallback((id: number) => {
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }, [])

  const clearSelection = useCallback(() => setSelectedIds(new Set()), [])

  const selectAllVisible = useCallback((activePane: ActivePane) => {
    const cards = getVisibleTaskCards(getActivePaneRoot(activePane))
    const visibleIds = cards.map((c) => Number(c.dataset.taskId)).filter((n) => Number.isInteger(n) && n > 0)
    setSelectedIds(new Set(visibleIds))
  }, [])

  const handleBulkAction = useCallback(
    async (
      action: BulkTaskAction,
      options: { date?: string; section_id?: number | null; priority?: TaskPriority } = {},
      explicitIds?: number[],
    ) => {
      const ids = explicitIds ?? [...selectedIds]
      if (!ids.length || bulkBusy) return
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
            if (res.errors.length > 0) {
              const details = res.errors
                .slice(0, 3)
                .map((item) => {
                  const title = find(item.id)?.title
                  return `${title ? `"${title}"` : `#${item.id}`} (${item.error})`
                })
                .join('; ')
              const more = res.errors.length > 3 ? ` (+${res.errors.length - 3} more)` : ''
              partialMessage = `Updated ${res.count} task${res.count === 1 ? '' : 's'}; ${res.errors.length} failed: ${details}${more}.`
              if (!explicitIds) {
                const retryableIds = res.errors
                  .filter((item) => item.retryable !== false && item.status !== 404)
                  .map((item) => item.id)
                setSelectedIds(new Set(retryableIds))
              }
            } else if (!explicitIds) {
              setSelectedIds(new Set())
            }
          },
          async () => {
            if (!result) return
            const deleted404s = result.errors.filter((e) => e.status === 404).map((e) => e.id)
            if (deleted404s.length) removeTasksFromCache(deleted404s)
            if (hasRecurringComplete) {
              await refreshPlanner()
              return
            }
            if (action === 'delete') {
              removeTasksFromCache(result.ids)
              await Promise.all([refreshSections(), ...(refreshStats ? [refreshStats()] : [])])
              return
            }
            if (action === 'duplicate') {
              await Promise.all([
                syncTasksByIds(result.createdIds),
                refreshSections(),
                ...(refreshStats ? [refreshStats()] : []),
              ])
              return
            }
            const toSync = [
              ...result.ids,
              ...result.errors.filter((e) => e.status === 409).map((e) => e.id),
            ]
            await Promise.all([
              syncTasksByIds(toSync),
              ...(action === 'set_priority' ? [] : [refreshSections()]),
              ...(refreshStats && action !== 'set_priority' ? [refreshStats()] : []),
            ])
          },
        )
        if (partialMessage) setError(partialMessage)
      } finally {
        setBulkBusy(false)
      }
    },
    [
      selectedIds,
      bulkBusy,
      find,
      run,
      rememberTokens,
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
    bulkBusy,
    toggleSelectTask,
    removeFromSelection,
    clearSelection,
    selectAllVisible,
    handleBulkAction,
  }
}
