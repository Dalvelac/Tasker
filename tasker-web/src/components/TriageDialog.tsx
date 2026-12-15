import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { matchKeySequence, normalizeChord } from '../features/actions/keyEngine'
import type { ActionId } from '../features/actions/registry'
import type { Section } from '../features/sections/types'
import { bulkTasks, type BulkTaskAction } from '../features/tasks/api'
import { listTags, tagTask, taskTags, type Tag } from '../features/tasks/tags'
import type { Task, TaskPriority } from '../features/tasks/types'
import { sortTasks } from '../features/tasks/utils'
import { addDays } from '../lib/dates'
import { Dialog } from './Dialog'

type Props = {
  tasks: Task[]
  sections: Section[]
  today: string
  bindings: Record<ActionId, string | null>
  onClose: () => void
  onRefresh: () => Promise<void>
  onRemember: (tokens: string[], label: string) => void
  onUndo: () => Promise<boolean>
}

const priorities: TaskPriority[] = ['low', 'normal', 'high', 'urgent']

export function TriageDialog({ tasks, sections, today, bindings, onClose, onRefresh, onRemember, onUndo }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const filing = useRef<HTMLSelectElement>(null)
  const pending = useRef({ keys: [] as string[], expires: 0 })
  const [tags, setTags] = useState<Tag[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [marked, setMarked] = useState<number[]>([])
  const [history, setHistory] = useState<number[][]>([])
  const [cursor, setCursor] = useState<number>()
  const [processed, setProcessed] = useState<number[]>([])
  const [order] = useState(() => sortTasks(tasks.filter(inbox)).map(t => t.id))
  const available = new Map(tasks.filter(inbox).map(t => [t.id, t]))
  const handled = new Set(processed)
  const queue = order.filter(id => !handled.has(id) && available.has(id))
  const index = Math.max(0, queue.indexOf(cursor ?? -1))
  const current = available.get(queue[index])
  const targets = marked.length ? marked : queue.slice(index, index + 1)
  const selected = marked.includes(queue[index])

  useEffect(() => { void listTags().then(setTags).catch(() => setError('Could not load tag suggestions.')) }, [])

  function inbox(task: Task) { return task.section_id === null && task.status !== 'done' }
  function move(delta: number) {
    setCursor(queue[(index + delta + queue.length) % queue.length])
    panel.current?.focus()
  }

  async function undo() {
    const ids = history.at(-1)
    if (!ids || busy) return
    setBusy(true)
    if (await onUndo()) {
      setProcessed(items => items.filter(id => !ids.includes(id)))
      setCursor(ids[0])
      setMarked([])
      setHistory(history.slice(0, -1))
      setError('')
    } else setError('Undo could not finish. Check for changes before retrying.')
    setBusy(false)
    panel.current?.focus()
  }

  async function apply(action: BulkTaskAction | 'tag', options: Parameters<typeof bulkTasks>[2] = {}) {
    if (busy || !targets.length) return
    if (targets.some(id => !queue.includes(id))) {
      setError('Selection changed. Clear the marks and review the queue.')
      return
    }
    const tokens: string[] = []
    const done: number[] = []
    setBusy(true)
    setError('')
    try {
      if (action === 'tag') {
        for (const id of targets) {
          const result = await tagTask(id, available.get(id)!.revision, name.trim())
          if (result.undoToken) tokens.push(result.undoToken)
          done.push(id)
        }
        setName('')
        void listTags().then(setTags).catch(() => {})
      } else {
        const revisions = Object.fromEntries(targets.map(id => [id, available.get(id)!.revision]))
        const result = await bulkTasks(targets, action, { ...options, revisions })
        tokens.push(...result.undoTokens)
        done.push(...result.ids)
        if (result.errors.length) setError(result.errors.length + ' left unchanged. ' + result.errors[0].error)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save. Review the remaining tasks.')
    } finally {
      if (tokens.length) {
        onRemember(tokens, 'triage (' + tokens.length + ')')
        setHistory(items => [...items.slice(-9), done])
      }
      setProcessed(items => [...items, ...done])
      setMarked(items => items.filter(id => !done.includes(id)))
      setCursor([...queue.slice(index), ...queue.slice(0, index)].find(id => !done.includes(id)))
      await onRefresh().catch(() => setError('Could not refresh the planner. Reload before continuing.'))
      setBusy(false)
      panel.current?.focus()
    }
  }

  const commands: Partial<Record<ActionId, () => void>> = {
    'task.undo': () => void undo(),
    'task.focusNext': () => move(1),
    'task.focusPrev': () => move(-1),
    'selection.toggle': () => {
      if (!selected && marked.length === 200) { setError('Mark up to 200 tasks at a time.'); return }
      setMarked(selected ? marked.filter(id => id !== queue[index]) : [...marked, queue[index]])
      move(1)
    },
    'selection.clear': () => setMarked([]),
    'task.moveSection': () => filing.current?.focus(),
    'task.moveToday': () => void apply('reschedule', { date: today }),
    'task.moveTomorrow': () => void apply('reschedule', { date: addDays(today, 1) }),
    'task.priorityCycle': () => void apply('set_priority', {
      priority: priorities[(priorities.indexOf(available.get(targets[0])?.priority ?? 'normal') + 1) % priorities.length],
    }),
    'task.complete': () => void apply('complete'),
    'task.delete': () => void apply('delete'),
  }

  function keydown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.repeat || busy) return
    if ((event.target as Element).closest('input,select,textarea')) {
      if (event.key === 'Escape') { event.preventDefault(); panel.current?.focus() }
      return
    }
    if ((event.target as Element).closest('button') && [' ', 'Enter'].includes(event.key)) return
    const key = normalizeChord(event)
    if (!key) return
    const now = Date.now()
    const keys = pending.current.expires > now ? pending.current.keys : []
    const match = matchKeySequence([...keys, key], bindings)
    pending.current = { keys: [], expires: 0 }
    if (match.status === 'prefix') {
      event.preventDefault()
      pending.current = { keys: match.pending, expires: now + 900 }
    } else if (match.status === 'exact' && commands[match.actionId]) {
      if (match.actionId === 'selection.clear' && !marked.length) return
      if (match.actionId !== 'task.undo' && !current) return
      event.preventDefault()
      commands[match.actionId]!()
    }
  }

  function button(id: ActionId, title: string, disabled = false) {
    return <button className="button" disabled={busy || disabled} onClick={commands[id]}>
      {title} {bindings[id] && <kbd>{bindings[id]}</kbd>}
    </button>
  }

  return <Dialog label="Inbox triage" onClose={() => { if (!busy) onClose() }}>
    <div className="triage" onKeyDown={keydown} tabIndex={-1} data-initial-focus aria-busy={busy}>
      <div className="modal-header">
        <h2 className="modal-title">Inbox triage</h2>
        <button className="button" disabled={busy} onClick={onClose}>Close</button>
      </div>
      <div aria-live="polite">
        <h3>{current?.title ?? 'Queue complete'}</h3>
        {current && <p>{current.date ?? 'Unscheduled'} · {current.priority} {taskTags(current).map(t => ' #' + t.name)}</p>}
      </div>
      {current && <>
        <div className="triage-row">
          {button('task.focusPrev', 'Previous')}
          {button('task.focusNext', 'Next')}
          {button('selection.toggle', selected ? 'Unmark' : 'Mark')}
          <span>{index + 1} / {queue.length} left</span>
        </div>
        {marked.length > 0 && <div className="triage-row" role="status">Apply to {marked.length} marked {button('selection.clear', 'Clear')}</div>}
        <div className="triage-row">
          {button('task.moveToday', 'Today')}
          {button('task.moveTomorrow', 'Tomorrow')}
          {button('task.priorityCycle', 'Priority ↑')}
        </div>
        <div className="triage-row">
          <select ref={filing} className="select" aria-label="File in section" disabled={busy} value=""
            onChange={e => { if (e.target.value) void apply('move_section', { section_id: Number(e.target.value) }) }}>
            <option value="">File in section {bindings['task.moveSection']}</option>
            {sections.filter(s => !s.archived && !s.is_vault).map(s => <option value={s.id} key={s.id}>{s.name}</option>)}
          </select>
          <form onSubmit={e => { e.preventDefault(); if (name.trim()) void apply('tag') }}>
            <input className="field" placeholder="Tag name" aria-label="Tag name" maxLength={64} disabled={busy}
              value={name} onChange={e => setName(e.target.value)} list="triage-tags" />
            <datalist id="triage-tags">{tags.map(t => <option key={t.id} value={t.name} />)}</datalist>
            <button className="button" disabled={busy || !name.trim()}>Tag</button>
          </form>
        </div>
      </>}
      <div className="triage-row">
        {current && button('task.complete', 'Complete')}
        {current && button('task.delete', 'Delete')}
        {button('task.undo', 'Undo', !history.length)}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  </Dialog>
}
