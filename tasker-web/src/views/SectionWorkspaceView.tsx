import { useState } from 'react'
import { EmptyState } from '../components/EmptyState'
import { TaskCard } from '../components/TaskCard'
import { TaskForm } from '../components/TaskForm'
import type { Section, SectionInput } from '../features/sections/types'
import type { Task, TaskInput, TaskPriority } from '../features/tasks/types'
import { sortTasks } from '../features/tasks/utils'

type SectionWorkspaceViewProps = {
  section: Section | null
  sections: Section[]
  tasks: Task[]
  selectedIds?: Set<number>
  onToggleSelect?: (id: number) => void
  onCreateTask: (input: TaskInput) => Promise<void>
  onDeleteTask: (id: number, revision?: number) => Promise<void>
  onToggleTask: (id: number, seen?: Task) => Promise<void>
  onUpdateTask: (id: number, input: TaskInput) => Promise<void>
  onUpdateSection: (id: number, input: Partial<SectionInput>) => Promise<void>
}

export function SectionWorkspaceView({
  section,
  sections,
  tasks,
  selectedIds,
  onToggleSelect,
  onCreateTask,
  onDeleteTask,
  onToggleTask,
  onUpdateTask,
  onUpdateSection,
}: SectionWorkspaceViewProps) {
  const [priority, setPriority] = useState<'all' | TaskPriority>('all')
  const [editingMeta, setEditingMeta] = useState(false)
  const [name, setName] = useState(section?.name ?? '')
  const [description, setDescription] = useState(section?.description ?? '')
  const [color, setColor] = useState(section?.color ?? '#38BDF8')

  if (!section) {
    return (
      <section className="view">
        <EmptyState title="Section not found" detail="Choose another section from the sidebar or Sections view." />
      </section>
    )
  }

  const sectionTasks = sortTasks(
    tasks.filter((task) => {
      if (task.section_id !== section.id) return false
      if (priority !== 'all' && task.priority !== priority) return false
      return true
    }),
  )

  return (
    <section className="view">
      <div className="view-header">
        <div>
          <p className="view-eyebrow" style={{ color: section.color }}>
            Workspace · {section.pending_count} pending
          </p>
          <h2 className="view-title">{section.name}</h2>
          {section.description && <p className="view-description">{section.description}</p>}
        </div>
        <div className="inline-actions">
          <select
            aria-label="Filter priority"
            className="select"
            value={priority}
            onChange={(e) => setPriority(e.target.value as 'all' | TaskPriority)}
          >
            <option value="all">all priorities</option>
            <option value="urgent">urgent</option>
            <option value="high">high</option>
            <option value="normal">normal</option>
            <option value="low">low</option>
          </select>
          <button
            className="button"
            type="button"
            onClick={() => {
              setName(section.name)
              setDescription(section.description ?? '')
              setColor(section.color)
              setEditingMeta((v) => !v)
            }}
          >
            {editingMeta ? 'Close edit' : 'Edit section'}
          </button>
        </div>
      </div>

      {editingMeta && (
        <form
          className="card card--pad form-grid"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!name.trim()) return
            await onUpdateSection(section.id, {
              name: name.trim(),
              color,
              description: description.trim() || null,
            })
            setEditingMeta(false)
          }}
        >
          <div className="form-grid form-grid--columns">
            <label className="form-label">
              Name
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
            </label>
            <label className="form-label">
              Color
              <input className="field" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            </label>
          </div>
          <label className="form-label">
            Description
            <input className="field" value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <div className="inline-actions">
            <button className="button button--primary" type="submit">
              Save section
            </button>
            <button className="button" type="button" onClick={() => setEditingMeta(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="content-grid">
        <div className="card card--pad">
          <div className="day-group__title">
            <span>Tasks</span>
            <span>{sectionTasks.length}</span>
          </div>
          <div className="task-list">
            {sectionTasks.length === 0 ? (
              <EmptyState title="No tasks in this section" detail="Capture a new task on the right or move one here." />
            ) : (
              sectionTasks.map((task) => (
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
              ))
            )}
          </div>
        </div>

        <aside className="card card--pad">
          <h3 className="card-title">Add to {section.name}</h3>
          <TaskForm
            key={section.id}
            compact
            defaults={{ section_id: section.id }}
            sections={sections}
            submitLabel={`Add to ${section.name}`}
            onSubmit={(input) => onCreateTask({ ...input, section_id: input.section_id ?? section.id })}
          />
        </aside>
      </div>
    </section>
  )
}
