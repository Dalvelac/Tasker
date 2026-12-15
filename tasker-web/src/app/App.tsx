import { useEffect, useMemo, useRef, useState } from 'react'
import { isActionable } from '../../shared/planner'
import { AppShell } from '../components/AppShell'
import { BulkActionBar } from '../components/BulkActionBar'
import { CommandPalette } from '../components/CommandPalette'
import { QuickAddModal } from '../components/QuickAddModal'
import { RecurrenceModal } from '../components/RecurrenceModal'
import { SearchModal } from '../components/SearchModal'
import { ShortcutsOverlay } from '../components/ShortcutsOverlay'
import { SplitWorkspace } from '../components/SplitWorkspace'
import { StatusBar } from '../components/StatusBar'
import { TaskDetail } from '../components/TaskDetail'
import { WhichKeyPopup } from '../components/WhichKeyPopup'
import {
  matchKeySequence,
  normalizeChord,
} from '../features/actions/keyEngine'
import {
  resolveEffectiveBindings,
  type ActionId,
} from '../features/actions/registry'
import {
  applyConfigToDocument,
  loadConfig,
  saveConfig,
} from '../features/config/store'
import type { KeybindingProfile, SmartWorkspace, TaskerConfig } from '../features/config/types'
import {
  focusPane,
  getActivePaneRoot,
  getFocusedTaskId,
  getVisibleTaskCards,
  moveTaskFocus,
} from '../features/navigation/focusManager'
import { createNotebookActions } from '../features/notebooks/actions'
import {
  createSection,
  deleteSection,
  listSections,
  updateSection,
} from '../features/sections/api'
import type { SectionInput } from '../features/sections/types'
import { getStatsOverview } from '../features/stats/api'
import {
  bulkTasks,
  createTask,
  deleteTask,
  listTasks,
  undoChange,
  updateTask,
  type BulkTaskAction,
  type Mutation,
} from '../features/tasks/api'
import type { Task, TaskInput, TaskPriority } from '../features/tasks/types'
import { addDays, monthKey, todayKey } from '../lib/dates'
import { useResource } from '../lib/useResource'
import { CalendarView } from '../views/CalendarView'
import { DashboardView } from '../views/DashboardView'
import { InboxView } from '../views/InboxView'
import { ObsidianImportView } from '../views/ObsidianImportView'
import { OverdueView } from '../views/OverdueView'
import { PlanMyDayView } from '../views/PlanMyDayView'
import { PomodoroView } from '../views/PomodoroView'
import { SectionWorkspaceView } from '../views/SectionWorkspaceView'
import { SectionsView } from '../views/SectionsView'
import { SettingsView } from '../views/SettingsView'
import { ShortcutsView } from '../views/ShortcutsView'
import { SmartWorkspaceView } from '../views/SmartWorkspaceView'
import { StackedPlannerView } from '../views/StackedPlannerView'
import { TodayView } from '../views/TodayView'
import { UnscheduledView } from '../views/UnscheduledView'
import { UpcomingView } from '../views/UpcomingView'
import { navigationItems, navigationShortcuts, type ViewId } from './navigation'
import { navigate, useRoute, viewUrl } from './routes'

const loadTasks = () => listTasks({ includeDone: true, summary: true, kind: 'planner' })
const loadNotes = () => listTasks({ includeDone: true, summary: true, kind: 'vault' })
const loadStats = () => getStatsOverview(120)

type UndoItem = { label: string; tokens: string[] }
type Overlay = 'add' | 'search' | 'palette' | 'shortcuts' | number | null

const priorityCycle: TaskPriority[] = ['low', 'normal', 'high', 'urgent']

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || !!target.closest('input,select,textarea'))
}

function dateParam(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? value : null
}

function clearTaskSchedulePatch(task: Task): TaskInput {
  return {
    date: null,
    start_time: null,
    end_time: null,
    day_period: null,
    type: task.type === 'time_block' ? 'task' : task.type,
    ...(task.status === 'postponed' ? { status: 'pending' } : {}),
  }
}

export default function App() {
  const { view, params } = useRoute()
  const openView = (id: ViewId) => navigate(viewUrl(id))

  const [config, setConfig] = useState<TaskerConfig>(loadConfig)
  const updateConfig = (updater: (prev: TaskerConfig) => TaskerConfig) => {
    setConfig((prev) => {
      const next = updater(prev)
      saveConfig(next)
      return next
    })
  }
  const replaceConfig = (next: TaskerConfig) => {
    setConfig(next)
    saveConfig(next)
    if (!next.workspace.splitEnabled) setActivePane('primary')
  }

  useEffect(() => {
    applyConfigToDocument(config)
  }, [config])

  const needVault = view === 'obsidian' || (config.workspace.splitEnabled && config.workspace.secondaryView === 'obsidian')
  const needStats = view === 'dashboard' || (config.workspace.splitEnabled && config.workspace.secondaryView === 'dashboard')

  const taskData = useResource(loadTasks)
  const sectionData = useResource(listSections)
  const noteData = useResource(loadNotes, needVault)
  const statsData = useResource(loadStats, needStats)

  const tasks = taskData.value ?? []
  const notes = noteData.value ?? []
  const sections = sectionData.value ?? []

  const [error, setError] = useState<string | null>(null)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [paletteTargetId, setPaletteTargetId] = useState<number | null>(null)
  const [showCompleted, setShowCompleted] = useState(true)
  const [listening, setListening] = useState<ActionId | null>(null)
  const [undo, setUndo] = useState<UndoItem[]>([])
  const undoBusy = useRef(false)
  const [undoing, setUndoing] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [activePane, setActivePane] = useState<'primary' | 'secondary'>('primary')
  const [pendingSeq, setPendingSeq] = useState<string[]>([])
  const [whichKeyCandidates, setWhichKeyCandidates] = useState<
    Array<{ nextKey: string; actionId: ActionId; title: string }>
  >([])
  const [isInsertFocus, setIsInsertFocus] = useState(false)
  const seqTimerRef = useRef<number | null>(null)
  const [, tick] = useState(0)

  const today = todayKey()
  const lastDay = useRef(today)
  const closed = () => setOverlay(null)
  const openPalette = () => {
    setPaletteTargetId(getFocusedTaskId(hovered.current, activePane))
    setOverlay('palette')
  }

  const bindings = useMemo(
    () => resolveEffectiveBindings(config.keybindingProfile, config.keybindings),
    [config.keybindingProfile, config.keybindings],
  )

  useEffect(() => {
    const update = () => tick((value) => value + 1)
    const timer = setInterval(update, 30000)
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => setIsInsertFocus(isTyping(e.target))
    window.addEventListener('focusin', onFocusIn)
    return () => window.removeEventListener('focusin', onFocusIn)
  }, [])

  const refreshSections = sectionData.refresh
  const refreshStats = statsData.refresh
  useEffect(() => {
    if (lastDay.current === today) return
    lastDay.current = today
    void refreshSections()
    if (needStats) void refreshStats()
  }, [today, needStats, refreshSections, refreshStats])

  async function refreshVault() {
    await Promise.all([sectionData.refresh(), noteData.refresh()])
  }
  const notebook = createNotebookActions({ refresh: refreshVault, sections, tasks: notes, setError })

  async function run<T>(action: () => Promise<T>, refresh: () => Promise<unknown>) {
    let result: T
    setError(null)
    try {
      result = await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the change')
      throw cause
    }
    await refresh()
    return result
  }

  function remember(result: Mutation, label: string) {
    const token = result.undoToken
    if (token)
      setUndo((current) => [
        ...current.filter((item) => item.tokens.join(',') !== token).slice(-9),
        { tokens: [token], label },
      ])
  }

  function rememberTokens(tokens: string[], label: string) {
    if (!tokens.length) return
    setUndo((current) => [...current.slice(-9), { tokens, label }])
  }

  const find = (id: number) => tasks.find((t) => t.id === id) ?? notes.find((t) => t.id === id)

  async function refreshPlanner() {
    await Promise.all([
      taskData.refresh(),
      sectionData.refresh(),
      ...(needStats ? [statsData.refresh()] : []),
    ])
  }

  async function refreshAll() {
    await Promise.all([
      refreshPlanner(),
      ...(needVault ? [noteData.refresh()] : []),
    ])
  }

  async function refreshMutation(record: Task | undefined, input?: TaskInput) {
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
    if (input && Object.keys(input).every((key) => ['title', 'notes', 'expectedRevision'].includes(key))) {
      await taskData.refresh()
      return
    }
    await refreshPlanner()
  }

  function createPlannerTask(input: TaskInput) {
    return run(async () => {
      const result = await createTask(input)
      remember(result, 'create ' + input.title)
      return result.id
    }, refreshPlanner)
  }

  const actions = {
    onCreateTask: async (input: TaskInput) => {
      await createPlannerTask(input)
    },
    onDeleteTask: (id: number, revision?: number) => {
      const record = find(id)
      return run(
        async () => {
          remember(await deleteTask(id, revision ?? record?.revision), 'delete ' + (record?.title ?? 'task'))
          setSelectedIds((prev) => {
            if (!prev.has(id)) return prev
            const next = new Set(prev)
            next.delete(id)
            return next
          })
        },
        () => refreshMutation(record),
      )
    },
    onToggleTask: (id: number, seen?: Task) => {
      const record = seen ?? find(id)
      if (!record) return Promise.reject(new Error('Task is unavailable'))
      return run(
        async () =>
          remember(
            await updateTask(id, {
              status: record.status === 'done' ? 'pending' : 'done',
              expectedRevision: record.revision,
            }),
            'change status of ' + record.title,
          ),
        refreshPlanner,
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
        () => refreshMutation(record, input),
      )
    },
  }

  const sectionActions = {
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
  }

  async function handleBulkAction(
    action: BulkTaskAction,
    options: { date?: string; section_id?: number | null; priority?: TaskPriority } = {},
    explicitIds?: number[],
  ) {
    const ids = explicitIds ?? [...selectedIds]
    if (!ids.length || bulkBusy) return
    setBulkBusy(true)
    const revisions: Record<number, number> = {}
    for (const id of ids) {
      const found = find(id)
      if (found) revisions[id] = found.revision
    }
    try {
      let partialMessage: string | null = null
      await run(async () => {
        const res = await bulkTasks(ids, action, { ...options, revisions })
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
      }, refreshPlanner)
      if (partialMessage) setError(partialMessage)
    } finally {
      setBulkBusy(false)
    }
  }

  async function undoLast() {
    const item = undo.at(-1)
    if (!item || undoBusy.current) return
    undoBusy.current = true
    setUndoing(true)
    try {
      await run(
        async () => {
          for (const token of [...item.tokens].reverse()) {
            await undoChange(token)
          }
          setUndo((current) => current.filter((entry) => entry !== item))
        },
        refreshAll,
      )
    } catch {
      /* Error banner stays visible and undo item remains available. */
    } finally {
      undoBusy.current = false
      setUndoing(false)
    }
  }

  function toggleSelectTask(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const hovered = useRef<number | null>(null)
  useEffect(() => {
    const hover = (event: Event) => {
      hovered.current = (event as CustomEvent<number | null>).detail
    }
    window.addEventListener('tasker:hover-task', hover)
    return () => window.removeEventListener('tasker:hover-task', hover)
  }, [])

  function clearPendingSequence() {
    if (seqTimerRef.current) {
      window.clearTimeout(seqTimerRef.current)
      seqTimerRef.current = null
    }
    setPendingSeq([])
    setWhichKeyCandidates([])
  }

  function getActiveTargetTask(): Task | null {
    const id = getFocusedTaskId(hovered.current, activePane)
    return id ? (find(id) ?? null) : null
  }

  async function reorderFocusedTask(task: Task, delta: -1 | 1) {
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
    await run(async () => {
      await Promise.all(
        nextOrder.map((id, order) => {
          const item = find(id)
          const nextSortOrder = (order + 1) * 10
          if (!item || (item.sort_order ?? 0) === nextSortOrder) return Promise.resolve()
          return updateTask(id, { sort_order: nextSortOrder, expectedRevision: item.revision })
        }),
      )
    }, refreshPlanner)
  }

  async function executeAction(actionId: ActionId, explicitTarget?: Task | null) {
    const fromPalette = explicitTarget !== undefined
    const actual = fromPalette ? explicitTarget : getActiveTargetTask()
    const hasSelection = selectedIds.size > 0

    switch (actionId) {
      case 'palette.open':
        openPalette()
        return
      case 'search.open':
        setOverlay('search')
        return
      case 'shortcuts.help':
        setOverlay('shortcuts')
        return
      case 'task.quickAdd':
        setOverlay('add')
        return
      case 'task.undo':
        await undoLast()
        return
      case 'task.toggleCompleted':
        setShowCompleted((v) => !v)
        return
      case 'task.focusNext':
        if (fromPalette) window.setTimeout(() => moveTaskFocus('next', activePane), 0)
        else moveTaskFocus('next', activePane)
        return
      case 'task.focusPrev':
        if (fromPalette) window.setTimeout(() => moveTaskFocus('prev', activePane), 0)
        else moveTaskFocus('prev', activePane)
        return
      case 'task.focusFirst':
        if (fromPalette) window.setTimeout(() => moveTaskFocus('first', activePane), 0)
        else moveTaskFocus('first', activePane)
        return
      case 'task.focusLast':
        if (fromPalette) window.setTimeout(() => moveTaskFocus('last', activePane), 0)
        else moveTaskFocus('last', activePane)
        return
      case 'task.complete':
        if (hasSelection) await handleBulkAction('complete').catch(() => {})
        else if (actual) await actions.onToggleTask(actual.id).catch(() => {})
        return
      case 'task.editTitle':
        if (actual) {
          const dispatch = () =>
            window.dispatchEvent(new CustomEvent('tasker:inline-edit-title', { detail: actual.id }))
          if (fromPalette) window.setTimeout(dispatch, 0)
          else dispatch()
        }
        return
      case 'task.openDetail':
        if (actual) navigate(viewUrl(view, { ...Object.fromEntries(params), task: actual.id }))
        return
      case 'task.moveToday':
        if (hasSelection) await handleBulkAction('reschedule', { date: today }).catch(() => {})
        else if (actual) await actions.onUpdateTask(actual.id, { date: today }).catch(() => {})
        return
      case 'task.moveTomorrow':
        if (hasSelection) await handleBulkAction('reschedule', { date: addDays(today, 1) }).catch(() => {})
        else if (actual) await actions.onUpdateTask(actual.id, { date: addDays(today, 1) }).catch(() => {})
        return
      case 'task.clearDate':
        if (hasSelection) await handleBulkAction('clear_date').catch(() => {})
        else if (actual) await actions.onUpdateTask(actual.id, clearTaskSchedulePatch(actual)).catch(() => {})
        return
      case 'task.priorityCycle':
        if (actual) {
          const next = priorityCycle[(priorityCycle.indexOf(actual.priority) + 1) % priorityCycle.length]
          await actions.onUpdateTask(actual.id, { priority: next }).catch(() => {})
        }
        return
      case 'task.recurrence':
        if (actual) setOverlay(actual.id)
        return
      case 'task.duplicate':
        if (hasSelection) await handleBulkAction('duplicate').catch(() => {})
        else if (actual) await handleBulkAction('duplicate', {}, [actual.id]).catch(() => {})
        return
      case 'task.delete':
        if (hasSelection) await handleBulkAction('delete').catch(() => {})
        else if (actual) await actions.onDeleteTask(actual.id).catch(() => {})
        return
      case 'task.moveUp':
        if (actual) await reorderFocusedTask(actual, -1).catch(() => {})
        return
      case 'task.moveDown':
        if (actual) await reorderFocusedTask(actual, 1).catch(() => {})
        return
      case 'selection.toggle':
        if (actual) toggleSelectTask(actual.id)
        return
      case 'selection.all': {
        const cards = getVisibleTaskCards(getActivePaneRoot(activePane))
        const visibleIds = cards.map((c) => Number(c.dataset.taskId)).filter((n) => Number.isInteger(n) && n > 0)
        setSelectedIds(new Set(visibleIds))
        return
      }
      case 'selection.clear':
        setSelectedIds(new Set())
        return
      case 'nav.dashboard':
        openView('dashboard')
        return
      case 'nav.today':
        openView('today')
        return
      case 'nav.plan':
        openView('plan')
        return
      case 'nav.focus':
        openView('focus')
        return
      case 'nav.planner':
        openView('planner')
        return
      case 'nav.calendar':
        openView('calendar')
        return
      case 'nav.upcoming':
        openView('upcoming')
        return
      case 'nav.overdue':
        openView('overdue')
        return
      case 'nav.inbox':
        openView('inbox')
        return
      case 'nav.unscheduled':
        openView('unscheduled')
        return
      case 'nav.obsidian':
        openView('obsidian')
        return
      case 'nav.sections':
        openView('sections')
        return
      case 'nav.shortcuts':
        openView('shortcuts')
        return
      case 'nav.settings':
        openView('settings')
        return
      case 'pane.toggleSplit': {
        const nextSplit = !config.workspace.splitEnabled
        updateConfig((prev) => ({
          ...prev,
          workspace: { ...prev.workspace, splitEnabled: nextSplit },
        }))
        if (!nextSplit) {
          setActivePane('primary')
          window.setTimeout(() => focusPane('primary'), 0)
        }
        return
      }
      case 'pane.toggleOrientation':
        updateConfig((prev) => ({
          ...prev,
          workspace: {
            ...prev.workspace,
            splitEnabled: true,
            splitOrientation: prev.workspace.splitOrientation === 'horizontal' ? 'vertical' : 'horizontal',
          },
        }))
        return
      case 'pane.focusPrev':
        setActivePane('primary')
        if (fromPalette) window.setTimeout(() => focusPane('primary'), 0)
        else focusPane('primary')
        return
      case 'pane.focusNext':
        if (config.workspace.splitEnabled) {
          setActivePane('secondary')
          if (fromPalette) window.setTimeout(() => focusPane('secondary'), 0)
          else focusPane('secondary')
        }
        return
      case 'pane.resizeGrow':
        updateConfig((prev) => ({
          ...prev,
          workspace: {
            ...prev.workspace,
            splitRatio: Math.min(0.75, Number((prev.workspace.splitRatio + 0.05).toFixed(2))),
          },
        }))
        return
      case 'pane.resizeShrink':
        updateConfig((prev) => ({
          ...prev,
          workspace: {
            ...prev.workspace,
            splitRatio: Math.max(0.25, Number((prev.workspace.splitRatio - 0.05).toFixed(2))),
          },
        }))
        return
      case 'sidebar.toggleDensity':
        updateConfig((prev) => ({
          ...prev,
          density: prev.density === 'compact' ? 'comfortable' : 'compact',
          sidebar: {
            ...prev.sidebar,
            density: prev.sidebar.density === 'compact' ? 'comfortable' : 'compact',
          },
        }))
        return
      case 'theme.toggle':
        updateConfig((prev) => ({
          ...prev,
          theme: prev.theme === 'dark' ? 'light' : 'dark',
        }))
        return
    }
  }

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing) return
      if (overlay !== null || document.querySelector('dialog[open]')) return
      if (listening && view === 'shortcuts') return

      const chord = normalizeChord(event)
      if (!chord) return

      // Allow Ctrl+K / Alt+D palette even when focused in an input!
      if (chord === bindings['palette.open']) {
        event.preventDefault()
        clearPendingSequence()
        openPalette()
        return
      }

      if (isTyping(event.target)) return

      if (chord === 'Escape' && pendingSeq.length > 0) {
        event.preventDefault()
        clearPendingSequence()
        return
      }

      const target = event.target instanceof HTMLElement ? event.target : null

      // Quick view digits 1-0 when no multi-key sequence is in progress
      if (pendingSeq.length === 0) {
        const navDigit = navigationShortcuts.find((entry) => entry.key === chord)
        if (navDigit) {
          event.preventDefault()
          openView(navDigit.item.id)
          return
        }
      }

      const candidateSeq = [...pendingSeq, chord]
      let match = matchKeySequence(candidateSeq, bindings)
      if (match.status === 'none' && pendingSeq.length > 0) {
        // Fallback: retry as a fresh single-key sequence
        match = matchKeySequence([chord], bindings)
        if (match.status === 'none') {
          clearPendingSequence()
          return
        }
      }

      if (match.status === 'prefix') {
        event.preventDefault()
        setPendingSeq(match.pending)
        setWhichKeyCandidates(match.candidates)
        if (seqTimerRef.current) window.clearTimeout(seqTimerRef.current)
        seqTimerRef.current = window.setTimeout(() => {
          setPendingSeq([])
          setWhichKeyCandidates([])
        }, 1400)
        return
      }

      if (match.status === 'exact') {
        clearPendingSequence()
        const actionId = match.actionId

        // Preserve native button/link Space & Enter activation
        if ((chord === 'Space' || chord === 'Enter') && target?.closest('button,a')) return
        if (actionId === 'selection.clear' && selectedIds.size === 0) return

        // Avoid blocking default keys if a task-scoped shortcut has no target
        const taskScoped: ActionId[] = [
          'task.complete',
          'task.editTitle',
          'task.openDetail',
          'task.moveToday',
          'task.moveTomorrow',
          'task.clearDate',
          'task.priorityCycle',
          'task.recurrence',
          'task.duplicate',
          'task.delete',
          'task.moveUp',
          'task.moveDown',
          'selection.toggle',
        ]
        if (taskScoped.includes(actionId) && !getActiveTargetTask() && selectedIds.size === 0) return

        event.preventDefault()
        void executeAction(actionId)
      }
    }

    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  })

  function updateBinding(actionId: ActionId, binding: string | null) {
    updateConfig((prev) => ({
      ...prev,
      keybindings: {
        ...prev.keybindings,
        [actionId]: binding,
      },
    }))
  }

  function resetSingleBinding(actionId: ActionId) {
    updateConfig((prev) => {
      const next = { ...prev.keybindings }
      delete next[actionId]
      return { ...prev, keybindings: next }
    })
  }

  const eligible = tasks.filter((task) => isActionable(task, today) || task.status === 'done')
  const visible = showCompleted ? eligible : eligible.filter((task) => task.status !== 'done')
  const common = {
    ...actions,
    sections,
    tasks: visible,
    selectedIds,
    onToggleSelect: toggleSelectTask,
  }

  const detail = Number(params.get('task'))
  const activeSectionId = view === 'section' ? Number(params.get('id')) || null : null
  const activeSmartId = view === 'smart' ? params.get('id') : null

  function renderView(targetView: ViewId, viewParams: URLSearchParams) {
    if (targetView === 'focus') return <PomodoroView />
    if (targetView === 'shortcuts') {
      return (
        <ShortcutsView
          profile={config.keybindingProfile}
          interactionMode={config.interactionMode}
          overrides={config.keybindings}
          listeningAction={listening}
          onListen={setListening}
          onProfileChange={(profile) => updateConfig((prev) => ({ ...prev, keybindingProfile: profile }))}
          onInteractionModeChange={(interactionMode) => updateConfig((prev) => ({ ...prev, interactionMode }))}
          onBindingChange={updateBinding}
          onResetSingle={resetSingleBinding}
          onResetAll={() => {
            updateConfig((prev) => ({
              ...prev,
              keybindingProfile: 'default',
              keybindings: {},
            }))
            setListening(null)
          }}
          onImportBindings={(nextBindings) =>
            updateConfig((prev) => ({
              ...prev,
              keybindings: { ...prev.keybindings, ...nextBindings },
            }))
          }
        />
      )
    }
    if (targetView === 'settings') {
      return (
        <SettingsView
          config={config}
          onUpdateConfig={updateConfig}
          onReplaceConfig={replaceConfig}
          onDataChanged={refreshAll}
        />
      )
    }
    if (targetView === 'obsidian') {
      return noteData.value && sectionData.value ? (
        <ObsidianImportView
          sections={sections}
          tasks={notes}
          plannerTasks={tasks}
          noteId={Number(viewParams.get('note')) || null}
          vaultId={viewParams.has('vault') ? Number(viewParams.get('vault')) : null}
          onCreateObsidianNote={notebook.createNote}
          onCreateObsidianVault={notebook.createVault}
          onDeleteTask={actions.onDeleteTask}
          onUpdateTask={actions.onUpdateTask}
          onCreateTask={createPlannerTask}
          onImportObsidianNotes={notebook.importNotes}
          onImportObsidianNotesIntoSection={notebook.importNotesIntoSection}
          onRenameObsidianVault={notebook.renameVault}
        />
      ) : (
        !noteData.error && !sectionData.error && <p role="status">Loading vault…</p>
      )
    }
    if (targetView === 'sections') {
      return (
        sectionData.value && (
          <SectionsView
            sections={sections}
            onCreateSection={sectionActions.onCreateSection}
            onUpdateSection={sectionActions.onUpdateSection}
            onDeleteSection={sectionActions.onDeleteSection}
            onImportObsidianNotes={notebook.importNotes}
          />
        )
      )
    }
    if (!taskData.value) return taskData.error ? null : <p role="status">Loading tasks…</p>

    switch (targetView) {
      case 'section': {
        const secId = Number(viewParams.get('id')) || null
        const section = sections.find((s) => s.id === secId) ?? null
        return (
          <SectionWorkspaceView
            key={secId ?? 'none'}
            section={section}
            {...common}
            onUpdateSection={sectionActions.onUpdateSection}
          />
        )
      }
      case 'smart': {
        const smartId = viewParams.get('id')
        const ws = config.smartWorkspaces.find((w) => w.id === smartId) ?? config.smartWorkspaces[0] ?? null
        return (
          <SmartWorkspaceView
            key={ws?.id ?? 'none'}
            workspace={ws}
            allWorkspaces={config.smartWorkspaces}
            {...common}
            onSelectWorkspace={(id) => navigate(viewUrl('smart', { id }))}
            onSaveWorkspace={(nextWs: SmartWorkspace) =>
              updateConfig((prev) => {
                const exists = prev.smartWorkspaces.some((w) => w.id === nextWs.id)
                return {
                  ...prev,
                  smartWorkspaces: exists
                    ? prev.smartWorkspaces.map((w) => (w.id === nextWs.id ? nextWs : w))
                    : [...prev.smartWorkspaces, nextWs],
                }
              })
            }
            onDeleteWorkspace={(id) => {
              updateConfig((prev) => ({
                ...prev,
                smartWorkspaces: prev.smartWorkspaces.filter((w) => w.id !== id),
              }))
              navigate(viewUrl('dashboard'))
            }}
          />
        )
      }
      case 'today':
        return (
          <TodayView
            {...common}
            tasks={eligible}
            showCompleted={showCompleted}
            onOpenPlan={() => openView('plan')}
          />
        )
      case 'plan':
        return <PlanMyDayView {...common} />
      case 'planner':
        return <StackedPlannerView {...common} />
      case 'calendar':
        return (
          <CalendarView
            {...common}
            tasks={tasks}
            selectedDate={dateParam(viewParams.get('date'))}
            month={
              dateParam(viewParams.get('date'))?.slice(0, 7) ??
              (viewParams.get('month') && /^\d{4}-(0[1-9]|1[0-2])$/.test(viewParams.get('month')!)
                ? viewParams.get('month')!
                : monthKey())
            }
            onSelect={(date, m) => navigate(viewUrl('calendar', { date, month: m }))}
          />
        )
      case 'upcoming':
        return <UpcomingView {...common} />
      case 'overdue':
        return <OverdueView {...common} />
      case 'inbox':
        return <InboxView {...common} />
      case 'unscheduled':
        return (
          <UnscheduledView
            {...common}
            postponed={tasks.filter((task) => task.status === 'postponed' && !isActionable(task, today))}
          />
        )
      default:
        return (
          <DashboardView
            {...common}
            widgets={config.dashboard.widgets}
            stats={statsData.value}
            statsError={!!statsData.error}
          />
        )
    }
  }

  const recurrence = typeof overlay === 'number' ? find(overlay) : null
  const sources = [
    { name: 'Tasks', ...taskData },
    { name: 'Sections', ...sectionData },
    ...(needStats ? [{ name: 'Statistics', ...statsData }] : []),
    ...(needVault ? [{ name: 'Notes', ...noteData }] : []),
  ]

  const todayAll = eligible.filter((t) => t.date === today)
  const todayDone = todayAll.filter((t) => t.status === 'done').length
  const primaryLabel =
    view === 'section'
      ? (sections.find((s) => s.id === activeSectionId)?.name ?? 'Section')
      : view === 'smart'
        ? (config.smartWorkspaces.find((w) => w.id === activeSmartId)?.name ?? 'Smart View')
        : (navigationItems.find((i) => i.id === view)?.label ?? view)

  const secondaryParams = new URLSearchParams(config.workspace.secondaryParams)
  const vimMode = isInsertFocus ? 'INSERT' : selectedIds.size > 0 ? 'VISUAL' : 'NORMAL'
  const activeTargetTask = paletteTargetId ? (find(paletteTargetId) ?? null) : null

  return (
    <AppShell
      activeView={view}
      activeSectionId={activeSectionId}
      activeSmartId={activeSmartId}
      sections={sections}
      config={config}
      onNavigate={openView}
      onUpdateConfig={updateConfig}
      onCreateSection={sectionActions.onCreateSection}
      onUpdateSection={sectionActions.onUpdateSection}
      onDeleteSection={sectionActions.onDeleteSection}
      statusBar={
        <StatusBar
          activeView={view}
          profile={config.keybindingProfile}
          interactionMode={config.interactionMode}
          vimMode={vimMode}
          pendingSequence={pendingSeq}
          selectedCount={selectedIds.size}
          todayDone={todayDone}
          todayTotal={todayAll.length}
          splitEnabled={config.workspace.splitEnabled}
          activePane={activePane}
          paletteShortcut={bindings['palette.open']}
          helpShortcut={bindings['shortcuts.help']}
          onOpenPalette={openPalette}
          onOpenHelp={() => setOverlay('shortcuts')}
          onToggleSplit={() => void executeAction('pane.toggleSplit')}
          onClearSelection={() => setSelectedIds(new Set())}
        />
      }
    >
      <div className="hotkey-status">
        <button className="button" type="button" onClick={openPalette}>
          Command Palette <kbd>{bindings['palette.open'] ?? 'Ctrl+K'}</kbd>
        </button>
        <button
          className={`button ${config.workspace.splitEnabled ? 'button--primary' : ''}`}
          type="button"
          onClick={() => void executeAction('pane.toggleSplit')}
          title="Toggle split-pane tiling workspace (Alt+V)"
        >
          {config.workspace.splitEnabled ? 'Single pane' : 'Split pane'}
        </button>
        <button className="button" type="button" onClick={() => setOverlay('search')}>
          Search
        </button>
        <button className="button button--primary" type="button" onClick={() => setOverlay('add')}>
          Quick add
        </button>
        <button className="button button--ghost" type="button" onClick={undoLast} disabled={!undo.length || undoing}>
          {undoing ? 'Undoing…' : undo.length ? 'Undo ' + undo.at(-1)!.label : 'Undo'}
        </button>
      </div>

      {error && (
        <p role="alert" className="card card--pad form-error">
          {error}
        </p>
      )}
      {sources.map(
        (source) =>
          source.error && (
            <p role="alert" className="card card--pad" key={source.name}>
              {source.name} could not refresh. {source.error}{' '}
              <button className="button" onClick={source.refresh}>
                Retry {source.name.toLowerCase()}
              </button>
            </p>
          ),
      )}

      <SplitWorkspace
        splitEnabled={config.workspace.splitEnabled}
        orientation={config.workspace.splitOrientation}
        ratio={config.workspace.splitRatio}
        activePane={activePane}
        primaryLabel={primaryLabel}
        secondaryView={config.workspace.secondaryView}
        primaryContent={renderView(view, params)}
        secondaryContent={
          config.workspace.splitEnabled ? renderView(config.workspace.secondaryView, secondaryParams) : null
        }
        onActivatePane={setActivePane}
        onChangeSecondaryView={(secondaryView) =>
          updateConfig((prev) => ({
            ...prev,
            workspace: { ...prev.workspace, secondaryView },
          }))
        }
        onFlipOrientation={() => void executeAction('pane.toggleOrientation')}
        onResize={(delta) =>
          updateConfig((prev) => ({
            ...prev,
            workspace: {
              ...prev.workspace,
              splitRatio: Math.min(0.75, Math.max(0.25, Number((prev.workspace.splitRatio + delta).toFixed(2)))),
            },
          }))
        }
        onCloseSplit={() => {
          updateConfig((prev) => ({
            ...prev,
            workspace: { ...prev.workspace, splitEnabled: false },
          }))
          setActivePane('primary')
        }}
      />

      <BulkActionBar
        selectedTasks={tasks.filter((t) => selectedIds.has(t.id))}
        sections={sections}
        busy={bulkBusy}
        onAction={(action, options) => handleBulkAction(action, options)}
        onClear={() => setSelectedIds(new Set())}
      />

      <WhichKeyPopup pending={pendingSeq} candidates={whichKeyCandidates} />

      {detail > 0 && (
        <TaskDetail
          key={detail}
          id={detail}
          revision={find(detail)?.revision}
          sections={sections}
          onUpdate={actions.onUpdateTask}
          onToggle={actions.onToggleTask}
          onDelete={actions.onDeleteTask}
          onClose={() => {
            const next = new URLSearchParams(params)
            next.delete('task')
            navigate(viewUrl(view, Object.fromEntries(next)), true)
          }}
        />
      )}
      {overlay === 'add' && (
        <QuickAddModal sections={sections} onClose={closed} onCreateTask={actions.onCreateTask} />
      )}
      {overlay === 'search' && (
        <SearchModal tasks={[...tasks, ...notes.filter((n) => n.kind === 'note')]} onClose={closed} />
      )}
      {overlay === 'palette' && (
        <CommandPalette
          bindings={bindings}
          sections={sections}
          smartWorkspaces={config.smartWorkspaces}
          tasks={tasks}
          focusedTask={activeTargetTask}
          selectedCount={selectedIds.size}
          currentProfile={config.keybindingProfile}
          onClose={closed}
          onExecuteAction={(actionId) => executeAction(actionId, activeTargetTask)}
          onQuickCreate={actions.onCreateTask}
          onMoveTargetToSection={async (sectionId) => {
            if (selectedIds.size > 0) await handleBulkAction('move_section', { section_id: sectionId })
            else if (activeTargetTask) await actions.onUpdateTask(activeTargetTask.id, { section_id: sectionId })
          }}
          onSetTargetPriority={async (priority) => {
            if (selectedIds.size > 0) await handleBulkAction('set_priority', { priority })
            else if (activeTargetTask) await actions.onUpdateTask(activeTargetTask.id, { priority })
          }}
          onRescheduleTarget={async (date) => {
            if (selectedIds.size > 0) {
              if (date) await handleBulkAction('reschedule', { date })
              else await handleBulkAction('clear_date')
            } else if (activeTargetTask) {
              await actions.onUpdateTask(
                activeTargetTask.id,
                date ? { date } : clearTaskSchedulePatch(activeTargetTask),
              )
            }
          }}
          onSetSecondaryView={(secondaryView) =>
            updateConfig((prev) => ({
              ...prev,
              workspace: { ...prev.workspace, splitEnabled: true, secondaryView },
            }))
          }
          onSwitchProfile={(profile: KeybindingProfile) =>
            updateConfig((prev) => ({ ...prev, keybindingProfile: profile }))
          }
        />
      )}
      {overlay === 'shortcuts' && <ShortcutsOverlay bindings={bindings} onClose={closed} />}
      {recurrence && <RecurrenceModal task={recurrence} onClose={closed} onUpdateTask={actions.onUpdateTask} />}
    </AppShell>
  )
}
