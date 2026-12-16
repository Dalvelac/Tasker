import { useEffect, useMemo, useState } from 'react'
import { parseNaturalTaskInput } from '../../shared/nlParser'
import type { ViewId } from '../app/navigation'
import { navigationItems } from '../app/navigation'
import { navigate, viewUrl } from '../app/routes'
import { frecencyBoost, fuzzyScore, loadFrecency, recordCommandUse } from '../features/actions/fuzzy'
import { actionRegistry, type ActionId } from '../features/actions/registry'
import type { KeybindingProfile, SmartWorkspace, WorkspaceLayout } from '../features/config/types'
import type { Section } from '../features/sections/types'
import type { Task, TaskInput, TaskPriority } from '../features/tasks/types'
import { useSearch } from '../features/tasks/useSearch'
import { addDays, todayKey } from '../lib/dates'
import { plural } from '../lib/format'
import { Dialog } from './Dialog'

export type PaletteSubPage =
  | null
  | { kind: 'move-section' }
  | { kind: 'set-priority' }
  | { kind: 'reschedule' }
  | { kind: 'secondary-pane' }
  | { kind: 'profile' }

type SubPage = PaletteSubPage

type PaletteItem = {
  id: string
  group: string
  title: string
  subtitle?: string
  shortcut?: string | null
  accent?: string
  score: number
  run: () => void | Promise<void>
}

type CommandPaletteProps = {
  bindings: Record<ActionId, string | null>
  sections: Section[]
  layouts: WorkspaceLayout[]
  onLayout: (layout: WorkspaceLayout) => void
  smartWorkspaces: SmartWorkspace[]
  tasks: Task[]
  focusedTask: Task | null
  selectedCount: number
  currentProfile: KeybindingProfile
  initialSubPage?: SubPage
  onClose: () => void
  onExecuteAction: (actionId: ActionId) => void | Promise<void>
  onQuickCreate: (input: TaskInput) => Promise<void>
  onMoveTargetToSection: (sectionId: number | null) => Promise<void>
  onSetTargetPriority: (priority: TaskPriority) => Promise<void>
  onRescheduleTarget: (date: string | null) => Promise<void>
  onSetSecondaryView: (view: ViewId) => void
  onSwitchProfile: (profile: KeybindingProfile) => void
}

export function CommandPalette({
  bindings,
  sections,
  smartWorkspaces,
  layouts,
  onLayout,
  tasks,
  focusedTask,
  selectedCount,
  currentProfile,
  initialSubPage = null,
  onClose,
  onExecuteAction,
  onQuickCreate,
  onMoveTargetToSection,
  onSetTargetPriority,
  onRescheduleTarget,
  onSetSecondaryView,
  onSwitchProfile,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [subPage, setSubPage] = useState<SubPage>(initialSubPage)
  const [activeIndex, setActiveIndex] = useState(0)
  const [error, setError] = useState('')
  const frecency = useMemo(() => loadFrecency(), [])

  const trimmed = query.trim()
  const prefix = !subPage && trimmed.length > 0 && ['>', '#', '/', '+'].includes(trimmed[0]) ? trimmed[0] : null
  const cleanQuery = prefix ? trimmed.slice(1).trim() : trimmed
  const searchQuery = !subPage && (prefix === '/' || (!prefix && cleanQuery.length >= 2)) ? cleanQuery : ''
  const remoteSearch = useSearch(searchQuery)

  const hasTarget = selectedCount > 0 || Boolean(focusedTask)
  const targetLabel =
    selectedCount > 0
      ? plural(selectedCount, 'selected task')
      : focusedTask
        ? focusedTask.title
        : null

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = []
    const today = todayKey()

    if (subPage?.kind === 'move-section') {
      const options = [
        { id: null as number | null, name: 'Inbox (Unassigned)', color: '#9CA3AF' },
        ...sections.filter((s) => !s.archived).map((s) => ({ id: s.id, name: s.name, color: s.color })),
      ]
      for (const opt of options) {
        const score = fuzzyScore(cleanQuery, opt.name)
        if (cleanQuery && score === 0) continue
        list.push({
          id: `move-sec:${opt.id ?? 'inbox'}`,
          group: `Move ${targetLabel ?? 'task'} to section`,
          title: opt.name,
          accent: opt.color,
          score,
          run: async () => {
            await onMoveTargetToSection(opt.id)
            onClose()
          },
        })
      }
      return list.sort((a, b) => b.score - a.score)
    }

    if (subPage?.kind === 'set-priority') {
      const levels: Array<{ id: TaskPriority; label: string; color: string }> = [
        { id: 'urgent', label: 'Urgent (p1)', color: '#F43F5E' },
        { id: 'high', label: 'High (p2)', color: '#F59E0B' },
        { id: 'normal', label: 'Normal (p3)', color: '#38BDF8' },
        { id: 'low', label: 'Low (p4)', color: '#9CA3AF' },
      ]
      for (const lv of levels) {
        const score = fuzzyScore(cleanQuery, lv.label, [lv.id])
        if (cleanQuery && score === 0) continue
        list.push({
          id: `prio:${lv.id}`,
          group: `Set priority for ${targetLabel ?? 'task'}`,
          title: lv.label,
          accent: lv.color,
          score,
          run: async () => {
            await onSetTargetPriority(lv.id)
            onClose()
          },
        })
      }
      return list
    }

    if (subPage?.kind === 'reschedule') {
      const presets: Array<{ id: string; label: string; date: string | null; subtitle: string }> = [
        { id: 'today', label: 'Today', date: today, subtitle: today },
        { id: 'tomorrow', label: 'Tomorrow', date: addDays(today, 1), subtitle: addDays(today, 1) },
        { id: 'next-week', label: 'In 7 days', date: addDays(today, 7), subtitle: addDays(today, 7) },
        { id: 'clear', label: 'Remove date (Unscheduled)', date: null, subtitle: 'No date' },
      ]
      if (cleanQuery) {
        const parsed = parseNaturalTaskInput(`task ${cleanQuery}`, sections, today)
        if (parsed.date) {
          list.push({
            id: `nl-date:${parsed.date}`,
            group: `Reschedule ${targetLabel ?? 'task'}`,
            title: `Move to ${parsed.date}`,
            subtitle: `Parsed from "${cleanQuery}"`,
            score: 1200,
            run: async () => {
              await onRescheduleTarget(parsed.date)
              onClose()
            },
          })
        }
      }
      for (const p of presets) {
        const score = fuzzyScore(cleanQuery, p.label, [p.subtitle])
        if (cleanQuery && score === 0) continue
        list.push({
          id: `resched:${p.id}`,
          group: `Reschedule ${targetLabel ?? 'task'}`,
          title: p.label,
          subtitle: p.subtitle,
          score,
          run: async () => {
            await onRescheduleTarget(p.date)
            onClose()
          },
        })
      }
      return list.sort((a, b) => b.score - a.score)
    }

    if (subPage?.kind === 'secondary-pane') {
      for (const nav of navigationItems) {
        const score = fuzzyScore(cleanQuery, nav.label, [nav.id])
        if (cleanQuery && score === 0) continue
        list.push({
          id: `pane2:${nav.id}`,
          group: 'Open in secondary split pane',
          title: nav.label,
          score,
          run: () => {
            onSetSecondaryView(nav.id)
            onClose()
          },
        })
      }
      return list.sort((a, b) => b.score - a.score)
    }

    if (subPage?.kind === 'profile') {
      const profiles: Array<{ id: KeybindingProfile; label: string; subtitle: string }> = [
        { id: 'default', label: 'Default (Linear / Todoist)', subtitle: 'Ctrl+K palette, c capture, g-sequences, j/k list nav' },
        { id: 'vim', label: 'Vim-inspired', subtitle: 'o capture, dd delete, yy duplicate, u undo, Alt+H/L panes' },
        { id: 'i3', label: 'i3 / dwm-inspired', subtitle: 'Alt+D palette, Alt+Enter capture, Alt+H/L/V/E tiling controls' },
      ]
      for (const prof of profiles) {
        list.push({
          id: `profile:${prof.id}`,
          group: 'Keybinding profile',
          title: prof.label + (currentProfile === prof.id ? ' (active)' : ''),
          subtitle: prof.subtitle,
          score: 500,
          run: () => {
            onSwitchProfile(prof.id)
            onClose()
          },
        })
      }
      return list
    }

    // Quick create mode with '+'
    if (prefix === '+' && cleanQuery) {
      const parsed = parseNaturalTaskInput(cleanQuery, sections, today)
      const summary = parsed.tokens.map((t) => t.label).join(' · ') || 'Inbox task'
      list.push({
        id: 'quick-create-nl',
        group: 'Quick Create (Natural Language)',
        title: `Create "${parsed.title}"`,
        subtitle: summary,
        shortcut: 'Enter',
        score: 2000,
        run: async () => {
          await onQuickCreate({
            title: parsed.title,
            date: parsed.date,
            start_time: parsed.start_time,
            end_time: parsed.end_time,
            duration_minutes: parsed.duration_minutes,
            priority: parsed.priority ?? 'normal',
            section_id: parsed.section_id,
            recurrence_type: parsed.recurrence_type,
            recurrence_interval: parsed.recurrence_interval,
            recurrence_days: parsed.recurrence_days,
          })
          onClose()
        },
      })
      return list
    }

    // Contextual nested commands when a task is focused or selected
    if (hasTarget && (prefix === null || prefix === '>')) {
      const contextual: Array<{ id: string; title: string; keywords: string[]; next: SubPage; shortcut?: string | null }> = [
        {
          id: 'ctx.move',
          title: 'Move to section ›',
          keywords: ['section', 'project', 'move', 'inbox'],
          next: { kind: 'move-section' },
          shortcut: bindings['task.moveSection'],
        },
        { id: 'ctx.priority', title: 'Set priority ›', keywords: ['priority', 'urgent', 'high', 'low'], next: { kind: 'set-priority' } },
        { id: 'ctx.reschedule', title: 'Reschedule task ›', keywords: ['date', 'schedule', 'tomorrow', 'today', 'defer'], next: { kind: 'reschedule' } },
      ]
      for (const c of contextual) {
        const base = cleanQuery ? fuzzyScore(cleanQuery, c.title, c.keywords) : 950
        if (cleanQuery && base === 0) continue
        list.push({
          id: c.id,
          group: `Context (${targetLabel})`,
          title: c.title,
          shortcut: c.shortcut,
          score: base + frecencyBoost(c.id, frecency),
          run: () => {
            recordCommandUse(c.id)
            setSubPage(c.next)
            setQuery('')
            setActiveIndex(0)
          },
        })
      }
    }

    // Nested workspace commands
    if (prefix === null || prefix === '>') {
      const nestedGlobal: Array<{ id: string; title: string; subtitle: string; keywords: string[]; next: SubPage }> = [
        {
          id: 'cmd.secondaryPane',
          title: 'Split pane: choose secondary view ›',
          subtitle: 'Open Today, Vault, Calendar, or any view in pane 2',
          keywords: ['split', 'pane', 'tile', 'secondary', 'window'],
          next: { kind: 'secondary-pane' },
        },
        {
          id: 'cmd.switchProfile',
          title: 'Switch keybinding profile ›',
          subtitle: `Active: ${currentProfile}`,
          keywords: ['profile', 'vim', 'i3', 'keymap', 'preset'],
          next: { kind: 'profile' },
        },
      ]
      for (const item of nestedGlobal) {
        const base = cleanQuery ? fuzzyScore(cleanQuery, item.title, item.keywords) : 320
        if (cleanQuery && base === 0) continue
        list.push({
          id: item.id,
          group: 'Commands',
          title: item.title,
          subtitle: item.subtitle,
          score: base + frecencyBoost(item.id, frecency),
          run: () => {
            recordCommandUse(item.id)
            setSubPage(item.next)
            setQuery('')
            setActiveIndex(0)
          },
        })
      }

      // All registry actions
      for (const action of actionRegistry) {
        if (action.id === 'palette.open' || action.id === 'task.moveSection') continue
        if (action.scope === 'task' && !hasTarget) continue
        if (action.scope === 'selection' && selectedCount === 0) continue
        const base = cleanQuery
          ? fuzzyScore(cleanQuery, action.title, [...action.keywords, action.category])
          : action.category === 'Global'
            ? 420
            : action.category === 'Navigation'
              ? 300
              : 240
        if (cleanQuery && base === 0) continue
        list.push({
          id: `act:${action.id}`,
          group: action.category === 'Navigation' ? 'Views' : 'Commands',
          title: action.title,
          subtitle: action.description,
          shortcut: bindings[action.id],
          score: base + frecencyBoost(`act:${action.id}`, frecency),
          run: async () => {
            recordCommandUse(`act:${action.id}`)
            onClose()
            await onExecuteAction(action.id)
          },
        })
      }
    }

    if (prefix === null) {
      for (const layout of layouts) {
        const base = cleanQuery ? fuzzyScore(cleanQuery, layout.name, ['layout', 'workspace']) : 300
        if (!base) continue
        list.push({
          id: 'layout:' + layout.id, group: 'Layouts', title: layout.name,
          subtitle: layout.view + (layout.workspace.splitEnabled ? ' + ' + layout.workspace.secondaryView : ''),
          score: base, run: () => onLayout(layout),
        })
      }
    }

    // Sections & Smart Workspaces
    if (prefix === null || prefix === '#') {
      for (const section of sections.filter((s) => !s.archived)) {
        const base = cleanQuery ? fuzzyScore(cleanQuery, section.name, ['section', section.slug]) : 280
        if (cleanQuery && base === 0) continue
        list.push({
          id: `sec:${section.id}`,
          group: 'Sections',
          title: section.name,
          subtitle: `${section.pending_count} pending${section.note_count ? ` · ${plural(section.note_count, 'note')}` : ''}`,
          accent: section.color,
          score: base + frecencyBoost(`sec:${section.id}`, frecency),
          run: () => {
            recordCommandUse(`sec:${section.id}`)
            onClose()
            navigate(viewUrl('section', { id: section.id }))
          },
        })
      }
      for (const ws of smartWorkspaces) {
        const base = cleanQuery ? fuzzyScore(cleanQuery, ws.name, ['smart', 'workspace', 'filter']) : 290
        if (cleanQuery && base === 0) continue
        list.push({
          id: `smart:${ws.id}`,
          group: 'Smart Workspaces',
          title: `${ws.icon} ${ws.name}`,
          accent: ws.color,
          score: base + frecencyBoost(`smart:${ws.id}`, frecency),
          run: () => {
            recordCommandUse(`smart:${ws.id}`)
            onClose()
            navigate(viewUrl('smart', { id: ws.id }))
          },
        })
      }
    }

    // Tasks & Notes
    if (prefix === '/' || (prefix === null && cleanQuery.length >= 2)) {
      const sourceRows = remoteSearch?.rows ?? tasks.filter((t) => fuzzyScore(cleanQuery, t.title) > 0).slice(0, 12)
      for (const record of sourceRows.slice(0, 14)) {
        const url =
          record.kind === 'note'
            ? viewUrl('obsidian', { note: record.id })
            : viewUrl('dashboard', { task: record.id })
        const base = fuzzyScore(cleanQuery, record.title, [record.section_name ?? '', record.source_path ?? '']) || 250
        list.push({
          id: `rec:${record.id}`,
          group: record.kind === 'note' ? 'Vault Notes' : 'Tasks',
          title: record.title,
          subtitle: record.source_path || record.section_name || (record.date ?? 'Inbox'),
          accent: record.section_color ?? undefined,
          score: base,
          run: () => {
            onClose()
            navigate(url)
          },
        })
      }
    }

    return list.sort((a, b) => b.score - a.score).slice(0, 32)
  }, [
    bindings,
    cleanQuery,
    currentProfile,
    frecency,
    hasTarget,
    layouts,
    onLayout,
    onClose,
    onExecuteAction,
    onMoveTargetToSection,
    onQuickCreate,
    onRescheduleTarget,
    onSetSecondaryView,
    onSetTargetPriority,
    onSwitchProfile,
    prefix,
    remoteSearch?.rows,
    sections,
    selectedCount,
    smartWorkspaces,
    subPage,
    targetLabel,
    tasks,
  ])

  const clampedIndex = Math.min(activeIndex, Math.max(0, items.length - 1))
  const activeItem = items[clampedIndex] ?? null

  useEffect(() => {
    const el = document.getElementById(`palette-item-${clampedIndex}`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [clampedIndex])

  async function runItem(item: PaletteItem | null) {
    if (!item) return
    setError('')
    try {
      await item.run()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Command failed')
    }
  }

  return (
    <Dialog wide label="Command palette" onClose={onClose}>
      <div className="palette">
        <div className="palette__header">
          {subPage && (
            <button
              className="button palette__crumb"
              type="button"
              onClick={() => {
                setSubPage(null)
                setQuery('')
                setActiveIndex(0)
              }}
            >
              ← Back
            </button>
          )}
          <input
            className="field palette__input"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-listbox"
            aria-activedescendant={activeItem ? `palette-item-${clampedIndex}` : undefined}
            aria-label="Command palette input"
            data-initial-focus
            placeholder={
              subPage
                ? 'Filter options… (Backspace to go back)'
                : 'Type a command, view, #section, /search, or +task tomorrow 14:00 !high…'
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || (e.ctrlKey && e.key.toLowerCase() === 'n')) {
                e.preventDefault()
                setActiveIndex((i) => (items.length ? (i + 1) % items.length : 0))
              } else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key.toLowerCase() === 'p')) {
                e.preventDefault()
                setActiveIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                void runItem(activeItem)
              } else if (e.key === 'Backspace' && !query && subPage) {
                e.preventDefault()
                setSubPage(null)
                setActiveIndex(0)
              }
            }}
          />
          <button className="button" type="button" onClick={onClose}>
            Esc
          </button>
        </div>

        <div className="palette__hints">
          <span>
            <kbd>&gt;</kbd> commands
          </span>
          <span>
            <kbd>#</kbd> sections
          </span>
          <span>
            <kbd>/</kbd> tasks &amp; notes
          </span>
          <span>
            <kbd>+</kbd> quick create
          </span>
          {targetLabel && <span className="palette__target">Target: {targetLabel}</span>}
        </div>

        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}

        <div id="palette-listbox" role="listbox" className="palette__list">
          {items.length === 0 ? (
            <p role="status" className="palette__empty">
              No matching commands or records.
            </p>
          ) : (
            items.map((item, index) => {
              const showGroup = index === 0 || items[index - 1].group !== item.group
              return (
                <div key={item.id}>
                  {showGroup && <div className="palette__group">{item.group}</div>}
                  <button
                    id={`palette-item-${index}`}
                    role="option"
                    aria-selected={index === clampedIndex}
                    type="button"
                    className={`palette__item ${index === clampedIndex ? 'is-selected' : ''}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => void runItem(item)}
                  >
                    <div className="palette__item-main">
                      {item.accent && <span className="palette__dot" style={{ background: item.accent }} />}
                      <div>
                        <strong>{item.title}</strong>
                        {item.subtitle && <small>{item.subtitle}</small>}
                      </div>
                    </div>
                    {item.shortcut && <kbd>{item.shortcut}</kbd>}
                  </button>
                </div>
              )
            })
          )}
        </div>
      </div>
    </Dialog>
  )
}
