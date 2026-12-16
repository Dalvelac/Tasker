import { useState } from 'react'
import { notePathKey } from '../../shared/notePathKey'
import { allocateUniqueImportPath, parseObsidianImport, type ImportedMarkdownNote } from '../features/import/obsidian'
import { getTask, listTasks } from '../features/tasks/api'
import type { Task } from '../features/tasks/types'
import { apiRequest } from '../lib/api'
import { plural } from '../lib/format'
import { useResource } from '../lib/useResource'
import { Dialog } from './Dialog'

type Choice = 'skip' | 'replace' | 'merge' | 'create'
type Row = { incoming: ImportedMarkdownNote; existing?: Task; duplicate: boolean; copy: string }
async function review(files: File[], sectionId: number) {
  const { notes } = await parseObsidianImport(files)
  if (notes.length > 20 || new TextEncoder().encode(notes.map(n => n.content).join('')).length > 1_000_000)
    throw new Error('Review up to 20 files and 1 MB at a time. Split this selection or use resumable Add files.')
  const vault = await listTasks({ sectionId, kind: 'vault', summary: true, includeDone: true })
  const paths = new Map(vault.filter(t => t.source_path).map(t => [notePathKey(t.source_path!), t]))
  const occupied = new Set([...paths.keys(), ...notes.map(n => notePathKey(n.path))])
  const seen = new Set<string>()
  const rows: Row[] = []
  for (const incoming of notes) {
    const key = notePathKey(incoming.path)
    const duplicate = seen.has(key)
    seen.add(key)
    const match = paths.get(key)
    const existing = match ? await getTask(match.id) : undefined
    if (existing && (existing.section_id !== sectionId || notePathKey(existing.source_path ?? '') !== key))
      throw new Error('A note moved. Review the files again.')
    const copy = existing || duplicate ? allocateUniqueImportPath(incoming.path, occupied) : incoming.path
    rows.push({ incoming, existing, duplicate, copy })
  }
  return rows
}

function plan(row: Row, choice: Choice) {
  const { existing, incoming, copy } = row
  if (choice === 'skip') return []
  if (choice === 'create') return [{ ...incoming, path: copy }]
  if (!existing || row.duplicate || existing.kind !== 'note') return []
  const merge = choice === 'merge'
  return [{ id: existing.id, revision: existing.revision, path: existing.source_path!,
    title: merge ? existing.title : incoming.title,
    content: merge ? [existing.notes, incoming.content].filter(Boolean).join('\n\n---\n\n') : incoming.content }]
}

export function MarkdownReview({ files, sectionId, tasks, onClose, onSaved }: {
  files: File[]; sectionId: number; tasks: Task[]; onClose: () => void; onSaved: (tokens: string[]) => Promise<void>
}) {
  const [load] = useState(() => () => review(files,sectionId))
  const { value, error } = useResource(load)
  const [choices, setChoices] = useState<Record<number, Choice>>({})
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const choice = (r: Row, i: number) => choices[i] ?? (r.existing || r.duplicate ? 'skip' : 'create')
  const changes = (value ?? []).flatMap((r,i) => plan(r, choice(r,i)))

  async function save() {
    if (saving || !changes.length || failure) return
    setSaving(true)
    try {
      const result = await apiRequest<{undoTokens:string[]}>('/api/markdown', {
        method: 'POST', body: JSON.stringify({ sectionId, changes }),
      })
      await onSaved(result.undoTokens)
      onClose()
    } catch (e) {
      setFailure((e instanceof Error ? e.message : 'Import could not be confirmed.') + ' Reload the folder before retrying.')
      setSaving(false)
    }
  }

  return <Dialog wide label="Review Markdown import" onClose={() => { if (!saving) onClose() }}>
    <div className="modal-header">
      <h2 className="modal-title">Review Markdown import</h2>
      <button className="button" disabled={saving} onClick={onClose}>Cancel</button>
    </div>
    {!value && !error && <p role="status">Comparing files…</p>}
    {value?.map((row, i) => {
      const { existing, incoming, duplicate, copy } = row
      const identical = existing && existing.notes === incoming.content && existing.title === incoming.title
      const matching = tasks.filter(task => task.title.toLowerCase() === incoming.title.toLowerCase())
      const operation = choice(row,i)
      return <section className="import-review" key={i}>
        <strong>{incoming.path} · {duplicate ? 'Repeated path' : identical ? 'Identical' : existing ? 'Conflict' : 'New'}</strong>
        <select className="select" aria-label={'Action for ' + incoming.path} disabled={saving}
          value={operation} onChange={e => setChoices({ ...choices, [i]: e.target.value as Choice })}>
          <option value="skip">Skip</option>
          <option value="create">Create {copy}</option>
          {existing?.kind === 'note' && !duplicate && <>
            <option value="replace">Replace existing note</option>
            {!identical && <option value="merge">Merge · append incoming</option>}
          </>}
        </select>
        {!!matching.length && <p>Matching planner title · {matching.map(t => '#' + t.id + ' ' + t.title).join(', ')}. Tasks stay unchanged.</p>}
        <div className="import-compare">
          {existing && <div>Existing · {existing.title}<pre>{existing.notes}</pre></div>}
          <div>Incoming · {incoming.title}<pre>{incoming.content}</pre></div>
        </div>
        {operation === 'merge' && <details><summary>Merged result</summary><pre>{plan(row,operation)[0].content}</pre></details>}
      </section>
    })}
    {(error || failure) && <p role="alert">{error || failure}</p>}
    <button className="button button--primary" disabled={!changes.length || saving || !!failure} onClick={() => void save()}>
      Apply {plural(changes.length, 'change')}
    </button>
  </Dialog>
}
