export const MINUTES_PER_DAY = 1440
export const DEFAULT_TASK_DURATION_MINUTES = 30

export type TimedTaskLike = {
  date: string | null
  start_time: string | null
  end_time: string | null
  duration_minutes: number | null
  is_all_day: number
  status: string
  kind?: string
}

export type DaySpan = {
  start: number
  end: number
  startsBeforeDay: boolean
  continuesAfterDay: boolean
}

export function clockMinutes(clock: string): number {
  return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))
}

export function formatMinuteClock(minutes: number): string {
  const normalized = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0')
  const mm = String(normalized % 60).padStart(2, '0')
  return `${hh}:${mm}`
}

/** Exact Gregorian calendar day index (pure wall-clock date, immune to local timezone/DST shifts). */
export function calendarDayNumber(dateKey: string): number {
  const year = Number(dateKey.slice(0, 4))
  const month = Number(dateKey.slice(5, 7))
  const day = Number(dateKey.slice(8, 10))
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000)
}

/** Exact integer calendar-day difference: dateA - dateB. */
export function calendarDayDiff(dateA: string, dateB: string): number {
  return calendarDayNumber(dateA) - calendarDayNumber(dateB)
}

/** Shift an ISO YYYY-MM-DD calendar date by `days` days without local timezone/DST drift. */
export function addCalendarDays(dateKey: string, days: number): string {
  return new Date((calendarDayNumber(dateKey) + days) * 86_400_000).toISOString().slice(0, 10)
}

/** Effective scheduled duration in minutes for a timed task. */
export function effectiveTaskDurationMinutes(
  task: Pick<TimedTaskLike, 'start_time' | 'end_time' | 'duration_minutes'>,
): number {
  if (task.start_time && task.end_time) {
    const span = clockMinutes(task.end_time) - clockMinutes(task.start_time)
    if (span > 0) return span
  }
  return task.duration_minutes !== null && task.duration_minutes > 0
    ? task.duration_minutes
    : DEFAULT_TASK_DURATION_MINUTES
}

/**
 * Clipped half-open [start, end) minute span for a timed task on calendar `date`,
 * independent of task completion/cancellation status (for calendar rendering).
 */
export function timedTaskSpanOnDay(
  task: Pick<TimedTaskLike, 'date' | 'start_time' | 'end_time' | 'duration_minutes' | 'is_all_day'>,
  date: string,
): DaySpan | null {
  if (!task.date || task.is_all_day || !task.start_time) return null
  if (task.date > date) return null
  const dayOffset = calendarDayDiff(task.date, date)
  const relStart = dayOffset * MINUTES_PER_DAY + clockMinutes(task.start_time)
  const relEnd = relStart + effectiveTaskDurationMinutes(task)
  if (relEnd <= 0 || relStart >= MINUTES_PER_DAY) return null
  return {
    start: Math.max(0, relStart),
    end: Math.min(MINUTES_PER_DAY, relEnd),
    startsBeforeDay: relStart < 0,
    continuesAfterDay: relEnd > MINUTES_PER_DAY,
  }
}

/**
 * Half-open [start, end) minute interval occupied by an active `task` on calendar `date`,
 * clipped to [0, 1440). Excludes completed, cancelled, and note records.
 */
export function taskIntervalOnDay(task: TimedTaskLike, date: string): { start: number; end: number } | null {
  if (!task.date || task.status === 'cancelled' || task.status === 'done' || task.kind === 'note') return null
  if (task.date > date) return null
  if (task.is_all_day) {
    return task.date === date ? { start: 0, end: MINUTES_PER_DAY } : null
  }
  const span = timedTaskSpanOnDay(task, date)
  return span ? { start: span.start, end: span.end } : null
}
