import { useMemo, useRef, useState, type FormEvent } from 'react'
import { parseNaturalTaskInput } from '../../shared/nlParser'
import type { Section } from '../features/sections/types'
import type { RecurrenceType, TaskInput, TaskPriority } from '../features/tasks/types'
import { todayKey } from '../lib/dates'
import { SectionPicker } from './SectionPicker'

type TaskFormProps = {
  sections: Section[]
  compact?: boolean
  defaults?: TaskInput
  submitLabel?: string
  onSubmit: (input: TaskInput) => Promise<void>
}

const priorities: TaskPriority[] = ['low', 'normal', 'high', 'urgent']
const recurrenceTypes: Array<RecurrenceType | 'none'> = ['none', 'daily', 'weekly', 'monthly']
const weekdays = [
  { value: '1', label: 'Mon' },
  { value: '2', label: 'Tue' },
  { value: '3', label: 'Wed' },
  { value: '4', label: 'Thu' },
  { value: '5', label: 'Fri' },
  { value: '6', label: 'Sat' },
  { value: '0', label: 'Sun' },
]

export function TaskForm({
  sections,
  compact = false,
  defaults = {},
  submitLabel = 'Create task',
  onSubmit,
}: TaskFormProps) {
  const [title, setTitle] = useState(defaults.title ?? '')
  const [notes, setNotes] = useState(defaults.notes ?? '')
  const [sectionId, setSectionId] = useState<number | null>(defaults.section_id ?? null)
  const [date, setDate] = useState(defaults.date ?? '')
  const [startTime, setStartTime] = useState(defaults.start_time ?? '')
  const [priority, setPriority] = useState<TaskPriority>(defaults.priority ?? 'normal')
  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType | 'none'>(defaults.recurrence_type ?? 'none')
  const [recurrenceInterval, setRecurrenceInterval] = useState(defaults.recurrence_interval?.toString() ?? '1')
  const [recurrenceDays, setRecurrenceDays] = useState(
    new Set((defaults.recurrence_days ?? '').split(',').filter(Boolean)),
  )
  const [recurrenceUntil, setRecurrenceUntil] = useState(defaults.recurrence_until ?? '')
  const [smartParse, setSmartParse] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const [error, setError] = useState('')
  const lastRequest = useRef({ payload: '', key: '' })
  const parsed = useMemo(
    () => (smartParse && title.trim() ? parseNaturalTaskInput(title, sections, todayKey()) : null),
    [smartParse, title, sections],
  )
  function toggleWeekday(day: string) {
    setRecurrenceDays((current) => {
      const next = new Set(current)
      if (next.has(day)) next.delete(day)
      else next.add(day)
      return next
    })
  }

  function serializedWeekdays() {
    return weekdays
      .map((day) => day.value)
      .filter((day) => recurrenceDays.has(day))
      .join(',')
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!title.trim()) {
      return
    }

    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)
    const useNl = Boolean(parsed && parsed.tokens.length > 0)
    const resolvedTitle = useNl ? parsed!.title : title.trim()
    const resolvedSectionId = sectionId ?? (useNl ? parsed!.section_id : null)
    const resolvedDate = defaults.date ?? (date || (useNl ? parsed!.date : null))
    const resolvedStart = startTime || (useNl ? parsed!.start_time : null)
    const resolvedEnd = !startTime && useNl ? parsed!.end_time : null
    const resolvedDuration = useNl ? parsed!.duration_minutes : null
    const resolvedPriority =
      priority !== (defaults.priority ?? 'normal') ? priority : ((useNl ? parsed!.priority : null) ?? priority)
    const resolvedRecType =
      recurrenceType !== 'none' ? recurrenceType : (useNl ? parsed!.recurrence_type : null)
    const resolvedRecInterval =
      recurrenceType !== 'none'
        ? Number(recurrenceInterval) || 1
        : useNl && parsed!.recurrence_type
          ? (parsed!.recurrence_interval ?? 1)
          : null
    const resolvedRecDays =
      recurrenceType === 'weekly'
        ? serializedWeekdays() || null
        : useNl && parsed!.recurrence_type === 'weekly'
          ? parsed!.recurrence_days
          : null

    const input: TaskInput = {
      title: resolvedTitle,
      notes: notes || null,
      section_id: resolvedSectionId,
      date: resolvedDate,
      start_time: resolvedStart,
      end_time: resolvedEnd,
      duration_minutes: resolvedDuration,
      priority: resolvedPriority,
      status: 'pending',
      type: resolvedStart && resolvedEnd ? 'time_block' : 'task',
      recurrence_type: resolvedRecType,
      recurrence_interval: resolvedRecInterval,
      recurrence_days: resolvedRecDays,
      recurrence_until: resolvedRecType ? recurrenceUntil || null : null,
    }
    const payload = JSON.stringify(input)
    if (lastRequest.current.payload !== payload) lastRequest.current = { payload, key: crypto.randomUUID() }
    try {
      await onSubmit({ ...input, requestKey: lastRequest.current.key })
      lastRequest.current = { payload: '', key: '' }
      setTitle('')
      setNotes('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this task')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form className="form-grid" onSubmit={handleSubmit}>
      <label className="form-label">
        Title
        <input
          className="field"
          onChange={(event) => setTitle(event.target.value)}
          required
          data-initial-focus
          placeholder="Capture a task… (e.g. Study tomorrow 14:00 45m #section !high)"
          value={title}
        />
      </label>

      {parsed && parsed.tokens.length > 0 && (
        <div className="nl-preview" aria-live="polite">
          <div className="nl-preview__chips">
            <span className="nl-preview__title">{parsed.title}</span>
            {parsed.tokens.map((token, idx) => (
              <span className={`pill nl-chip nl-chip--${token.kind}`} key={`${token.kind}-${idx}`}>
                {token.label}
              </span>
            ))}
          </div>
          <button
            type="button"
            className="nl-preview__toggle"
            onClick={() => setSmartParse(false)}
            title="Keep literal text without parsing tokens"
          >
            Literal
          </button>
        </div>
      )}
      {!smartParse && (
        <div className="nl-preview">
          <span className="nl-preview__muted">Smart parsing disabled for this entry</span>
          <button type="button" className="nl-preview__toggle" onClick={() => setSmartParse(true)}>
            Enable
          </button>
        </div>
      )}

      {!compact && (
        <label className="form-label">
          Notes
          <textarea
            className="textarea"
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Optional notes"
            value={notes ?? ''}
          />
        </label>
      )}

      <div className="form-grid form-grid--columns">
        <label className="form-label">
          Section
          <SectionPicker sections={sections} value={sectionId} onChange={setSectionId} />
        </label>
        <label className="form-label">
          Priority
          <select
            className="select"
            onChange={(event) => setPriority(event.target.value as TaskPriority)}
            value={priority}
          >
            {priorities.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="form-grid form-grid--columns">
        <label className="form-label">
          Date
          <input
            className="field"
            onChange={(event) => setDate(event.target.value)}
            type="date"
            readOnly={Boolean(defaults.date)}
            value={defaults.date ?? date}
          />
        </label>
        <label className="form-label">
          Start
          <input
            className="field"
            onChange={(event) => setStartTime(event.target.value)}
            type="time"
            value={startTime ?? ''}
          />
        </label>
      </div>

      {!compact && (
        <div className="form-grid form-grid--columns">
          <label className="form-label">
            Repeats
            <select
              className="select"
              onChange={(event) => setRecurrenceType(event.target.value as RecurrenceType | 'none')}
              value={recurrenceType}
            >
              {recurrenceTypes.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="form-label">
            Every
            <input
              className="field"
              disabled={recurrenceType === 'none'}
              min="1"
              onChange={(event) => setRecurrenceInterval(event.target.value)}
              type="number"
              value={recurrenceInterval}
            />
          </label>
          {recurrenceType === 'weekly' && (
            <div className="form-label">
              Weekdays
              <div className="weekday-picker">
                {weekdays.map((day) => (
                  <button
                    className={`weekday-button ${recurrenceDays.has(day.value) ? 'is-selected' : ''}`}
                    key={day.value}
                      aria-pressed={recurrenceDays.has(day.value)}
                    onClick={() => toggleWeekday(day.value)}
                    type="button"
                  >
                    {day.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <label className="form-label">
            Until
            <input
              className="field"
              disabled={recurrenceType === 'none'}
              onChange={(event) => setRecurrenceUntil(event.target.value)}
              type="date"
              value={recurrenceUntil}
            />
          </label>
        </div>
      )}

      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <button className="button button--primary" disabled={isSubmitting} type="submit">
        {isSubmitting ? 'Saving...' : submitLabel}
      </button>
    </form>
  )
}
