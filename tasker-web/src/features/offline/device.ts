import { ApiError, apiRequest } from '../../lib/api.ts'

export type Row = { id: number; revision: number; created_at: string; title: string; date: string | null; priority: string }
export type Change = {
  key: string
  base?: Row
  title: string
  done?: true
  sent?: boolean
  conflict?: { current: string | null }
}
export type Device = { workspace: string; rows: Row[]; queue: Change[]; updated: number }
const storageKey = 'tasker.offline.v1'
const signal = 'tasker:device-change'
export function readDevice(): Device | null {
  const text = localStorage.getItem(storageKey)
  if (!text) return null
  const value = JSON.parse(text)
  if (!value.workspace || !Array.isArray(value.rows) || !Array.isArray(value.queue))
    throw new Error('Local queue unreadable. Preserve browser storage before recovery.')
  return value
}
function write(device: Device | null) {
  if (device) localStorage.setItem(storageKey,JSON.stringify(device))
  else localStorage.removeItem(storageKey)
  window.dispatchEvent(new Event(signal))
}
export function observe(listener: () => void) {
  window.addEventListener('storage',listener)
  window.addEventListener(signal,listener)
  return () => {
    window.removeEventListener('storage',listener)
    window.removeEventListener(signal,listener)
  }
}
function locked(action: (device: Device | null) => Promise<void> | void) {
  return navigator.locks.request(storageKey, () => action(readDevice()))
}
async function load() {
  const data = await apiRequest<{ workspace: string | null; rows: Row[] }>('/api/offline?list=1', {
    cache: 'no-store', signal: AbortSignal.timeout(15000),
  })
  if (!data.workspace || !Array.isArray(data.rows)) throw new Error('Offline access unavailable. Verify your private workspace.')
  return { workspace: data.workspace, rows: data.rows, updated: Date.now() }
}
export async function registerShell() {
  const build = new URL(import.meta.url).pathname.split('/').pop()
  const registration = await navigator.serviceWorker.register('/offline-worker.js?build=' + encodeURIComponent(build ?? ''))
  const worker = registration.installing
  if (worker) await new Promise<void>((resolve,reject) => {
    function changed() {
      if (worker!.state === 'activated') resolve()
      if (worker!.state === 'redundant') reject(new Error('Could not cache the app. Retry from a production build.'))
    }
    worker!.addEventListener('statechange',changed)
    changed()
  })
  await navigator.serviceWorker.ready
}
export function updateSnapshot() {
  return locked(async device => {
    if (!device) return
    const latest = await load()
    if (device.workspace !== latest.workspace) throw new Error('Workspace changed. Kept the original offline copy.')
    write({ ...latest, queue:device.queue })
  })
}
export function enableDevice() {
  return locked(async current => {
    if (current) throw new Error('Offline access is already enabled.')
    const data = await load()
    await registerShell()
    write({ ...data, queue: [] })
  })
}
export function disableDevice() {
  return locked(async current => {
    if (current?.queue.length) throw new Error('Finish syncing or resolve pending changes first.')
    write(null)
    const registration = await navigator.serviceWorker.getRegistration('/')
    if (registration?.active?.scriptURL.includes('/offline-worker.js?')) await registration.unregister()
    for (const name of await caches.keys()) if (name.startsWith('tasker-shell-v1-')) await caches.delete(name)
  })
}
export function queueChange(workspace: string, title: string, base?: Row, previous?: Change, done = false) {
  return locked(device => {
    if (device?.workspace !== workspace) throw new Error('Offline workspace changed.')
    const old = device.queue.find(c => previous ? previous.key === c.key : base && base.id === c.base?.id)
    if (old?.sent || (previous && !old) || (!previous && old))
      throw new Error('This task changed in another tab. Review the list again.')
    if (!title.trim() || title.trim().length > 2000) throw new Error('Enter a title of 1–2000 characters.')
    const change: Change = { key: crypto.randomUUID(), title:title.trim(), base, done: done || old?.done ? true : undefined }
    device.queue = [...device.queue.filter(c => c !== old),change]
    write(device)
  })
}

export function resolveChange(workspace: string, key: string, copy: boolean) {
  return locked(device => {
    if (device?.workspace !== workspace) throw new Error('Offline workspace changed.')
    const change = device.queue.find(c => c.key === key)
    if (!change?.conflict) throw new Error('Conflict already resolved.')
    device.queue = device.queue.filter(c => c !== change)
    if (copy) device.queue.push({ key:crypto.randomUUID(), title:change.title, done:change.done })
    write(device)
  })
}

// Hold a same-origin Web Lock through ack persistence. A crashed tab leaves an
// immutable sent payload, so retry can only replay the identical server receipt.
export function synchronize() {
  return locked(async device => {
    if (!device) return
    const latest = await load()
    if (latest.workspace !== device.workspace) throw new Error('Workspace changed. Local changes kept. Reconnect to the original workspace.')
    device.rows = latest.rows
    device.updated = latest.updated
    write(device)
    for (const change of [...device.queue]) {
      if (change.conflict) continue
      change.sent = true
      write(device)
      try {
        await apiRequest('/api/offline', {
          method: 'POST', signal: AbortSignal.timeout(15000),
          body: JSON.stringify({ workspace: device.workspace, key: change.key, id:change.base?.id,
            created:change.base?.created_at, revision:change.base?.revision, title:change.title, done:change.done }),
        })
      } catch (e) {
        if (!(e instanceof ApiError) || ![404,409].includes(e.status) || !change.base) throw e
        const current = await load()
        if (current.workspace !== device.workspace) throw new Error('Workspace changed. Kept local queue.', { cause: e })
        change.conflict = { current: current.rows.find(row => row.id === change.base!.id)?.title ?? null }
        write(device)
        continue
      }
      // Acknowledge only once we can also replace the cached projection.
      const refreshed = await load()
      if (refreshed.workspace !== device.workspace) throw new Error('Workspace changed. Kept local queue.')
      device.rows = refreshed.rows
      device.updated = refreshed.updated
      device.queue = device.queue.filter(c => c.key !== change.key)
      write(device)
    }
  })
}
