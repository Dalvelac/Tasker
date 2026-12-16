import { useEffect, useEffectEvent, useState } from 'react'
import { apiRequest } from '../lib/api'
import { plural } from '../lib/format'
import {
  disableDevice, enableDevice, observe, queueChange, readDevice, registerShell, resolveChange,
  synchronize, updateSnapshot, type Change, type Device, type Row,
} from '../features/offline/device'
import { Dialog } from './Dialog'

function loadInitialDevice(): { device: Device | null; error: string } {
  try {
    return { device: readDevice(), error: '' }
  } catch {
    return { device: null, error: 'Cannot read the local queue. Preserve browser storage.' }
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
  const save = (value:string, complete = false) => run(() => queueChange(device.workspace,value,editing ? original : row,change,complete))
  const resolve = (copy:boolean) => run(async () => {
    if (!copy && !window.confirm('Discard this local change and keep the server version?')) return
    await resolveChange(device.workspace,change!.key,copy)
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
        {!change?.done && <button className="button" disabled={busy} onClick={() => void save(title,true)}>Complete</button>}
      </div>}
    </>}
  </div>
}

export function OfflineTasks({ settings, refresh, tasks }: { tasks: unknown[]; settings: boolean; refresh: () => Promise<void> }) {
  const [initial] = useState(loadInitialDevice)
  const [device,setDevice] = useState<Device | null>(initial.device)
  const [available,setAvailable] = useState(false)
  const [online,setOnline] = useState(navigator.onLine)
  const [opened,setOpened] = useState(!navigator.onLine)
  const [title,setTitle] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState(initial.error)
  const conflicts = device?.queue.filter(c => c.conflict).length ?? 0

  async function run(action: () => Promise<void>) {
    if (busy) return false
    setBusy(true)
    setError('')
    try {
      await action()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this change.')
      return false
    } finally { setBusy(false) }
  }
  async function sync() {
    await run(async () => { await synchronize(); await refresh() })
  }
  const reconnect = useEffectEvent(() => {
    if (device) void sync()
  })
  const start = useEffectEvent(() => {
    if (!device || !navigator.onLine) return
    void registerShell().catch(() => setError('Could not update the offline shell.'))
    void sync()
  })
  useEffect(() => {
    let active = true
    const off = observe(() => {
      try { setDevice(readDevice()) } catch { setError('Cannot read the local queue. Preserve browser storage.') }
    })
    function lost() { setOnline(false); setOpened(true) }
    function connected() { setOnline(true); reconnect() }
    window.addEventListener('online',connected)
    window.addEventListener('offline',lost)
    queueMicrotask(() => { if (active) start() })
    return () => {
      active = false
      off()
      window.removeEventListener('online',connected)
      window.removeEventListener('offline',lost)
    }
  },[])
  useEffect(() => {
    if (!settings || device || !('serviceWorker' in navigator) || !navigator.locks || !import.meta.env.PROD) return
    let cancelled = false
    void apiRequest<{workspace:string|null}>('/api/offline',{ cache:'no-store' }).then(data => {
      if (!cancelled) setAvailable(!!data.workspace)
    }).catch(() => {})
    return () => { cancelled = true }
  },[device, settings])

  const workspace = device?.workspace
  useEffect(() => {
    if (!workspace || !online || opened) return
    const timer = window.setTimeout(() => {
      void updateSnapshot().catch(() => setError('Could not refresh the offline copy.'))
    }, 750)
    return () => clearTimeout(timer)
  }, [tasks, workspace, online, opened])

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
        if (await run(() => queueChange(device.workspace,title))) setTitle('')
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
