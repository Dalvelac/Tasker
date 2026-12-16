import { useMemo, useState, type KeyboardEvent } from 'react'
import { navigationShortcuts } from '../app/navigation'
import { NavIcon } from '../components/NavIcon'
import {
  detectBindingConflicts,
  lintBrowserBinding,
  normalizeChord,
} from '../features/actions/keyEngine'
import {
  actionMap,
  actionRegistry,
  resolveEffectiveBindings,
  type ActionCategory,
  type ActionId,
} from '../features/actions/registry'
import type { InteractionMode, KeybindingProfile } from '../features/config/types'
import { plural } from '../lib/format'

type ShortcutsViewProps = {
  profile: KeybindingProfile
  interactionMode: InteractionMode
  overrides: Record<string, string | null>
  listeningAction: ActionId | null
  onListen: (action: ActionId | null) => void
  onProfileChange: (profile: KeybindingProfile) => void
  onInteractionModeChange: (mode: InteractionMode) => void
  onBindingChange: (action: ActionId, binding: string | null) => void
  onResetSingle: (action: ActionId) => void
  onResetAll: () => void
  onImportBindings: (bindings: Record<string, string | null>) => void
}

const categories: Array<'All' | ActionCategory> = [
  'All',
  'Global',
  'Task',
  'Selection',
  'Navigation',
  'Workspace',
  'System',
]

export function ShortcutsView({
  profile,
  interactionMode,
  overrides,
  listeningAction,
  onListen,
  onProfileChange,
  onInteractionModeChange,
  onBindingChange,
  onResetSingle,
  onResetAll,
  onImportBindings,
}: ShortcutsViewProps) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<'All' | ActionCategory>('All')
  const [pendingSeq, setPendingSeq] = useState<string[]>([])
  const [importError, setImportError] = useState('')
  const [importSuccess, setImportSuccess] = useState('')

  const bindings = useMemo(() => resolveEffectiveBindings(profile, overrides), [profile, overrides])
  const conflicts = useMemo(() => detectBindingConflicts(bindings), [bindings])
  const conflictsByAction = useMemo(() => {
    const map = new Map<ActionId, string[]>()
    for (const c of conflicts) {
      const list = map.get(c.actionId) ?? []
      list.push(c.message)
      map.set(c.actionId, list)
    }
    return map
  }, [conflicts])

  const filteredActions = useMemo(() => {
    const q = query.trim().toLowerCase()
    return actionRegistry.filter((action) => {
      if (category !== 'All' && action.category !== category) return false
      if (!q) return true
      const binding = (bindings[action.id] ?? '').toLowerCase()
      return (
        action.title.toLowerCase().includes(q) ||
        action.description.toLowerCase().includes(q) ||
        action.id.toLowerCase().includes(q) ||
        binding.includes(q) ||
        action.keywords.some((k) => k.toLowerCase().includes(q))
      )
    })
  }, [bindings, category, query])

  function handleCapture(event: KeyboardEvent<HTMLButtonElement>, actionId: ActionId) {
    if (listeningAction !== actionId) return
    event.preventDefault()
    event.stopPropagation()

    if (event.key === 'Escape') {
      setPendingSeq([])
      onListen(null)
      return
    }

    if (event.key === 'Enter' && pendingSeq.length > 0) {
      onBindingChange(actionId, pendingSeq.join(' '))
      setPendingSeq([])
      onListen(null)
      return
    }

    const chord = normalizeChord(event)
    if (!chord) return

    // Support 1-key or 2-key sequences: Shift+Enter commits multi-key, or single chord commits unless holding prefix
    if (pendingSeq.length === 0 && !event.ctrlKey && !event.altKey && ['G', 'D', 'Y'].includes(chord)) {
      setPendingSeq([chord])
      return
    }

    const full = [...pendingSeq, chord].join(' ')
    setPendingSeq([])
    onBindingChange(actionId, full)
    onListen(null)
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify({ profile, keybindings: overrides }, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `tasker-keybindings-${profile}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function importJson(file: File | null) {
    if (!file) return
    setImportError('')
    setImportSuccess('')
    try {
      const parsed = JSON.parse(await file.text()) as {
        profile?: unknown
        keybindings?: unknown
      }
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        !parsed.keybindings ||
        typeof parsed.keybindings !== 'object' ||
        Array.isArray(parsed.keybindings)
      ) {
        throw new Error('Expected JSON with a "keybindings" object.')
      }
      const sanitized: Record<string, string | null> = {}
      for (const [k, v] of Object.entries(parsed.keybindings as Record<string, unknown>)) {
        if (!Object.prototype.hasOwnProperty.call(actionMap, k)) {
          throw new Error(`Unknown action ID "${k}" in keybindings.`)
        }
        if (v !== null && (typeof v !== 'string' || !v.trim())) {
          throw new Error(`Invalid binding for "${k}": expected a non-empty string or null.`)
        }
        sanitized[k] = v === null ? null : v.trim()
      }
      if (typeof parsed.profile === 'string' && ['default', 'vim', 'i3'].includes(parsed.profile)) {
        onProfileChange(parsed.profile as KeybindingProfile)
      }
      onImportBindings(sanitized)
      setImportSuccess('Keybindings imported successfully.')
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : 'Invalid keybinding file')
    }
  }

  return (
    <section className="view">
      <div className="view-header">
        <div>
          <p className="view-eyebrow">Keyboard engine</p>
          <h2 className="view-title">Shortcuts &amp; Profiles</h2>
          <p className="view-description">
            Choose a keymap profile, search and rebind any action, detect conflicts, or import/export bindings.
          </p>
        </div>
        <div className="inline-actions">
          <button className="button" type="button" onClick={exportJson}>
            Export JSON
          </button>
          <label className="button">
            Import JSON
            <input
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                void importJson(e.target.files?.[0] ?? null)
                e.currentTarget.value = ''
              }}
            />
          </label>
          <button className="button button--danger" onClick={onResetAll} type="button">
            Reset defaults
          </button>
        </div>
      </div>

      {importError && (
        <p role="alert" className="card card--pad form-error">
          {importError}
        </p>
      )}
      {importSuccess && (
        <p role="status" className="card card--pad">
          {importSuccess}
        </p>
      )}

      {conflicts.length > 0 && (
        <div role="alert" className="card card--pad form-error">
          <strong>{plural(Math.ceil(conflicts.length / 2), 'shortcut conflict')} detected.</strong> Rebind or disable
          conflicting entries below.
        </div>
      )}

      <div className="card card--pad shortcut-controls">
        <div className="form-grid form-grid--columns">
          <label className="form-label">
            Keybinding profile
            <select
              className="select"
              aria-label="Keybinding profile"
              value={profile}
              onChange={(e) => onProfileChange(e.target.value as KeybindingProfile)}
            >
              <option value="default">Default (Linear / Todoist, browser-safe)</option>
              <option value="vim">Vim-inspired (o capture, dd delete, u undo)</option>
              <option value="i3">i3 / dwm-inspired (Alt+D palette, Alt+H/L/V/E panes)</option>
            </select>
          </label>
          <label className="form-label">
            Interaction mode
            <select
              className="select"
              aria-label="Interaction mode"
              value={interactionMode}
              onChange={(e) => onInteractionModeChange(e.target.value as InteractionMode)}
            >
              <option value="standard">Standard (direct shortcuts outside text inputs)</option>
              <option value="vim-modal">Vim Modal (Normal / Visual / Insert badge in status bar)</option>
            </select>
          </label>
          <label className="form-label">
            Search actions
            <input
              className="field"
              type="search"
              placeholder="Filter by action name, ID, or key…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>

        <div className="inline-actions" role="tablist" aria-label="Shortcut categories">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={category === cat}
              className={`button ${category === cat ? 'button--primary' : ''}`}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="card card--pad">
        <div className="shortcut-table">
          {filteredActions.map((action) => {
            const effective = bindings[action.id]
            const isOverridden = Object.prototype.hasOwnProperty.call(overrides, action.id)
            const isListening = listeningAction === action.id
            const actionConflicts = conflictsByAction.get(action.id) ?? []
            const warning = lintBrowserBinding(effective)

            return (
              <div
                className={`shortcut-item ${actionConflicts.length ? 'has-conflict' : ''}`}
                key={action.id}
              >
                <div className="shortcut-item__info">
                  <div className="shortcut-item__head">
                    <strong>{action.title}</strong>
                    <span className="pill">{action.category}</span>
                    {isOverridden && <span className="pill">custom</span>}
                  </div>
                  <p className="shortcut-item__desc">{action.description}</p>
                  {actionConflicts.map((msg, i) => (
                    <p key={i} role="alert" className="shortcut-item__warn">
                      Conflict: {msg}
                    </p>
                  ))}
                  {warning && (
                    <p className="shortcut-item__warn">
                      Browser warning ({warning.binding}): {warning.reason}
                    </p>
                  )}
                </div>

                <div className="shortcut-item__controls">
                  <button
                    className={`button shortcut-record-btn ${isListening ? 'is-listening' : ''}`}
                    type="button"
                    aria-pressed={isListening}
                    aria-label={`Rebind ${action.title}`}
                    onBlur={() => {
                      if (isListening) {
                        setPendingSeq([])
                        onListen(null)
                      }
                    }}
                    onClick={() => {
                      setPendingSeq([])
                      onListen(isListening ? null : action.id)
                    }}
                    onKeyDown={(e) => handleCapture(e, action.id)}
                  >
                    <kbd>
                      {isListening
                        ? pendingSeq.length
                          ? `${pendingSeq.join(' ')} + … (Enter to finish)`
                          : 'Press keys… (Esc to cancel)'
                        : (effective ?? 'Disabled')}
                    </kbd>
                  </button>
                  <button
                    className="button button--ghost"
                    type="button"
                    title="Disable this shortcut"
                    disabled={effective === null}
                    onClick={() => onBindingChange(action.id, null)}
                  >
                    Disable
                  </button>
                  {isOverridden && (
                    <button
                      className="button button--ghost"
                      type="button"
                      title="Reset this shortcut to profile default"
                      onClick={() => onResetSingle(action.id)}
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <section className="card card--pad shortcut-group">
        <h3 className="card-title">Quick workspace digits (1–0)</h3>
        <div className="shortcut-grid">
          {navigationShortcuts.map(({ item, key }) => (
            <div className="shortcut-row" key={item.id}>
              <kbd>{key}</kbd>
              <span className="inline-icon-label">
                <NavIcon view={item.id} size={14} />
                {item.label}
              </span>
            </div>
          ))}
        </div>
      </section>
    </section>
  )
}
