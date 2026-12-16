import type { CompletedHistoryState } from '../app/useTaskMutations'
import { EmptyState } from '../components/EmptyState'
import { SectionPicker } from '../components/SectionPicker'
import { TaskCard } from '../components/TaskCard'
import type { Section } from '../features/sections/types'
import type { Task, TaskInput } from '../features/tasks/types'
import { getHistoricalCompletedTasks, groupPlannerTasks } from '../features/tasks/utils'
import { plural } from '../lib/format'

const fallbackHistoryState: CompletedHistoryState = {
  offset: 0,
  hasMore: false,
  loaded: false,
  loading: false,
  error: null,
}

type StackedPlannerViewProps = {
  sectionId: number | null
  showDone: boolean
  onFilter: (section: number | null, done: boolean) => void
  sections: Section[]
  tasks: Task[]
  selectedIds?: Set<number>
  onToggleSelect?: (id: number) => void
  onDeleteTask: (id: number) => Promise<void>
  onToggleTask: (id: number) => Promise<void>
  onUpdateTask: (id: number, input: TaskInput) => Promise<void>
  getCompletedHistoryState?: (sectionId: number | null) => CompletedHistoryState
  onLoadMoreCompleted?: (sectionId: number | null) => Promise<void>
}

export function StackedPlannerView({
  sectionId,
  showDone,
  onFilter,
  sections,
  tasks,
  selectedIds,
  onToggleSelect,
  onDeleteTask,
  onToggleTask,
  onUpdateTask,
  getCompletedHistoryState,
  onLoadMoreCompleted,
}: StackedPlannerViewProps) {

  const sectionFiltered = tasks.filter((task) => {
    if (sectionId !== null && (task.section_id ?? -1) !== sectionId) return false
    return true
  })

  const activeWindowTasks = sectionFiltered.filter((task) => {
    if (!showDone && task.status === 'done') return false
    return Boolean(task.date)
  })
  const groups = groupPlannerTasks(activeWindowTasks)
  const completedHistory = showDone ? getHistoricalCompletedTasks(sectionFiltered) : []
  const historyState = getCompletedHistoryState ? getCompletedHistoryState(sectionId) : fallbackHistoryState

  function handleSectionChange(nextSectionId: number | null) {
    onFilter(nextSectionId, showDone)
    if (showDone && onLoadMoreCompleted && getCompletedHistoryState) {
      const nextState = getCompletedHistoryState(nextSectionId)
      if (!nextState.loaded && nextState.hasMore && !nextState.loading) {
        void onLoadMoreCompleted(nextSectionId)
      }
    }
  }

  return (
    <section className="view">
      <div className="view-header">
        <div>
          <p className="view-eyebrow">Planner</p>
          <h2 className="view-title">Stacked Planner</h2>
          <p className="view-description">Grouped by day, ordered by time and priority.</p>
        </div>
        <div className="inline-actions">
          <SectionPicker filter sections={sections} value={sectionId} onChange={handleSectionChange} />
          <button
            className="button"
            onClick={() => {
              const next = !showDone
              onFilter(sectionId, next)
              if (next && !historyState.loaded && historyState.hasMore && !historyState.loading && onLoadMoreCompleted) {
                void onLoadMoreCompleted(sectionId)
              }
            }}
            type="button"
          >
            {showDone ? 'Hide done' : 'Show done'}
          </button>
          {showDone && historyState.hasMore && onLoadMoreCompleted && (
            <button
              className="button"
              disabled={historyState.loading}
              onClick={() => void onLoadMoreCompleted(sectionId)}
              type="button"
            >
              {historyState.loading ? 'Loading…' : 'Load older completed'}
            </button>
          )}
        </div>
      </div>

      {groups.map((group) => (
        <div className="card card--pad day-group" key={group.title}>
          <div className="day-group__title">
            <span>{group.title}</span>
            <span>{plural(group.items.length, 'task')}</span>
          </div>
          {group.days ? (
            <div className="planner-subdays">
              {group.days.map((day) => (
                <section className="planner-subday" key={day.key}>
                  <div className="planner-subday__title">
                    <span>{day.title}</span>
                    <span>{plural(day.items.length, 'task')}</span>
                  </div>
                  {day.items.length === 0 ? (
                    <EmptyState title="Nothing scheduled" detail="This day is open." />
                  ) : (
                    <div className="task-list">
                      {day.items.map((task) => (
                        <TaskCard
                          key={task.id}
                          sections={sections}
                          task={task}
                          selected={selectedIds?.has(task.id)}
                          onToggleSelect={onToggleSelect}
                          onDelete={onDeleteTask}
                          onToggle={onToggleTask}
                          onUpdate={onUpdateTask}
                        />
                      ))}
                    </div>
                  )}
                </section>
              ))}
            </div>
          ) : group.items.length === 0 ? (
            <EmptyState title="Nothing scheduled" detail="This day is open." />
          ) : (
            <div className="task-list">
              {group.items.map((task) => (
                <TaskCard
                  key={task.id}
                  sections={sections}
                  task={task}
                  selected={selectedIds?.has(task.id)}
                  onToggleSelect={onToggleSelect}
                  onDelete={onDeleteTask}
                  onToggle={onToggleTask}
                  onUpdate={onUpdateTask}
                />
              ))}
            </div>
          )}
        </div>
      ))}

      {showDone && (
        <div className="card card--pad day-group" key="completed-history">
          <div className="day-group__title">
            <span>Completed history</span>
            <span>{plural(completedHistory.length, 'task')}</span>
          </div>
          {historyState.error && (
            <p role="alert" className="form-error">
              {historyState.error}{' '}
              {onLoadMoreCompleted && (
                <button
                  className="button"
                  type="button"
                  onClick={() => void onLoadMoreCompleted(sectionId)}
                >
                  Retry
                </button>
              )}
            </p>
          )}
          {completedHistory.length === 0 ? (
            historyState.loading ? (
              <p role="status">Loading older completed tasks…</p>
            ) : (
              <EmptyState
                title="No older completed tasks"
                detail="Completed tasks from earlier days or without a scheduled date appear here."
              />
            )
          ) : (
            <div className="task-list">
              {completedHistory.map((task) => (
                <TaskCard
                  key={task.id}
                  sections={sections}
                  task={task}
                  selected={selectedIds?.has(task.id)}
                  onToggleSelect={onToggleSelect}
                  onDelete={onDeleteTask}
                  onToggle={onToggleTask}
                  onUpdate={onUpdateTask}
                />
              ))}
              {historyState.loading && <p role="status">Loading older completed tasks…</p>}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
