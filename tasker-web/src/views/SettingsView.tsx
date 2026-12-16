import { useCallback, useState } from 'react'
import { navigationItems, type ViewId } from '../app/navigation'
import { Dialog } from '../components/Dialog'
import { NavIcon } from '../components/NavIcon'
import { allDashboardWidgets, createDefaultConfig, validateConfig } from '../features/config/store'
import type {
  DashboardWidgetId,
  DensityMode,
  FontScale,
  TaskerConfig,
  ThemeMode,
} from '../features/config/types'
import {
  exportAllData,
  importAllData,
  listTrashTasks,
  restoreTask,
  type BackupImportResult,
} from '../features/tasks/api'
import type { Task } from '../features/tasks/types'
import { plural } from '../lib/format'

type SettingsTab = 'appearance' | 'layout' | 'config' | 'data'

type SettingsViewProps = {
  config: TaskerConfig
  onUpdateConfig: (updater: (prev: TaskerConfig) => TaskerConfig) => void
  onReplaceConfig: (next: TaskerConfig) => void
  onDataChanged: () => Promise<void>
}

const accentPresets = [
  { name: 'Sky (Default)', value: '#38bdf8' },
  { name: 'Emerald', value: '#22c55e' },
  { name: 'Violet', value: '#a78bfa' },
  { name: 'Amber', value: '#f59e0b' },
  { name: 'Rose', value: '#fb7185' },
  { name: 'Cyan', value: '#06b6d4' },
]

export function SettingsView({
  config,
  onUpdateConfig,
  onReplaceConfig,
  onDataChanged,
}: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('appearance')
  const [configText, setConfigText] = useState(() => JSON.stringify(config, null, 2))
  const [configError, setConfigError] = useState('')
  const [configNotice, setConfigNotice] = useState('')
  const [trash, setTrash] = useState<Task[]>([])
  const [trashLoading, setTrashLoading] = useState(false)
  const [dataNotice, setDataNotice] = useState('')
  const [dataError, setDataError] = useState('')
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge')
  const [pendingReplace, setPendingReplace] = useState<{
    fileName: string
    payload: unknown
    preview: BackupImportResult
  } | null>(null)
  const [confirmEmptyReplace, setConfirmEmptyReplace] = useState(false)
  const [recoveryDownloaded, setRecoveryDownloaded] = useState(false)
  const [importBusy, setImportBusy] = useState(false)

  const refreshTrash = useCallback(async () => {
    setTrashLoading(true)
    try {
      setTrash(await listTrashTasks())
    } catch (cause) {
      setDataError(cause instanceof Error ? cause.message : 'Could not load trash')
    } finally {
      setTrashLoading(false)
    }
  }, [])

  function selectTab(next: SettingsTab) {
    setTab(next)
    if (next === 'config') {
      setConfigText(JSON.stringify(config, null, 2))
      setConfigError('')
    } else if (next === 'data') {
      void refreshTrash()
    }
  }

  function applyConfigJson() {
    setConfigError('')
    setConfigNotice('')
    try {
      const parsed = JSON.parse(configText)
      const validated = validateConfig(parsed)
      if (!validated.ok) {
        setConfigError(validated.errors.join(' '))
        return
      }
      onReplaceConfig(validated.config)
      setConfigNotice('Configuration applied and saved.')
    } catch (cause) {
      setConfigError(cause instanceof Error ? cause.message : 'Invalid JSON syntax')
    }
  }

  function downloadConfigFile() {
    const blob = new Blob([JSON.stringify(config, null, 2) + '\n'], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'tasker.config.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function importConfigFile(file: File | null) {
    if (!file) return
    setConfigError('')
    setConfigNotice('')
    try {
      const text = await file.text()
      const validated = validateConfig(JSON.parse(text))
      if (!validated.ok) {
        setConfigError(validated.errors.join(' '))
        return
      }
      onReplaceConfig(validated.config)
      setConfigText(JSON.stringify(validated.config, null, 2))
      setConfigNotice('Configuration imported and applied.')
    } catch (cause) {
      setConfigError(cause instanceof Error ? cause.message : 'Could not import configuration file')
    }
  }

  async function handleExportBackup(filenamePrefix = 'tasker-backup') {
    setDataError('')
    setDataNotice('')
    try {
      const backup = await exportAllData()
      const blob = new Blob([JSON.stringify(backup, null, 2) + '\n'], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setDataNotice(
        `Exported ${plural(backup.tables.sections.length, 'section')} and ${plural(backup.tables.tasks.length, 'task/note', 'tasks/notes')}.`,
      )
      return true
    } catch (cause) {
      setDataError(cause instanceof Error ? cause.message : 'Export failed')
      return false
    }
  }

  function formatImportSummary(result: BackupImportResult) {
    if (result.mode === 'replace') {
      return `Replaced workspace from backup: ${plural(result.inserted.sections, 'section')}, ${plural(result.inserted.tasks, 'task/note', 'tasks/notes')}, ${plural(result.inserted.tags, 'tag')}.`
    }
    const remappedTotal =
      Object.keys(result.remapped.sections).length +
      Object.keys(result.remapped.tasks).length +
      Object.keys(result.remapped.tags).length
    const parts = [
      `Merged backup: inserted ${plural(result.inserted.sections, 'section')}, ${plural(result.inserted.tasks, 'task/note', 'tasks/notes')}, ${plural(result.inserted.tags, 'tag')}`,
      `skipped ${plural(result.skipped.sections, 'section')}, ${plural(result.skipped.tasks, 'task/note', 'tasks/notes')}, ${plural(result.skipped.tags, 'tag')}`,
    ]
    if (remappedTotal > 0) parts.push(`${plural(remappedTotal, 'ID collision')} safely remapped`)
    if (result.conflicts.length > 0) parts.push(plural(result.conflicts.length, 'conflict notice'))
    return parts.join('; ') + '.'
  }

  async function handleImportBackup(file: File | null) {
    if (!file || importBusy) return
    setDataError('')
    setDataNotice('')
    setImportBusy(true)
    try {
      let parsed: unknown
      try {
        parsed = JSON.parse(await file.text())
      } catch {
        throw new Error('Could not parse backup file: invalid JSON syntax.')
      }

      // Always validate structure, required tables, unique keys and relationships before writing or confirming.
      const preview = await importAllData(parsed, importMode, { dryRun: true })

      if (importMode === 'replace') {
        setConfirmEmptyReplace(false)
        setRecoveryDownloaded(false)
        setPendingReplace({ fileName: file.name, payload: parsed, preview })
        return
      }

      const result = await importAllData(parsed, 'merge')
      await onDataChanged()
      await refreshTrash()
      setDataNotice(formatImportSummary(result))
    } catch (cause) {
      setDataError(cause instanceof Error ? cause.message : 'Restore failed')
    } finally {
      setImportBusy(false)
    }
  }

  async function confirmReplaceBackup() {
    if (!pendingReplace || importBusy) return
    if (pendingReplace.preview.isEmptyArchive && !confirmEmptyReplace) return
    setImportBusy(true)
    setDataError('')
    setDataNotice('')
    try {
      const result = await importAllData(pendingReplace.payload, 'replace')
      setPendingReplace(null)
      await onDataChanged()
      await refreshTrash()
      setDataNotice(formatImportSummary(result))
    } catch (cause) {
      setDataError(cause instanceof Error ? cause.message : 'Replace restore failed')
      setPendingReplace(null)
    } finally {
      setImportBusy(false)
    }
  }

  function toggleHiddenView(id: ViewId) {
    onUpdateConfig((prev) => {
      const exists = prev.sidebar.hiddenViews.includes(id)
      return {
        ...prev,
        sidebar: {
          ...prev.sidebar,
          hiddenViews: exists
            ? prev.sidebar.hiddenViews.filter((v) => v !== id)
            : [...prev.sidebar.hiddenViews, id],
        },
      }
    })
  }

  function toggleDashboardWidget(id: DashboardWidgetId) {
    onUpdateConfig((prev) => {
      const exists = prev.dashboard.widgets.includes(id)
      const next = exists
        ? prev.dashboard.widgets.filter((w) => w !== id)
        : [...prev.dashboard.widgets, id]
      return {
        ...prev,
        dashboard: { widgets: next.length ? next : [id] },
      }
    })
  }

  function moveWidget(id: DashboardWidgetId, delta: -1 | 1) {
    onUpdateConfig((prev) => {
      const list = [...prev.dashboard.widgets]
      const idx = list.indexOf(id)
      const target = idx + delta
      if (idx < 0 || target < 0 || target >= list.length) return prev
      const [item] = list.splice(idx, 1)
      list.splice(target, 0, item)
      return { ...prev, dashboard: { widgets: list } }
    })
  }

  return (
    <section className="view">
      <div className="view-header">
        <div>
          <p className="view-eyebrow">Personalization &amp; Data</p>
          <h2 className="view-title">Settings</h2>
          <p className="view-description">
            Configure themes, sidebar and dashboard layout, portable config-as-code JSON, backups, and deleted item recovery.
          </p>
        </div>
      </div>

      <div className="inline-actions" role="tablist" aria-label="Settings sections">
        {(
          [
            ['appearance', 'Appearance & Theme'],
            ['layout', 'Sidebar & Dashboard'],
            ['config', 'Config-as-Code (JSON)'],
            ['data', 'Backup, Restore & Trash'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            className={`button ${tab === id ? 'button--primary' : ''}`}
            onClick={() => selectTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'appearance' && (
        <div className="card card--pad form-grid">
          <h3 className="card-title">Theme &amp; Density</h3>
          <div className="form-grid form-grid--columns">
            <label className="form-label">
              Color mode
              <select
                className="select"
                value={config.theme}
                onChange={(e) => onUpdateConfig((prev) => ({ ...prev, theme: e.target.value as ThemeMode }))}
              >
                <option value="dark">Dark (Default)</option>
                <option value="light">Light</option>
              </select>
            </label>
            <label className="form-label">
              Interface density
              <select
                className="select"
                value={config.density}
                onChange={(e) => onUpdateConfig((prev) => ({ ...prev, density: e.target.value as DensityMode }))}
              >
                <option value="comfortable">Comfortable</option>
                <option value="compact">Compact (High information density)</option>
              </select>
            </label>
            <label className="form-label">
              Typography scale
              <select
                className="select"
                value={config.fontScale}
                onChange={(e) => onUpdateConfig((prev) => ({ ...prev, fontScale: e.target.value as FontScale }))}
              >
                <option value="small">Small (13.5px)</option>
                <option value="normal">Normal (15px)</option>
                <option value="large">Large (16.5px)</option>
              </select>
            </label>
          </div>

          <div className="form-label">
            Accent color
            <div className="inline-actions">
              {accentPresets.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  className={`button ${config.accentColor.toLowerCase() === preset.value ? 'button--primary' : ''}`}
                  onClick={() => onUpdateConfig((prev) => ({ ...prev, accentColor: preset.value }))}
                >
                  <span className="sidebar__section-dot" style={{ background: preset.value }} /> {preset.name}
                </button>
              ))}
              <input
                type="color"
                aria-label="Custom accent color"
                className="field"
                style={{ width: 56, padding: 2 }}
                value={config.accentColor}
                onChange={(e) => onUpdateConfig((prev) => ({ ...prev, accentColor: e.target.value }))}
              />
            </div>
          </div>
        </div>
      )}

      {tab === 'layout' && (
        <div className="dashboard-grid">
          <div className="card card--pad form-grid">
            <h3 className="card-title">Sidebar customization</h3>
            <label className="form-label">
              Sidebar density
              <select
                className="select"
                value={config.sidebar.density}
                onChange={(e) =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    sidebar: { ...prev.sidebar, density: e.target.value as DensityMode },
                  }))
                }
              >
                <option value="comfortable">Comfortable</option>
                <option value="compact">Compact</option>
              </select>
            </label>
            <label className="settings-check">
              <input
                type="checkbox"
                checked={config.sidebar.showSections}
                onChange={(e) =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    sidebar: { ...prev.sidebar, showSections: e.target.checked },
                  }))
                }
              />
              Show Section Workspaces in sidebar
            </label>
            <label className="settings-check">
              <input
                type="checkbox"
                checked={config.sidebar.showSmartWorkspaces}
                onChange={(e) =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    sidebar: { ...prev.sidebar, showSmartWorkspaces: e.target.checked },
                  }))
                }
              />
              Show Smart Workspaces in sidebar
            </label>
            <div className="form-label">
              Built-in navigation visibility
              <div className="settings-check-grid">
                {navigationItems
                  .filter((item) => item.id !== 'settings')
                  .map((item) => {
                    const visible = !config.sidebar.hiddenViews.includes(item.id)
                    return (
                      <label className="settings-check" key={item.id}>
                        <input
                          type="checkbox"
                          checked={visible}
                          onChange={() => toggleHiddenView(item.id)}
                        />
                        <span className="inline-icon-label">
                          <NavIcon view={item.id} size={14} />
                          {item.label}
                        </span>
                      </label>
                    )
                  })}
              </div>
            </div>
          </div>

          <div className="card card--pad form-grid">
            <h3 className="card-title">Dashboard widgets</h3>
            <p className="view-description">Enable, disable, and reorder widgets shown on the Dashboard.</p>
            <div className="task-list">
              {[
                ...config.dashboard.widgets
                  .map((id) => allDashboardWidgets.find((w) => w.id === id))
                  .filter((w): w is { id: DashboardWidgetId; label: string } => Boolean(w)),
                ...allDashboardWidgets.filter((w) => !config.dashboard.widgets.includes(w.id)),
              ].map((widget) => {
                const position = config.dashboard.widgets.indexOf(widget.id)
                const enabled = position !== -1
                return (
                  <div className="mini-task" key={widget.id}>
                    <label className="settings-check">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={() => toggleDashboardWidget(widget.id)}
                      />
                      <strong>{widget.label}</strong>
                    </label>
                    {enabled && (
                      <div className="inline-actions">
                        <button
                          type="button"
                          className="button"
                          disabled={position === 0}
                          aria-label={`Move ${widget.label} up`}
                          onClick={() => moveWidget(widget.id, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="button"
                          disabled={position === config.dashboard.widgets.length - 1}
                          aria-label={`Move ${widget.label} down`}
                          onClick={() => moveWidget(widget.id, 1)}
                        >
                          ↓
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {tab === 'config' && (
        <div className="card card--pad form-grid">
          <div className="view-header">
            <div>
              <h3 className="card-title">Portable Config-as-Code (tasker.config.v1)</h3>
              <p className="view-description">
                Edit, validate, export, or import your entire Tasker configuration as versioned JSON.
              </p>
            </div>
            <div className="inline-actions">
              <button className="button" type="button" onClick={downloadConfigFile}>
                Download JSON
              </button>
              <label className="button">
                Import file
                <input
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(e) => {
                    void importConfigFile(e.target.files?.[0] ?? null)
                    e.currentTarget.value = ''
                  }}
                />
              </label>
              <button
                className="button button--danger"
                type="button"
                onClick={() => {
                  if (window.confirm('Reset all Tasker UI, theme, sidebar, and keybinding settings to defaults?')) {
                    const def = createDefaultConfig()
                    onReplaceConfig(def)
                    setConfigText(JSON.stringify(def, null, 2))
                    setConfigNotice('Configuration reset to defaults.')
                  }
                }}
              >
                Reset defaults
              </button>
            </div>
          </div>
          <textarea
            aria-label="Tasker JSON configuration"
            className="textarea config-editor"
            rows={18}
            value={configText}
            onChange={(e) => setConfigText(e.target.value)}
          />
          {configError && (
            <p role="alert" className="form-error">
              {configError}
            </p>
          )}
          {configNotice && <p role="status">{configNotice}</p>}
          <div className="inline-actions">
            <button className="button button--primary" type="button" onClick={applyConfigJson}>
              Validate &amp; Apply JSON
            </button>
          </div>
        </div>
      )}

      {tab === 'data' && (
        <div className="dashboard-grid">
          <div className="card card--pad form-grid">
            <h3 className="card-title">Full Data Export &amp; Restore</h3>
            <p className="view-description">
              Export all sections, tasks, recurring history, tags, and Markdown vault notes into a portable JSON archive.
            </p>
            {dataError && (
              <p role="alert" className="form-error">
                {dataError}
              </p>
            )}
            {dataNotice && <p role="status">{dataNotice}</p>}
            <div className="inline-actions">
              <button className="button button--primary" type="button" onClick={() => void handleExportBackup()}>
                Export full backup (.json)
              </button>
            </div>
            <hr className="context-menu__sep" />
            <label className="form-label">
              Restore mode
              <select
                className="select"
                value={importMode}
                onChange={(e) => setImportMode(e.target.value as 'merge' | 'replace')}
              >
                <option value="merge">Merge (keep existing items, add missing backup rows)</option>
                <option value="replace">Replace (overwrite local DB with backup snapshot)</option>
              </select>
            </label>
            <label className="button">
              Restore from backup JSON…
              <input
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(e) => {
                  void handleImportBackup(e.target.files?.[0] ?? null)
                  e.currentTarget.value = ''
                }}
              />
            </label>
          </div>

          <div className="card card--pad form-grid">
            <div className="day-group__title">
              <span>Recoverable Trash ({trash.length})</span>
              <button className="button" type="button" onClick={() => void refreshTrash()}>
                Refresh
              </button>
            </div>
            <p className="view-description">
              Deleted tasks and notes are soft-deleted and can be restored safely at any time.
            </p>
            {trashLoading ? (
              <p role="status">Loading deleted items…</p>
            ) : trash.length === 0 ? (
              <p className="view-description">Trash is empty.</p>
            ) : (
              <div className="task-list">
                {trash.map((item) => (
                  <div className="mini-task" key={item.id}>
                    <span style={{ background: item.section_color ?? '#9CA3AF' }} />
                    <div>
                      <strong>{item.title}</strong>
                      <small style={{ display: 'block', color: 'var(--text-muted)' }}>
                        {item.kind === 'note' ? `Note · ${item.source_path ?? 'Unfiled'}` : item.section_name ?? 'Inbox'}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="button button--primary"
                      onClick={async () => {
                        setDataError('')
                        setDataNotice('')
                        try {
                          await restoreTask(item.id)
                          await onDataChanged()
                          await refreshTrash()
                          setDataNotice(`Restored "${item.title}".`)
                        } catch (cause) {
                          setDataError(cause instanceof Error ? cause.message : 'Could not restore item')
                        }
                      }}
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {pendingReplace && (
        <Dialog label="Confirm backup replacement" onClose={() => !importBusy && setPendingReplace(null)}>
          <div className="form-grid">
            <h2>Confirm workspace replacement</h2>
            <p className="view-description">
              Archive <strong>{pendingReplace.fileName}</strong> passed validation. Replacing overwrites your current
              database and clears undo history.
            </p>
            {pendingReplace.preview.current && (
              <div className="card card--pad">
                <strong>Current workspace (will be replaced)</strong>
                <p className="view-description">
                  {plural(pendingReplace.preview.current.sections, 'section')} ·{' '}
                  {plural(pendingReplace.preview.current.tasks, 'task')} ·{' '}
                  {plural(pendingReplace.preview.current.notes, 'note')} ·{' '}
                  {plural(pendingReplace.preview.current.tags, 'tag')}
                </p>
              </div>
            )}
            {pendingReplace.preview.incoming && (
              <div className="card card--pad">
                <strong>Incoming backup snapshot</strong>
                <p className="view-description">
                  {plural(pendingReplace.preview.incoming.sections, 'section')} ·{' '}
                  {plural(pendingReplace.preview.incoming.tasks, 'task')} ·{' '}
                  {plural(pendingReplace.preview.incoming.notes, 'note')} ·{' '}
                  {plural(pendingReplace.preview.incoming.tags, 'tag')}
                </p>
              </div>
            )}
            {pendingReplace.preview.isEmptyArchive && (
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={confirmEmptyReplace}
                  onChange={(e) => setConfirmEmptyReplace(e.target.checked)}
                />
                <span>I confirm replacing my workspace with a genuinely empty snapshot (0 records).</span>
              </label>
            )}
            <div className="inline-actions">
              <button
                type="button"
                className="button"
                disabled={importBusy}
                onClick={async () => {
                  if (await handleExportBackup('tasker-recovery-backup')) {
                    setRecoveryDownloaded(true)
                  }
                }}
              >
                {recoveryDownloaded ? 'Recovery backup downloaded' : 'Download recovery backup'}
              </button>
              <button
                type="button"
                className="button button--danger"
                disabled={importBusy || (Boolean(pendingReplace.preview.isEmptyArchive) && !confirmEmptyReplace)}
                onClick={() => void confirmReplaceBackup()}
              >
                {importBusy ? 'Replacing…' : 'Confirm replace'}
              </button>
              <button
                type="button"
                className="button"
                disabled={importBusy}
                data-initial-focus
                onClick={() => setPendingReplace(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  )
}
