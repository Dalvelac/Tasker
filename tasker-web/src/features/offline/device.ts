import { ApiError, apiRequest } from '../../lib/api.ts'
import {
  isValidIsoCalendarDate,
  isValidOfflinePriority,
  isValidOfflineRevision,
  isValidOfflineTaskId,
  isValidOfflineTimestamp,
  isValidOfflineTitle,
  isValidOfflineUpdated,
  isValidOfflineUuid,
  isValidOfflineWorkspace,
  MAX_OFFLINE_TITLE_LENGTH,
} from '../../../shared/offlineValidation.ts'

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
export const CHANGED_OFFLINE_STORAGE_MESSAGE = 'Offline browser storage changed during synchronization. Loaded the latest local copy.'
const signal = 'tasker:device-change'

export class OfflineStorageError extends Error {
  constructor(message = CORRUPT_OFFLINE_STORAGE_MESSAGE) {
    super(message)
    this.name = 'OfflineStorageError'
  }
}

export class OfflineStorageChangedError extends Error {
  readonly state: 'missing' | 'replaced'
  constructor(state: 'missing' | 'replaced', message?: string) {
    super(
      message ??
        (state === 'missing'
          ? 'Offline browser storage was removed externally.'
          : CHANGED_OFFLINE_STORAGE_MESSAGE),
    )
    this.name = 'OfflineStorageChangedError'
    this.state = state
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateRow(raw: unknown): Row {
  if (!isPlainObject(raw)) throw new OfflineStorageError()
  const { id, revision, created_at, title, date, priority } = raw
  if (!isValidOfflineTaskId(id)) throw new OfflineStorageError()
  if (!isValidOfflineRevision(revision)) throw new OfflineStorageError()
  if (!isValidOfflineTimestamp(created_at)) throw new OfflineStorageError()
  if (!isValidOfflineTitle(title)) throw new OfflineStorageError()
  if (date !== null && !isValidIsoCalendarDate(date)) throw new OfflineStorageError()
  if (!isValidOfflinePriority(priority)) throw new OfflineStorageError()
  return { id, revision, created_at, title, date, priority }
}

function validateChange(raw: unknown): Change {
  if (!isPlainObject(raw)) throw new OfflineStorageError()
  const { key, base, title, done, sent, conflict } = raw
  if (!isValidOfflineUuid(key)) throw new OfflineStorageError()
  if (!isValidOfflineTitle(title, MAX_OFFLINE_TITLE_LENGTH)) throw new OfflineStorageError()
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
  if (!isValidOfflineWorkspace(workspace)) throw new OfflineStorageError()
  if (!isValidOfflineUpdated(updated)) throw new OfflineStorageError()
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

function notifyChange() {
  window.dispatchEvent(new Event(signal))
}

function writeRaw(raw: string | null) {
  if (raw !== null) localStorage.setItem(OFFLINE_STORAGE_KEY, raw)
  else localStorage.removeItem(OFFLINE_STORAGE_KEY)
  notifyChange()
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

/**
 * Tracks the exact raw localStorage value owned by an in-flight locked operation.
 *
 * Web Locks serialize cooperating Tasker tabs, while verify()/commit() detect
 * out-of-band modifications (external tabs, DevTools, same-document edits, or
 * recovery tools) across async boundaries before any further request or write.
 * Note: browser localStorage does not provide cross-process atomic CAS, so a
 * concurrent external writer racing inside the synchronous check-then-write
 * instruction pair cannot be prevented at the browser storage layer.
 */
type StorageSession = {
  verify: () => void
  commit: (next: Device | null) => void
}

function createStorageSession(initialRaw: string | null): StorageSession {
  let expectedRaw: string | null = initialRaw

  function verify() {
    const currentRaw = localStorage.getItem(OFFLINE_STORAGE_KEY)
    if (currentRaw === expectedRaw) return
    // Sync UI state even when the modification happened in the same document without a StorageEvent.
    notifyChange()
    if (currentRaw === null) {
      throw new OfflineStorageChangedError('missing')
    }
    // Distinguish corrupted storage from a replacement valid snapshot without touching currentRaw.
    parseDevice(currentRaw)
    throw new OfflineStorageChangedError('replaced')
  }

  function commit(next: Device | null) {
    verify()
    const nextRaw = next ? JSON.stringify(next) : null
    writeRaw(nextRaw)
    expectedRaw = nextRaw
  }

  return { verify, commit }
}

async function locked<T = void>(action: (device: Device | null, session: StorageSession) => Promise<T> | T): Promise<T> {
  return await navigator.locks.request(OFFLINE_STORAGE_KEY, async () => {
    const raw = localStorage.getItem(OFFLINE_STORAGE_KEY)
    const device = raw === null ? null : parseDevice(raw)
    const session = createStorageSession(raw)
    return await action(device, session)
  })
}

export function clearCorruptedDevice(expectedRaw?: string | null): Promise<boolean> {
  return navigator.locks.request(OFFLINE_STORAGE_KEY, () => {
    const raw = localStorage.getItem(OFFLINE_STORAGE_KEY)
    if (raw === null) {
      notifyChange()
      return false
    }
    if (expectedRaw !== undefined && raw !== expectedRaw) {
      // Storage changed while confirmation was open — refresh UI instead of clearing unseen data.
      notifyChange()
      return false
    }
    try {
      parseDevice(raw)
      // Data recovered cleanly in another tab — refuse to clear valid state.
      notifyChange()
      return false
    } catch {
      writeRaw(null)
      return true
    }
  })
}

async function load() {
  const data = await apiRequest<unknown>('/api/offline?list=1', {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  })
  if (!isPlainObject(data)) {
    throw new Error('Server returned an invalid offline snapshot. Your local queue was kept unchanged.')
  }
  if (data.workspace === null) {
    throw new Error('Offline access unavailable. Verify your private workspace.')
  }
  if (!isValidOfflineWorkspace(data.workspace) || !Array.isArray(data.rows)) {
    throw new Error('Server returned an invalid offline snapshot. Your local queue was kept unchanged.')
  }
  let rows: Row[]
  try {
    const seenIds = new Set<number>()
    rows = data.rows.map(entry => {
      const row = validateRow(entry)
      if (seenIds.has(row.id)) throw new Error('Duplicate row id')
      seenIds.add(row.id)
      return row
    })
  } catch (cause) {
    // Never classify a bad server response as local browser storage corruption.
    throw new Error('Server returned an invalid offline snapshot. Your local queue was kept unchanged.', { cause })
  }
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
  return locked(async (device, session) => {
    if (!device) return
    const latest = await load()
    session.verify()
    if (device.workspace !== latest.workspace) throw new Error('Workspace changed. Kept the original offline copy.')
    session.commit({ ...latest, queue: device.queue })
  })
}

export function enableDevice() {
  return locked(async (current, session) => {
    if (current) throw new Error('Offline access is already enabled.')
    const data = await load()
    session.verify()
    await registerShell()
    session.commit({ ...data, queue: [] })
  })
}

export function disableDevice() {
  return locked(async (current, session) => {
    if (current?.queue.length) throw new Error('Finish syncing or resolve pending changes first.')
    session.commit(null)
    const registration = await navigator.serviceWorker.getRegistration('/')
    if (localStorage.getItem(OFFLINE_STORAGE_KEY) !== null) return
    if (registration?.active?.scriptURL.includes('/offline-worker.js?')) await registration.unregister()
    for (const name of await caches.keys()) {
      if (localStorage.getItem(OFFLINE_STORAGE_KEY) !== null) return
      if (name.startsWith('tasker-shell-v1-')) await caches.delete(name)
    }
  })
}

export function queueChange(workspace: string, title: string, base?: Row, previous?: Change, done = false) {
  return locked((device, session) => {
    if (device?.workspace !== workspace) throw new Error('Offline workspace changed.')
    const old = device.queue.find(c => previous ? previous.key === c.key : base && base.id === c.base?.id)
    if (old?.sent || (previous && !old) || (!previous && old))
      throw new Error('This task changed in another tab. Review the list again.')
    if (!title.trim() || title.trim().length > 2000) throw new Error('Enter a title of 1–2000 characters.')
    const change: Change = { key: crypto.randomUUID(), title: title.trim(), base, done: done || old?.done ? true : undefined }
    session.commit({ ...device, queue: [...device.queue.filter(c => c !== old), change] })
  })
}

export function resolveChange(workspace: string, key: string, copy: boolean) {
  return locked((device, session) => {
    if (device?.workspace !== workspace) throw new Error('Offline workspace changed.')
    const change = device.queue.find(c => c.key === key)
    if (!change?.conflict) throw new Error('Conflict already resolved.')
    const nextQueue = device.queue.filter(c => c !== change)
    if (copy) nextQueue.push({ key: crypto.randomUUID(), title: change.title, done: change.done })
    session.commit({ ...device, queue: nextQueue })
  })
}

function isConfirmedSyncResult(result: unknown, isEdit: boolean): boolean {
  if (!isPlainObject(result)) return false
  return isEdit ? result.ok === true : isValidOfflineTaskId(result.id)
}

// Hold a same-origin Web Lock through ack persistence and reverify expected raw
// storage across every async boundary. A crashed tab or interrupted ack leaves an
// immutable sent payload, so retry replays the identical server receipt safely.
export function synchronize() {
  return locked(async (initialDevice, session) => {
    if (!initialDevice) return
    let device: Device = initialDevice
    const latest = await load()
    session.verify()
    if (latest.workspace !== device.workspace) {
      throw new Error('Workspace changed. Local changes kept. Reconnect to the original workspace.')
    }
    device = { ...device, rows: latest.rows, updated: latest.updated }
    session.commit(device)

    for (const change of [...device.queue]) {
      if (change.conflict) continue
      const sentDevice: Device = {
        ...device,
        queue: device.queue.map(c => c.key === change.key ? { ...c, sent: true } : c),
      }
      session.commit(sentDevice)
      device = sentDevice

      let confirmation: unknown
      try {
        confirmation = await apiRequest<unknown>('/api/offline', {
          method: 'POST', signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            workspace: device.workspace, key: change.key, id: change.base?.id,
            created: change.base?.created_at, revision: change.base?.revision, title: change.title, done: change.done,
          }),
        })
      } catch (e) {
        session.verify()
        if (!(e instanceof ApiError) || ![404, 409].includes(e.status) || !change.base) throw e
        const current = await load()
        session.verify()
        if (current.workspace !== device.workspace) throw new Error('Workspace changed. Kept local queue.', { cause: e })
        const conflict = { current: current.rows.find(row => row.id === change.base!.id)?.title ?? null }
        const conflictDevice: Device = {
          ...device,
          queue: device.queue.map(c => c.key === change.key ? { ...c, conflict } : c),
        }
        session.commit(conflictDevice)
        device = conflictDevice
        continue
      }

      // Stop before fetching a refresh or acknowledging if storage changed while POST was in flight.
      session.verify()
      if (!isConfirmedSyncResult(confirmation, Boolean(change.base))) {
        throw new Error('Server did not confirm saving this offline change. Your local draft was kept for retry.')
      }
      // Acknowledge only once we can also replace the cached projection without overwriting external changes.
      const refreshed = await load()
      session.verify()
      if (refreshed.workspace !== device.workspace) throw new Error('Workspace changed. Kept local queue.')
      const ackDevice: Device = {
        ...device,
        rows: refreshed.rows,
        updated: refreshed.updated,
        queue: device.queue.filter(c => c.key !== change.key),
      }
      session.commit(ackDevice)
      device = ackDevice
    }
  })
}
