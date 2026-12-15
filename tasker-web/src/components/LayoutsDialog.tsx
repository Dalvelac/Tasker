import { useRef, useState } from 'react'
import { navigationItems } from '../app/navigation'
import { MAX_LAYOUT_NAME, MAX_LAYOUTS } from '../features/config/store'
import type { TaskerConfig, WorkspaceLayout } from '../features/config/types'
import type { Section } from '../features/sections/types'
import { Dialog } from './Dialog'

type Props = {
  config: TaskerConfig
  sections: Section[]
  snapshot: Omit<WorkspaceLayout, 'name' | 'id'>
  onSwitch: (layout: WorkspaceLayout) => void
  onSave: (items: WorkspaceLayout[], active: string | null) => void
  onSidebar: (sidebar: TaskerConfig['sidebar']) => void
  onClose: () => void
}

function toggle<T>(values: T[], id: T) {
  return values.includes(id) ? values.filter(v => v !== id) : [...values, id]
}

export function LayoutsDialog({ config, snapshot, sections, onSwitch, onSave, onSidebar, onClose }: Props) {
  const { layouts, activeLayoutId, sidebar } = config
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<WorkspaceLayout | null>(null)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const full = layouts.length >= MAX_LAYOUTS

  function edit(item: WorkspaceLayout | null) {
    setEditing(item)
    setName(item?.name ?? '')
    setError('')
    input.current?.focus()
  }

  function taken(value: string, except?: string) {
    return layouts.some(l => l.id !== except && l.name.toLowerCase() === value.toLowerCase())
  }

  function save() {
    const value = name.trim().normalize('NFC')
    if (!value || value.length > MAX_LAYOUT_NAME) return setError('Enter a name of 1–64 characters.')
    if (taken(value, editing?.id)) return setError('That layout name is already in use.')
    if (editing) {
      onSave(layouts.map(l => l.id === editing.id ? { ...l, name: value } : l), activeLayoutId)
    } else {
      if (full) return setError('Remove a layout before saving another.')
      const id = crypto.randomUUID()
      onSave([...layouts, { ...snapshot, name: value, id }], id)
    }
    edit(null)
  }

  function duplicate(item: WorkspaceLayout) {
    let n = 1
    let copy: string
    do {
      const suffix = n === 1 ? ' copy' : ' copy ' + n
      copy = item.name.slice(0, MAX_LAYOUT_NAME - suffix.length) + suffix
      n++
    } while (taken(copy))
    onSave([...layouts, { ...item, id: crypto.randomUUID(), name: copy }], activeLayoutId)
  }

  return <Dialog wide label="Workspace layouts" onClose={onClose}>
    <div className="modal-header">
      <h2 className="modal-title">Workspace layouts</h2>
      <button className="button" onClick={onClose}>Close</button>
    </div>
    <form className="layout-line" onSubmit={e => { e.preventDefault(); save() }}>
      <input ref={input} className="field" placeholder="Layout name" aria-label="Layout name" data-initial-focus
        value={name} maxLength={MAX_LAYOUT_NAME} onChange={e => setName(e.target.value)} />
      <button className="button button--primary" disabled={!editing && full}>{editing ? 'Save name' : 'Save layout'}</button>
      {editing && <button className="button" type="button" onClick={() => edit(null)}>Cancel</button>}
    </form>
    {error && <p role="alert">{error}</p>}
    {full && <p>All {MAX_LAYOUTS} layouts are in use.</p>}
    <details className="layout-options">
      <summary>Sidebar visibility</summary>
      <p>Changes apply now. Save or update a layout to keep them in that snapshot.</p>
      <div>
        {navigationItems.map(({ id, label }) => <label key={id}>
          <input type="checkbox" aria-label={'Show view ' + label} checked={!sidebar.hiddenViews.includes(id)}
            onChange={() => onSidebar({ ...sidebar, hiddenViews: toggle(sidebar.hiddenViews, id) })} /> {label}
        </label>)}
      </div>
      <div>
        {sections.filter(s => !s.archived && (!s.is_vault || s.pending_count)).map(s => <label key={s.id}>
          <input type="checkbox" aria-label={'Show section ' + s.name} checked={!sidebar.hiddenSectionIds.includes(s.id)}
            onChange={() => onSidebar({ ...sidebar, hiddenSectionIds: toggle(sidebar.hiddenSectionIds, s.id) })} /> {s.name}
        </label>)}
      </div>
    </details>
    {!layouts.length && <p>Save the current panes, filters and sidebar as a layout.</p>}
    {layouts.map(l => <div key={l.id} className="layout-line layout-entry">
      <button className="button" aria-label={'Switch to ' + l.name} aria-current={l.id === activeLayoutId}
        onClick={() => onSwitch(l)}>
        {l.name}
        <small>{l.view}{l.workspace.splitEnabled && ' + ' + l.workspace.secondaryView + ' · ' + Math.round(l.workspace.splitRatio * 100) + '%'}</small>
      </button>
      <button className="button" aria-label={'Update ' + l.name} onClick={() => {
        if (window.confirm('Replace “' + l.name + '” with the current layout?'))
          onSave(layouts.map(item => item === l ? { ...snapshot, id: l.id, name: l.name } : item), l.id)
      }}>Update</button>
      <button className="button" aria-label={'Rename ' + l.name} onClick={() => edit(l)}>Rename</button>
      <button className="button" aria-label={'Duplicate ' + l.name} disabled={full} onClick={() => duplicate(l)}>Duplicate</button>
      <button className="button" aria-label={'Delete ' + l.name} onClick={() => {
        if (!window.confirm('Delete layout “' + l.name + '”? Tasks and notes will stay in place.')) return
        if (editing?.id === l.id) edit(null)
        onSave(layouts.filter(item => item !== l), activeLayoutId === l.id ? null : activeLayoutId)
      }}>Delete</button>
    </div>)}
  </Dialog>
}
