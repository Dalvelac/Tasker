import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clearCorruptedDevice,
  CORRUPT_OFFLINE_STORAGE_MESSAGE,
  disableDevice,
  enableDevice,
  OFFLINE_STORAGE_KEY,
  OfflineStorageError,
  parseDevice,
  queueChange,
  readDevice,
  resolveChange,
  synchronize,
  updateSnapshot,
  validateDevice,
  type Change,
  type Device,
  type Row,
} from '../src/features/offline/device.ts'

const VALID_KEY_1 = '11111111-1111-4111-8111-111111111111'
const VALID_KEY_2 = '22222222-2222-4222-8222-222222222222'
const VALID_KEY_3 = '33333333-3333-4333-8333-333333333333'

function sampleRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 10,
    revision: 2,
    created_at: '2026-10-01 09:00:00',
    title: 'Draft quarterly memo',
    date: '2026-10-15',
    priority: 'normal',
    ...overrides,
  }
}

function sampleDevice(overrides: Partial<Device> = {}): Device {
  return {
    workspace: 'a'.repeat(64),
    updated: 1_760_000_000_000,
    rows: [sampleRow()],
    queue: [],
    ...overrides,
  }
}

function installBrowserStorage(initialRaw: string | null) {
  const store = new Map<string, string>()
  if (initialRaw !== null) store.set(OFFLINE_STORAGE_KEY, initialRaw)
  const originalLocalStorage = globalThis.localStorage
  const originalNavigator = globalThis.navigator
  const originalWindow = globalThis.window
  const originalFetch = globalThis.fetch
  let fetchCalls = 0

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, String(value)) },
      removeItem: (key: string) => { store.delete(key) },
    },
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      locks: {
        request: async (_name: string, fn: () => unknown) => fn(),
      },
    },
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      dispatchEvent: () => true,
    },
  })
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    value: async () => {
      fetchCalls += 1
      throw new Error('fetch should not have been called for corrupted offline storage')
    },
  })

  return {
    getRaw: () => store.get(OFFLINE_STORAGE_KEY) ?? null,
    setRaw: (raw: string) => { store.set(OFFLINE_STORAGE_KEY, raw) },
    getFetchCalls: () => fetchCalls,
    restore() {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalLocalStorage })
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: originalNavigator })
      Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow })
      Object.defineProperty(globalThis, 'fetch', { configurable: true, value: originalFetch })
    },
  }
}

test('parseDevice accepts valid offline snapshots including nullable fields and legitimate pending edits', () => {
  const baseRow = sampleRow({ id: 42, revision: 0, date: null, priority: 'urgent' })
  const queue: Change[] = [
    { key: VALID_KEY_1, title: 'Capture offline thought' },
    { key: VALID_KEY_2, title: 'Revise memo', base: baseRow, done: true, sent: false },
    {
      key: VALID_KEY_3,
      title: 'Conflicting title',
      base: sampleRow({ id: 43, priority: 'low' }),
      sent: true,
      conflict: { current: 'Server title' },
    },
  ]
  const snapshot = sampleDevice({
    updated: 0,
    rows: [
      sampleRow({ id: 1, priority: 'low', date: null }),
      sampleRow({ id: 2, priority: 'normal', date: '2026-02-28' }),
      sampleRow({ id: 3, priority: 'high', date: '2028-02-29' }),
      sampleRow({ id: 4, priority: 'urgent', date: '2026-12-31' }),
    ],
    queue,
  })
  const parsed = parseDevice(JSON.stringify(snapshot))
  assert.deepEqual(parsed, snapshot)

  const nullConflictSnapshot = sampleDevice({
    queue: [{ key: VALID_KEY_1, title: 'Deleted remotely', base: baseRow, conflict: { current: null } }],
  })
  assert.deepEqual(parseDevice(JSON.stringify(nullConflictSnapshot)), nullConflictSnapshot)
})

test('parseDevice rejects invalid JSON syntax, null roots, and malformed root structures', () => {
  const invalidPayloads = [
    '',
    '{broken-json',
    'null',
    '[]',
    '"workspace"',
    '42',
    'true',
    JSON.stringify({}),
    JSON.stringify({ workspace: '', rows: [], queue: [], updated: 1 }),
    JSON.stringify({ workspace: '   ', rows: [], queue: [], updated: 1 }),
    JSON.stringify({ workspace: 123, rows: [], queue: [], updated: 1 }),
    JSON.stringify({ workspace: 'ws', rows: null, queue: [], updated: 1 }),
    JSON.stringify({ workspace: 'ws', rows: [], queue: {}, updated: 1 }),
    JSON.stringify({ workspace: 'ws', rows: [], queue: [], updated: -1 }),
    JSON.stringify({ workspace: 'ws', rows: [], queue: [], updated: '100' }),
    JSON.stringify({ workspace: 'ws', rows: [], queue: [] }),
  ]

  for (const payload of invalidPayloads) {
    assert.throws(
      () => parseDevice(payload),
      err => err instanceof OfflineStorageError && err.message === CORRUPT_OFFLINE_STORAGE_MESSAGE,
      `Expected payload to be rejected: ${payload}`,
    )
  }

  assert.throws(() => validateDevice({ workspace: 'ws', rows: [], queue: [], updated: Number.NaN }), OfflineStorageError)
  assert.throws(() => validateDevice({ workspace: 'ws', rows: [], queue: [], updated: Number.POSITIVE_INFINITY }), OfflineStorageError)
})

test('validateDevice rejects null rows, missing required row fields, invalid row field types, and duplicate row IDs', () => {
  const valid = sampleRow()
  const badRows: unknown[] = [
    null,
    undefined,
    'row',
    [],
    {},
    { ...valid, id: undefined },
    { ...valid, id: 0 },
    { ...valid, id: -5 },
    { ...valid, id: 1.5 },
    { ...valid, id: '10' },
    { ...valid, revision: undefined },
    { ...valid, revision: -1 },
    { ...valid, revision: 1.2 },
    { ...valid, revision: '2' },
    { ...valid, created_at: '' },
    { ...valid, created_at: '   ' },
    { ...valid, created_at: 123 },
    { ...valid, title: '' },
    { ...valid, title: '   ' },
    { ...valid, title: null },
    { ...valid, date: undefined },
    { ...valid, date: '2026-02-31' },
    { ...valid, date: 'not-a-date' },
    { ...valid, date: 20261015 },
    { ...valid, priority: 'critical' },
    { ...valid, priority: null },
  ]

  for (const badRow of badRows) {
    assert.throws(
      () => validateDevice({ ...sampleDevice(), rows: [badRow] }),
      OfflineStorageError,
      `Expected bad row to be rejected: ${JSON.stringify(badRow)}`,
    )
  }

  assert.throws(
    () => validateDevice({ ...sampleDevice(), rows: [sampleRow({ id: 7 }), sampleRow({ id: 7, title: 'Duplicate' })] }),
    OfflineStorageError,
  )
})

test('validateDevice rejects null queue entries, invalid nested base/conflict records, bad field types, and mixed valid+corrupted queues', () => {
  const validBase = sampleRow()
  const validChange: Change = { key: VALID_KEY_1, title: 'Valid offline edit', base: validBase }

  const badChanges: unknown[] = [
    null,
    undefined,
    'change',
    [],
    {},
    { title: 'Missing key' },
    { key: 'not-a-uuid', title: 'Bad key' },
    { key: VALID_KEY_2, title: '' },
    { key: VALID_KEY_2, title: '   ' },
    { key: VALID_KEY_2, title: 'x'.repeat(2001) },
    { key: VALID_KEY_2, title: 123 },
    { key: VALID_KEY_2, title: 'Bad done', done: false },
    { key: VALID_KEY_2, title: 'Bad done type', done: 'yes' },
    { key: VALID_KEY_2, title: 'Bad sent type', sent: 'true' },
    { key: VALID_KEY_2, title: 'Null base', base: null },
    { key: VALID_KEY_2, title: 'Incomplete base', base: { id: 1 } },
    { key: VALID_KEY_2, title: 'Invalid base date', base: { ...validBase, date: '2026-13-01' } },
    { key: VALID_KEY_2, title: 'Invalid base priority', base: { ...validBase, priority: 'p0' } },
    { key: VALID_KEY_2, title: 'Null conflict', conflict: null },
    { key: VALID_KEY_2, title: 'Empty conflict', conflict: {} },
    { key: VALID_KEY_2, title: 'Array conflict', conflict: [] },
    { key: VALID_KEY_2, title: 'Numeric conflict current', conflict: { current: 123 } },
    { key: VALID_KEY_2, title: 'Undefined conflict current', conflict: { current: undefined } },
  ]

  for (const badChange of badChanges) {
    assert.throws(
      () => validateDevice({ ...sampleDevice(), queue: [validChange, badChange] }),
      OfflineStorageError,
      `Expected mixed queue with bad change to be rejected: ${JSON.stringify(badChange)}`,
    )
  }

  assert.throws(
    () => validateDevice({ ...sampleDevice(), queue: [validChange, { key: VALID_KEY_1, title: 'Duplicate key' }] }),
    OfflineStorageError,
  )
})

test('storage operations refuse to sync, refresh, overwrite, or discard corrupted offline data', async () => {
  const corruptedRaw = JSON.stringify({
    workspace: 'a'.repeat(64),
    updated: 1_760_000_000_000,
    rows: [null],
    queue: [{ key: VALID_KEY_1, title: 'Keep me safe' }, null],
  })
  const env = installBrowserStorage(corruptedRaw)
  try {
    assert.throws(() => readDevice(), OfflineStorageError)
    await assert.rejects(() => synchronize(), OfflineStorageError)
    await assert.rejects(() => updateSnapshot(), OfflineStorageError)
    await assert.rejects(() => enableDevice(), OfflineStorageError)
    await assert.rejects(() => disableDevice(), OfflineStorageError)
    await assert.rejects(() => queueChange('a'.repeat(64), 'Another edit'), OfflineStorageError)
    await assert.rejects(() => resolveChange('a'.repeat(64), VALID_KEY_1, true), OfflineStorageError)

    assert.equal(env.getFetchCalls(), 0, 'No network requests should be issued while offline storage is corrupted')
    assert.equal(env.getRaw(), corruptedRaw, 'Corrupted browser storage must remain untouched byte-for-byte')

    // If another tab restores valid storage before clearCorruptedDevice runs, clearCorruptedDevice must not delete it.
    const validRaw = JSON.stringify(sampleDevice())
    env.setRaw(validRaw)
    assert.equal(await clearCorruptedDevice(), false)
    assert.equal(env.getRaw(), validRaw)

    // When storage is genuinely corrupted, explicit clearCorruptedDevice removes it.
    env.setRaw(corruptedRaw)
    assert.equal(await clearCorruptedDevice(), true)
    assert.equal(env.getRaw(), null)
  } finally {
    env.restore()
  }
})
