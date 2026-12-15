import { useState } from 'react'
import { commitments, conflicts, suggest, type Suggestion } from '../features/calendar/schedule'
import type { CalendarConnection } from '../features/calendar/useCalendar'
import type { Task, TaskInput } from '../features/tasks/types'
import { todayKey } from '../lib/dates'

function hours() {
  try {
    const value = JSON.parse(localStorage.getItem('tasker.hours.v1') ?? 'null')
    if ([value?.from, value?.until].every(v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v))) return value
  } catch { /* use standard hours */ }
  return { from: '09:00', until: '17:00' }
}

export function TimeSuggestions({ tasks, calendar, onUpdate }: {
  tasks: Task[]
  calendar: CalendarConnection
  onUpdate: (id: number, patch: TaskInput) => Promise<void>
}) {
  const today = todayKey()
  const [picked, setPicked] = useState('')
  const date = picked || today
  const [working, setWorking] = useState<{from: string; until: string}>(hours)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const busy = commitments(tasks, calendar.events, date)
  const collisions = conflicts(busy)
  const [from, to] = calendar.range?.split('/') ?? []
  const missing = calendar.connected && calendar.selected.length && (!calendar.synced || !from || date < from || date > to)
  function choices() {
    const now = new Date()
    const earliest = date === todayKey() ? Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 5) * 5 : 0
    return !date || date < todayKey() || missing ? [] : suggest(tasks, busy, date, working.from, working.until, earliest)
  }
  const slots = choices()
  function change(field: string, value: string) {
    const next = { ...working, [field]: value }
    setWorking(next)
    if (next.from && next.until && next.from < next.until) {
      try { localStorage.setItem('tasker.hours.v1', JSON.stringify(next)) } catch { /* session only */ }
    }
  }

  async function accept({task, start, end}: Suggestion) {
    if (saving) return
    if (!choices().some(s => s.task.id === task.id && s.start === start && s.end === end)) {
      setStatus('Availability changed. Review the new times.')
      return
    }
    setSaving(true)
    try {
      await onUpdate(task.id, { date, start_time: start, end_time: end, expectedRevision: task.revision, preserveDeadline: true })
      setStatus('Scheduled ' + task.title + ' · ' + date + ' ' + start)
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Schedule changed. Refresh and retry.')
    } finally { setSaving(false) }
  }

  return <details className="calendar-connect card card--pad">
    <summary>Suggested times · {slots.length} available {collisions.size > 0 && '· ' + collisions.size + ' tasks overlap'}</summary>
    <div className="inline-actions">
      <label className="form-label">Planning date<input className="field" type="date" min={today} value={date} onChange={e => setPicked(e.target.value)} /></label>
      <label className="form-label">Work starts<input className="field" type="time" value={working.from} onChange={e => change('from',e.target.value)} /></label>
      <label className="form-label">Work ends<input className="field" type="time" value={working.until} onChange={e => change('until',e.target.value)} /></label>
    </div>
    {collisions.size > 0 && <p>Overlap · {tasks.filter(t => collisions.has(t.id)).map(t => t.title).join(', ')}</p>}
    <p className="view-description">{missing ? 'Sync this date in Calendar before scheduling.' :
      !working.from || !working.until || working.from >= working.until ? 'Choose a start before the end of the workday.' :
      slots.length ? 'By deadline and priority · 30 min if no estimate' : 'No unplanned tasks fit. Try another date or adjust your hours.'}</p>
    {slots.map(slot => <div className="slot-row" key={slot.task.id}>
      <strong>{slot.start}–{slot.end}</strong><span>{slot.task.title} · {slot.task.priority}</span>
      <button className="button" aria-label={'Schedule ' + slot.task.title + ' at ' + slot.start} disabled={saving || calendar.busy}
        onClick={() => void accept(slot)}>Schedule</button>
    </div>)}
    {status && <p role="status">{status}</p>}
  </details>
}
