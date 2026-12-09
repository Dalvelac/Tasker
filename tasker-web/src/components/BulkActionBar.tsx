import { useState } from 'react'
import type { Section } from '../features/sections/types'
import type { BulkTaskAction } from '../features/tasks/api'
import type { TaskPriority } from '../features/tasks/types'
import { addDays, todayKey } from '../lib/dates'

type BulkActionBarProps = {
  count: number
  sections: Section[]
  busy: boolean
  onAction: (
    action: BulkTaskAction,
    options?: { date?: string; section_id?: number | null; priority?: TaskPriority },
  ) => Promise<void>
  onClear: () => void
}

export function BulkActionBar({ count, sections, busy, onAction, onClear }: BulkActionBarProps) {
  const [customDate, setCustomDate] = useState('')
  if (count === 0) return null

  const today = todayKey()
  const tomorrow = addDays(today, 1)

  return (
    <div className="bulk-bar" role="region" aria-label="Bulk task actions">
      <strong className="bulk-bar__count">{count} selected</strong>
      <div className="bulk-bar__actions">
        <button className="button button--primary" disabled={busy} type="button" onClick={() => void onAction('complete')}>
          Complete
        </button>
        <button className="button" disabled={busy} type="button" onClick={() => void onAction('reopen')}>
          Reopen
        </button>
        <button className="button" disabled={busy} type="button" onClick={() => void onAction('reschedule', { date: today })}>
          Today
        </button>
        <button className="button" disabled={busy} type="button" onClick={() => void onAction('reschedule', { date: tomorrow })}>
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
        <button className="button" disabled={busy} type="button" onClick={() => void onAction('clear_date')}>
          Clear date
        </button>
        <select
          aria-label="Bulk set priority"
          className="select"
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
          className="select"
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
        <button className="button" disabled={busy} type="button" onClick={() => void onAction('duplicate')}>
          Duplicate
        </button>
        <button
          className="button button--danger"
          disabled={busy}
          type="button"
          onClick={() => {
            if (window.confirm(`Delete ${count} selected task${count === 1 ? '' : 's'}? You can undo or restore from Trash.`)) {
              void onAction('delete')
            }
          }}
        >
          Delete
        </button>
        <button className="button button--ghost" type="button" onClick={onClear}>
          Clear
        </button>
      </div>
    </div>
  )
}
