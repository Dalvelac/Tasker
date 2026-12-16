import { isActionable } from '../../../shared/planner.ts'
import {
  addCalendarDays,
  calendarDayDiff,
  clockMinutes,
  effectiveTaskDurationMinutes,
  formatMinuteClock,
  MINUTES_PER_DAY,
  taskIntervalOnDay,
  timedTaskSpanOnDay,
  type DaySpan,
} from '../../../shared/schedule.ts'
import type { Task } from '../tasks/types'
import { firstDay, forDay, lastDay, type Commitment } from './google.ts'

type Interval = { start: number; end: number; task?: number }
export type Suggestion = { task: Task; start: string; end: string }
export type CalendarDayEntry = {
  task: Task
  span: DaySpan | null
  isCarryover: boolean
  hasConflict: boolean
  cellTimeLabel: string
  summaryTimeLabel: string
}
export type CalendarDayData = {
  date: string
  entries: CalendarDayEntry[]
  events: Commitment[]
  conflictIds: Set<number>
  hasVisibleConflict: boolean
}

const weight = { urgent: 0, high: 1, normal: 2, low: 3 }
const clock = (value: number) => String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0')
const localMinute = (stamp: string) => {
  const d = new Date(stamp)
  return d.getHours() * 60 + d.getMinutes() + (d.getSeconds() + d.getMilliseconds() / 1000) / 60
}

function googleEventIntervalOnDay(event: Commitment, date: string): Interval | null {
  if (!event.busy) return null
  const start = event.allDay || firstDay(event) !== date ? 0 : Math.floor(localMinute(event.start))
  const end = event.allDay || lastDay(event) !== date ? MINUTES_PER_DAY : Math.ceil(localMinute(event.end)) || MINUTES_PER_DAY
  return { start, end }
}

function occupiedLastDayOffset(task: Task): number {
  if (task.is_all_day || !task.start_time) return 0
  const endMinute = clockMinutes(task.start_time) + effectiveTaskDurationMinutes(task)
  return Math.max(0, Math.floor((endMinute - 1) / MINUTES_PER_DAY))
}

function formatCalendarLabels(task: Task, span: DaySpan | null): { cellTimeLabel: string; summaryTimeLabel: string } {
  if (task.is_all_day) {
    return { cellTimeLabel: '', summaryTimeLabel: 'all day' }
  }
  if (!span) {
    return { cellTimeLabel: '', summaryTimeLabel: 'no time' }
  }
  if (span.startsBeforeDay && span.continuesAfterDay) {
    return {
      cellTimeLabel: '00:00',
      summaryTimeLabel: '00:00–00:00 · From previous day · Continues tomorrow',
    }
  }
  if (span.startsBeforeDay) {
    return {
      cellTimeLabel: '00:00',
      summaryTimeLabel: `${formatMinuteClock(span.start)}–${formatMinuteClock(span.end)} · From previous day`,
    }
  }
  if (span.continuesAfterDay) {
    return {
      cellTimeLabel: formatMinuteClock(span.start),
      summaryTimeLabel: `${formatMinuteClock(span.start)}–00:00 · Continues tomorrow`,
    }
  }
  const startLabel = task.start_time ?? formatMinuteClock(span.start)
  const summaryTimeLabel = task.end_time
    ? `${startLabel}-${task.end_time}`
    : span.end === MINUTES_PER_DAY
      ? `${formatMinuteClock(span.start)}–00:00`
      : startLabel
  return { cellTimeLabel: startLabel, summaryTimeLabel }
}

function compareCalendarEntries(a: CalendarDayEntry, b: CalendarDayEntry): number {
  const rankA = a.task.is_all_day ? 0 : a.span ? 1 : 2
  const rankB = b.task.is_all_day ? 0 : b.span ? 1 : 2
  if (rankA !== rankB) return rankA - rankB
  if (a.span && b.span) {
    if (a.span.start !== b.span.start) return a.span.start - b.span.start
    if (a.span.end !== b.span.end) return a.span.end - b.span.end
  }
  const priorityDiff = weight[a.task.priority] - weight[b.task.priority]
  if (priorityDiff !== 0) return priorityDiff
  const orderDiff = (a.task.sort_order ?? 0) - (b.task.sort_order ?? 0)
  if (orderDiff !== 0) return orderDiff
  return a.task.id - b.task.id
}

export function commitments(tasks: Task[], events: Commitment[], date: string): Interval[] {
  const result: Interval[] = []
  for (const task of tasks) {
    const interval = taskIntervalOnDay(task, date)
    if (interval) result.push({ task: task.id, start: interval.start, end: interval.end })
  }
  for (const event of forDay(events, date)) {
    const interval = googleEventIntervalOnDay(event, date)
    if (interval) result.push(interval)
  }
  return result.sort((a,b) => a.start - b.start || b.end - a.end)
}

export function conflicts(ordered: Interval[]) {
  const ids = new Set<number>()
  let latest: Interval | undefined
  for (const slot of ordered) {
    if (latest && latest.end > slot.start) {
      if (latest.task) ids.add(latest.task)
      if (slot.task) ids.add(slot.task)
    }
    if (!latest || slot.end > latest.end) latest = slot
  }
  return ids
}

/**
 * Builds a single per-day calendar representation shared by the month grid,
 * day summary, and per-day overlap indicators without scanning all tasks for every cell.
 */
export function buildCalendarDayMap(
  visibleTasks: Task[],
  conflictTasks: Task[],
  events: Commitment[],
  dayKeys: string[],
): Map<string, CalendarDayData> {
  const result = new Map<string, CalendarDayData>()
  if (dayKeys.length === 0) return result

  let firstKey = dayKeys[0]
  let lastKey = dayKeys[0]
  type DayBucket = {
    busy: Interval[]
    seenBusyIds: Set<number>
    rawEntries: Array<{ task: Task; span: DaySpan | null }>
    seenVisibleIds: Set<number>
    events: Commitment[]
  }
  const buckets = new Map<string, DayBucket>()
  for (const key of dayKeys) {
    if (key < firstKey) firstKey = key
    if (key > lastKey) lastKey = key
    const dayEvents = forDay(events, key)
    const busy: Interval[] = []
    for (const event of dayEvents) {
      const interval = googleEventIntervalOnDay(event, key)
      if (interval) busy.push(interval)
    }
    buckets.set(key, {
      busy,
      seenBusyIds: new Set(),
      rawEntries: [],
      seenVisibleIds: new Set(),
      events: dayEvents,
    })
  }

  // Bucket active conflict-eligible commitments across their exact occupied days.
  for (const task of conflictTasks) {
    if (!task.date || task.date > lastKey) continue
    if (task.status === 'cancelled' || task.status === 'done' || task.kind === 'note') continue
    const lastOffset = occupiedLastDayOffset(task)
    const minOffset = Math.max(0, calendarDayDiff(firstKey, task.date))
    const maxOffset = Math.min(lastOffset, calendarDayDiff(lastKey, task.date))
    for (let offset = minOffset; offset <= maxOffset; offset += 1) {
      const key = offset === 0 ? task.date : addCalendarDays(task.date, offset)
      const bucket = buckets.get(key)
      if (!bucket || bucket.seenBusyIds.has(task.id)) continue
      const interval = taskIntervalOnDay(task, key)
      if (!interval) continue
      bucket.seenBusyIds.add(task.id)
      bucket.busy.push({ task: task.id, start: interval.start, end: interval.end })
    }
  }

  // Bucket visible tasks across their occupied days (preserving untimed & all-day on start date).
  for (const task of visibleTasks) {
    if (!task.date || task.date > lastKey || task.kind === 'note') continue
    const lastOffset = occupiedLastDayOffset(task)
    const minOffset = Math.max(0, calendarDayDiff(firstKey, task.date))
    const maxOffset = Math.min(lastOffset, calendarDayDiff(lastKey, task.date))
    for (let offset = minOffset; offset <= maxOffset; offset += 1) {
      const dayKey: string = offset === 0 ? task.date : addCalendarDays(task.date, offset)
      const bucket = buckets.get(dayKey)
      if (!bucket || bucket.seenVisibleIds.has(task.id)) continue
      if (task.is_all_day || !task.start_time) {
        if (dayKey !== task.date) continue
        bucket.seenVisibleIds.add(task.id)
        bucket.rawEntries.push({ task, span: null })
      } else {
        const span = timedTaskSpanOnDay(task, dayKey)
        if (!span) continue
        bucket.seenVisibleIds.add(task.id)
        bucket.rawEntries.push({ task, span })
      }
    }
  }

  // Finalize per-day conflicts and sorted entries independently for each day.
  for (const key of dayKeys) {
    const bucket = buckets.get(key)!
    bucket.busy.sort((a, b) => a.start - b.start || b.end - a.end)
    const conflictIds = conflicts(bucket.busy)
    const entries: CalendarDayEntry[] = bucket.rawEntries.map(({ task, span }) => {
      const { cellTimeLabel, summaryTimeLabel } = formatCalendarLabels(task, span)
      return {
        task,
        span,
        isCarryover: Boolean(span?.startsBeforeDay),
        hasConflict: conflictIds.has(task.id),
        cellTimeLabel,
        summaryTimeLabel,
      }
    })
    entries.sort(compareCalendarEntries)
    result.set(key, {
      date: key,
      entries,
      events: bucket.events,
      conflictIds,
      hasVisibleConflict: entries.some(entry => entry.hasConflict),
    })
  }

  return result
}

export function suggest(tasks: Task[], busy: Interval[], date: string, from: string, until: string, earliest: number) {
  const start = Math.max(clockMinutes(from), earliest)
  const end = clockMinutes(until)
  if (!(start < end)) return []
  const candidates = tasks.filter(t => t.type === 'task' && !t.is_all_day && !t.start_time && !t.end_time &&
    !t.day_period && (!t.date || t.date <= date) && isActionable(t, date))
  const due = (t: Task) => t.due_date ?? t.date ?? '9999'
  candidates.sort((a,b) => due(a).localeCompare(due(b)) || weight[a.priority] - weight[b.priority] || a.id - b.id)
  const gaps: Interval[] = []
  let cursor = start
  for (const block of busy) {
    if (block.start >= end) break
    if (block.start > cursor) gaps.push({ start: cursor, end: block.start })
    cursor = Math.max(cursor, block.end)
  }
  if (cursor < end) gaps.push({ start: cursor, end })
  const result: Suggestion[] = []
  for (const task of candidates) {
    const length = task.duration_minutes || 30
    const gap = gaps.find(g => g.end - g.start >= length)
    if (!gap) continue
    result.push({ task, start: clock(gap.start), end: clock(gap.start + length) })
    gap.start += length
    if (result.length === 5) break
  }
  return result
}
