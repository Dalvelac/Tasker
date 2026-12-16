import { isActionable } from '../../../shared/planner.ts'
import { clockMinutes, MINUTES_PER_DAY, taskIntervalOnDay } from '../../../shared/schedule.ts'
import type { Task } from '../tasks/types'
import { firstDay, forDay, lastDay, type Commitment } from './google.ts'

type Interval = { start: number; end: number; task?: number }
export type Suggestion = { task: Task; start: string; end: string }
const weight = { urgent: 0, high: 1, normal: 2, low: 3 }
const clock = (value: number) => String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0')
const localMinute = (stamp: string) => {
  const d = new Date(stamp)
  return d.getHours() * 60 + d.getMinutes() + (d.getSeconds() + d.getMilliseconds() / 1000) / 60
}

export function commitments(tasks: Task[], events: Commitment[], date: string): Interval[] {
  const result: Interval[] = []
  for (const task of tasks) {
    const interval = taskIntervalOnDay(task, date)
    if (interval) result.push({ task: task.id, start: interval.start, end: interval.end })
  }
  for (const event of forDay(events, date)) {
    if (!event.busy) continue
    const start = event.allDay || firstDay(event) !== date ? 0 : Math.floor(localMinute(event.start))
    const end = event.allDay || lastDay(event) !== date ? MINUTES_PER_DAY : Math.ceil(localMinute(event.end)) || MINUTES_PER_DAY
    result.push({ start, end })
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
