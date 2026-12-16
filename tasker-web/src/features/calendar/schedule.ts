import { isActionable } from '../../../shared/planner.ts'
import type { Task } from '../tasks/types'
import { getTaskDurationMinutes } from '../tasks/utils.ts'
import { firstDay, forDay, lastDay, type Commitment } from './google.ts'

type Interval = { start: number; end: number; task?: number }
export type Suggestion = { task: Task; start: string; end: string }
const weight = { urgent: 0, high: 1, normal: 2, low: 3 }
const minutes = (clock: string) => Number(clock.slice(0,2)) * 60 + Number(clock.slice(3,5))
const clock = (value: number) => String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0')
const localMinute = (stamp: string) => {
  const d = new Date(stamp)
  return d.getHours() * 60 + d.getMinutes() + (d.getSeconds() + d.getMilliseconds() / 1000) / 60
}

export function commitments(tasks: Task[], events: Commitment[], date: string): Interval[] {
  const result: Interval[] = []
  for (const task of tasks) {
    if (task.date !== date || task.status === 'cancelled' || task.status === 'done' || task.kind === 'note') continue
    if (task.is_all_day) result.push({ task: task.id, start: 0, end: 1440 })
    else if (task.start_time) {
      const start = minutes(task.start_time)
      result.push({ task: task.id, start, end: start + (getTaskDurationMinutes(task) || 30) })
    }
  }
  for (const event of forDay(events, date)) {
    if (!event.busy) continue
    const start = event.allDay || firstDay(event) !== date ? 0 : Math.floor(localMinute(event.start))
    const end = event.allDay || lastDay(event) !== date ? 1440 : Math.ceil(localMinute(event.end)) || 1440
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
  const start = Math.max(minutes(from), earliest)
  const end = minutes(until)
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
