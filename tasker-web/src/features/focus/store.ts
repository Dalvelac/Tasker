import { focusKey, parseSession, prepare, settle, startLinked, toggle, type Session } from './session'
import type { Task } from '../tasks/types'

let memory: Session | undefined
export function readSession(): Session {
  if (memory) return memory
  try { return parseSession(localStorage.getItem(focusKey)) }
  catch { return parseSession(null) }
}

export function persist(next: Session) {
  try {
    localStorage.setItem(focusKey, JSON.stringify(next))
    memory = undefined
  } catch { memory = next }
  window.dispatchEvent(new Event('tasker:focus-change'))
}

export function volatileSession() { return !!memory }

export function runFocus(action: 'toggle' | 'stop' | 'break' | 'task', task?: Task) {
  const s = settle(readSession())
  if (action === 'toggle') persist(toggle(s))
  else {
    if (action === 'stop' && !s.started) return false
    if (s.started && !window.confirm('End this session and record the time so far?')) return false
    if (action === 'task' && task) persist(startLinked(s, task))
    else if (action === 'break') persist(toggle(prepare(s, 'break', s.rest)))
    else if (action === 'stop') persist(prepare(s, s.phase, s.duration))
  }
  return true
}
