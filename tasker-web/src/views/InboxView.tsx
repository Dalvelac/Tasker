import { EmptyState } from '../components/EmptyState'
import { TaskCard } from '../components/TaskCard'
import { TaskForm } from '../components/TaskForm'
import type { Section } from '../features/sections/types'
import type { Task, TaskInput } from '../features/tasks/types'
import { sortTasks } from '../features/tasks/utils'
import { plural } from '../lib/format'

type InboxViewProps = {
  shortcut: string | null
  onTriage: () => void
  sections: Section[]
  tasks: Task[]
  selectedIds?: Set<number>
  onToggleSelect?: (id: number) => void
  onCreateTask: (input: TaskInput) => Promise<void>
  onDeleteTask: (id: number) => Promise<void>
  onToggleTask: (id: number) => Promise<void>
  onUpdateTask: (id: number, input: TaskInput) => Promise<void>
}

export function InboxView({ shortcut, onTriage, sections, tasks, selectedIds, onToggleSelect, onCreateTask, onDeleteTask, onToggleTask, onUpdateTask }: InboxViewProps) {
  const inboxTasks = sortTasks(tasks.filter((task) => task.section_id === null && task.status !== 'done'))

  return (
    <section className="view">
      <div className="view-header">
        <div>
          <p className="view-eyebrow">Inbox</p>
          <h2 className="view-title">Quick capture</h2>
          <p className="view-description">{plural(inboxTasks.length, 'pending task')} without a final section.</p>
        </div>
        {inboxTasks.length > 0 && <button className="button" onClick={onTriage}>Triage inbox {shortcut && <kbd>{shortcut}</kbd>}</button>}
      </div>

      <div className="content-grid">
        <div className="card card--pad">
          <h3 className="card-title">Inbox tasks</h3>
          <div className="task-list">
            {inboxTasks.length === 0 ? (
              <EmptyState
                title="Inbox is empty"
                detail="Capture unfiled tasks here before triaging them into sections."
              />
            ) : (
              inboxTasks.map((task) => (
                <TaskCard
                  key={task.id}
                  sections={sections}
                  task={task}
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
          <h3 className="card-title">Capture</h3>
          <TaskForm compact sections={sections} submitLabel="Add to inbox" onSubmit={onCreateTask} />
        </aside>
      </div>
    </section>
  )
}
