import { OfflineTasks } from '../components/OfflineTasks'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isActionable } from '../../shared/planner'
import { useCalendar } from '../features/calendar/useCalendar'
import { AppShell } from '../components/AppShell'
import { BulkActionBar } from '../components/BulkActionBar'
import { CommandPalette, type PaletteSubPage } from '../components/CommandPalette'
import { QuickAddModal } from '../components/QuickAddModal'
import { QuickstartStrip } from '../components/QuickstartStrip'
import { RecurrenceModal } from '../components/RecurrenceModal'
import { SearchModal } from '../components/SearchModal'
import { ShortcutsOverlay } from '../components/ShortcutsOverlay'
import { SplitWorkspace } from '../components/SplitWorkspace'
import { StatusBar } from '../components/StatusBar'
import { TaskDetail } from '../components/TaskDetail'
import { WhichKeyPopup } from '../components/WhichKeyPopup'
import type { ActionId } from '../features/actions/registry'
import type { Mutation } from '../features/tasks/api'
import { monthKey, todayKey } from '../lib/dates'
import { CalendarView } from '../views/CalendarView'
import { DashboardView } from '../views/DashboardView'
import { TriageDialog } from '../components/TriageDialog'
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
import { navigationItems, type ViewId } from './navigation'
import { LayoutsDialog } from '../components/LayoutsDialog'
import { layoutParams } from '../features/config/store'
import type { WorkspaceLayout } from '../features/config/types'
import { beforeNavigation, commitRoute, navigate, useRoute, viewUrl } from './routes'
import { useBulkSelection } from './useBulkSelection'
import { useKeyboardController } from './useKeyboardController'
import { useTaskerConfig } from './useTaskerConfig'
import { clearTaskSchedulePatch, useTaskMutations } from './useTaskMutations'
import { useUndoStack } from './useUndoStack'
import { useWorkspacePanes, type ActivePane } from './useWorkspacePanes'

type Overlay = 'layouts' | 'triage' | 'add' | 'search' | 'palette' | 'shortcuts' | number | null

function dateParam(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? value : null
}

export default function App() {
  const openView = useCallback((id: ViewId) => navigate(viewUrl(id)), [])

  const [error, setError] = useState<string | null>(null)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [paletteTargetId, setPaletteTargetId] = useState<number | null>(null)
  const [paletteInitialSubPage, setPaletteInitialSubPage] = useState<PaletteSubPage>(null)
  const [listening, setListening] = useState<ActionId | null>(null)
  const [quickstartDismissed, setQuickstartDismissed] = useState(() => {
    try {
      return localStorage.getItem('tasker.quickstart.dismissed.v1') === '1'
    } catch {
      return false
    }
  })
  const [, tick] = useState(0)

  const today = todayKey()
  const calendar = useCalendar()
  const closed = useCallback(() => {
    setOverlay(null)
    setPaletteInitialSubPage(null)
  }, [])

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

  const resetPaneRef = useRef<() => void>(() => {})
  const {
    config,
    bindings,
    updateConfig,
    replaceConfig,
    updateBinding,
    resetSingleBinding,
    resetAllBindings,
    importBindings,
    switchProfile,
    saveSmartWorkspace,
    deleteSmartWorkspace,
  } = useTaskerConfig(() => resetPaneRef.current())

  const activeLayout = config.layouts.find(l => l.id === config.activeLayoutId)
  const { view, params } = useRoute(activeLayout ? viewUrl(activeLayout.view, activeLayout.params) : '')
  const [showCompleted, setShowCompleted] = useState(activeLayout?.showCompleted ?? true)
  const panes = useWorkspacePanes({ config, updateConfig })
  useEffect(() => {
    resetPaneRef.current = () => panes.setActivePane('primary')
  }, [panes])

  const needVault = view === 'obsidian' || (config.workspace.splitEnabled && config.workspace.secondaryView === 'obsidian')
  const needStats = view === 'dashboard' || (config.workspace.splitEnabled && config.workspace.secondaryView === 'dashboard')

  const rememberRef = useRef<(result: Mutation, label: string) => void>(() => {})
  const removeSelectionRef = useRef<(id: number) => void>(() => {})

  const smartStatuses = (id: string | null | undefined) =>
    (config.smartWorkspaces.find(w => w.id === id) ?? config.smartWorkspaces[0])?.filters.statuses ?? []
  const requestedStatuses = [
    ...(view === 'smart' ? smartStatuses(params.get('id')) : []),
    ...(config.workspace.splitEnabled && config.workspace.secondaryView === 'smart'
      ? smartStatuses(config.workspace.secondaryParams.id) : []),
  ]
  const mutations = useTaskMutations({
    includeHistory: requestedStatuses.includes('done'),
    includeCancelled: requestedStatuses.includes('cancelled'),
    view,
    params,
    today,
    needVault,
    needStats,
    activePane: panes.activePane,
    setError,
    onRemovedTaskId: (id) => removeSelectionRef.current(id),
    remember: (result, label) => rememberRef.current(result, label),
  })

  const undoStack = useUndoStack({
    run: mutations.run,
    refreshAll: mutations.refreshAll,
  })
  useEffect(() => {
    rememberRef.current = undoStack.remember
  }, [undoStack.remember])

  const bulk = useBulkSelection({
    activePane: panes.activePane,
    find: mutations.find,
    run: mutations.run,
    rememberTokens: undoStack.rememberTokens,
    mergeTasksIntoCache: mutations.mergeTasksIntoCache,
    syncTasksByIds: mutations.syncTasksByIds,
    removeTasksFromCache: mutations.removeTasksFromCache,
    refreshSections: mutations.sectionData.refresh,
    refreshStats: needStats ? mutations.statsData.refresh : undefined,
    refreshPlanner: mutations.refreshPlanner,
    setError,
  })
  useEffect(() => {
    removeSelectionRef.current = bulk.removeFromSelection
  }, [bulk.removeFromSelection])

  const primaryRouteKey = `${view}:${params.get('id') ?? ''}`
  const prevPrimaryRouteRef = useRef(primaryRouteKey)
  const clearPaneSelection = bulk.clearSelection
  useEffect(() => {
    if (prevPrimaryRouteRef.current !== primaryRouteKey) {
      prevPrimaryRouteRef.current = primaryRouteKey
      clearPaneSelection('primary')
    }
  }, [primaryRouteKey, clearPaneSelection])

  const secondaryRouteKey = `${config.workspace.splitEnabled ? '1' : '0'}:${config.workspace.secondaryView}:${JSON.stringify(config.workspace.secondaryParams)}`
  const prevSecondaryRouteRef = useRef(secondaryRouteKey)
  useEffect(() => {
    if (prevSecondaryRouteRef.current !== secondaryRouteKey) {
      prevSecondaryRouteRef.current = secondaryRouteKey
      clearPaneSelection('secondary')
    }
  }, [secondaryRouteKey, clearPaneSelection])

  const getTargetIdRef = useRef<() => number | null>(() => null)
  const openPalette = useCallback((initialSubPage: PaletteSubPage = null) => {
    setPaletteTargetId(getTargetIdRef.current())
    setPaletteInitialSubPage(initialSubPage)
    setOverlay('palette')
  }, [])

  function switchLayout(layout: WorkspaceLayout) {
    closed()
    beforeNavigation(() => {
      clearPaneSelection('primary')
      clearPaneSelection('secondary')
      updateConfig(prev => ({
        ...prev, activeLayoutId: layout.id, sidebar: layout.sidebar, workspace: layout.workspace,
      }))
      setShowCompleted(layout.showCompleted)
      commitRoute(viewUrl(layout.view, layout.params))
      panes.focusActivePane(layout.activePane, true)
    })
  }

  const keyboard = useKeyboardController({
    cycleLayout: delta => {
      const { layouts } = config
      if (!layouts.length) { setOverlay('layouts'); return }
      const index = activeLayout ? layouts.indexOf(activeLayout) : delta > 0 ? -1 : 0
      switchLayout(layouts[(index + delta + layouts.length) % layouts.length])
    },
    view,
    params,
    today,
    config,
    bindings,
    overlay,
    setOverlay,
    listening,
    activePane: panes.activePane,
    selectedIds: bulk.selectedIds,
    find: mutations.find,
    openView,
    openPalette,
    setShowCompleted,
    undoLast: undoStack.undoLast,
    onToggleTask: mutations.actions.onToggleTask,
    onUpdateTask: mutations.actions.onUpdateTask,
    onDeleteTask: mutations.actions.onDeleteTask,
    reorderFocusedTask: mutations.reorderFocusedTask,
    handleBulkAction: bulk.handleBulkAction,
    toggleSelectTask: bulk.toggleSelectTask,
    selectAllVisible: bulk.selectAllVisible,
    clearSelection: bulk.clearSelection,
    toggleSplit: panes.toggleSplit,
    toggleOrientation: panes.toggleOrientation,
    focusActivePane: panes.focusActivePane,
    resizeSplit: panes.resizeSplit,
    updateConfig,
  })
  useEffect(() => {
    getTargetIdRef.current = keyboard.getActiveTargetTaskId
  }, [keyboard.getActiveTargetTaskId])

  const { tasks, notes, sections, taskData, sectionData, noteData, statsData, actions, sectionActions, notebook } =
    mutations

  const eligible = tasks.filter((task) => isActionable(task, today) || task.status === 'done')
  const visible = showCompleted ? eligible : eligible.filter((task) => task.status !== 'done')

  const detail = Number(params.get('task'))
  const activeSectionId = view === 'section' ? Number(params.get('id')) || null : null
  const activeSmartId = view === 'smart' ? params.get('id') : null

  function renderView(targetView: ViewId, viewParams: URLSearchParams, pane: ActivePane) {
    function changeParams(next: Record<string, string | null>, replace = false) {
      if (pane === 'primary') navigate(viewUrl(targetView, next), replace)
      else updateConfig(prev => ({
        ...prev, workspace: { ...prev.workspace, secondaryParams: layoutParams(next) },
      }))
    }
    const common = {
      ...actions,
      sections,
      tasks: visible,
      selectedIds: bulk.getSelectedIds(pane),
      onToggleSelect: (id: number) => bulk.toggleSelectTask(id, pane),
    }
    if (targetView === 'focus') return <PomodoroView tasks={tasks} />
    if (targetView === 'shortcuts') {
      return (
        <ShortcutsView
          profile={config.keybindingProfile}
          interactionMode={config.interactionMode}
          overrides={config.keybindings}
          listeningAction={listening}
          onListen={setListening}
          onProfileChange={switchProfile}
          onInteractionModeChange={(interactionMode) => updateConfig((prev) => ({ ...prev, interactionMode }))}
          onBindingChange={updateBinding}
          onResetSingle={resetSingleBinding}
          onResetAll={() => {
            resetAllBindings()
            setListening(null)
          }}
          onImportBindings={importBindings}
        />
      )
    }
    if (targetView === 'settings') {
      return (
        <SettingsView
          config={config}
          onUpdateConfig={updateConfig}
          onReplaceConfig={replaceConfig}
          onDataChanged={mutations.refreshAll}
        />
      )
    }
    if (targetView === 'obsidian') {
      return noteData.value && sectionData.value ? (
        <ObsidianImportView
          sections={sections}
          tasks={notes}
          plannerTasks={tasks}
          onReviewed={async tokens => {
            undoStack.rememberTokens(tokens, 'Markdown import')
            await mutations.refreshAll()
          }}
          noteId={Number(viewParams.get('note')) || null}
          vaultId={viewParams.has('vault') ? Number(viewParams.get('vault')) : null}
          onCreateObsidianNote={notebook.createNote}
          onCreateObsidianVault={notebook.createVault}
          onDeleteTask={actions.onDeleteTask}
          onUpdateTask={actions.onUpdateTask}
          onCreateTask={mutations.createPlannerTask}
          onImportObsidianNotes={notebook.importNotes}
          onImportObsidianNotesIntoSection={notebook.importNotesIntoSection}
          onRenameObsidianVault={notebook.renameVault}
        />
      ) : (
        !noteData.error && !sectionData.error && <p role="status" className="loading-state">Loading vault…</p>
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
    if (!taskData.value) return taskData.error ? null : <p role="status" className="loading-state">Loading tasks…</p>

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
            tasks={tasks}
            onSelectWorkspace={(id) => changeParams({ id })}
            onSaveWorkspace={saveSmartWorkspace}
            onDeleteWorkspace={(id) => {
              deleteSmartWorkspace(id)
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
        return <PlanMyDayView {...common} commitments={tasks} calendar={calendar} onRefresh={mutations.refreshPlanner} />
      case 'planner':
        return (
          <StackedPlannerView
            {...common}
            sectionId={Number(viewParams.get('section')) || null}
            showDone={viewParams.get('done') === '1'}
            onFilter={(section, done) => changeParams({ section: section ? String(section) : null, done: done ? '1' : null }, true)}
            getCompletedHistoryState={mutations.getCompletedHistoryState}
            onLoadMoreCompleted={mutations.loadMoreCompleted}
          />
        )
      case 'calendar':
        return (
          <CalendarView
            calendar={calendar}
            params={viewParams}
            onFilter={next => changeParams(next, true)}
            {...common}
            tasks={tasks}
            selectedDate={dateParam(viewParams.get('date'))}
            month={
              dateParam(viewParams.get('date'))?.slice(0, 7) ??
              (viewParams.get('month') && /^\d{4}-(0[1-9]|1[0-2])$/.test(viewParams.get('month')!)
                ? viewParams.get('month')!
                : monthKey())
            }
            onSelect={(date, m) => changeParams({ ...Object.fromEntries(viewParams), date, month: m })}
          />
        )
      case 'upcoming':
        return <UpcomingView {...common} />
      case 'overdue':
        return <OverdueView {...common} />
      case 'inbox':
        return <InboxView {...common} shortcut={bindings['inbox.triage']} onTriage={() => setOverlay('triage')} />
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

  const recurrence = typeof overlay === 'number' ? mutations.find(overlay) : null
  const sources = [
    { name: 'Tasks', ...taskData, refresh: mutations.refreshTaskCache },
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
  const vimMode = keyboard.isInsertFocus ? 'INSERT' : bulk.selectedIds.size > 0 ? 'VISUAL' : 'NORMAL'
  const activeTargetTask = paletteTargetId ? (mutations.find(paletteTargetId) ?? null) : null
  const showQuickstart =
    !quickstartDismissed &&
    Boolean(taskData.value) &&
    !taskData.error &&
    tasks.length === 0 &&
    (view === 'dashboard' || view === 'today' || view === 'inbox')
  const dismissQuickstart = () => {
    setQuickstartDismissed(true)
    try {
      localStorage.setItem('tasker.quickstart.dismissed.v1', '1')
    } catch {
      /* Dismissal lasts for this session only. */
    }
  }

  return (
    <AppShell
      activeView={view}
      activeSectionId={activeSectionId}
      activeSmartId={activeSmartId}
      sections={sections}
      config={config}
      sidebarShortcut={bindings['sidebar.toggle']}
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
          pendingSequence={keyboard.pendingSeq}
          selectedCount={bulk.selectedIds.size}
          todayDone={todayDone}
          todayTotal={todayAll.length}
          splitEnabled={config.workspace.splitEnabled}
          activePane={panes.activePane}
          paletteShortcut={bindings['palette.open']}
          helpShortcut={bindings['shortcuts.help']}
          onOpenPalette={() => openPalette()}
          onOpenHelp={() => setOverlay('shortcuts')}
          onToggleSplit={() => void keyboard.executeAction('pane.toggleSplit')}
          onClearSelection={() => bulk.clearSelection(panes.activePane)}
        />
      }
    >
      <div className="hotkey-status">
        <OfflineTasks tasks={tasks} settings={view === 'settings'} refresh={mutations.refreshAll} />
        <button
          className="button"
          type="button"
          aria-haspopup="dialog"
          aria-expanded={overlay === 'layouts'}
          onClick={() => setOverlay('layouts')}
          title="Workspace layouts"
        >
          <span className="layout-label">{activeLayout?.name ?? 'Layouts'}</span>
          {bindings['layout.manage'] && <kbd aria-hidden="true">{bindings['layout.manage']}</kbd>}
        </button>
        <button className="button" type="button" onClick={() => openPalette()}>
          Command Palette {bindings['palette.open'] && <kbd aria-hidden="true">{bindings['palette.open']}</kbd>}
        </button>
        <button
          className={`button ${config.workspace.splitEnabled ? 'button--primary' : ''}`}
          type="button"
          onClick={() => void keyboard.executeAction('pane.toggleSplit')}
          title={bindings['pane.toggleSplit'] ? `Toggle split-pane tiling workspace (${bindings['pane.toggleSplit']})` : 'Toggle split-pane tiling workspace'}
        >
          {config.workspace.splitEnabled ? 'Single pane' : 'Split pane'}
          {bindings['pane.toggleSplit'] && <kbd aria-hidden="true">{bindings['pane.toggleSplit']}</kbd>}
        </button>
        <button
          className="button"
          type="button"
          onClick={() => setOverlay('search')}
          title={bindings['search.open'] ? `Search tasks and notes (${bindings['search.open']})` : 'Search tasks and notes'}
        >
          Search
          {bindings['search.open'] && <kbd aria-hidden="true">{bindings['search.open']}</kbd>}
        </button>
        <button
          className="button button--primary"
          type="button"
          onClick={() => setOverlay('add')}
          title={bindings['task.quickAdd'] ? `Quick add task (${bindings['task.quickAdd']})` : 'Quick add task'}
        >
          Quick add
          {bindings['task.quickAdd'] && <kbd aria-hidden="true">{bindings['task.quickAdd']}</kbd>}
        </button>
        <button
          className="button button--ghost"
          type="button"
          onClick={undoStack.undoLast}
          disabled={!undoStack.undo.length || undoStack.undoing}
        >
          {undoStack.undoing
            ? 'Undoing…'
            : undoStack.undo.length
              ? 'Undo ' + undoStack.undo.at(-1)!.label
              : 'Undo'}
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

      {showQuickstart && (
        <QuickstartStrip
          quickAddKey={bindings['task.quickAdd']}
          paletteKey={bindings['palette.open']}
          splitKey={bindings['pane.toggleSplit']}
          helpKey={bindings['shortcuts.help']}
          onQuickAdd={() => setOverlay('add')}
          onDismiss={dismissQuickstart}
        />
      )}

      <SplitWorkspace
        splitEnabled={config.workspace.splitEnabled}
        orientation={config.workspace.splitOrientation}
        ratio={config.workspace.splitRatio}
        activePane={panes.activePane}
        primaryLabel={primaryLabel}
        secondaryView={config.workspace.secondaryView}
        primaryContent={renderView(view, params, 'primary')}
        secondaryContent={
          config.workspace.splitEnabled ? renderView(config.workspace.secondaryView, secondaryParams, 'secondary') : null
        }
        onActivatePane={panes.setActivePane}
        onChangeSecondaryView={(secondaryView) => panes.changeSecondaryView(secondaryView)}
        onFlipOrientation={() => void keyboard.executeAction('pane.toggleOrientation')}
        onResize={panes.resizeSplit}
        onSetRatio={panes.setSplitRatio}
        onCloseSplit={panes.closeSplit}
      />

      <BulkActionBar
        selectedTasks={tasks.filter((t) => bulk.selectedIds.has(t.id))}
        sections={sections}
        busy={bulk.bulkBusy}
        onAction={(action, options) => bulk.handleBulkAction(action, options, undefined, panes.activePane)}
        onClear={() => bulk.clearSelection(panes.activePane)}
      />

      <WhichKeyPopup pending={keyboard.pendingSeq} candidates={keyboard.whichKeyCandidates} />

      {detail > 0 && (
        <TaskDetail
          key={detail}
          id={detail}
          revision={mutations.find(detail)?.revision}
          onTagChange={async result => {
            undoStack.remember(result, 'tag change')
            await mutations.refreshPlanner()
          }}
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
      {overlay === 'layouts' && (
        <LayoutsDialog config={config} sections={sections} onClose={closed} onSwitch={switchLayout}
          snapshot={{
            view, params: layoutParams(Object.fromEntries(params)), workspace: config.workspace,
            activePane: panes.activePane, sidebar: config.sidebar, showCompleted,
          }}
          onSave={(layouts, activeLayoutId) => updateConfig(prev => ({ ...prev, layouts, activeLayoutId }))}
          onSidebar={sidebar => updateConfig(prev => ({ ...prev, sidebar }))}
        />
      )}
      {overlay === 'triage' && (
        <TriageDialog tasks={visible} today={today} sections={sections} bindings={bindings}
          onClose={closed} onRefresh={mutations.refreshPlanner}
          onRemember={undoStack.rememberTokens} onUndo={undoStack.undoLast} />
      )}
      {overlay === 'add' && (
        <QuickAddModal sections={sections} onClose={closed} onCreateTask={actions.onCreateTask} />
      )}
      {overlay === 'search' && (
        <SearchModal tasks={[...tasks, ...notes.filter((n) => n.kind === 'note')]} onClose={closed} />
      )}
      {overlay === 'palette' && (
        <CommandPalette
          layouts={config.layouts}
          onLayout={switchLayout}
          bindings={bindings}
          sections={sections}
          smartWorkspaces={config.smartWorkspaces}
          tasks={tasks}
          focusedTask={activeTargetTask}
          selectedCount={bulk.selectedIds.size}
          currentProfile={config.keybindingProfile}
          initialSubPage={paletteInitialSubPage}
          onClose={closed}
          onExecuteAction={(actionId) => keyboard.executeAction(actionId, activeTargetTask)}
          onQuickCreate={actions.onCreateTask}
          onMoveTargetToSection={async (sectionId) => {
            if (bulk.selectedIds.size > 0) await bulk.handleBulkAction('move_section', { section_id: sectionId })
            else if (activeTargetTask) await actions.onUpdateTask(activeTargetTask.id, { section_id: sectionId })
          }}
          onSetTargetPriority={async (priority) => {
            if (bulk.selectedIds.size > 0) await bulk.handleBulkAction('set_priority', { priority })
            else if (activeTargetTask) await actions.onUpdateTask(activeTargetTask.id, { priority })
          }}
          onRescheduleTarget={async (date) => {
            if (bulk.selectedIds.size > 0) {
              if (date) await bulk.handleBulkAction('reschedule', { date })
              else await bulk.handleBulkAction('clear_date')
            } else if (activeTargetTask) {
              await actions.onUpdateTask(
                activeTargetTask.id,
                date ? { date } : clearTaskSchedulePatch(activeTargetTask),
              )
            }
          }}
          onSetSecondaryView={(secondaryView) => panes.changeSecondaryView(secondaryView, true)}
          onSwitchProfile={switchProfile}
        />
      )}
      {overlay === 'shortcuts' && (
        <ShortcutsOverlay
          bindings={bindings}
          profile={config.keybindingProfile}
          onSwitchProfile={switchProfile}
          onOpenShortcutsView={() => openView('shortcuts')}
          onClose={closed}
        />
      )}
      {recurrence && <RecurrenceModal task={recurrence} onClose={closed} onUpdateTask={actions.onUpdateTask} />}
    </AppShell>
  )
}
