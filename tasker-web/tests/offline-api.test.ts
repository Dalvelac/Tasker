import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import type { AppContext } from '../functions/_shared/db.ts'
import { loadFunction, readProjectFile, sqliteBinding } from './support/functionHarness.ts'

test('offline replay requires explicit workspace opt-in and never applies to a different incarnation', async t => {
  type Handler = (context: AppContext) => Promise<Response>
  const api = loadFunction<{ onRequestGet: Handler; onRequestPost: Handler }>('functions/api/offline.ts')
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(readProjectFile('schema.sql'))
  const env = { DB: sqliteBinding(db), TASKER_OFFLINE_ID: '' }
  const request = new Request('http://localhost/api/offline')
  const scope = async () => (await (await api.onRequestGet({env,request})).json()).data.workspace
  const send = (payload: unknown) => api.onRequestPost({env,request:new Request(request.url,{method:'POST',body:JSON.stringify(payload)})})
  assert.equal(await scope(),null)
  assert.equal((await send({})).status,403)
  env.TASKER_OFFLINE_ID = 'private-test-workspace'
  const create = { key:crypto.randomUUID(),workspace:await scope(),title:'Queued' }
  const first = (await (await send(create)).json()).data
  assert.equal(first.id,(await (await send(create)).json()).data.id)
  const row = db.prepare('SELECT * FROM tasks WHERE id=?').get(first.id)!
  const edit = { id:first.id, key:crypto.randomUUID(),workspace:create.workspace, created:row.created_at, revision:0, done:true }
  // Valid timestamp from a different task incarnation returns 409 conflict
  assert.equal((await send({...edit,created:'2020-01-01 00:00:00'})).status,409)
  // Malformed timestamp string returns 400 bad request
  assert.equal((await send({...edit,created:'another'})).status,400)
  assert.equal((await send(edit)).status,200)
  assert.equal((await send(edit)).status,200)
  assert.equal((await send({...edit,key:crypto.randomUUID()})).status,409)
  assert.equal(db.prepare('SELECT revision FROM tasks').get()?.revision,1)
  env.TASKER_OFFLINE_ID = 'different-workspace'
  assert.equal((await send(create)).status,409)
  assert.equal((await send(edit)).status,409)
})

test('offline API rejects malformed UUIDs, timestamps, revisions, and workspaces with HTTP 400 and zero DB writes', async t => {
  type Handler = (context: AppContext) => Promise<Response>
  const api = loadFunction<{ onRequestGet: Handler; onRequestPost: Handler }>('functions/api/offline.ts')
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(readProjectFile('schema.sql'))
  const env = { DB: sqliteBinding(db), TASKER_OFFLINE_ID: 'private-validation-workspace' }
  const request = new Request('http://localhost/api/offline')
  const ws = (await (await api.onRequestGet({ env, request })).json()).data.workspace as string
  const send = (payload: unknown) =>
    api.onRequestPost({ env, request: new Request(request.url, { method: 'POST', body: JSON.stringify(payload) }) })

  // Seed one valid task via offline API to test malformed edit submissions against it.
  const seed = await send({ key: crypto.randomUUID(), workspace: ws, title: 'Existing task' })
  assert.equal(seed.status, 201)
  const createdTask = (await seed.json()).data as { id: number; undoToken?: string }
  assert.equal(typeof createdTask.id, 'number')
  // Fetch the persisted created_at and revision from SQLite so each malformed edit isolates a single invalid field.
  const seeded = db.prepare('SELECT id, created_at, revision FROM tasks WHERE id=?').get(createdTask.id) as {
    id: number
    created_at: string
    revision: number
  }
  assert.equal(typeof seeded.created_at, 'string')
  assert.ok(seeded.created_at.length > 0)
  assert.equal(seeded.revision, 0)
  const initialTaskCount = (db.prepare('SELECT COUNT(*) AS c FROM tasks').get() as { c: number }).c
  const initialChangeCount = (db.prepare('SELECT COUNT(*) AS c FROM task_changes').get() as { c: number }).c

  const malformedPayloads: unknown[] = [
    null,
    [],
    { workspace: 'not-a-sha256', key: crypto.randomUUID(), title: 'Bad workspace' },
    { workspace: ws, key: '-'.repeat(36), title: '36 hyphens key' },
    { workspace: ws, key: '00000000-0000-0000-0000-000000000000', title: 'Nil UUID' },
    { workspace: ws, key: '11111111111141118111111111111111', title: 'Missing hyphens' },
    { workspace: ws, key: '11111111-1111-4111-8111-11111111111g', title: 'Non-hex char' },
    { workspace: ws, key: crypto.randomUUID(), title: 'Unexpected revision on create', revision: 0 },
    { workspace: ws, key: crypto.randomUUID(), title: 'Unexpected created on create', created: '2026-10-01 09:00:00' },
    { workspace: ws, key: crypto.randomUUID(), id: seeded.id, revision: -1, created: seeded.created_at, title: 'Negative revision' },
    { workspace: ws, key: crypto.randomUUID(), id: seeded.id, revision: seeded.revision, created: 'broken-date', title: 'Arbitrary stamp' },
    { workspace: ws, key: crypto.randomUUID(), id: seeded.id, revision: seeded.revision, created: '2026-02-29 09:00:00', title: 'Impossible leap day' },
    { workspace: ws, key: crypto.randomUUID(), id: seeded.id, revision: seeded.revision, created: '2026-10-01 25:00:00', title: 'Invalid hour' },
    { workspace: ws, key: crypto.randomUUID(), id: seeded.id, revision: seeded.revision, created: '2026-10-01T09:00:00+25:00', title: 'Invalid tz offset' },
    { workspace: ws, key: crypto.randomUUID(), id: seeded.id, revision: seeded.revision, created: '', title: 'Empty stamp' },
  ]

  for (const payload of malformedPayloads) {
    const res = await send(payload)
    assert.equal(res.status, 400, `Expected HTTP 400 for payload: ${JSON.stringify(payload)}`)
  }

  // Database state, task row, revision, and task_changes journal must remain completely untouched.
  assert.equal((db.prepare('SELECT COUNT(*) AS c FROM tasks').get() as { c: number }).c, initialTaskCount)
  assert.equal((db.prepare('SELECT COUNT(*) AS c FROM task_changes').get() as { c: number }).c, initialChangeCount)
  const after = db.prepare('SELECT title, revision, status FROM tasks WHERE id=?').get(seeded.id) as {
    title: string
    revision: number
    status: string
  }
  assert.deepEqual({ ...after }, { title: 'Existing task', revision: 0, status: 'pending' })

  // Positive control: the exact same edit shape with valid persisted revision and created_at succeeds with { ok: true }.
  const validEdit = await send({
    workspace: ws,
    key: crypto.randomUUID(),
    id: seeded.id,
    revision: seeded.revision,
    created: seeded.created_at,
    title: 'Confirmed valid edit',
  })
  assert.equal(validEdit.status, 200)
  assert.equal((await validEdit.json()).data.ok, true)
})
