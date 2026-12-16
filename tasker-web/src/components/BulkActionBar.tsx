import { useState } from 'react'
import type { Section } from '../features/sections/types'
import type { BulkTaskAction } from '../features/tasks/api'
import type { Task, TaskPriority } from '../features/tasks/types'
import { plural } from '../lib/format'
import { addDays, todayKey } from '../lib/dates'

type BulkActionBarProps = {
  selectedTasks: Task[]
  sections: Section[]
  busy: boolean
  onAction: (
    action: BulkTaskAction,
    options?: { date?: string; section_id?: number | null; priority?: TaskPriority },
  ) => Promise<void>
  onClear: () => void
}

export function BulkActionBar({ selectedTasks, sections, busy, onAction, onClear }: BulkActionBarProps) {
  const [customDate, setCustomDate] = useState('')
  const count = selectedTasks.length
  if (count < 2) return null

  const hasOpen = selectedTasks.some((t) => t.status !== 'done')
  const hasDone = selectedTasks.some((t) => t.status === 'done')
  const hasDated = selectedTasks.some((t) => Boolean(t.date))

  const today = todayKey()
  const tomorrow = addDays(today, 1)

  return (
    <div className="bulk-bar" role="region" aria-label="Bulk task actions">
      <strong className="bulk-bar__count">{count} selected</strong>
      <span className="bulk-bar__sep" aria-hidden="true" />
      <div className="bulk-bar__actions">
        {hasOpen && (
          <button
            className="button button--primary bulk-bar__btn"
            disabled={busy}
            type="button"
            onClick={() => void onAction('complete')}
          >
            Complete
          </button>
        )}
        {hasDone && (
          <button
            className="button bulk-bar__btn"
            disabled={busy}
            type="button"
            onClick={() => void onAction('reopen')}
          >
            Reopen
          </button>
        )}
        <span className="bulk-bar__sep" aria-hidden="true" />
        <button
          className="button bulk-bar__btn"
          disabled={busy}
          type="button"
          onClick={() => void onAction('reschedule', { date: today })}
        >
          Today
        </button>
        <button
          className="button bulk-bar__btn"
          disabled={busy}
          type="button"
          onClick={() => void onAction('reschedule', { date: tomorrow })}
        >
          Tomorrow
        </button>
        <input
          type="date"
          aria-label="Bulk reschedule date"
          className="field bulk-bar__date"
          value={customDate}
          disabled={busy}
          onChange={(e) => {
            const val = e.target.value
            setCustomDate(val)
            if (val) void onAction('reschedule', { date: val })
          }}
        />
        {hasDated && (
          <button
            className="button bulk-bar__btn"
            disabled={busy}
            type="button"
            onClick={() => void onAction('clear_date')}
          >
            Clear date
          </button>
        )}
        <span className="bulk-bar__sep" aria-hidden="true" />
        <select
          aria-label="Bulk set priority"
          className="select bulk-bar__select"
          disabled={busy}
          value=""
          onChange={(e) => {
            const priority = e.target.value as TaskPriority
            if (priority) void onAction('set_priority', { priority })
          }}
        >
          <option value="">Priority…</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="normal">Normal</option>
          <option value="low">Low</option>
        </select>
        <select
          aria-label="Bulk move to section"
          className="select bulk-bar__select"
          disabled={busy}
          value=""
          onChange={(e) => {
            const raw = e.target.value
            if (!raw) return
            void onAction('move_section', { section_id: raw === 'inbox' ? null : Number(raw) })
          }}
        >
          <option value="">Move to…</option>
          <option value="inbox">Inbox</option>
          {sections
            .filter((s) => !s.archived)
            .map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.name}
              </option>
            ))}
        </select>
        <span className="bulk-bar__sep" aria-hidden="true" />
        <button
          className="button bulk-bar__btn"
          disabled={busy}
          type="button"
          onClick={() => void onAction('duplicate')}
        >
          Duplicate
        </button>
        <button
          className="button button--danger bulk-bar__btn"
          disabled={busy}
          type="button"
          onClick={() => {
            if (window.confirm(`Delete ${plural(count, 'selected task')}? You can undo or restore from Trash.`)) {
              void onAction('delete')
            }
          }}
        >
          Delete
        </button>
        <button className="button button--ghost bulk-bar__btn" type="button" onClick={onClear}>
          Clear
        </button>
      </div>
    </div>
  )
}
