import { useCallback, useEffect, useEffectEvent, useState } from 'react'
import { apiRequest } from '../lib/api'
import { plural } from '../lib/format'
import {
  clearCorruptedDevice, CORRUPT_OFFLINE_STORAGE_MESSAGE, disableDevice, enableDevice, observe,
  OfflineStorageChangedError, OfflineStorageError, queueChange, readDevice, readRawDevice,
  registerShell, resolveChange, synchronize, updateSnapshot, type Change, type Device, type Row,
} from '../features/offline/device'
import { isValidOfflineWorkspace } from '../../shared/offlineValidation'
import { Dialog } from './Dialog'

const SNAPSHOT_REFRESH_ERROR = 'Could not refresh the offline copy.'

function loadInitialDevice(): { device: Device | null; corrupted: boolean; error: string } {
  try {
    return { device: readDevice(), corrupted: false, error: '' }
  } catch (e) {
    if (e instanceof OfflineStorageError) {
      return { device: null, corrupted: true, error: e.message }
    }
    return { device: null, corrupted: false, error: '' }
  }
}

function OfflineRow({ row, change, device, run, busy, refresh }: {
  refresh: () => Promise<void>
  row?: Row; change?: Change; device: Device; busy: boolean; run: (action: () => Promise<void>) => Promise<boolean>
}) {
  const title = change?.title ?? row!.title
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(title)
  const [original, setOriginal] = useState(row)
  const save = (value: string, complete = false) => run(() => queueChange(device.workspace, value, editing ? original : row, change, complete))
  const resolve = (copy: boolean) => run(async () => {
    if (!copy && !window.confirm('Discard this local change and keep the server version?')) return
    await resolveChange(device.workspace, change!.key, copy)
    if (navigator.onLine) { await synchronize(); await refresh() }
  })
  return <div className="offline-row">
    {editing ? <form className="layout-line" onSubmit={async e => {
      e.preventDefault()
      if (await save(draft)) setEditing(false)
    }}>
      <input className="field" aria-label="Edit queued title" maxLength={2000} value={draft} onChange={e => setDraft(e.target.value)} />
      <button className="button" disabled={busy || !draft.trim()}>Save</button>
      <button className="button" type="button" onClick={() => setEditing(false)}>Cancel</button>
    </form> : <>
      <div><strong>{title}</strong> {row?.date} {change && <small>{change.done ? 'Completion queued' : 'Queued'}</small>}</div>
      {change?.conflict ? <div>
        <p>Server · {change.conflict.current ?? 'Unavailable or no longer active'}</p>
        <div className="inline-actions">
          <button className="button" disabled={busy} onClick={() => void resolve(true)}>Save mine as new</button>
          <button className="button" disabled={busy} onClick={() => void resolve(false)}>Keep server</button>
        </div>
      </div> : !change?.sent && <div className="inline-actions">
        <button className="button" disabled={busy} onClick={() => { setEditing(true); setDraft(title); setOriginal(row) }}>Edit</button>
        {!change?.done && <button className="button" disabled={busy} onClick={() => void save(title, true)}>Complete</button>}
      </div>}
    </>}
  </div>
}

export function OfflineTasks({ settings, refresh, tasks }: { tasks: unknown[]; settings: boolean; refresh: () => Promise<void> }) {
  const [initial] = useState(loadInitialDevice)
  const [device, setDevice] = useState<Device | null>(initial.device)
  const [corrupted, setCorrupted] = useState(initial.corrupted)
  const [available, setAvailable] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [opened, setOpened] = useState(!navigator.onLine && Boolean(initial.device))
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(initial.error)
  const conflicts = device?.queue.filter(c => c.conflict).length ?? 0

  const markCorrupted = useCallback((message = CORRUPT_OFFLINE_STORAGE_MESSAGE) => {
    setDevice(null)
    setOpened(false)
    setCorrupted(true)
    setError(message)
  }, [])
  const syncFromStorage = useCallback(() => {
    try {
      const next = readDevice()
      setDevice(next)
      if (!next) setOpened(false)
      setCorrupted(false)
      setError(prev => {
        if (!next || next.queue.length === 0) return ''
        if (prev === CORRUPT_OFFLINE_STORAGE_MESSAGE) return ''
        return prev
      })
      return { corrupted: false, device: next }
    } catch (e) {
      if (e instanceof OfflineStorageError) {
        markCorrupted(e.message)
        return { corrupted: true, device: null }
      }
      setDevice(null)
      setOpened(false)
      setCorrupted(false)
      return { corrupted: false, device: null }
    }
  }, [markCorrupted])
  async function run(action: () => Promise<void>) {
    if (busy) return false
    setBusy(true)
    setError('')
    try {
      await action()
      return true
    } catch (e) {
      if (e instanceof OfflineStorageError) {
        markCorrupted(e.message)
        return false
      }
      if (e instanceof OfflineStorageChangedError) {
        const latest = syncFromStorage()
        if (!latest.corrupted && e.state === 'replaced') setError(e.message)
        return false
      }
      try {
        const latest = readDevice()
        setDevice(latest)
        if (!latest) setOpened(false)
        setError(e instanceof Error ? e.message : 'Could not save this change.')
      } catch (readErr) {
        if (readErr instanceof OfflineStorageError) markCorrupted(readErr.message)
        else setError(e instanceof Error ? e.message : 'Could not save this change.')
      }
      return false
    } finally { setBusy(false) }
  }
  async function sync() {
    if (corrupted || !device) return
    await run(async () => { await synchronize(); await refresh() })
  }
  function downloadRawBackup() {
    let raw: string | null = null
    try { raw = readRawDevice() } catch { /* storage blocked */ }
    if (raw === null) return
    const blob = new Blob([raw], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `tasker-offline-raw-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function handleClearCorrupted() {
    if (busy || !corrupted) return
    let expectedRaw: string | null = null
    try { expectedRaw = readRawDevice() } catch { /* storage blocked */ }
    if (!window.confirm('Clear the unreadable offline copy from this browser? Download a raw backup first if you need to inspect pending edits.')) return
    await run(async () => {
      const removed = await clearCorruptedDevice(expectedRaw)
      if (removed) setCorrupted(false)
    })
  }
  const reconnect = useEffectEvent(() => {
    if (device && !corrupted) void sync()
  })
  const start = useEffectEvent(() => {
    if (!device || corrupted || !navigator.onLine) return
    void registerShell().catch(() => {
      try {
        if (readDevice()) setError('Could not update the offline shell.')
      } catch (e) {
        if (e instanceof OfflineStorageError) markCorrupted(e.message)
      }
    })
    void sync()
  })
  const handleOffline = useEffectEvent(() => {
    setOnline(false)
    if (device && !corrupted) setOpened(true)
  })
  useEffect(() => {
    let active = true
    const off = observe(() => {
      syncFromStorage()
    })
    function connected() { setOnline(true); reconnect() }
    window.addEventListener('online', connected)
    window.addEventListener('offline', handleOffline)
    queueMicrotask(() => { if (active) start() })
    return () => {
      active = false
      off()
      window.removeEventListener('online', connected)
      window.removeEventListener('offline', handleOffline)
    }
  }, [syncFromStorage])
  useEffect(() => {
    if (!settings || device || corrupted || !('serviceWorker' in navigator) || !navigator.locks || !import.meta.env.PROD) return
    let cancelled = false
    void apiRequest<{ workspace?: string | null } | undefined>('/api/offline', { cache: 'no-store' }).then(data => {
      if (!cancelled) setAvailable(isValidOfflineWorkspace(data?.workspace))
    }).catch(() => {})
    return () => { cancelled = true }
  }, [device, corrupted, settings])

  const workspace = device?.workspace
  useEffect(() => {
    if (!workspace || corrupted || !online || opened) return
    const timer = window.setTimeout(() => {
      void updateSnapshot()
        .then(() => {
          setError(prev => (prev === SNAPSHOT_REFRESH_ERROR ? '' : prev))
        })
        .catch(e => {
          if (e instanceof OfflineStorageError) {
            markCorrupted(e.message)
            return
          }
          if (e instanceof OfflineStorageChangedError) {
            syncFromStorage()
            return
          }
          try {
            if (readDevice()) setError(prev => prev || SNAPSHOT_REFRESH_ERROR)
          } catch (readErr) {
            if (readErr instanceof OfflineStorageError) markCorrupted(readErr.message)
          }
        })
    }, 750)
    return () => clearTimeout(timer)
  }, [tasks, workspace, corrupted, online, opened, markCorrupted, syncFromStorage])

  if (corrupted) {
    return <>
      <span role="alert">{CORRUPT_OFFLINE_STORAGE_MESSAGE}</span>
      <button className="button" type="button" onClick={downloadRawBackup}>Download offline backup</button>
      <button className="button" type="button" disabled={busy} onClick={() => void handleClearCorrupted()}>Clear corrupted copy</button>
    </>
  }

  if (!device) {
    if (!settings || !available) return error ? <span role="alert">{error}</span> : null
    return <>
      <button className="button" disabled={busy} onClick={() => {
        if (window.confirm('Store up to 250 active task titles and pending edits in this browser? Only enable this on a private device.'))
          void run(enableDevice)
      }}>Enable offline tasks</button>
      {error && <span role="alert">{error}</span>}
    </>
  }

  const pending = new Set(device.queue.map(c => c.base?.id))
  const summary = (online ? 'Offline tasks' : 'Offline') + ' · ' + device.queue.length + ' queued' +
    (conflicts ? ' · ' + plural(conflicts, 'conflict') : '') + (error ? ' · check sync' : '')
  return <>
    <button className="button" onClick={() => setOpened(true)}>{summary}</button>
    {opened && <Dialog wide label="Offline tasks" onClose={() => setOpened(false)}>
      <div className="modal-header">
        <h2 className="modal-title">Offline tasks</h2>
        <button className="button" onClick={() => setOpened(false)}>Close</button>
      </div>
      <div className="inline-actions">
        <span role="status">{busy ? 'Saving…' : summary}</span>
        {online && <button className="button" disabled={busy} onClick={() => void sync()}>Sync now</button>}
        {online && !device.queue.length && <button className="button" disabled={busy}
          onClick={() => { if (window.confirm('Remove this device’s offline copy?')) void run(disableDevice) }}>Remove offline copy</button>}
      </div>
      <p className="view-description">Up to 250 active tasks · {new Date(device.updated).toLocaleString()} · Changes sync on reconnect or with Sync now.</p>
      {error && <p role="alert">{error}</p>}
      <form className="layout-line" onSubmit={async e => {
        e.preventDefault()
        if (await run(() => queueChange(device.workspace, title))) setTitle('')
      }}>
        <input data-initial-focus className="field" aria-label="Offline task title" maxLength={2000} value={title}
          disabled={busy} placeholder="New Inbox task" onChange={e => setTitle(e.target.value)} />
        <button className="button button--primary" disabled={!title.trim() || busy}>Queue task</button>
      </form>
      {device.queue.map(change => <OfflineRow refresh={refresh} key={change.key} row={change.base} change={change} busy={busy} device={device} run={run} />)}
      {device.rows.filter(r => !pending.has(r.id)).map(row =>
        <OfflineRow refresh={refresh} key={row.id} row={row} busy={busy} device={device} run={run} />)}
    </Dialog>}
  </>
}
