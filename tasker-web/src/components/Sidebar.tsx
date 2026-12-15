import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { navigationGroups, type ViewId } from '../app/navigation'
import { navigate, viewUrl } from '../app/routes'
import type { SmartWorkspace, TaskerConfig } from '../features/config/types'
import type { Section, SectionInput } from '../features/sections/types'
import { BrandMark } from './BrandMark'
import { Dialog } from './Dialog'
import {
  ChevronIcon,
  MoreVerticalIcon,
  NavIcon,
  PinIcon,
  PlusIcon,
  SectionIcon,
  SidebarToggleIcon,
} from './NavIcon'
import { hasSectionIcon, sectionIconPresets } from './sectionIcons'

type SidebarProps = {
  activeView: ViewId
  activeSectionId: number | null
  activeSmartId: string | null
  sections: Section[]
  config: TaskerConfig
  sidebarShortcut?: string | null
  onNavigate: (view: ViewId) => void
  onUpdateConfig: (updater: (prev: TaskerConfig) => TaskerConfig) => void
  onCreateSection: (input: SectionInput) => Promise<void>
  onUpdateSection: (id: number, input: Partial<SectionInput>) => Promise<void>
  onDeleteSection: (id: number) => Promise<void>
}

const colorPresets = ['#38BDF8', '#60A5FA', '#A78BFA', '#22C55E', '#F472B6', '#F59E0B', '#FB7185', '#34D399', '#FACC15']

export function Sidebar({
  activeView,
  activeSectionId,
  activeSmartId,
  sections,
  config,
  sidebarShortcut,
  onNavigate,
  onUpdateConfig,
  onCreateSection,
  onUpdateSection,
  onDeleteSection,
}: SidebarProps) {
  const [menu, setMenu] = useState(false)
  const [showHidden, setShowHidden] = useState(false)
  const [contextSection, setContextSection] = useState<{ section: Section; x: number; y: number } | null>(null)
  const [editingSection, setEditingSection] = useState<Section | null>(null)
  const [creatingSection, setCreatingSection] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  const collapsed = config.sidebar.collapsedGroups
  const hiddenViews = new Set(config.sidebar.hiddenViews)

  useEffect(() => {
    if (!contextSection) return
    const close = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setContextSection(null)
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setContextSection(null)
      }
    }
    const onResize = () => setContextSection(null)
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
    }
  }, [contextSection])

  useLayoutEffect(() => {
    if (!contextSection || !menuRef.current) return
    const el = menuRef.current
    const rect = el.getBoundingClientRect()
    const pad = 12
    const maxX = Math.max(pad, window.innerWidth - rect.width - pad)
    const maxY = Math.max(pad, window.innerHeight - rect.height - pad)
    const clampedX = Math.min(maxX, Math.max(pad, contextSection.x))
    const clampedY = Math.min(maxY, Math.max(pad, contextSection.y))
    el.style.left = `${clampedX}px`
    el.style.top = `${clampedY}px`
  }, [contextSection])

  useEffect(() => {
    if (contextSection) {
      const firstBtn = menuRef.current?.querySelector<HTMLButtonElement>('button')
      firstBtn?.focus()
    }
  }, [contextSection])

  function toggleGroup(groupId: string) {
    onUpdateConfig((prev) => ({
      ...prev,
      sidebar: {
        ...prev.sidebar,
        collapsedGroups: {
          ...prev.sidebar.collapsedGroups,
          [groupId]: !prev.sidebar.collapsedGroups[groupId],
        },
      },
    }))
  }

  const plannerSections = sections.filter((s) => !config.sidebar.hiddenSectionIds.includes(s.id) && (!s.is_vault || s.pending_count > 0))
  const visibleSections = plannerSections.filter((s) => !s.hidden && !s.archived)
  const hiddenOrArchived = plannerSections.filter((s) => Boolean(s.hidden) || Boolean(s.archived))

  async function reorderSection(section: Section, delta: -1 | 1) {
    const group = visibleSections.filter((s) => Boolean(s.pinned) === Boolean(section.pinned))
    const idx = group.findIndex((s) => s.id === section.id)
    const targetIdx = idx + delta
    if (idx < 0 || targetIdx < 0 || targetIdx >= group.length) return
    const reordered = [...group]
    const [moved] = reordered.splice(idx, 1)
    reordered.splice(targetIdx, 0, moved)
    await Promise.all(
      reordered.map((item, order) => {
        const nextOrder = (order + 1) * 10
        if ((item.sort_order ?? 0) === nextOrder) return Promise.resolve()
        return onUpdateSection(item.id, { sort_order: nextOrder })
      }),
    )
  }

  function openMenuAtElement(section: Section, el: HTMLElement) {
    const rect = el.getBoundingClientRect()
    const x = Math.min(window.innerWidth - 236, Math.max(12, rect.right + 6))
    const y = Math.min(window.innerHeight - 360, Math.max(12, rect.top))
    setContextSection({ section, x, y })
  }

  function handleSmartClick(ws: SmartWorkspace) {
    setMenu(false)
    navigate(viewUrl('smart', { id: ws.id }))
  }

  return (
    <aside className="sidebar">
      <div className="sidebar__brand">
        <div className="sidebar__mark" aria-hidden="true">
          <BrandMark size={24} />
        </div>
        <div className="sidebar__brand-text">
          <h1 className="sidebar__title">Tasker</h1>
          <p className="sidebar__subtitle">keyboard planner</p>
        </div>
        <button
          className="icon-button sidebar__collapse-btn"
          type="button"
          title={`Close sidebar${sidebarShortcut ? ` (${sidebarShortcut})` : ''}`}
          aria-label="Close sidebar"
          onClick={() =>
            onUpdateConfig((prev) => ({
              ...prev,
              sidebar: {
                ...prev.sidebar,
                collapsed: true,
              },
            }))
          }
        >
          <SidebarToggleIcon collapsed={false} />
        </button>
      </div>

      <button
        className="button mobile-menu"
        aria-expanded={menu}
        aria-controls="main-nav"
        onClick={() => setMenu(!menu)}
      >
        Menu
      </button>

      <nav id="main-nav" className={'sidebar__nav' + (menu ? ' is-open' : '')} aria-label="Main navigation">
        {navigationGroups.map((group) => {
          const items = group.items.filter((item) => !hiddenViews.has(item.id))
          if (items.length === 0) return null
          const isOpen = !collapsed[group.id]
          const hasActiveItem = items.some((item) => item.id === activeView)

          return (
            <section className="sidebar__group" key={group.id}>
              <button
                aria-expanded={isOpen}
                className={`sidebar__group-toggle ${hasActiveItem ? 'has-active' : ''}`}
                onClick={() => toggleGroup(group.id)}
                type="button"
              >
                <span>{group.label}</span>
                <span className="sidebar__chevron" aria-hidden="true">
                  <ChevronIcon open={isOpen} />
                </span>
              </button>

              {isOpen && (
                <div className="sidebar__group-items">
                  {items.map((item) => (
                    <a
                      className={`sidebar__button ${activeView === item.id ? 'is-active' : ''}`}
                      key={item.id}
                      href={viewUrl(item.id)}
                      aria-current={activeView === item.id ? 'page' : undefined}
                      onClick={(event) => {
                        if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                          event.preventDefault()
                          setMenu(false)
                          onNavigate(item.id)
                        }
                      }}
                    >
                      <span className="sidebar__icon" aria-hidden="true">
                        <NavIcon view={item.id} />
                      </span>
                      <span>{item.label}</span>
                    </a>
                  ))}
                </div>
              )}
            </section>
          )
        })}

        {config.sidebar.showSections && (
          <section className="sidebar__group">
            <div className="sidebar__group-header">
              <button
                aria-expanded={!collapsed['workspaces-sections']}
                className={`sidebar__group-toggle ${activeView === 'section' ? 'has-active' : ''}`}
                onClick={() => toggleGroup('workspaces-sections')}
                type="button"
              >
                <span>Workspaces</span>
                <span className="sidebar__chevron" aria-hidden="true">
                  <ChevronIcon open={!collapsed['workspaces-sections']} />
                </span>
              </button>
              <button
                className="sidebar__mini-add"
                type="button"
                aria-label="New section from sidebar"
                title="Create section"
                onClick={() => setCreatingSection(true)}
              >
                <PlusIcon />
              </button>
            </div>

            {!collapsed['workspaces-sections'] && (
              <div className="sidebar__group-items">
                {visibleSections.map((section) => {
                  const isActive = activeView === 'section' && activeSectionId === section.id
                  return (
                    <div
                      className={`sidebar__section-row ${isActive ? 'is-active' : ''}`}
                      key={section.id}
                      onContextMenu={(event) => {
                        event.preventDefault()
                        setContextSection({
                          section,
                          x: Math.min(window.innerWidth - 230, event.clientX),
                          y: Math.min(window.innerHeight - 320, event.clientY),
                        })
                      }}
                    >
                      <a
                        className="sidebar__section-link"
                        href={viewUrl('section', { id: section.id })}
                        aria-current={isActive ? 'page' : undefined}
                        onKeyDown={(event) => {
                          if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
                            event.preventDefault()
                            openMenuAtElement(section, event.currentTarget)
                          }
                        }}
                        onClick={(event) => {
                          if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                            event.preventDefault()
                            setMenu(false)
                            navigate(viewUrl('section', { id: section.id }))
                          }
                        }}
                      >
                        {hasSectionIcon(section.icon) ? (
                          <span className="sidebar__section-icon" style={{ color: section.color }} aria-hidden="true">
                            <SectionIcon icon={section.icon} size={14} />
                          </span>
                        ) : (
                          <span className="sidebar__section-dot" style={{ background: section.color }} />
                        )}
                        <span className="sidebar__section-name">
                          {section.pinned && <PinIcon />}
                          {section.name}
                        </span>
                        {section.pending_count > 0 && <span className="sidebar__count">{section.pending_count}</span>}
                      </a>
                      <button
                        className="sidebar__section-menu-btn"
                        type="button"
                        aria-label={`Manage ${section.name}`}
                        aria-haspopup="menu"
                        onClick={(event) => {
                          event.stopPropagation()
                          openMenuAtElement(section, event.currentTarget)
                        }}
                      >
                        <MoreVerticalIcon />
                      </button>
                    </div>
                  )
                })}

                {hiddenOrArchived.length > 0 && (
                  <div className="sidebar__hidden-wrap">
                    <button
                      type="button"
                      className="sidebar__hidden-toggle"
                      aria-expanded={showHidden}
                      onClick={() => setShowHidden((v) => !v)}
                    >
                      {showHidden ? 'Hide' : 'Show'} {hiddenOrArchived.length} hidden/archived
                    </button>
                    {showHidden && (
                      <div className="sidebar__hidden-list">
                        {hiddenOrArchived.map((section) => (
                          <div className="sidebar__hidden-row" key={section.id}>
                            {hasSectionIcon(section.icon) ? (
                          <span className="sidebar__section-icon" style={{ color: section.color }} aria-hidden="true">
                            <SectionIcon icon={section.icon} size={14} />
                          </span>
                        ) : (
                          <span className="sidebar__section-dot" style={{ background: section.color }} />
                        )}
                            <span className="sidebar__hidden-name">
                              {section.name}
                              <small>{section.archived ? ' (archived)' : ' (hidden)'}</small>
                            </span>
                            <button
                              type="button"
                              className="sidebar__restore-btn"
                              onClick={() =>
                                void onUpdateSection(section.id, { hidden: false, archived: false }).catch(() => {})
                              }
                            >
                              Restore
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {config.sidebar.showSmartWorkspaces && (
          <section className="sidebar__group">
            <button
              aria-expanded={!collapsed['smart-workspaces']}
              className={`sidebar__group-toggle ${activeView === 'smart' ? 'has-active' : ''}`}
              onClick={() => toggleGroup('smart-workspaces')}
              type="button"
            >
              <span>Smart Views</span>
              <span className="sidebar__chevron" aria-hidden="true">
                <ChevronIcon open={!collapsed['smart-workspaces']} />
              </span>
            </button>
            {!collapsed['smart-workspaces'] && (
              <div className="sidebar__group-items">
                {!config.smartWorkspaces.length && <a className="sidebar__button" href={viewUrl('smart')}
                  onClick={e => { e.preventDefault(); onNavigate('smart') }}>Create a smart view</a>}
                {config.smartWorkspaces.map((ws) => {
                  const isActive = activeView === 'smart' && activeSmartId === ws.id
                  return (
                    <a
                      key={ws.id}
                      href={viewUrl('smart', { id: ws.id })}
                      className={`sidebar__button ${isActive ? 'is-active' : ''}`}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={(event) => {
                        if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                          event.preventDefault()
                          handleSmartClick(ws)
                        }
                      }}
                    >
                      <span className="sidebar__icon" style={{ color: ws.color }}>
                        {ws.icon}
                      </span>
                      <span>{ws.name}</span>
                    </a>
                  )
                })}
              </div>
            )}
          </section>
        )}
      </nav>

      {contextSection &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Actions for ${contextSection.section.name}`}
            className="context-menu"
            style={{ left: contextSection.x, top: contextSection.y }}
            onKeyDown={(event) => {
              const buttons = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
              const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                buttons[(idx + 1) % buttons.length]?.focus()
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                buttons[(idx - 1 + buttons.length) % buttons.length]?.focus()
              }
            }}
          >
            <div className="context-menu__title">{contextSection.section.name}</div>
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                setEditingSection(contextSection.section)
                setContextSection(null)
              }}
            >
              Rename / Edit metadata
            </button>
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                void onUpdateSection(contextSection.section.id, { pinned: !contextSection.section.pinned }).catch(
                  () => {},
                )
                setContextSection(null)
              }}
            >
              {contextSection.section.pinned ? 'Unpin section' : 'Pin to top'}
            </button>
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                void reorderSection(contextSection.section, -1).catch(() => {})
                setContextSection(null)
              }}
            >
              Move up
            </button>
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                void reorderSection(contextSection.section, 1).catch(() => {})
                setContextSection(null)
              }}
            >
              Move down
            </button>
            <hr className="context-menu__sep" />
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                void onUpdateSection(contextSection.section.id, { hidden: true }).catch(() => {})
                setContextSection(null)
              }}
            >
              Hide from sidebar
              <small>Keeps tasks visible in planner</small>
            </button>
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                void onUpdateSection(contextSection.section.id, { archived: true }).catch(() => {})
                setContextSection(null)
              }}
            >
              Archive section
              <small>Moves out of active sidebar</small>
            </button>
            <hr className="context-menu__sep" />
            <button
              role="menuitem"
              type="button"
              className="context-menu__danger"
              onClick={() => {
                const sec = contextSection.section
                setContextSection(null)
                if (
                  window.confirm(
                    `Delete "${sec.name}"? Its tasks move safely to Inbox and its ${sec.note_count} vault notes move to Unfiled notes.`,
                  )
                ) {
                  void onDeleteSection(sec.id).catch(() => {})
                }
              }}
            >
              Delete section
              <small>Tasks stay safe in Inbox</small>
            </button>
          </div>,
          document.body,
        )}

      {editingSection && (
        <SectionEditorDialog
          title={`Edit ${editingSection.name}`}
          initial={editingSection}
          submitLabel="Save section"
          onClose={() => setEditingSection(null)}
          onSave={async (input) => {
            await onUpdateSection(editingSection.id, input)
            setEditingSection(null)
          }}
        />
      )}

      {creatingSection && (
        <SectionEditorDialog
          title="New section"
          submitLabel="Create section"
          onClose={() => setCreatingSection(false)}
          onSave={async (input) => {
            await onCreateSection(input)
            setCreatingSection(false)
          }}
        />
      )}
    </aside>
  )
}

function SectionEditorDialog({
  title,
  initial,
  submitLabel,
  onClose,
  onSave,
}: {
  title: string
  initial?: Section
  submitLabel: string
  onClose: () => void
  onSave: (input: SectionInput) => Promise<void>
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [color, setColor] = useState(initial?.color ?? colorPresets[0])
  const [icon, setIcon] = useState(initial?.icon ?? 'folder')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await onSave({
        name: name.trim(),
        color,
        icon: icon.trim() || null,
        description: description.trim() || null,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save section')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog label={title} onClose={onClose}>
      <div className="modal-header">
        <h2 className="modal-title">{title}</h2>
        <button className="button" type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <form className="form-grid" onSubmit={handleSubmit}>
        <label className="form-label">
          Name
          <input
            className="field"
            data-initial-focus
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="form-label">
          Color
          <input className="field" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        </label>
        <div className="form-label">
          <span>Icon</span>
          <div className="section-icon-grid" role="group" aria-label="Workspace icon">
            {sectionIconPresets.map((preset) => {
              const selected = icon === preset.id
              return (
                <button
                  key={preset.id}
                  type="button"
                  title={preset.label}
                  aria-label={preset.label}
                  aria-pressed={selected}
                  className={`button section-icon-btn ${selected ? 'button--primary' : ''}`}
                  style={selected ? { color } : undefined}
                  onClick={() => setIcon(preset.id)}
                >
                  <SectionIcon icon={preset.id} size={16} />
                </button>
              )
            })}
          </div>
        </div>
        <label className="form-label">
          Description
          <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <button className="button button--primary" disabled={busy} type="submit">
          {busy ? 'Saving…' : submitLabel}
        </button>
      </form>
    </Dialog>
  )
}
