import { useState } from 'react'
import type { Mutation } from '../features/tasks/api'
import { listTags, tagTask, taskTags } from '../features/tasks/tags'
import type { Task } from '../features/tasks/types'
import { useResource } from '../lib/useResource'

export function TagEditor({ task, onChanged }: { task: Task; onChanged: (result: Mutation) => Promise<void> }) {
  const tags = useResource(listTags)
  const [name, setName] = useState('')
  const [color, setColor] = useState('#38bdf8')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const existing = tags.value?.find(t => t.name === name.trim())

  async function change(value: string, remove: boolean) {
    if (busy || !value) return
    setBusy(true)
    setError('')
    try {
      const result = await tagTask(task.id, task.revision, value, remove || existing ? undefined : color, remove)
      if (!remove) setName('')
      await Promise.all([onChanged(result), tags.refresh()])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Tag change failed.')
    } finally { setBusy(false) }
  }

  return <section className="tag-editor" aria-label="Task tags">
    <div className="inline-actions">
      <strong>Tags</strong>
      {taskTags(task).map(tag => <button key={tag.id} className="button" disabled={busy}
        style={{ borderColor: tag.color ?? undefined }} aria-label={'Remove tag ' + tag.name}
        onClick={() => void change(tag.name, true)}>#{tag.name} ×</button>)}
    </div>
    <form className="layout-line" onSubmit={e => { e.preventDefault(); void change(name.trim(), false) }}>
      <input className="field" placeholder="Existing or new tag" aria-label="Tag name" list="task-tags"
        value={name} onChange={e => setName(e.target.value)} maxLength={64} disabled={busy} />
      <datalist id="task-tags">{tags.value?.map(tag => <option key={tag.id} value={tag.name} />)}</datalist>
      <input aria-label="New tag color" type="color" value={existing?.color ?? color}
        disabled={busy || !!existing} onChange={e => setColor(e.target.value)} />
      <button className="button" disabled={busy || !name.trim()}>Add tag</button>
    </form>
    {(error || tags.error) && <p role="alert">{error || tags.error}</p>}
  </section>
}
