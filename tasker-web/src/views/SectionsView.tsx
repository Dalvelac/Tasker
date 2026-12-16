import { useState, type CSSProperties, type FormEvent } from 'react'
import { ObsidianDropzone } from '../components/ObsidianDropzone'
import type { ObsidianImport } from '../features/import/obsidian'
import type { Section, SectionInput } from '../features/sections/types'
import { plural } from '../lib/format'
import { navigate, viewUrl } from '../app/routes'

type SectionsViewProps = {
  sections: Section[]
  onCreateSection: (input: SectionInput) => Promise<void>
  onUpdateSection: (id: number, input: Partial<SectionInput>) => Promise<void>
  onDeleteSection: (id: number) => Promise<void>
  onImportObsidianNotes: (input: ObsidianImport) => Promise<string | void>
}

const defaultColors = ['#60A5FA', '#A78BFA', '#22C55E', '#F472B6', '#F59E0B', '#38BDF8', '#FB7185']

export function SectionsView({
  sections,
  onCreateSection,
  onUpdateSection,
  onDeleteSection,
  onImportObsidianNotes,
}: SectionsViewProps) {
  const [name, setName] = useState('')
  const [color, setColor] = useState(defaultColors[0])
  const [description, setDescription] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editName, setEditName] = useState('')
  const [editColor, setEditColor] = useState(defaultColors[0])
  const [editDescription, setEditDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!name.trim() || submitting) return
    setSubmitting(true)
    setError('')
    try {
      await onCreateSection({
        name: name.trim(),
        color,
        description: description.trim() || null,
      })

      setName('')
      setDescription('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create section')
    } finally {
      setSubmitting(false)
    }
  }

  function startEdit(section: Section) {
    setEditingId(section.id)
    setEditName(section.name)
    setEditColor(section.color)
    setEditDescription(section.description ?? '')
  }

  async function saveEdit(id: number) {
    if (!editName.trim()) return
    await onUpdateSection(id, {
      name: editName.trim(),
      color: editColor,
      description: editDescription.trim() || null,
    })
    setEditingId(null)
  }

  return (
    <section className="view">
      <div className="view-header">
        <div>
          <p className="view-eyebrow">Sections</p>
          <h2 className="view-title">Areas and projects</h2>
          <p className="view-description">
            Group tasks by project, pin favorites to the sidebar, or hide/archive sections without losing data.
          </p>
        </div>
      </div>

      <div className="content-grid">
        <div className="section-grid">
          {sections.map((section) => {
            const isEditing = editingId === section.id
            return (
              <article
                className="card section-card"
                key={section.id}
                style={{ '--section-color': section.color } as CSSProperties}
              >
                {isEditing ? (
                  <div className="form-grid">
                    <label className="form-label">
                      Name
                      <input
                        className="field"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingId(null)
                        }}
                      />
                    </label>
                    <label className="form-label">
                      Color
                      <input
                        className="field"
                        type="color"
                        value={editColor}
                        onChange={(e) => setEditColor(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      Description
                      <textarea
                        className="textarea"
                        value={editDescription}
                        onChange={(e) => setEditDescription(e.target.value)}
                      />
                    </label>
                    <div className="inline-actions">
                      <button
                        className="button button--primary"
                        type="button"
                        onClick={() => void saveEdit(section.id).catch(() => {})}
                      >
                        Save
                      </button>
                      <button className="button" type="button" onClick={() => setEditingId(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="section-card__head">
                      <h3 className="section-card__name">
                        <a
                          href={viewUrl('section', { id: section.id })}
                          onClick={(e) => {
                            e.preventDefault()
                            navigate(viewUrl('section', { id: section.id }))
                          }}
                        >
                          {section.pinned ? '★ ' : ''}
                          {section.name}
                        </a>
                      </h3>
                      <div className="inline-actions">
                        {Boolean(section.hidden) && <span className="pill">hidden</span>}
                        {Boolean(section.archived) && <span className="pill">archived</span>}
                      </div>
                    </div>
                    <p className="section-card__meta">
                      {section.pending_count} pending
                      {section.note_count > 0 ? ` · ${plural(section.note_count, 'vault note')}` : ''}
                    </p>
                    {section.description && <p className="view-description">{section.description}</p>}
                    <div className="inline-actions">
                      <button className="button" type="button" onClick={() => startEdit(section)}>
                        Edit
                      </button>
                      <button
                        className="button"
                        type="button"
                        onClick={() =>
                          void onUpdateSection(section.id, { pinned: !section.pinned }).catch(() => {})
                        }
                      >
                        {section.pinned ? 'Unpin' : 'Pin'}
                      </button>
                      <button
                        className="button"
                        type="button"
                        onClick={() =>
                          void onUpdateSection(section.id, { hidden: !section.hidden }).catch(() => {})
                        }
                      >
                        {section.hidden ? 'Show in sidebar' : 'Hide'}
                      </button>
                      <button
                        className="button"
                        type="button"
                        onClick={() =>
                          void onUpdateSection(section.id, { archived: !section.archived }).catch(() => {})
                        }
                      >
                        {section.archived ? 'Unarchive' : 'Archive'}
                      </button>
                      <button
                        className="button button--danger"
                        onClick={() => {
                          if (
                            window.confirm(
                              `Remove ${section.name}? Its tasks move to Inbox and its ${section.note_count} vault entries move to Unfiled notes.`,
                            )
                          )
                            void onDeleteSection(section.id).catch(() => {})
                        }}
                        type="button"
                      >
                        Delete
                      </button>
                    </div>
                  </>
                )}
              </article>
            )
          })}
        </div>

        <aside className="sections-panel">
          <div className="card card--pad">
            <h3 className="card-title">New section</h3>
            <form className="form-grid" onSubmit={handleSubmit}>
              <label className="form-label">
                Name
                <input className="field" onChange={(event) => setName(event.target.value)} value={name} />
              </label>
              <label className="form-label">
                Color
                <input
                  className="field"
                  onChange={(event) => setColor(event.target.value)}
                  type="color"
                  value={color}
                />
              </label>
              <label className="form-label">
                Description
                <textarea
                  className="textarea"
                  onChange={(event) => setDescription(event.target.value)}
                  value={description}
                />
              </label>
              {error && <p role="alert">{error}</p>}
              <button className="button button--primary" disabled={submitting} type="submit">
                Create section
              </button>
            </form>
          </div>

          <ObsidianDropzone onImport={onImportObsidianNotes} />
        </aside>
      </div>
    </section>
  )
}
