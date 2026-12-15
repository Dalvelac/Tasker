import type { Task } from '../tasks/types'

type Link = { id: number; created: string } | null
export type FocusEntry = {
  task: Link
  phase: 'work' | 'break'
  outcome: 'completed' | 'interrupted'
  seconds: number
  ended: number
}
export type Session = {
  duration: number
  remaining: number
  deadline: number | null
  work: number
  rest: number
  phase: FocusEntry['phase']
  started: boolean
  task: Link
  history: FocusEntry[]
}
export const focusKey = 'tasker.focus.v1'
export const maxCustomMinutes = 720
const defaultSession: Session = {
  duration: 1800, remaining: 1800, deadline: null, work: 1800, rest: 300,
  phase: 'work', started: false, task: null, history: [],
}
const validSeconds = (v: number) => Number.isInteger(v) && v > 0 && v <= maxCustomMinutes * 60
const validLink = (task: Link) => !task || (Number.isSafeInteger(task.id) && typeof task.created === 'string')

export function parseSession(raw: string | null): Session {
  try {
    const s = JSON.parse(raw ?? 'null')
    if (!s || !validSeconds(s.duration) || !Number.isInteger(s.remaining) || s.remaining < 0 ||
      s.remaining > s.duration || !(s.deadline === null || Number.isFinite(s.deadline))) return defaultSession
    return {
      duration: s.duration, remaining: s.remaining, deadline: s.deadline,
      work: validSeconds(s.work) ? s.work : s.duration,
      rest: validSeconds(s.rest) ? s.rest : 300,
      task: s.task && validLink(s.task) ? s.task : null,
      phase: s.phase === 'break' ? 'break' : 'work',
      started: s.deadline !== null || s.started === true || (s.remaining > 0 && s.remaining < s.duration),
      history: Array.isArray(s.history) ? s.history.filter((h: FocusEntry) =>
        h && validLink(h.task) && ['work', 'break'].includes(h.phase) &&
        ['completed', 'interrupted'].includes(h.outcome) && Number.isFinite(h.ended) &&
        Number.isInteger(h.seconds) && h.seconds >= 0 && h.seconds <= maxCustomMinutes * 60) : [],
    }
  } catch { return defaultSession }
}

export function timeLeft(session: Session, now = Date.now()) {
  return session.deadline === null ? session.remaining :
    Math.max(0, Math.min(session.remaining, Math.ceil((session.deadline - now) / 1000)))
}

export function settle(s: Session, interrupt = false, now = Date.now()): Session {
  const remaining = timeLeft(s, now)
  if (!s.started || (remaining && !interrupt)) return s
  const entry: FocusEntry = {
    task: s.task, phase: s.phase, seconds: s.duration - remaining,
    ended: !remaining && s.deadline !== null ? s.deadline : now,
    outcome: remaining ? 'interrupted' : 'completed',
  }
  return { ...s, deadline: null, remaining: remaining ? s.duration : 0, started: false, history: [entry, ...s.history] }
}

export function toggle(s: Session, now = Date.now()): Session {
  s = settle(s, false, now)
  const remaining = timeLeft(s, now) || s.duration
  return { ...s, started: true, remaining, deadline: s.deadline === null ? now + remaining * 1000 : null }
}

export function prepare(s: Session, phase: Session['phase'], seconds: number, now = Date.now()): Session {
  if (!validSeconds(seconds)) return s
  return { ...settle(s, true, now), phase, [phase === 'work' ? 'work' : 'rest']: seconds,
    deadline: null, remaining: seconds, duration: seconds, started: false }
}

export function startLinked(s: Session, task: Pick<Task, 'id' | 'created_at'>, now = Date.now()): Session {
  return toggle({ ...prepare(s, 'work', s.work, now), task: { id: task.id, created: task.created_at } }, now)
}

export function focusTotals(entries: FocusEntry[]) {
  const tasks = new Map<string, { task: Link; seconds: number }>()
  let seconds = 0, completed = 0, interrupted = 0
  for (const entry of entries) {
    if (entry.phase !== 'work') continue
    seconds += entry.seconds
    if (entry.outcome === 'completed') completed++
    else interrupted++
    const key = entry.task ? entry.task.id + '/' + entry.task.created : ''
    tasks.set(key, { task: entry.task, seconds: (tasks.get(key)?.seconds ?? 0) + entry.seconds })
  }
  return { seconds, completed, interrupted, tasks: [...tasks.values()].sort((a,b) => b.seconds - a.seconds) }
}
