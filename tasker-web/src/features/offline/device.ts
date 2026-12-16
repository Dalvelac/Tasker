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

export const OFFLINE_STORAGE_KEY = 'tasker.offline.v1'
export const CORRUPT_OFFLINE_STORAGE_MESSAGE = 'Cannot read the local queue. Preserve browser storage.'
const signal = 'tasker:device-change'
const validPriorities = new Set(['low', 'normal', 'high', 'urgent'])
const uuidPattern = /^[a-f0-9-]{36}$/i
const datePattern = /^\d{4}-\d{2}-\d{2}$/

export class OfflineStorageError extends Error {
  constructor(message = CORRUPT_OFFLINE_STORAGE_MESSAGE) {
    super(message)
    this.name = 'OfflineStorageError'
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidIsoDate(value: string): boolean {
  if (!datePattern.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(value)
}

function validateRow(raw: unknown): Row {
  if (!isPlainObject(raw)) throw new OfflineStorageError()
  const { id, revision, created_at, title, date, priority } = raw
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) throw new OfflineStorageError()
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) throw new OfflineStorageError()
  if (typeof created_at !== 'string' || !created_at.trim()) throw new OfflineStorageError()
  if (typeof title !== 'string' || !title.trim()) throw new OfflineStorageError()
  if (date !== null && (typeof date !== 'string' || !isValidIsoDate(date))) throw new OfflineStorageError()
  if (typeof priority !== 'string' || !validPriorities.has(priority)) throw new OfflineStorageError()
  return { id, revision, created_at, title, date, priority }
}

function validateChange(raw: unknown): Change {
  if (!isPlainObject(raw)) throw new OfflineStorageError()
  const { key, base, title, done, sent, conflict } = raw
  if (typeof key !== 'string' || !uuidPattern.test(key)) throw new OfflineStorageError()
  if (typeof title !== 'string' || !title.trim() || title.length > 2000) throw new OfflineStorageError()
  const validated: Change = { key, title }
  if ('base' in raw && base !== undefined) {
    validated.base = validateRow(base)
  }
  if ('done' in raw && done !== undefined) {
    if (done !== true) throw new OfflineStorageError()
    validated.done = true
  }
  if ('sent' in raw && sent !== undefined) {
    if (typeof sent !== 'boolean') throw new OfflineStorageError()
    validated.sent = sent
  }
  if ('conflict' in raw && conflict !== undefined) {
    if (!isPlainObject(conflict) || !('current' in conflict)) throw new OfflineStorageError()
    if (conflict.current !== null && typeof conflict.current !== 'string') throw new OfflineStorageError()
    validated.conflict = { current: conflict.current }
  }
  return validated
}

export function validateDevice(value: unknown): Device {
  if (!isPlainObject(value)) throw new OfflineStorageError()
  const { workspace, rows, queue, updated } = value
  if (typeof workspace !== 'string' || !workspace.trim()) throw new OfflineStorageError()
  if (typeof updated !== 'number' || !Number.isFinite(updated) || updated < 0) throw new OfflineStorageError()
  if (!Array.isArray(rows) || !Array.isArray(queue)) throw new OfflineStorageError()

  const validRows: Row[] = []
  const seenRowIds = new Set<number>()
  for (const entry of rows) {
    const row = validateRow(entry)
    if (seenRowIds.has(row.id)) throw new OfflineStorageError()
    seenRowIds.add(row.id)
    validRows.push(row)
  }
  const validQueue: Change[] = []
  const seenKeys = new Set<string>()
  for (const entry of queue) {
    const change = validateChange(entry)
    if (seenKeys.has(change.key)) throw new OfflineStorageError()
    seenKeys.add(change.key)
    validQueue.push(change)
  }
  return { workspace, rows: validRows, queue: validQueue, updated }
}

export function parseDevice(text: string): Device {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new OfflineStorageError()
  }
  return validateDevice(parsed)
}

export function readRawDevice(): string | null {
  return localStorage.getItem(OFFLINE_STORAGE_KEY)
}

export function readDevice(): Device | null {
  const text = localStorage.getItem(OFFLINE_STORAGE_KEY)
  if (text === null) return null
  return parseDevice(text)
}

function write(device: Device | null) {
  if (device) localStorage.setItem(OFFLINE_STORAGE_KEY, JSON.stringify(device))
  else localStorage.removeItem(OFFLINE_STORAGE_KEY)
  window.dispatchEvent(new Event(signal))
}

export function observe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === OFFLINE_STORAGE_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(signal, listener)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(signal, listener)
  }
}

function locked<T = void>(action: (device: Device | null) => Promise<T> | T) {
  return navigator.locks.request(OFFLINE_STORAGE_KEY, () => action(readDevice()))
}

export function clearCorruptedDevice(): Promise<boolean> {
  return navigator.locks.request(OFFLINE_STORAGE_KEY, () => {
    const raw = localStorage.getItem(OFFLINE_STORAGE_KEY)
    if (raw === null) return false
    try {
      parseDevice(raw)
      // Data recovered cleanly in another tab — refuse to clear valid state.
      window.dispatchEvent(new Event(signal))
      return false
    } catch {
      write(null)
      return true
    }
  })
}

async function load() {
  const data = await apiRequest<{ workspace: string | null; rows: unknown }>('/api/offline?list=1', {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  })
  if (!data.workspace || typeof data.workspace !== 'string' || !Array.isArray(data.rows)) {
    throw new Error('Offline access unavailable. Verify your private workspace.')
  }
  const rows = data.rows.map(validateRow)
  return { workspace: data.workspace, rows, updated: Date.now() }
}

export async function registerShell() {
  const build = new URL(import.meta.url).pathname.split('/').pop()
  const registration = await navigator.serviceWorker.register('/offline-worker.js?build=' + encodeURIComponent(build ?? ''))
  const worker = registration.installing
  if (worker) await new Promise<void>((resolve, reject) => {
    function changed() {
      if (worker!.state === 'activated') resolve()
      if (worker!.state === 'redundant') reject(new Error('Could not cache the app. Retry from a production build.'))
    }
    worker!.addEventListener('statechange', changed)
    changed()
  })
  await navigator.serviceWorker.ready
}

export function updateSnapshot() {
  return locked(async device => {
    if (!device) return
    const latest = await load()
    if (device.workspace !== latest.workspace) throw new Error('Workspace changed. Kept the original offline copy.')
    write({ ...latest, queue: device.queue })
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
    const change: Change = { key: crypto.randomUUID(), title: title.trim(), base, done: done || old?.done ? true : undefined }
    device.queue = [...device.queue.filter(c => c !== old), change]
    write(device)
  })
}

export function resolveChange(workspace: string, key: string, copy: boolean) {
  return locked(device => {
    if (device?.workspace !== workspace) throw new Error('Offline workspace changed.')
    const change = device.queue.find(c => c.key === key)
    if (!change?.conflict) throw new Error('Conflict already resolved.')
    device.queue = device.queue.filter(c => c !== change)
    if (copy) device.queue.push({ key: crypto.randomUUID(), title: change.title, done: change.done })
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
          body: JSON.stringify({
            workspace: device.workspace, key: change.key, id: change.base?.id,
            created: change.base?.created_at, revision: change.base?.revision, title: change.title, done: change.done,
          }),
        })
      } catch (e) {
        if (!(e instanceof ApiError) || ![404, 409].includes(e.status) || !change.base) throw e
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
