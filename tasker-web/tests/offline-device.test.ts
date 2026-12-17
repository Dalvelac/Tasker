import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isValidOfflineTimestamp,
  isValidOfflineUuid,
  isValidOfflineWorkspace,
} from '../shared/offlineValidation.ts'
import {
  clearCorruptedDevice,
  CORRUPT_OFFLINE_STORAGE_MESSAGE,
  disableDevice,
  enableDevice,
  OFFLINE_STORAGE_KEY,
  OfflineStorageChangedError,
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

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(status >= 400 ? data : { data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function installBrowserStorage(
  initialRaw: string | null,
  options: {
    onFetch?: (url: string, init: RequestInit | undefined, callIndex: number) => Promise<Response> | Response
    onRegisterSw?: () => Promise<void> | void
  } = {},
) {
  const store = new Map<string, string>()
  if (initialRaw !== null) store.set(OFFLINE_STORAGE_KEY, initialRaw)
  const originalLocalStorage = globalThis.localStorage
  const originalNavigator = globalThis.navigator
  const originalWindow = globalThis.window
  const originalFetch = globalThis.fetch
  let fetchCalls = 0
  let dispatchedSignals = 0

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
      serviceWorker: {
        register: async () => {
          await options.onRegisterSw?.()
          return { installing: null }
        },
        ready: Promise.resolve({}),
        getRegistration: async () => null,
      },
    },
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      dispatchEvent: () => {
        dispatchedSignals += 1
        return true
      },
    },
  })
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    value: async (input: string | URL | Request, init?: RequestInit) => {
      fetchCalls += 1
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (options.onFetch) return options.onFetch(url, init, fetchCalls)
      throw new Error('fetch should not have been called for corrupted offline storage')
    },
  })

  return {
    getRaw: () => store.get(OFFLINE_STORAGE_KEY) ?? null,
    setRaw: (raw: string | null) => {
      if (raw === null) store.delete(OFFLINE_STORAGE_KEY)
      else store.set(OFFLINE_STORAGE_KEY, raw)
    },
    getFetchCalls: () => fetchCalls,
    getDispatchedSignals: () => dispatchedSignals,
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
    JSON.stringify({ workspace: 'ws', rows: [], queue: [], updated: 1 }),
    JSON.stringify({ workspace: 'g'.repeat(64), rows: [], queue: [], updated: 1 }),
    JSON.stringify({ workspace: 'a'.repeat(63), rows: [], queue: [], updated: 1 }),
    JSON.stringify({ workspace: 123, rows: [], queue: [], updated: 1 }),
    JSON.stringify({ workspace: 'a'.repeat(64), rows: null, queue: [], updated: 1 }),
    JSON.stringify({ workspace: 'a'.repeat(64), rows: [], queue: {}, updated: 1 }),
    JSON.stringify({ workspace: 'a'.repeat(64), rows: [], queue: [], updated: -1 }),
    JSON.stringify({ workspace: 'a'.repeat(64), rows: [], queue: [], updated: 1.5 }),
    JSON.stringify({ workspace: 'a'.repeat(64), rows: [], queue: [], updated: '100' }),
    JSON.stringify({ workspace: 'a'.repeat(64), rows: [], queue: [] }),
  ]

  for (const payload of invalidPayloads) {
    assert.throws(
      () => parseDevice(payload),
      err => err instanceof OfflineStorageError && err.message === CORRUPT_OFFLINE_STORAGE_MESSAGE,
      `Expected payload to be rejected: ${payload}`,
    )
  }

  assert.throws(() => validateDevice({ workspace: 'a'.repeat(64), rows: [], queue: [], updated: Number.NaN }), OfflineStorageError)
  assert.throws(() => validateDevice({ workspace: 'a'.repeat(64), rows: [], queue: [], updated: Number.POSITIVE_INFINITY }), OfflineStorageError)
})

test('shared offline identity and timestamp validators accept canonical formats and reject malformed values', () => {
  // Valid UUIDs: crypto.randomUUID(), RFC 4122/9562 v1/v4/v5/v7, uppercase & lowercase
  const validUuids = [
    crypto.randomUUID(),
    crypto.randomUUID().toUpperCase(),
    '6ba7b810-9dad-11d1-80b4-00c04fd430c8', // v1
    '6ba7b811-9dad-51d1-90b4-00c04fd430c8', // v5
    '0192b7e8-7c4d-7a2b-a123-456789abcdef', // v7
  ]
  for (const id of validUuids) {
    assert.equal(isValidOfflineUuid(id), true, `Expected valid UUID: ${id}`)
  }

  const invalidUuids: unknown[] = [
    '-'.repeat(36),
    '00000000-0000-0000-0000-000000000000', // nil UUID
    'ffffffff-ffff-ffff-ffff-ffffffffffff', // max UUID
    '11111111-1111-0111-8111-111111111111', // version 0
    '11111111-1111-9111-8111-111111111111', // unsupported version 9
    '11111111-1111-4111-0111-111111111111', // invalid variant 0
    '11111111-1111-4111-c111-111111111111', // invalid variant c
    '11111111111141118111111111111111', // missing hyphens
    '1111111-11111-4111-8111-111111111111', // misplaced hyphens
    '11111111-1111-4111-8111-11111111111g', // non-hex char
    '11111111-1111-4111-8111-11111111111', // too short (35)
    '11111111-1111-4111-8111-1111111111111', // too long (37)
    ` ${VALID_KEY_1}`,
    '',
    null,
    123,
  ]
  for (const bad of invalidUuids) {
    assert.equal(isValidOfflineUuid(bad), false, `Expected invalid UUID to be rejected: ${String(bad)}`)
    assert.throws(
      () => validateDevice(sampleDevice({ queue: [{ key: bad as string, title: 'Bad key change' }] })),
      OfflineStorageError,
    )
  }

  // Valid SQLite and ISO 8601 timestamps (preserving exact string untouched)
  const validTimestamps = [
    '2026-10-01 09:00:00',
    '2024-02-29 23:59:59',
    '2000-02-29 00:00:00',
    '2026-10-01 09:00:00.123',
    '2026-10-01T09:00:00Z',
    '2026-10-01T09:00:00.123456Z',
    '2026-10-01T09:00:00+02:00',
    '2026-10-01T09:00:00-05:30',
    '2026-10-01T09:00:00-12:00',
    '2026-10-01T09:00:00+14:00',
  ]
  for (const stamp of validTimestamps) {
    assert.equal(isValidOfflineTimestamp(stamp), true, `Expected valid timestamp: ${stamp}`)
    const parsed = parseDevice(JSON.stringify(sampleDevice({ rows: [sampleRow({ created_at: stamp })] })))
    assert.equal(parsed.rows[0].created_at, stamp, 'Timestamp string must be preserved verbatim')
  }

  const invalidTimestamps: unknown[] = [
    '',
    '   ',
    'broken-date',
    'another',
    '2026-10-01', // date only without time
    '2026-02-29 12:00:00', // non-leap year
    '1900-02-29 12:00:00', // century non-leap year
    '2026-04-31 12:00:00', // April has 30 days
    '2026-13-01 12:00:00', // invalid month
    '2026-00-10 12:00:00', // zero month
    '0000-01-01 00:00:00', // zero year
    '2026-10-01 24:00:00', // invalid hour
    '2026-10-01 12:60:00', // invalid minute
    '2026-10-01 12:00:60', // invalid second
    '2026-10-01T12:00:00+14:01', // invalid offset > +14:00
    '2026-10-01T12:00:00-12:01', // invalid offset < -12:00
    '2026-10-01T12:00:00-13:00', // invalid negative offset hour
    '2026-10-01T12:00:00+25:00', // invalid offset hour
    '2026-10-01T12:00:00-05:60', // invalid offset minute
    ' 2026-10-01 09:00:00', // leading space
    '2026-10-01 09:00:00 ', // trailing space
    null,
    1760000000000,
  ]
  for (const bad of invalidTimestamps) {
    assert.equal(isValidOfflineTimestamp(bad), false, `Expected invalid timestamp to be rejected: ${String(bad)}`)
    assert.throws(
      () => validateDevice(sampleDevice({ rows: [sampleRow({ created_at: bad as string })] })),
      OfflineStorageError,
    )
    assert.throws(
      () =>
        validateDevice(sampleDevice({
          queue: [
            { key: VALID_KEY_1, title: 'Valid draft' },
            { key: VALID_KEY_2, title: 'Damaged base stamp', base: sampleRow({ created_at: bad as string }) },
          ],
        })),
      OfflineStorageError,
    )
  }

  // Workspace digest validation
  assert.equal(isValidOfflineWorkspace('0123456789abcdef'.repeat(4)), true)
  assert.equal(isValidOfflineWorkspace('0123456789ABCDEF'.repeat(4)), false)
  assert.equal(isValidOfflineWorkspace('w'.repeat(64)), false)
  assert.equal(isValidOfflineWorkspace('ws'), false)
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

    // When storage changes to another corrupted payload before confirmation completes, refuse to delete unseen data.
    env.setRaw(corruptedRaw)
    assert.equal(await clearCorruptedDevice('different-corrupted-payload'), false)
    assert.equal(env.getRaw(), corruptedRaw)

    // When storage is genuinely corrupted and matches expectedRaw, explicit clearCorruptedDevice removes it.
    assert.equal(await clearCorruptedDevice(corruptedRaw), true)
    assert.equal(env.getRaw(), null)
  } finally {
    env.restore()
  }
})

test('in-flight sync, snapshot refresh, and enablement detect external corruption across every async boundary', async () => {
  const ws = 'a'.repeat(64)
  const listPayload = { workspace: ws, rows: [sampleRow({ id: 10, title: 'Server row' })] }
  const damagedDraft = JSON.stringify({
    workspace: ws,
    updated: 1_760_000_000_001,
    rows: [sampleRow()],
    queue: [{ key: VALID_KEY_3, title: 'Surviving recoverable draft' }, null],
  })

  // 1. Corruption during initial synchronization GET
  {
    const initial = JSON.stringify(sampleDevice({ queue: [{ key: VALID_KEY_1, title: 'Pending 1' }] }))
    const env = installBrowserStorage(initial, {
      onFetch: async () => {
        env.setRaw(damagedDraft)
        return jsonResponse(listPayload)
      },
    })
    try {
      await assert.rejects(() => synchronize(), OfflineStorageError)
      assert.equal(env.getRaw(), damagedDraft)
      assert.equal(env.getFetchCalls(), 1, 'Must stop before issuing any POST')
    } finally {
      env.restore()
    }
  }

  // 2. Corruption during background snapshot refresh (updateSnapshot)
  {
    const initial = JSON.stringify(sampleDevice())
    const env = installBrowserStorage(initial, {
      onFetch: async () => {
        env.setRaw(damagedDraft)
        return jsonResponse(listPayload)
      },
    })
    try {
      await assert.rejects(() => updateSnapshot(), OfflineStorageError)
      assert.equal(env.getRaw(), damagedDraft)
    } finally {
      env.restore()
    }
  }

  // 3. Corruption during an outstanding POST (multiple queued changes — must stop before ack GET and before item #2)
  {
    const initial = JSON.stringify(sampleDevice({
      queue: [
        { key: VALID_KEY_1, title: 'First queued item' },
        { key: VALID_KEY_2, title: 'Second queued item' },
      ],
    }))
    const methods: string[] = []
    const env = installBrowserStorage(initial, {
      onFetch: async (_url, init) => {
        const method = init?.method ?? 'GET'
        methods.push(method)
        if (method === 'POST') {
          env.setRaw(damagedDraft)
          return jsonResponse({ id: 101, undoToken: 'sync-1' }, 201)
        }
        return jsonResponse(listPayload)
      },
    })
    try {
      await assert.rejects(() => synchronize(), OfflineStorageError)
      assert.equal(env.getRaw(), damagedDraft)
      assert.deepEqual(methods, ['GET', 'POST'], 'Must abort immediately after POST without fetching ack or sending item #2')
    } finally {
      env.restore()
    }
  }

  // 4. Corruption after a successful POST during the post-POST acknowledgement GET
  {
    const initial = JSON.stringify(sampleDevice({
      queue: [
        { key: VALID_KEY_1, title: 'First queued item' },
        { key: VALID_KEY_2, title: 'Second queued item' },
      ],
    }))
    const methods: string[] = []
    let getCount = 0
    const env = installBrowserStorage(initial, {
      onFetch: async (_url, init) => {
        const method = init?.method ?? 'GET'
        methods.push(method)
        if (method === 'POST') return jsonResponse({ id: 101, undoToken: 'sync-1' }, 201)
        getCount += 1
        if (getCount === 2) env.setRaw(damagedDraft)
        return jsonResponse(listPayload)
      },
    })
    try {
      await assert.rejects(() => synchronize(), OfflineStorageError)
      assert.equal(env.getRaw(), damagedDraft)
      assert.deepEqual(methods, ['GET', 'POST', 'GET'], 'Must stop before acknowledging item #1 or sending item #2')
    } finally {
      env.restore()
    }
  }

  // 5. Corruption during conflict snapshot retrieval (after HTTP 409 POST)
  {
    const initial = JSON.stringify(sampleDevice({
      queue: [{ key: VALID_KEY_1, title: 'Stale edit', base: sampleRow() }],
    }))
    let getCount = 0
    const env = installBrowserStorage(initial, {
      onFetch: async (_url, init) => {
        if (init?.method === 'POST') return jsonResponse({ error: 'Conflict' }, 409)
        getCount += 1
        if (getCount === 2) env.setRaw(damagedDraft)
        return jsonResponse(listPayload)
      },
    })
    try {
      await assert.rejects(() => synchronize(), OfflineStorageError)
      assert.equal(env.getRaw(), damagedDraft)
    } finally {
      env.restore()
    }
  }

  // 6. Corruption during offline enablement (during initial GET and during registerShell)
  {
    const env = installBrowserStorage(null, {
      onFetch: async () => {
        env.setRaw(damagedDraft)
        return jsonResponse(listPayload)
      },
    })
    try {
      await assert.rejects(() => enableDevice(), OfflineStorageError)
      assert.equal(env.getRaw(), damagedDraft)
    } finally {
      env.restore()
    }
  }
  {
    const env = installBrowserStorage(null, {
      onFetch: async () => jsonResponse(listPayload),
      onRegisterSw: async () => {
        env.setRaw(damagedDraft)
      },
    })
    try {
      await assert.rejects(() => enableDevice(), OfflineStorageError)
      assert.equal(env.getRaw(), damagedDraft)
    } finally {
      env.restore()
    }
  }
})

test('in-flight sync preserves externally replaced snapshots, removals, backups, and workspace mismatches', async () => {
  const ws = 'a'.repeat(64)
  const listPayload = { workspace: ws, rows: [sampleRow({ id: 10, title: 'Fresh server row' })] }

  // Replacement with a valid snapshot containing additional pending changes
  {
    const initial = JSON.stringify(sampleDevice({ queue: [] }))
    const replacementWithExtraDraft = JSON.stringify(sampleDevice({
      updated: 1_760_000_000_555,
      queue: [{ key: VALID_KEY_2, title: 'Externally added pending draft' }],
    }))
    const env = installBrowserStorage(initial, {
      onFetch: async () => {
        env.setRaw(replacementWithExtraDraft)
        return jsonResponse(listPayload)
      },
    })
    try {
      await assert.rejects(
        () => synchronize(),
        err => err instanceof OfflineStorageChangedError && err.state === 'replaced',
      )
      assert.equal(env.getRaw(), replacementWithExtraDraft)
      assert.ok(env.getDispatchedSignals() >= 1, 'Same-document replacement must notify UI listeners')
    } finally {
      env.restore()
    }
  }

  // External restoration of an older valid backup during background updateSnapshot
  {
    const initial = JSON.stringify(sampleDevice({ updated: 2_000_000 }))
    const olderBackup = JSON.stringify(sampleDevice({
      updated: 1_000_000,
      queue: [{ key: VALID_KEY_3, title: 'Restored backup draft' }],
    }))
    const env = installBrowserStorage(initial, {
      onFetch: async () => {
        env.setRaw(olderBackup)
        return jsonResponse(listPayload)
      },
    })
    try {
      await assert.rejects(
        () => updateSnapshot(),
        err => err instanceof OfflineStorageChangedError && err.state === 'replaced',
      )
      assert.equal(env.getRaw(), olderBackup)
    } finally {
      env.restore()
    }
  }

  // External removal of the storage key during sync
  {
    const initial = JSON.stringify(sampleDevice({ queue: [{ key: VALID_KEY_1, title: 'Pending' }] }))
    const env = installBrowserStorage(initial, {
      onFetch: async () => {
        env.setRaw(null)
        return jsonResponse(listPayload)
      },
    })
    try {
      await assert.rejects(
        () => synchronize(),
        err => err instanceof OfflineStorageChangedError && err.state === 'missing',
      )
      assert.equal(env.getRaw(), null)
      assert.equal(env.getFetchCalls(), 1)
    } finally {
      env.restore()
    }
  }

  // Workspace identity change mid-sync (after POST succeeds, during ack refresh) preserves queue
  {
    const initial = JSON.stringify(sampleDevice({ queue: [{ key: VALID_KEY_1, title: 'Keep until same ws' }] }))
    let getCount = 0
    const env = installBrowserStorage(initial, {
      onFetch: async (_url, init) => {
        if (init?.method === 'POST') return jsonResponse({ id: 101, undoToken: 'sync-1' }, 201)
        getCount += 1
        return jsonResponse({ workspace: getCount === 1 ? ws : 'b'.repeat(64), rows: [sampleRow()] })
      },
    })
    try {
      await assert.rejects(() => synchronize(), /Workspace changed/)
      const stored = parseDevice(env.getRaw()!)
      assert.equal(stored.queue.length, 1)
      assert.equal(stored.queue[0].sent, true)
    } finally {
      env.restore()
    }
  }

  // Malformed or empty 204/200 server GET snapshot responses must NOT throw TypeError or OfflineStorageError
  for (const makeBadList of [
    () => jsonResponse({ workspace: ws, rows: [null] }),
    () => new Response(null, { status: 204 }),
    () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    () => jsonResponse(null),
    () => jsonResponse({}),
  ]) {
    const initial = JSON.stringify(sampleDevice({ queue: [{ key: VALID_KEY_1, title: 'Valid local draft' }] }))
    const env = installBrowserStorage(initial, {
      onFetch: async () => makeBadList(),
    })
    try {
      await assert.rejects(
        () => synchronize(),
        err =>
          !(err instanceof OfflineStorageError) &&
          !(err instanceof TypeError) &&
          /invalid offline snapshot/i.test(String(err)),
      )
      assert.equal(env.getRaw(), initial)
    } finally {
      env.restore()
    }
  }

  // Normal multi-item synchronization (create + edit) succeeds cleanly and drains queue
  {
    const initial = JSON.stringify(sampleDevice({
      queue: [
        { key: VALID_KEY_1, title: 'First legitimate task' },
        { key: VALID_KEY_2, title: 'Edited existing task', base: sampleRow({ id: 10 }), done: true },
      ],
    }))
    const postedTitles: string[] = []
    const env = installBrowserStorage(initial, {
      onFetch: async (_url, init) => {
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as { id?: number; title: string }
          postedTitles.push(body.title)
          return body.id === undefined
            ? jsonResponse({ id: 101, undoToken: 'sync-create' }, 201)
            : jsonResponse({ ok: true, undoToken: 'sync-edit' })
        }
        return jsonResponse(listPayload)
      },
    })
    try {
      await synchronize()
      assert.deepEqual(postedTitles, ['First legitimate task', 'Edited existing task'])
      const after = parseDevice(env.getRaw()!)
      assert.equal(after.queue.length, 0)
      assert.equal(after.rows[0].title, 'Fresh server row')
    } finally {
      env.restore()
    }
  }
})

test('synchronize preserves queued drafts and idempotency keys when server returns unconfirmed 200/204 responses', async () => {
  const ws = 'a'.repeat(64)
  const listPayload = { workspace: ws, rows: [sampleRow({ id: 10, title: 'Existing task' })] }

  const unconfirmedCreateResponses = [
    () => new Response(null, { status: 204 }),
    () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    () => jsonResponse({}),
    () => jsonResponse({ ok: true }),
    () => jsonResponse({ id: 0 }),
    () => jsonResponse(null),
  ]

  for (const makeResponse of unconfirmedCreateResponses) {
    const initial = JSON.stringify(sampleDevice({
      queue: [
        { key: VALID_KEY_1, title: 'Unconfirmed create draft' },
        { key: VALID_KEY_2, title: 'Second queued draft' },
      ],
    }))
    let postCount = 0
    const env = installBrowserStorage(initial, {
      onFetch: async (_url, init) => {
        if (init?.method === 'POST') {
          postCount += 1
          return makeResponse()
        }
        return jsonResponse(listPayload)
      },
    })
    try {
      await assert.rejects(
        () => synchronize(),
        err => !(err instanceof OfflineStorageError) && /did not confirm/i.test(String(err)),
      )
      assert.equal(postCount, 1, 'Must stop before sending subsequent queued changes')
      const preserved = parseDevice(env.getRaw()!)
      assert.deepEqual(
        preserved.queue.map(c => [c.key, c.title, c.sent]),
        [
          [VALID_KEY_1, 'Unconfirmed create draft', true],
          [VALID_KEY_2, 'Second queued draft', undefined],
        ],
      )
    } finally {
      env.restore()
    }
  }

  const unconfirmedEditResponses = [
    () => new Response(null, { status: 204 }),
    () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    () => jsonResponse({}),
    () => jsonResponse({ id: 10 }),
    () => jsonResponse({ ok: false }),
  ]

  for (const makeResponse of unconfirmedEditResponses) {
    const initial = JSON.stringify(sampleDevice({
      queue: [{ key: VALID_KEY_1, title: 'Edited title', base: sampleRow({ id: 10 }), done: true }],
    }))
    const env = installBrowserStorage(initial, {
      onFetch: async (_url, init) => {
        if (init?.method === 'POST') return makeResponse()
        return jsonResponse(listPayload)
      },
    })
    try {
      await assert.rejects(
        () => synchronize(),
        err => !(err instanceof OfflineStorageError) && /did not confirm/i.test(String(err)),
      )
      const preserved = parseDevice(env.getRaw()!)
      assert.equal(preserved.queue.length, 1)
      assert.equal(preserved.queue[0].key, VALID_KEY_1)
      assert.equal(preserved.queue[0].sent, true)
    } finally {
      env.restore()
    }
  }

  // Healthy retry reuses the exact preserved idempotency key and drains the queue cleanly.
  const retryInitial = JSON.stringify(sampleDevice({
    queue: [
      { key: VALID_KEY_1, title: 'Retry create draft', sent: true },
      { key: VALID_KEY_2, title: 'Retry edit draft', base: sampleRow({ id: 10 }), done: true, sent: true },
    ],
  }))
  const seenKeys: string[] = []
  const env = installBrowserStorage(retryInitial, {
    onFetch: async (_url, init) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { key: string; id?: number }
        seenKeys.push(body.key)
        return body.id === undefined
          ? jsonResponse({ id: 202, undoToken: 'sync-retry-create' }, 201)
          : jsonResponse({ ok: true, undoToken: 'sync-retry-edit' })
      }
      return jsonResponse(listPayload)
    },
  })
  try {
    await synchronize()
    assert.deepEqual(seenKeys, [VALID_KEY_1, VALID_KEY_2])
    assert.equal(parseDevice(env.getRaw()!).queue.length, 0)
  } finally {
    env.restore()
  }
})
