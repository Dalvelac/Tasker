import type { ReactNode } from 'react'
import { nextTimedTask, getTaskDurationMinutes, sortTasks } from '../features/tasks/utils'
import { EmptyState } from '../components/EmptyState'
import { ProductivityHeatmap } from '../components/ProductivityHeatmap'
import { TaskCard } from '../components/TaskCard'
import { TaskForm } from '../components/TaskForm'
import type { DashboardWidgetId } from '../features/config/types'
import type { Section } from '../features/sections/types'
import type { StatsOverview } from '../features/stats/types'
import type { Task, TaskInput } from '../features/tasks/types'
import { isBeforeToday, todayKey } from '../lib/dates'

type DashboardViewProps = {
  sections: Section[]
  tasks: Task[]
  widgets?: DashboardWidgetId[]
  selectedIds?: Set<number>
  onToggleSelect?: (id: number) => void
  onCreateTask: (input: TaskInput) => Promise<void>
  onDeleteTask: (id: number) => Promise<void>
  onToggleTask: (id: number) => Promise<void>
  onUpdateTask: (id: number, input: TaskInput) => Promise<void>
  statsError: boolean
  stats: StatsOverview | null
}

function computeUrgency(task: Task, today: string): { score: number; reasons: string[] } {
  let score = 0
  const reasons: string[] = []
  if (isBeforeToday(task.date)) {
    score += 45
    reasons.push('overdue')
  } else if (task.date === today) {
    score += 25
    reasons.push('due today')
  }
  if (task.priority === 'urgent') {
    score += 40
    reasons.push('urgent')
  } else if (task.priority === 'high') {
    score += 22
    reasons.push('high priority')
  }
  if (task.start_time && task.date === today) {
    score += 15
    reasons.push(`at ${task.start_time}`)
  }
  const mins = getTaskDurationMinutes(task)
  if (mins && mins <= 30) {
    score += 8
    reasons.push(`quick ${mins}m`)
  }
  return { score, reasons }
}

export function DashboardView({
  sections,
  tasks,
  widgets = ['stats', 'heatmap', 'today', 'quickCapture', 'focusStats', 'pendingSections', 'nextTask'],
  selectedIds,
  onToggleSelect,
  onCreateTask,
  onDeleteTask,
  onToggleTask,
  onUpdateTask,
  stats,
  statsError,
}: DashboardViewProps) {
  const today = todayKey()
  const orderedWidgets = [...new Set(widgets)]
  const todayTasks = sortTasks(tasks.filter((task) => task.date === today))
  const looseCount = tasks.filter(
    (task) => (task.section_id === null || task.date === null) && task.status !== 'done',
  ).length
  const urgentCount = tasks.filter((task) => task.priority === 'urgent' && task.status !== 'done').length
  const nextTask = nextTimedTask(todayTasks)
  const pendingSections = stats?.sections.filter((section) => section.pending > 0).slice(0, 6) ?? []
  const whatNext = tasks
    .filter((t) => t.status !== 'done' && t.status !== 'cancelled')
    .map((task) => ({ task, ...computeUrgency(task, today) }))
    .sort((a, b) => b.score - a.score)[0]

  function renderWidget(id: DashboardWidgetId): ReactNode {
    switch (id) {
      case 'stats':
        return (
          <div className="stat-grid dashboard-widget--wide" data-widget="stats" key="stats">
            <div className="card stat">
              <div className="stat__value">{stats?.totals.completed_today ?? '—'}</div>
              <div className="stat__label">completed today</div>
            </div>
            <div className="card stat">
              <div className="stat__value">{stats?.totals.completed_week ?? '—'}</div>
              <div className="stat__label">completed in the last 7 days</div>
            </div>
            <div className="card stat">
              <div className="stat__value">{stats?.totals.current_streak ?? '—'}</div>
              <div className="stat__label">day streak</div>
            </div>
            <div className="card stat">
              <div className="stat__value">
                {stats?.totals.pending_total ?? tasks.filter((task) => task.status !== 'done').length}
              </div>
              <div className="stat__label">pending total</div>
            </div>
          </div>
        )
      case 'whatNext':
        return whatNext ? (
          <div className="card card--pad what-next dashboard-widget--wide" data-widget="whatNext" key="whatNext">
            <div className="day-group__title">
              <span>What next? (Urgency score: {whatNext.score})</span>
              <span>{whatNext.reasons.join(' · ') || 'next open task'}</span>
            </div>
            <TaskCard
              task={whatNext.task}
              sections={sections}
              selected={selectedIds?.has(whatNext.task.id)}
              onToggleSelect={onToggleSelect}
              onDelete={onDeleteTask}
              onToggle={onToggleTask}
              onUpdate={onUpdateTask}
            />
          </div>
        ) : null
      case 'heatmap':
        return (
          <div className="card card--pad dashboard-widget--wide" data-widget="heatmap" key="heatmap">
            <div className="day-group__title">
              <span>Productivity heatmap</span>
              <span>last 3 months</span>
            </div>
            {stats ? (
              <ProductivityHeatmap days={stats.heatmap} from={stats.range.from} to={stats.range.to} />
            ) : (
              <EmptyState
                title={statsError ? 'Statistics unavailable' : 'Loading statistics…'}
                detail={
                  statsError ? 'Retry statistics to see completion history.' : 'Completion history will appear here.'
                }
              />
            )}
          </div>
        )
      case 'today':
        return (
          <div className="card card--pad" data-widget="today" key="today">
            <h3 className="card-title">Today</h3>
            <div className="task-list">
              {todayTasks.length === 0 ? (
                <EmptyState
                  title="No tasks scheduled for today"
                  detail="Capture a task or schedule one from Unscheduled."
                  hint="Press c for quick add · g n for Unscheduled"
                />
              ) : (
                todayTasks.map((task) => (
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
                ))
              )}
            </div>
          </div>
        )
      case 'quickCapture':
        return (
          <div className="card card--pad" data-widget="quickCapture" key="quickCapture">
            <h3 className="card-title">Quick capture</h3>
            <TaskForm compact sections={sections} submitLabel="Add to inbox" onSubmit={onCreateTask} />
          </div>
        )
      case 'focusStats':
        return (
          <div className="card card--pad" data-widget="focusStats" key="focusStats">
            <h3 className="card-title">Focus stats</h3>
            <div className="task-list">
              <div className="mini-task">
                <span style={{ background: stats?.totals.top_section?.section_color ?? '#9CA3AF' }} />
                <strong>
                  {stats?.totals.top_section ? (stats.totals.top_section.section_name ?? 'Inbox') : '—'}
                </strong>
                <em>top section</em>
              </div>
              <div className="mini-task">
                <span style={{ background: '#F43F5E' }} />
                <strong>{urgentCount}</strong>
                <em>urgent</em>
              </div>
              <div className="mini-task">
                <span style={{ background: '#9CA3AF' }} />
                <strong>{looseCount}</strong>
                <em>loose tasks</em>
              </div>
            </div>
          </div>
        )
      case 'pendingSections':
        return (
          <div className="card card--pad" data-widget="pendingSections" key="pendingSections">
            <h3 className="card-title">Pending by section</h3>
            <div className="task-list">
              {!stats ? (
                <p>{statsError ? 'Statistics unavailable.' : 'Loading statistics…'}</p>
              ) : pendingSections.length === 0 ? (
                <EmptyState title="No section pressure" detail="No pending tasks grouped by section." />
              ) : (
                pendingSections.map((section) => (
                  <div className="mini-task" key={section.section_id ?? 'inbox'}>
                    <span style={{ background: section.section_color ?? '#9CA3AF' }} />
                    <strong>{section.section_name ?? 'Inbox'}</strong>
                    <em>{section.pending} pending</em>
                  </div>
                ))
              )}
            </div>
          </div>
        )
      case 'nextTask':
        return (
          <div className="card card--pad" data-widget="nextTask" key="nextTask">
            <h3 className="card-title">Next task</h3>
            {nextTask ? (
              <p className="view-description">
                <span className="pill">{nextTask.start_time}</span> {nextTask.title}
              </p>
            ) : (
              <p className="view-description">No timed task is queued for today.</p>
            )}
          </div>
        )
    }
  }

  return (
    <section className="view">
      <div className="view-header">
        <div>
          <h2 className="view-title">Dashboard</h2>
          <p className="view-description">Today&apos;s queue, completion history, and active workload.</p>
        </div>
      </div>

      <div className="dashboard-grid">{orderedWidgets.map((id) => renderWidget(id))}</div>
    </section>
  )
}
