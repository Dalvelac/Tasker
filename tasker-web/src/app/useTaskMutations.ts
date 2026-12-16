import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getActivePaneRoot, getVisibleTaskCards } from '../features/navigation/focusManager'
import { createNotebookActions } from '../features/notebooks/actions'
import { createSection, deleteSection, listSections, updateSection } from '../features/sections/api'
import type { SectionInput } from '../features/sections/types'
import { getStatsOverview } from '../features/stats/api'
import { createTask, deleteTask, listTasks, updateTask, type Mutation } from '../features/tasks/api'
import type { Task, TaskInput } from '../features/tasks/types'
import { ApiError } from '../lib/api'
import { addDays, todayKey } from '../lib/dates'
import { useResource } from '../lib/useResource'
import type { ActivePane } from './useWorkspacePanes'
import { navigate, viewUrl } from './routes'
import type { ViewId } from './navigation'

const COMPLETED_WINDOW_DAYS = 14
const COMPLETED_STARTUP_LIMIT = 100
const COMPLETED_PAGE_SIZE = 50

const loadPlannerTasks = () =>
  listTasks({
    kind: 'planner',
    summary: true,
    includePostponed: true,
    completedSince: addDays(todayKey(), -COMPLETED_WINDOW_DAYS),
    completedLimit: COMPLETED_STARTUP_LIMIT,
  })
const loadVaultNotes = () => listTasks({ includeDone: true, summary: true, kind: 'vault' })
const loadStatsOverview = () => getStatsOverview(120)

export function clearTaskSchedulePatch(task: Task): TaskInput {
  return {
    date: null,
    start_time: null,
    end_time: null,
    day_period: null,
    type: task.type === 'time_block' ? 'task' : task.type,
    ...(task.status === 'postponed' ? { status: 'pending' } : {}),
  }
}

type UseTaskMutationsOptions = {
  view: ViewId
  params: URLSearchParams
  today: string
  includeHistory: boolean
  includeCancelled: boolean
  needVault: boolean
  needStats: boolean
  activePane: ActivePane
  setError: (msg: string | null) => void
  onRemovedTaskId: (id: number) => void
  remember: (result: Mutation, label: string) => void
}

export type CompletedHistoryState = {
  cursor?: { beforeAt: string; beforeId: number }
  offset: number
  hasMore: boolean
  loaded: boolean
  loading: boolean
  error: string | null
}

const defaultCompletedHistoryState: CompletedHistoryState = {
  offset: 0,
  hasMore: true,
  loaded: false,
  loading: false,
  error: null,
}

function completedScopeKey(sectionId: number | null | undefined): string {
  return sectionId === null || sectionId === undefined ? 'all' : String(sectionId)
}

export function useTaskMutations({
  view,
  params,
  today,
  includeHistory,
  includeCancelled,
  needVault,
  needStats,
  activePane,
  setError,
  onRemovedTaskId,
  remember,
}: UseTaskMutationsOptions) {
  const loadTasks = useCallback(async () => {
    if (!includeHistory && !includeCancelled) return loadPlannerTasks()
    // Only explicit saved filters need tasks outside the startup window.
    const [active, completed, cancelled] = await Promise.all([
      loadPlannerTasks(),
      includeHistory ? listTasks({ kind: 'planner', summary: true, status: 'done' }) : [],
      includeCancelled ? listTasks({ kind: 'planner', summary: true, status: 'cancelled' }) : [],
    ])
    return [...new Map([...active, ...completed, ...cancelled].map(task => [task.id, task])).values()]
  }, [includeHistory, includeCancelled])
  const taskData = useResource(loadTasks)
  const sectionData = useResource(listSections)
  const noteData = useResource(loadVaultNotes, needVault)
  const statsData = useResource(loadStatsOverview, needStats)

  const [completedPages, setCompletedPages] = useState<Record<string, CompletedHistoryState>>({})
  const completedPagesRef = useRef<Record<string, CompletedHistoryState>>({})
  const inFlightCompletedRef = useRef(new Set<string>())
  const cacheGenerationRef = useRef(0)

  const updateCompletedPages = useCallback(
    (updater: (prev: Record<string, CompletedHistoryState>) => Record<string, CompletedHistoryState>) => {
      setCompletedPages((prev) => {
        const next = updater(prev)
        completedPagesRef.current = next
        return next
      })
    },
    [],
  )

  const resetCompletedPagination = useCallback(() => {
    cacheGenerationRef.current += 1
    inFlightCompletedRef.current.clear()
    completedPagesRef.current = {}
    setCompletedPages({})
  }, [])

  const refreshTaskCache = useCallback(async () => {
    resetCompletedPagination()
    await taskData.refresh()
  }, [resetCompletedPagination, taskData])

  const tasks = useMemo(() => taskData.value ?? [], [taskData.value])
  const notes = useMemo(() => noteData.value ?? [], [noteData.value])
  const sections = useMemo(() => sectionData.value ?? [], [sectionData.value])

  const lastDay = useRef(today)
  const refreshSections = sectionData.refresh
  const refreshStats = statsData.refresh
  useEffect(() => {
    if (lastDay.current === today) return
    lastDay.current = today
    void refreshSections()
    if (needStats) void refreshStats()
  }, [today, needStats, refreshSections, refreshStats])

  const find = useCallback(
    (id: number) => tasks.find((t) => t.id === id) ?? notes.find((t) => t.id === id),
    [tasks, notes],
  )

  const run = useCallback(
    async <T,>(action: () => Promise<T>, refresh: () => Promise<unknown>, silentConflict = false) => {
      let result: T
      setError(null)
      try {
        result = await action()
      } catch (cause) {
        if (!(silentConflict && cause instanceof ApiError && (cause.status === 409 || cause.status === 404))) {
          setError(cause instanceof Error ? cause.message : 'Could not save the change')
        }
        throw cause
      }
      await refresh()
      return result
    },
    [setError],
  )

  const mergeTasksIntoCache = useCallback(
    (incoming: Task[]) => {
      if (!incoming.length) return
      const byId = new Map(incoming.map((t) => [t.id, t]))
      taskData.setValue((prev) => {
        const list = prev ?? []
        const seen = new Set<number>()
        const next = list.map((item) => {
          const updated = byId.get(item.id)
          if (updated) {
            seen.add(item.id)
            return updated
          }
          return item
        })
        for (const item of incoming) {
          if (!seen.has(item.id)) next.push(item)
        }
        return next
      })
    },
    [taskData],
  )

  const removeTasksFromCache = useCallback(
    (ids: number[]) => {
      if (!ids.length) return
      const removeSet = new Set(ids)
      taskData.setValue((prev) => (prev ? prev.filter((item) => !removeSet.has(item.id)) : prev))
    },
    [taskData],
  )

  const syncTasksByIds = useCallback(
    async (ids: number[]) => {
      const uniqueIds = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))]
      if (!uniqueIds.length) return
      try {
        const rows = await listTasks({
          kind: 'planner',
          summary: true,
          ids: uniqueIds.join(','),
        })
        const returnedIds = new Set(rows.map((r) => r.id))
        const missing = uniqueIds.filter((id) => !returnedIds.has(id))
        if (rows.length) mergeTasksIntoCache(rows)
        if (missing.length) removeTasksFromCache(missing)
        taskData.setError(null)
      } catch (cause) {
        taskData.setError(cause instanceof Error ? cause.message : 'Could not load this information')
      }
    },
    [mergeTasksIntoCache, removeTasksFromCache, taskData],
  )

  const refreshPlanner = useCallback(async () => {
    await Promise.all([
      refreshTaskCache(),
      sectionData.refresh(),
      ...(needStats ? [statsData.refresh()] : []),
    ])
  }, [refreshTaskCache, sectionData, statsData, needStats])

  const refreshAll = useCallback(async () => {
    await Promise.all([refreshPlanner(), ...(needVault ? [noteData.refresh()] : [])])
  }, [refreshPlanner, needVault, noteData])

  const refreshVault = useCallback(async () => {
    await Promise.all([sectionData.refresh(), noteData.refresh()])
  }, [sectionData, noteData])

  const getCompletedHistoryState = useCallback(
    (sectionId: number | null = null): CompletedHistoryState => {
      const key = completedScopeKey(sectionId)
      return completedPages[key] ?? defaultCompletedHistoryState
    },
    [completedPages],
  )

  const loadMoreCompleted = useCallback(
    async (sectionId: number | null = null) => {
      const key = completedScopeKey(sectionId)
      const current = completedPagesRef.current[key] ?? defaultCompletedHistoryState
      if (!current.hasMore || inFlightCompletedRef.current.has(key)) return

      const generation = cacheGenerationRef.current
      inFlightCompletedRef.current.add(key)
      updateCompletedPages((prev) => ({
        ...prev,
        [key]: { ...(prev[key] ?? defaultCompletedHistoryState), loading: true, error: null },
      }))

      try {
        const page = await listTasks({
          kind: 'planner',
          summary: true,
          status: 'done',
          limit: COMPLETED_PAGE_SIZE,
          offset: current.offset,
          ...current.cursor,
          ...(sectionId === -1 ? { inbox: true } : sectionId !== null ? { sectionId } : {}),
        })
        if (cacheGenerationRef.current !== generation) return
        const last = page.at(-1)
        mergeTasksIntoCache(page)
        updateCompletedPages((prev) => {
          const prevState = prev[key] ?? defaultCompletedHistoryState
          return {
            ...prev,
            [key]: {
              offset: prevState.offset + page.length,
              cursor: last ? { beforeAt: last.completed_at ?? last.updated_at, beforeId: last.id } : undefined,
              hasMore: page.length >= COMPLETED_PAGE_SIZE,
              loaded: true,
              loading: false,
              error: null,
            },
          }
        })
      } catch (cause) {
        if (cacheGenerationRef.current !== generation) return
        const message = cause instanceof Error ? cause.message : 'Could not load older completed tasks'
        updateCompletedPages((prev) => ({
          ...prev,
          [key]: {
            ...(prev[key] ?? defaultCompletedHistoryState),
            loading: false,
            error: message,
          },
        }))
        setError(message)
      } finally {
        inFlightCompletedRef.current.delete(key)
      }
    },
    [mergeTasksIntoCache, setError, updateCompletedPages],
  )

  const refreshMutation = useCallback(
    async (id: number, record: Task | undefined, input?: TaskInput) => {
      if (input?.kind || record?.kind === 'review') {
        await Promise.all([refreshPlanner(), noteData.refresh()])
        return
      }
      if (record?.kind === 'note') {
        await noteData.refresh()
        if (!input) await refreshPlanner()
        else if (input.section_id !== undefined) await sectionData.refresh()
        return
      }
      if (!input) {
        // Task was deleted
        removeTasksFromCache([id])
        await Promise.all([sectionData.refresh(), ...(needStats ? [statsData.refresh()] : [])])
        return
      }
      const keys = Object.keys(input)
      if (keys.every((key) => ['title', 'notes', 'expectedRevision', 'priority', 'sort_order'].includes(key))) {
        await syncTasksByIds([id])
        return
      }
      const spawnedRecurring = Boolean(record?.recurrence_type && record.status !== 'done' && input.status === 'done')
      if (spawnedRecurring) {
        await refreshPlanner()
        return
      }
      await Promise.all([
        syncTasksByIds([id]),
        sectionData.refresh(),
        ...(needStats ? [statsData.refresh()] : []),
      ])
    },
    [refreshPlanner, noteData, sectionData, statsData, needStats, removeTasksFromCache, syncTasksByIds],
  )

  const createPlannerTask = useCallback(
    (input: TaskInput) => {
      let createdId = 0
      return run(
        async () => {
          const result = await createTask(input)
          createdId = result.id
          remember(result, 'create ' + input.title)
          return result.id
        },
        () =>
          Promise.all([
            syncTasksByIds([createdId]),
            sectionData.refresh(),
            ...(needStats ? [statsData.refresh()] : []),
          ]),
      )
    },
    [run, remember, syncTasksByIds, sectionData, statsData, needStats],
  )

  const actions = useMemo(
    () => ({
      onCreateTask: async (input: TaskInput) => {
        await createPlannerTask(input)
      },
      onDeleteTask: (id: number, revision?: number) => {
        const record = find(id)
        return run(
          async () => {
            remember(await deleteTask(id, revision ?? record?.revision), 'delete ' + (record?.title ?? 'task'))
            onRemovedTaskId(id)
          },
          () => refreshMutation(id, record),
        )
      },
      onToggleTask: (id: number, seen?: Task) => {
        const record = seen ?? find(id)
        if (!record) return Promise.reject(new Error('Task is unavailable'))
        const nextStatus = record.status === 'done' ? 'pending' : 'done'
        return run(
          async () =>
            remember(
              await updateTask(id, {
                status: nextStatus,
                expectedRevision: record.revision,
              }),
              'change status of ' + record.title,
            ),
          () => refreshMutation(id, record, { status: nextStatus }),
        )
      },
      onUpdateTask: (id: number, input: TaskInput) => {
        const record = find(id)
        return run(
          async () =>
            remember(
              await updateTask(id, { expectedRevision: record?.revision, ...input }),
              'edit ' + (record?.title ?? 'task'),
            ),
          () => refreshMutation(id, record, input),
          input.requireAvailable === true,
        )
      },
    }),
    [createPlannerTask, find, run, remember, onRemovedTaskId, refreshMutation],
  )

  const sectionActions = useMemo(
    () => ({
      onCreateSection: (input: SectionInput) =>
        run(async () => {
          await createSection(input)
        }, sectionData.refresh),
      onUpdateSection: (id: number, input: Partial<SectionInput>) =>
        run(async () => {
          await updateSection(id, input)
        }, refreshPlanner),
      onDeleteSection: (id: number) =>
        run(
          async () => {
            await deleteSection(id)
            if (view === 'section' && Number(params.get('id')) === id) {
              navigate(viewUrl('sections'), true)
            }
          },
          () => Promise.all([refreshPlanner(), ...(needVault ? [noteData.refresh()] : [])]),
        ),
    }),
    [run, sectionData.refresh, refreshPlanner, view, params, needVault, noteData],
  )

  const reorderFocusedTask = useCallback(
    async (task: Task, delta: -1 | 1) => {
      const focusedCard =
        document.activeElement instanceof HTMLElement
          ? document.activeElement.closest<HTMLElement>('article.task-card[data-task-id]')
          : null
      const container = focusedCard?.closest('.planner-subday, .plan-group, .card') ?? getActivePaneRoot(activePane)
      const cards = getVisibleTaskCards(container)
      const rawIds = cards.map((el) => Number(el.dataset.taskId)).filter((n) => Number.isInteger(n) && n > 0)
      const ids = [...new Set(rawIds)]
      const idx = ids.indexOf(task.id)
      const targetIdx = idx + delta
      if (idx < 0 || targetIdx < 0 || targetIdx >= ids.length) return
      const nextOrder = [...ids]
      const [moved] = nextOrder.splice(idx, 1)
      nextOrder.splice(targetIdx, 0, moved)
      const updatedIds: number[] = []
      await run(
        async () => {
          await Promise.all(
            nextOrder.map((id, order) => {
              const item = find(id)
              const nextSortOrder = (order + 1) * 10
              if (!item || (item.sort_order ?? 0) === nextSortOrder) return Promise.resolve()
              updatedIds.push(id)
              return updateTask(id, { sort_order: nextSortOrder, expectedRevision: item.revision })
            }),
          )
        },
        () => syncTasksByIds(updatedIds),
      )
    },
    [activePane, find, run, syncTasksByIds],
  )

  const notebook = useMemo(
    () => createNotebookActions({ refresh: refreshVault, sections, tasks: notes, setError }),
    [refreshVault, sections, notes, setError],
  )

  return {
    taskData,
    sectionData,
    noteData,
    statsData,
    tasks,
    notes,
    sections,
    find,
    run,
    mergeTasksIntoCache,
    syncTasksByIds,
    removeTasksFromCache,
    refreshTaskCache,
    refreshPlanner,
    refreshAll,
    createPlannerTask,
    actions,
    sectionActions,
    reorderFocusedTask,
    notebook,
    getCompletedHistoryState,
    loadMoreCompleted,
  }
}
