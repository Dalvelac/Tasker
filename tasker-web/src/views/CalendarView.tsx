import { commitments, conflicts } from '../features/calendar/schedule'
import type { CalendarConnection } from '../features/calendar/useCalendar'
import { eventTime, forDay } from '../features/calendar/google'
import { effectiveStatus } from '../../shared/planner'
import { viewUrl, followLink } from '../app/routes'
import { useEffect, useMemo, useState } from 'react'
import { EmptyState } from '../components/EmptyState'
import { SectionPicker } from '../components/SectionPicker'
import { TaskForm } from '../components/TaskForm'
import type { Section } from '../features/sections/types'
import { listTasks } from '../features/tasks/api'
import type { Task, TaskInput, TaskPriority, TaskStatus } from '../features/tasks/types'
import { sortTasks } from '../features/tasks/utils'
import { addDays, addMonths, formatDateKey, formatMonthLabel, getMonthCalendarDays, monthKey, todayKey } from '../lib/dates'

type CalendarViewProps = {
  calendar: CalendarConnection
  params: URLSearchParams
  onFilter: (params: Record<string, string | null>) => void
  selectedDate: string | null
  month: string
  onSelect: (date: string | null, month: string) => void
  sections: Section[]
  tasks: Task[]
  onCreateTask: (input: TaskInput) => Promise<void>
}

const daySteps = new Map([['ArrowLeft', -1], ['ArrowRight', 1], ['ArrowUp', -7], ['ArrowDown', 7]])
const statuses: Array<'all' | TaskStatus> = ['all', 'pending', 'in_progress', 'done', 'cancelled', 'postponed']
const priorities: Array<'all' | TaskPriority> = ['all', 'low', 'normal', 'high', 'urgent']

export function CalendarView({ calendar, params, onFilter, sections, tasks, onCreateTask, selectedDate, month, onSelect }: CalendarViewProps) {
  const sectionId = Number(params.get('section')) || null
  const status = statuses.find(s => s === params.get('status')) ?? 'all'
  const priority = priorities.find(p => p === params.get('priority')) ?? 'all'
  function filter(key: string, value: string | null) {
    onFilter({ ...Object.fromEntries(params), [key]: value === 'all' ? null : value })
  }
  const [rangeState, setRangeState] = useState<{ rangeKey: string; rows: Task[] }>({ rangeKey: '', rows: [] })
  const calendarDays = useMemo(() => getMonthCalendarDays(month), [month])
  const rangeFrom = calendarDays[0]?.key ?? `${month}-01`
  const rangeTo = calendarDays[calendarDays.length - 1]?.key ?? `${month}-31`
  const rangeKey = `${rangeFrom}:${rangeTo}`

  // Load bounded date-range tasks (including historical completed items) for the visible calendar grid.
  useEffect(() => {
    const controller = new AbortController()
    void listTasks(
      { kind: 'planner', summary: true, includeDone: true, from: rangeFrom, to: rangeTo },
      controller.signal,
    )
      .then((rows) => {
        if (!controller.signal.aborted) setRangeState({ rangeKey, rows })
      })
      .catch(() => {
        /* Fallback to in-memory planner tasks if range fetch is aborted or unavailable. */
      })
    return () => controller.abort()
  }, [rangeFrom, rangeTo, rangeKey, tasks])

  const mergedTasks = useMemo(() => {
    const byId = new Map<number, Task>()
    if (rangeState.rangeKey === rangeKey) {
      for (const task of rangeState.rows) byId.set(task.id, task)
    }
    for (const task of tasks) byId.set(task.id, task)
    return [...byId.values()]
  }, [rangeState, rangeKey, tasks])

  const currentMonth = monthKey()
  const visibleTasks = mergedTasks.filter((task) => {
    if (!task.date) return false
    if (sectionId !== null && (task.section_id ?? -1) !== sectionId) return false
    if (status !== 'all' && effectiveStatus(task, todayKey()) !== status) return false
    if (priority !== 'all' && task.priority !== priority) return false
    return true
  })
  const overlapping = useMemo(() => new Set(calendarDays.flatMap(day =>
    [...conflicts(commitments(mergedTasks, calendar.events, day.key))])), [calendarDays, mergedTasks, calendar.events])
  const selectedTasks = selectedDate ? sortTasks(visibleTasks.filter((task) => task.date === selectedDate)) : []

  return (
    <section className="view">
      <div className="view-header">
        <div>
          <p className="view-eyebrow">Calendar</p>
          <h2 className="view-title">Calendar View</h2>
          <p className="view-description">Month view with section colors, day summaries and quick creation.</p>
        </div>
      </div>

      <div className="calendar-monthbar card card--pad">
        <div>
          <p className="view-eyebrow">Viewing month</p>
          <h3 className="calendar-monthbar__title">{formatMonthLabel(month)}</h3>
          <p className="calendar-monthbar__meta">Current month: {formatMonthLabel(currentMonth)}</p>
        </div>
        <div className="inline-actions">
          <button className="button" onClick={() => onSelect(null, addMonths(month, -1))} type="button">
            Previous
          </button>
          <button className="button button--primary" onClick={() => onSelect(null, currentMonth)} type="button">
            Current month
          </button>
          <button className="button" onClick={() => onSelect(null, addMonths(month, 1))} type="button">
            Next
          </button>
        </div>
      </div>

      {calendar.enabled && <details className="calendar-connect card card--pad">
        <summary>Google Calendar · read only {calendar.connected && (calendar.synced && calendar.range === rangeFrom + '/' + rangeTo
          ? '· synced ' + calendar.synced : '· sync this month')}</summary>
        <div className="inline-actions">
          {!calendar.connected && <button className="button" disabled={calendar.busy}
            onClick={calendar.ready ? calendar.connect : calendar.enable}>{calendar.ready ? 'Connect Google' : 'Load Google sign-in'}</button>}
          {calendar.choices.map(c => <label key={c.id}><input type="checkbox" disabled={calendar.busy}
            checked={calendar.selected.includes(c.id)} onChange={() => calendar.choose(c.id)} /> {c.summary}</label>)}
          {calendar.connected && <button className="button" disabled={calendar.busy || !calendar.selected.length}
            onClick={() => void calendar.sync(rangeFrom, rangeTo)}>Sync this month</button>}
          {(calendar.connected || (calendar.ready && calendar.busy)) &&
            <button className="button" onClick={() => calendar.disconnect()}>Disconnect</button>}
        </div>
        <p className="view-description">Only the last synced month is kept, in this tab. Disconnect or reload to clear events.</p>
        {calendar.error && <p role="alert">{calendar.error}</p>}
      </details>}
      <div className="calendar-toolbar card card--pad">
        <SectionPicker filter sections={sections} value={sectionId} onChange={id => filter('section', id ? String(id) : null)} />
        <select
          aria-label="Filter by status"
          className="select"
          onChange={(event) => filter('status', event.target.value)}
          value={status}
        >
          {statuses.map((item) => (
            <option key={item} value={item}>
              {item === 'all' ? 'all statuses' : item}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by priority"
          className="select"
          onChange={(event) => filter('priority', event.target.value)}
          value={priority}
        >
          {priorities.map((item) => (
            <option key={item} value={item}>
              {item === 'all' ? 'all priorities' : item}
            </option>
          ))}
        </select>
      </div>

      <div className="calendar-layout">
        <div className="card calendar-card">
          <div className="calendar-weekdays">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div className="calendar-grid">
            {calendarDays.map((day) => {
              const events = forDay(calendar.events, day.key)
              const dayTasks = sortTasks(visibleTasks.filter((task) => task.date === day.key))

              return (
                <button
                  className={`calendar-day ${day.isCurrentMonth ? '' : 'is-muted'} ${day.isToday ? 'is-today' : ''} ${
                    selectedDate === day.key ? 'is-selected' : ''
                  }`}
                  aria-label={day.key}
                  aria-pressed={selectedDate === day.key}
                  key={day.key}
                  onClick={() => onSelect(day.key, day.key.slice(0, 7))}
                  onKeyDown={(event) => {
                    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
                    const delta = daySteps.get(event.key)
                    if (!delta) return
                    event.preventDefault()
                    const nextDay = addDays(day.key, delta)
                    const grid = event.currentTarget.parentElement
                    // The router commits synchronously. Crossing a month boundary can replace all 42 buttons.
                    onSelect(nextDay, nextDay.slice(0, 7))
                    grid?.querySelector<HTMLButtonElement>(`[aria-label="${nextDay}"][aria-pressed="true"]`)?.focus()
                  }}
                  type="button"
                >
                  <span className="calendar-day__number">{day.day}</span>
                  <span className="calendar-day__count">{dayTasks.length + events.length}</span>
                  <span className="calendar-day__tasks">
                    {dayTasks.some(t => overlapping.has(t.id)) && <span className="calendar-conflict">Overlap</span>}
                    {events.slice(0, dayTasks.length ? 2 : 3).map(e => <span className="calendar-task" key={e.id} title={e.title}>
                      <span style={{ background: 'var(--accent)' }} />{eventTime(e, day.key)} {e.title}
                    </span>)}
                    {dayTasks.slice(0, 3 - Math.min(events.length, 2)).map((task) => (
                      <span
                        className={`calendar-task ${task.type === 'time_block' ? 'is-time-block' : ''}`}
                        key={task.id}
                      >
                        <span style={{ background: task.section_color ?? '#9CA3AF' }} />
                        {task.type === 'time_block' ? 'block ' : ''}
                        {task.start_time ? `${task.start_time} ` : ''}
                        {task.title}
                      </span>
                    ))}
                    {events.length + dayTasks.length > 3 && <span className="calendar-more">+{events.length + dayTasks.length - 3} more</span>}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <aside className="card card--pad">
          <h3 className="card-title">
            {selectedDate ? `Create on ${formatDateKey(selectedDate)}` : 'Select a day'}
          </h3>
          {selectedDate ? (
            <TaskForm
              compact
              defaults={{ date: selectedDate }}
              sections={sections}
              submitLabel="Add task"
              onSubmit={(input) => onCreateTask({ ...input, date: selectedDate })}
            />
          ) : (
            <EmptyState title="No day selected" detail="Click a calendar day to create a dated task." />
          )}

          <h3 className="card-title" style={{ marginTop: 20 }}>
            Day summary
          </h3>
          <div className="task-list">
            {selectedDate && forDay(calendar.events, selectedDate).map(e => <div className="mini-task" key={e.id}>
              <span style={{ background: 'var(--accent)' }} /><strong>{e.title}</strong>
              <em>{eventTime(e, selectedDate)} · Google{e.busy ? '' : ' · free'}</em>
            </div>)}
            {selectedTasks.length === 0 && (!selectedDate || !forDay(calendar.events, selectedDate).length) ? (
              <EmptyState title="No tasks" detail="This day has no visible tasks for the current filters." />
            ) : (
              selectedTasks.map((task) => (
                <div className={`mini-task ${task.type === 'time_block' ? 'is-time-block' : ''}`} key={task.id}>
                  <span style={{ background: task.section_color ?? '#9CA3AF' }} />
                  <a
                    href={viewUrl('calendar', { date: selectedDate, task: task.id })}
                    onClick={(event) =>
                      followLink(event, viewUrl('calendar', { date: selectedDate, task: task.id }))
                    }
                  >
                    {task.title}
                    {overlapping.has(task.id) && <span className="calendar-conflict"> · Overlap</span>}
                  </a>
                  <em>
                    {task.type === 'time_block' ? 'block ' : ''}
                    {task.start_time ?? 'no time'}
                    {task.end_time ? `-${task.end_time}` : ''}
                  </em>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </section>
  )
}
