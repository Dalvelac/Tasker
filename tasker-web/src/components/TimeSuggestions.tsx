import { useEffect, useRef, useState } from 'react'
import { commitments, conflicts, suggest, type Suggestion } from '../features/calendar/schedule'
import type { CalendarConnection } from '../features/calendar/useCalendar'
import type { Task, TaskInput } from '../features/tasks/types'
import { ApiError } from '../lib/api'
import { todayKey } from '../lib/dates'

const HOURS_KEY = 'tasker.hours.v1'
const DEFAULT_HOURS = { from: '09:00', until: '17:00' }

function readRawHours(): string | null {
  try {
    return localStorage.getItem(HOURS_KEY)
  } catch {
    return null
  }
}

function parseHours(raw: string | null): { from: string; until: string } {
  try {
    const value = JSON.parse(raw ?? 'null')
    if ([value?.from, value?.until].every((v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v))) return value
  } catch {
    /* use standard hours */
  }
  return DEFAULT_HOURS
}

export function TimeSuggestions({
  tasks,
  calendar,
  onUpdate,
  onRefresh,
}: {
  tasks: Task[]
  calendar: CalendarConnection
  onUpdate: (id: number, patch: TaskInput) => Promise<void>
  onRefresh?: () => Promise<void>
}) {
  const today = todayKey()
  const [picked, setPicked] = useState('')
  const date = picked || today
  const lastHoursRawRef = useRef<string | null>(readRawHours())
  const [working, setWorking] = useState<{ from: string; until: string }>(() => parseHours(readRawHours()))
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const busy = commitments(tasks, calendar.events, date)
  const collisions = conflicts(busy)
  const [from, to] = calendar.range?.split('/') ?? []
  const missing = calendar.connected && calendar.selected.length && (!calendar.synced || !from || date < from || date > to)

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== HOURS_KEY) return
      const raw = readRawHours()
      lastHoursRawRef.current = raw
      setWorking(parseHours(raw))
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  function choices(hoursWindow = working) {
    const now = new Date()
    const currentToday = todayKey()
    const earliest = date === currentToday ? Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 5) * 5 : 0
    return !date || date < currentToday || missing
      ? []
      : suggest(tasks, busy, date, hoursWindow.from, hoursWindow.until, earliest)
  }
  const slots = choices()

  function change(field: string, value: string) {
    const next = { ...working, [field]: value }
    setWorking(next)
    if (next.from && next.until && next.from < next.until) {
      const serialized = JSON.stringify(next)
      try {
        localStorage.setItem(HOURS_KEY, serialized)
        lastHoursRawRef.current = serialized
      } catch {
        /* session only */
      }
    }
  }

  async function accept({ task, start, end }: Suggestion) {
    if (saving) return
    let activeHours = working
    const rawHours = readRawHours()
    if (rawHours !== lastHoursRawRef.current) {
      lastHoursRawRef.current = rawHours
      activeHours = parseHours(rawHours)
      setWorking(activeHours)
    }
    if (!choices(activeHours).some((s) => s.task.id === task.id && s.start === start && s.end === end)) {
      if (onRefresh) await onRefresh().catch(() => {})
      setStatus('Availability changed. Review the updated times.')
      return
    }
    setSaving(true)
    try {
      await onUpdate(task.id, {
        date,
        start_time: start,
        end_time: end,
        expectedRevision: task.revision,
        preserveDeadline: true,
        requireAvailable: true,
      })
      setStatus('Scheduled ' + task.title + ' · ' + date + ' ' + start)
    } catch (e) {
      if (onRefresh) await onRefresh().catch(() => {})
      const detail =
        e instanceof ApiError && typeof e.body.error === 'string' && e.body.error
          ? e.body.error
          : e instanceof Error
            ? e.message
            : 'Schedule changed. Refresh and retry.'
      setStatus(detail)
    } finally {
      setSaving(false)
    }
  }

  const overlapLabel = collisions.size === 1 ? '1 task overlaps' : `${collisions.size} tasks overlap`

  return (
    <details className="calendar-connect card card--pad">
      <summary>
        Suggested times · {slots.length} available {collisions.size > 0 && '· ' + overlapLabel}
      </summary>
      <div className="inline-actions">
        <label className="form-label">
          Planning date
          <input className="field" type="date" min={today} value={date} onChange={(e) => setPicked(e.target.value)} />
        </label>
        <label className="form-label">
          Work starts
          <input className="field" type="time" value={working.from} onChange={(e) => change('from', e.target.value)} />
        </label>
        <label className="form-label">
          Work ends
          <input className="field" type="time" value={working.until} onChange={(e) => change('until', e.target.value)} />
        </label>
      </div>
      {collisions.size > 0 && <p>Overlap · {tasks.filter((t) => collisions.has(t.id)).map((t) => t.title).join(', ')}</p>}
      <p className="view-description">
        {missing
          ? 'Sync this date in Calendar before scheduling.'
          : !working.from || !working.until || working.from >= working.until
            ? 'Choose a start before the end of the workday.'
            : slots.length
              ? 'By deadline and priority · 30 min if no estimate · verified against saved tasks on save'
              : 'No unplanned tasks fit. Try another date or adjust your hours.'}
        {calendar.connected && ' · Google Calendar events are read-only and checked in this tab only.'}
      </p>
      {slots.map((slot) => (
        <div className="slot-row" key={slot.task.id}>
          <strong>
            {slot.start}–{slot.end}
          </strong>
          <span>
            {slot.task.title} · {slot.task.priority}
          </span>
          <button
            className="button"
            aria-label={'Schedule ' + slot.task.title + ' at ' + slot.start}
            disabled={saving || calendar.busy}
            onClick={() => void accept(slot)}
          >
            Schedule
          </button>
        </div>
      ))}
      {status && <p role="status">{status}</p>}
    </details>
  )
}
