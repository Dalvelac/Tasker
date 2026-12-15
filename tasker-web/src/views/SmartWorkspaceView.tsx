import { useMemo, useState, type FormEvent } from 'react'
import { EmptyState } from '../components/EmptyState'
import { listTags } from '../features/tasks/tags'
import { useResource } from '../lib/useResource'
import { TaskCard } from '../components/TaskCard'
import type { SmartWorkspace, SmartWorkspaceFilter } from '../features/config/types'
import type { Section } from '../features/sections/types'
import type { Task, TaskInput, TaskPriority, TaskStatus } from '../features/tasks/types'
import {
  buildUpdatedSmartFilters,
  evaluateSmartWorkspace,
} from '../features/workspaces/smartFilter'

type SmartWorkspaceViewProps = {
  workspace: SmartWorkspace | null
  allWorkspaces: SmartWorkspace[]
  sections: Section[]
  tasks: Task[]
  selectedIds?: Set<number>
  onToggleSelect?: (id: number) => void
  onSaveWorkspace: (ws: SmartWorkspace) => void
  onDeleteWorkspace: (id: string) => void
  onSelectWorkspace: (id: string) => void
  onDeleteTask: (id: number, revision?: number) => Promise<void>
  onToggleTask: (id: number, seen?: Task) => Promise<void>
  onUpdateTask: (id: number, input: TaskInput) => Promise<void>
}

function toggle<T>(selected: T[], item: T) {
  return selected.includes(item) ? selected.filter(value => value !== item) : [...selected, item]
}

export function SmartWorkspaceView({
  workspace,
  allWorkspaces,
  sections,
  tasks,
  selectedIds,
  onToggleSelect,
  onSaveWorkspace,
  onDeleteWorkspace,
  onSelectWorkspace,
  onDeleteTask,
  onToggleTask,
  onUpdateTask,
}: SmartWorkspaceViewProps) {
  const active = workspace ?? allWorkspaces[0] ?? null
  const [editing, setEditing] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftIcon, setDraftIcon] = useState('⚡')
  const [draftColor, setDraftColor] = useState('#38BDF8')
  const [draftDateWindow, setDraftDateWindow] = useState<NonNullable<SmartWorkspaceFilter['dateWindow']>>('all')
  const [draftPriorities, setDraftPriorities] = useState<TaskPriority[]>([])
  const [draftSections, setDraftSections] = useState<number[]>([])
  const [draftTags, setDraftTags] = useState<string[]>([])
  const [draftStatuses, setDraftStatuses] = useState<TaskStatus[]>([])
  const tags = useResource(listTags, editing)
  const [draftMaxMins, setDraftMaxMins] = useState('')
  const [draftQuery, setDraftQuery] = useState('')
  const [draftHasLinkedNote, setDraftHasLinkedNote] = useState(false)
  const [draftBaseFilters, setDraftBaseFilters] = useState<SmartWorkspaceFilter | undefined>(undefined)
  const [draftSort, setDraftSort] = useState<SmartWorkspace['sortBy']>('default')
  const [draftGroup, setDraftGroup] = useState<SmartWorkspace['groupBy']>('none')
  const [draftId, setDraftId] = useState<string | null>(null)

  const matched = useMemo(() => (active ? evaluateSmartWorkspace(tasks, active) : []), [active, tasks])

  const grouped = useMemo(() => {
    if (!active || active.groupBy === 'none') return [['Matching tasks', matched] as const]
    const map = new Map<string, Task[]>()
    for (const task of matched) {
      const key =
        active.groupBy === 'section'
          ? (task.section_name ?? 'Inbox')
          : active.groupBy === 'priority'
            ? task.priority.toUpperCase()
            : (task.date ?? 'Unscheduled')
      const bucket = map.get(key) ?? []
      bucket.push(task)
      map.set(key, bucket)
    }
    return [...map.entries()]
  }, [active, matched])

  function openEditor(existing?: SmartWorkspace) {
    setDraftId(existing?.id ?? null)
    setDraftName(existing?.name ?? '')
    setDraftIcon(existing?.icon ?? '◈')
    setDraftColor(existing?.color ?? '#38BDF8')
    setDraftDateWindow(existing?.filters.dateWindow ?? 'all')
    setDraftPriorities(existing?.filters.priorities ?? [])
    setDraftSections(existing?.filters.sectionIds ?? [])
    setDraftStatuses(existing?.filters.statuses ?? [])
    setDraftTags(existing?.filters.tags ?? [])
    setDraftMaxMins(existing?.filters.maxDurationMinutes ? String(existing.filters.maxDurationMinutes) : '')
    setDraftQuery(existing?.filters.query ?? '')
    setDraftHasLinkedNote(Boolean(existing?.filters.hasLinkedNote))
    setDraftBaseFilters(existing?.filters)
    setDraftSort(existing?.sortBy ?? 'default')
    setDraftGroup(existing?.groupBy ?? 'none')
    setEditing(true)
  }

  function handleSave(e: FormEvent) {
    e.preventDefault()
    if (!draftName.trim()) return
    const id = draftId ?? `smart-${Date.now()}`
    const next: SmartWorkspace = {
      id,
      name: draftName.trim(),
      icon: draftIcon.trim() || '◈',
      color: draftColor,
      filters: buildUpdatedSmartFilters(draftBaseFilters, {
        dateWindow: draftDateWindow,
        priorities: draftPriorities,
        sectionIds: draftSections,
        statuses: draftStatuses,
        tags: draftTags,
        maxDurationMinutes: draftMaxMins,
        query: draftQuery,
        hasLinkedNote: draftHasLinkedNote,
      }),
      sortBy: draftSort,
      groupBy: draftGroup,
    }
    onSaveWorkspace(next)
    onSelectWorkspace(id)
    setEditing(false)
  }

  function togglePriority(p: TaskPriority) {
    setDraftPriorities((curr) => (curr.includes(p) ? curr.filter((x) => x !== p) : [...curr, p]))
  }

  return (
    <section className="view">
      <div className="view-header">
        <div>
          <p className="view-eyebrow" style={{ color: active?.color }}>
            Smart Workspace · {matched.length} matching
          </p>
          <h2 className="view-title">{active ? `${active.icon} ${active.name}` : 'Smart Workspaces'}</h2>
          <p className="view-description">
            Dynamic saved filter views with custom sorting and grouping.
          </p>
        </div>
        <div className="inline-actions">
          <button className="button button--primary" type="button" onClick={() => openEditor()}>
            New smart view
          </button>
          {active && (
            <>
              <button className="button" type="button" onClick={() => openEditor(active)}>
                Edit filter
              </button>
              <button
                className="button button--danger"
                type="button"
                onClick={() => {
                  if (window.confirm(`Delete smart view "${active.name}"? Tasks are not affected.`)) {
                    onDeleteWorkspace(active.id)
                  }
                }}
              >
                Delete
              </button>
            </>
          )}
        </div>
      </div>

      {editing && (
        <form className="card card--pad form-grid" onSubmit={handleSave}>
          <h3 className="card-title">{draftId ? 'Edit Smart Workspace' : 'Create Smart Workspace'}</h3>
          <div className="form-grid form-grid--columns">
            <label className="form-label">
              Name
              <input className="field" required value={draftName} onChange={(e) => setDraftName(e.target.value)} />
            </label>
            <label className="form-label">
              Icon
              <input className="field" value={draftIcon} onChange={(e) => setDraftIcon(e.target.value)} maxLength={4} />
            </label>
            <label className="form-label">
              Color
              <input className="field" type="color" value={draftColor} onChange={(e) => setDraftColor(e.target.value)} />
            </label>
          </div>
          <div className="form-grid form-grid--columns">
            <label className="form-label">
              Date window
              <select
                className="select"
                value={draftDateWindow}
                onChange={(e) => setDraftDateWindow(e.target.value as NonNullable<SmartWorkspaceFilter['dateWindow']>)}
              >
                <option value="all">Any date</option>
                <option value="overdue">Overdue</option>
                <option value="today">Today</option>
                <option value="week">Next 7 days</option>
                <option value="unscheduled">Unscheduled</option>
                <option value="dated">Has date</option>
              </select>
            </label>
            <label className="form-label">
              Max duration (minutes)
              <input
                className="field"
                type="number"
                min="1"
                placeholder="e.g. 30"
                value={draftMaxMins}
                onChange={(e) => setDraftMaxMins(e.target.value)}
              />
            </label>
          </div>
          <div className="form-grid form-grid--columns">
            <div className="form-label">
              Priorities
              <div className="inline-actions">
                {(['urgent', 'high', 'normal', 'low'] as TaskPriority[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`button ${draftPriorities.includes(p) ? 'button--primary' : ''}`}
                    aria-pressed={draftPriorities.includes(p)}
                    onClick={() => togglePriority(p)}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
            <label className="form-label">
              Keyword filter
              <input
                className="field"
                placeholder="Optional text match"
                value={draftQuery}
                onChange={(e) => setDraftQuery(e.target.value)}
              />
            </label>
          </div>
          <div className="form-grid form-grid--columns">
            <label className="settings-check">
              <input
                type="checkbox"
                checked={draftHasLinkedNote}
                onChange={(e) => setDraftHasLinkedNote(e.target.checked)}
              />
              <span>Only tasks linked to a Markdown note</span>
            </label>
          </div>
          <div className="filter-choices">
            <strong>Sections</strong>
            {[{ id: -1, name: 'Inbox' }, ...sections].map(s =>
              <button type="button" className="button" key={s.id} aria-pressed={draftSections.includes(s.id)}
                onClick={() => setDraftSections(toggle(draftSections, s.id))}>{s.name}</button>)}
          </div>
          <div className="filter-choices">
            <strong>Status</strong>
            {(['pending', 'in_progress', 'postponed', 'done', 'cancelled'] as TaskStatus[]).map(status =>
              <button type="button" className="button" key={status} aria-pressed={draftStatuses.includes(status)}
                onClick={() => setDraftStatuses(toggle(draftStatuses, status))}>{status.replace('_', ' ')}</button>)}
          </div>
          <div className="filter-choices">
            <strong>All tags</strong>
            {tags.error && <span role="alert">{tags.error}</span>}
            {tags.value?.length === 0 && !draftTags.length && <span>Add tags in task details.</span>}
            {[...new Set([...draftTags, ...(tags.value ?? []).map(t => t.name)])].map(name =>
              <button type="button" className="button" key={name} aria-pressed={draftTags.includes(name)}
                style={{ borderColor: tags.value?.find(t => t.name === name)?.color ?? undefined }}
                onClick={() => setDraftTags(toggle(draftTags, name))}>#{name}</button>)}
          </div>
          <div className="form-grid form-grid--columns">
            <label className="form-label">
              Sort by
              <select className="select" value={draftSort} onChange={(e) => setDraftSort(e.target.value as SmartWorkspace['sortBy'])}>
                <option value="default">Default (time & priority)</option>
                <option value="priority">Priority</option>
                <option value="date">Date</option>
                <option value="duration">Shortest duration</option>
                <option value="title">Title A–Z</option>
              </select>
            </label>
            <label className="form-label">
              Group by
              <select className="select" value={draftGroup} onChange={(e) => setDraftGroup(e.target.value as SmartWorkspace['groupBy'])}>
                <option value="none">No grouping</option>
                <option value="section">Section</option>
                <option value="priority">Priority</option>
                <option value="date">Date</option>
              </select>
            </label>
          </div>
          <div className="inline-actions">
            <button className="button button--primary" type="submit">
              Save smart view
            </button>
            <button className="button" type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {matched.length === 0 ? (
        <div className="card card--pad">
          <EmptyState title="No matching tasks" detail="Adjust this smart workspace's filters or capture new tasks." />
        </div>
      ) : (
        grouped.map(([groupTitle, items]) => (
          <div className="card card--pad" key={groupTitle}>
            <div className="day-group__title">
              <span>{groupTitle}</span>
              <span>{items.length}</span>
            </div>
            <div className="task-list">
              {items.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  sections={sections}
                  selected={selectedIds?.has(task.id)}
                  onToggleSelect={onToggleSelect}
                  onDelete={onDeleteTask}
                  onToggle={onToggleTask}
                  onUpdate={onUpdateTask}
                />
              ))}
            </div>
          </div>
        ))
      )}
    </section>
  )
}
