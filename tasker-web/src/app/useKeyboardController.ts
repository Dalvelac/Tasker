import { useCallback, useEffect, useRef, useState } from 'react'
import type { PaletteSubPage } from '../components/CommandPalette'
import { runFocus } from '../features/focus/store'
import { startTaskFocus } from './startTaskFocus'
import { matchKeySequence, normalizeChord } from '../features/actions/keyEngine'
import type { ActionId } from '../features/actions/registry'
import type { TaskerConfig } from '../features/config/types'
import { getFocusedTaskId, moveTaskFocus } from '../features/navigation/focusManager'
import type { BulkTaskAction } from '../features/tasks/api'
import type { Task, TaskInput, TaskPriority } from '../features/tasks/types'
import { addDays } from '../lib/dates'
import { navigationShortcuts, type ViewId } from './navigation'
import { navigate, viewUrl } from './routes'
import { clearTaskSchedulePatch } from './useTaskMutations'
import type { ActivePane } from './useWorkspacePanes'

const priorityCycle: TaskPriority[] = ['low', 'normal', 'high', 'urgent']

const taskScopedActions = new Set<ActionId>([
  'task.focusSession',
  'task.complete',
  'task.editTitle',
  'task.openDetail',
  'task.moveToday',
  'task.moveTomorrow',
  'task.moveSection',
  'task.clearDate',
  'task.priorityCycle',
  'task.recurrence',
  'task.duplicate',
  'task.delete',
  'task.moveUp',
  'task.moveDown',
  'selection.toggle',
])

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || !!target.closest('input,select,textarea'))
}

type Overlay = 'layouts' | 'triage' | 'add' | 'search' | 'palette' | 'shortcuts' | number | null

type UseKeyboardControllerOptions = {
  view: ViewId
  params: URLSearchParams
  today: string
  config: TaskerConfig
  bindings: Record<ActionId, string | null>
  overlay: Overlay
  setOverlay: (overlay: Overlay) => void
  listening: ActionId | null
  activePane: ActivePane
  selectedIds: Set<number>
  find: (id: number) => Task | undefined
  openView: (id: ViewId) => void
  openPalette: (initialSubPage?: PaletteSubPage) => void
  setShowCompleted: (updater: (prev: boolean) => boolean) => void
  undoLast: () => Promise<boolean>
  onToggleTask: (id: number, seen?: Task) => Promise<void>
  onUpdateTask: (id: number, input: TaskInput) => Promise<void>
  onDeleteTask: (id: number, revision?: number) => Promise<void>
  reorderFocusedTask: (task: Task, delta: -1 | 1) => Promise<void>
  handleBulkAction: (
    action: BulkTaskAction,
    options?: { date?: string; section_id?: number | null; priority?: TaskPriority },
    explicitIds?: number[],
    pane?: ActivePane,
  ) => Promise<void>
  toggleSelectTask: (id: number, pane?: ActivePane) => void
  selectAllVisible: (pane: ActivePane) => void
  clearSelection: (pane?: ActivePane) => void
  cycleLayout: (delta: number) => void
  toggleSplit: () => void
  toggleOrientation: () => void
  focusActivePane: (pane: ActivePane, defer?: boolean) => void
  resizeSplit: (delta: number) => void
  updateConfig: (updater: (prev: TaskerConfig) => TaskerConfig) => void
}

export function useKeyboardController({
  view,
  params,
  today,
  config,
  bindings,
  overlay,
  setOverlay,
  listening,
  activePane,
  selectedIds,
  find,
  openView,
  openPalette,
  setShowCompleted,
  undoLast,
  onToggleTask,
  onUpdateTask,
  onDeleteTask,
  reorderFocusedTask,
  handleBulkAction,
  toggleSelectTask,
  selectAllVisible,
  clearSelection,
  cycleLayout,
  toggleSplit,
  toggleOrientation,
  focusActivePane,
  resizeSplit,
  updateConfig,
}: UseKeyboardControllerOptions) {
  const [pendingSeq, setPendingSeq] = useState<string[]>([])
  const [whichKeyCandidates, setWhichKeyCandidates] = useState<
    Array<{ nextKey: string; actionId: ActionId; title: string }>
  >([])
  const [isInsertFocus, setIsInsertFocus] = useState(false)
  const seqTimerRef = useRef<number | null>(null)
  const hovered = useRef<number | null>(null)

  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => setIsInsertFocus(isTyping(e.target))
    window.addEventListener('focusin', onFocusIn)
    return () => window.removeEventListener('focusin', onFocusIn)
  }, [])

  useEffect(() => {
    const hover = (event: Event) => {
      hovered.current = (event as CustomEvent<number | null>).detail
    }
    window.addEventListener('tasker:hover-task', hover)
    return () => window.removeEventListener('tasker:hover-task', hover)
  }, [])

  const clearPendingSequence = useCallback(() => {
    if (seqTimerRef.current) {
      window.clearTimeout(seqTimerRef.current)
      seqTimerRef.current = null
    }
    setPendingSeq([])
    setWhichKeyCandidates([])
  }, [])

  const getActiveTargetTaskId = useCallback(
    () => getFocusedTaskId(hovered.current, activePane),
    [activePane],
  )

  const getActiveTargetTask = useCallback((): Task | null => {
    const id = getActiveTargetTaskId()
    return id ? (find(id) ?? null) : null
  }, [getActiveTargetTaskId, find])

  const executeAction = useCallback(
    async (actionId: ActionId, explicitTarget?: Task | null) => {
      const fromPalette = explicitTarget !== undefined
      const actual = fromPalette ? explicitTarget : getActiveTargetTask()
      const hasSelection = selectedIds.size > 0

      switch (actionId) {
        case 'palette.open':
          openPalette()
          return
        case 'inbox.triage':
          setOverlay('triage')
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
        case 'task.focusSession':
          if (actual) startTaskFocus(actual)
          return
        case 'focus.toggle':
          runFocus('toggle')
          return
        case 'focus.break':
          runFocus('break')
          return
        case 'focus.stop':
          runFocus('stop')
          return
        case 'task.complete':
          if (hasSelection) await handleBulkAction('complete').catch(() => {})
          else if (actual) await onToggleTask(actual.id).catch(() => {})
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
          else if (actual) await onUpdateTask(actual.id, { date: today }).catch(() => {})
          return
        case 'task.moveTomorrow':
          if (hasSelection) await handleBulkAction('reschedule', { date: addDays(today, 1) }).catch(() => {})
          else if (actual) await onUpdateTask(actual.id, { date: addDays(today, 1) }).catch(() => {})
          return
        case 'task.moveSection':
          if (hasSelection || actual) openPalette({ kind: 'move-section' })
          return
        case 'task.clearDate':
          if (hasSelection) await handleBulkAction('clear_date').catch(() => {})
          else if (actual) await onUpdateTask(actual.id, clearTaskSchedulePatch(actual)).catch(() => {})
          return
        case 'task.priorityCycle':
          if (hasSelection) {
            const firstSelected = find([...selectedIds][0])
            const basePriority = firstSelected?.priority ?? actual?.priority ?? 'normal'
            const next = priorityCycle[(priorityCycle.indexOf(basePriority) + 1) % priorityCycle.length]
            await handleBulkAction('set_priority', { priority: next }, undefined, activePane).catch(() => {})
          } else if (actual) {
            const next = priorityCycle[(priorityCycle.indexOf(actual.priority) + 1) % priorityCycle.length]
            await onUpdateTask(actual.id, { priority: next }).catch(() => {})
          }
          return
        case 'task.recurrence':
          if (actual) setOverlay(actual.id)
          return
        case 'task.duplicate':
          if (hasSelection) await handleBulkAction('duplicate', {}, undefined, activePane).catch(() => {})
          else if (actual) await handleBulkAction('duplicate', {}, [actual.id], activePane).catch(() => {})
          return
        case 'task.delete':
          if (hasSelection) await handleBulkAction('delete', {}, undefined, activePane).catch(() => {})
          else if (actual) await onDeleteTask(actual.id).catch(() => {})
          return
        case 'task.moveUp':
          if (actual) await reorderFocusedTask(actual, -1).catch(() => {})
          return
        case 'task.moveDown':
          if (actual) await reorderFocusedTask(actual, 1).catch(() => {})
          return
        case 'selection.toggle':
          if (actual) toggleSelectTask(actual.id, activePane)
          return
        case 'selection.all':
          selectAllVisible(activePane)
          return
        case 'selection.clear':
          clearSelection(activePane)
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
        case 'smart.next': {
          const views = config.smartWorkspaces
          const index = view === 'smart' ? views.findIndex(ws => ws.id === params.get('id')) : -1
          const next = views[(index + 1) % views.length]
          navigate(viewUrl('smart', { id: next?.id ?? null }))
          return
        }
        case 'layout.manage':
          setOverlay('layouts')
          return
        case 'layout.next':
        case 'layout.previous':
          cycleLayout(actionId === 'layout.next' ? 1 : -1)
          return
        case 'pane.toggleSplit':
          toggleSplit()
          return
        case 'pane.toggleOrientation':
          toggleOrientation()
          return
        case 'pane.focusPrev':
          focusActivePane('primary', fromPalette)
          return
        case 'pane.focusNext':
          if (config.workspace.splitEnabled) focusActivePane('secondary', fromPalette)
          return
        case 'pane.resizeGrow':
          resizeSplit(0.05)
          return
        case 'pane.resizeShrink':
          resizeSplit(-0.05)
          return
        case 'sidebar.toggle':
          updateConfig((prev) => ({
            ...prev,
            sidebar: {
              ...prev.sidebar,
              collapsed: !prev.sidebar.collapsed,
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
    },
    [
      getActiveTargetTask,
      selectedIds,
      find,
      openPalette,
      setOverlay,
      undoLast,
      setShowCompleted,
      activePane,
      handleBulkAction,
      onToggleTask,
      view,
      params,
      today,
      onUpdateTask,
      onDeleteTask,
      reorderFocusedTask,
      toggleSelectTask,
      selectAllVisible,
      clearSelection,
      cycleLayout,
      openView,
      toggleSplit,
      toggleOrientation,
      focusActivePane,
      config.smartWorkspaces,
      config.workspace.splitEnabled,
      resizeSplit,
      updateConfig,
    ],
  )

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

        // Avoid blocking default keys if a task-scoped shortcut has no target in the active pane
        if (taskScopedActions.has(actionId) && !getActiveTargetTask() && selectedIds.size === 0) return

        event.preventDefault()
        void executeAction(actionId)
      }
    }

    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  })

  return {
    pendingSeq,
    whichKeyCandidates,
    isInsertFocus,
    getActiveTargetTaskId,
    executeAction,
  }
}
