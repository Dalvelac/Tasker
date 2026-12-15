import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import type { AppContext } from '../functions/_shared/db.ts'
import { listTags, tagTask, taskTags } from '../src/features/tasks/tags.ts'
import type { Task } from '../src/features/tasks/types.ts'
import { loadFunction, readProjectFile, sqliteBinding } from './support/functionHarness.ts'

type Handler = (context: AppContext) => Promise<Response>
const tags = loadFunction<{ onRequestGet: Handler, onRequestPost: Handler }>('functions/api/tags.ts')
const undo = loadFunction<{ onRequestPost: Handler }>('functions/api/undo/[token].ts')
const tasks = loadFunction<{ onRequestGet: Handler }>('functions/api/tasks/index.ts')
const item = loadFunction<{ onRequestGet: Handler, onRequestPatch: Handler }>('functions/api/tasks/[id]/index.ts')

function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('PRAGMA foreign_keys=ON')
  db.exec(readProjectFile('schema.sql'))
  db.exec(`INSERT INTO tasks(title, kind, deleted) VALUES
    ('Triage', 'task', 0), ('Other', 'task', 0), ('Trashed', 'task', 1), ('Note', 'note', 0)`)
  const env = { DB: sqliteBinding(db) }
  const request = new Request('http://localhost/api/tags')
  const call = (data: unknown, revision?: number) => tags.onRequestPost({
    env, request: new Request(request.url, {
      method: 'POST', body: JSON.stringify(data),
      headers: revision === undefined ? undefined : { 'If-Match': String(revision) },
    }),
  })
  const reverse = (token: string) => undo.onRequestPost({ env, request, params: { token } })
  const detail = async () => {
    const response = await item.onRequestGet({ env, request, params: { id: '1' } })
    return (await response.json()).data as Task
  }
  return { db, env, request, call, reverse, detail }
}

test('Tag client reuses existing colors, round-trips names and leaves no receipt for unchanged membership', async t => {
  const { db, env, detail } = fixture(t)
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    assert.equal(path, '/api/tags')
    const request = new Request('http://localhost' + path, init)
    return request.method === 'POST' ? tags.onRequestPost({ env, request }) : tags.onRequestGet({ env, request })
  })
  const name = "Mañana's \"work\""
  const first = await tagTask(1, 0, '  ' + name + '  ', '#5544ff')
  assert.ok(first.undoToken)
  assert.ok((await tagTask(2, 0, name, '#cc9944')).undoToken)
  assert.equal((await tagTask(1, 1, name)).undoToken, undefined)
  assert.equal((await tagTask(1, 1, 'not here', undefined, true)).undoToken, undefined)
  assert.equal((await detail()).revision, 1)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM task_changes').get()?.n, 2)
  const expected = [{ id: 1, name, color: '#5544ff' }]
  assert.deepEqual(await listTags(), expected)
  assert.deepEqual(taskTags(await detail()), expected)
  const summaries = await tasks.onRequestGet({
    env, request: new Request('http://localhost/api/tasks?kind=planner&summary=true&ids=1'),
  })
  assert.deepEqual(taskTags((await summaries.json()).data[0]), expected)
})

test('Undo reverses only the requested membership and respects later edits and undo order', async t => {
  const { db, env, call, reverse, detail } = fixture(t)
  const add = (await (await call({ taskId: 1, name: 'Budget' }, 0)).json()).data.undoToken
  await call({ taskId: 2, name: 'Budget' }, 0)
  const remove = (await (await call({ taskId: 1, name: 'Budget', remove: true }, 1)).json()).data.undoToken
  assert.deepEqual(taskTags(await detail()), [])
  const patch = await item.onRequestPatch({
    env, params: { id: '1' },
    request: new Request('http://localhost/api/tasks/1', { method: 'PATCH', body: JSON.stringify({ title: 'Edited' }) }),
  })
  assert.equal((await reverse(remove)).status, 409)
  assert.equal((await detail()).title, 'Edited')
  assert.equal((await reverse((await patch.json()).data.undoToken)).status, 200)
  assert.equal((await reverse(remove)).status, 200)
  assert.equal((await reverse(remove)).status, 200)
  assert.deepEqual(taskTags(await detail()), [{ id: 1, name: 'Budget', color: null }])
  assert.equal((await detail()).revision, 5)
  assert.equal((await reverse(add)).status, 200)
  assert.deepEqual(taskTags(await detail()), [])
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM task_tags WHERE task_id=2').get()?.n, 1)
})

test('Invalid, stale, deleted and missing task requests never create stray tags or journal entries', async t => {
  const { db, call, detail } = fixture(t)
  const data = { taskId: 1, name: 'Test' }
  assert.equal((await call(data)).status, 400)
  for (const bad of [{ name: ' ' }, { name: 'hello\nworld' }, { color: 'red' }, { remove: 1 }, { taskId: 0 }]) {
    assert.equal((await call({ ...data, ...bad }, 0)).status, 400)
  }
  for (const taskId of [3, 4, 999]) assert.equal((await call({ ...data, taskId }, 0)).status, 404)
  const responses = await Promise.all(['One', 'Two'].map(name => call({ ...data, name }, 0)))
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409])
  const [stored] = taskTags(await detail())
  assert.equal((await call({ taskId: 1, name: stored.name, remove: true }, 0)).status, 409)
  for (const table of ['tags', 'task_tags', 'task_changes']) {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ' + table).get()?.n, 1)
  }
  assert.equal((await detail()).revision, 1)
})

test('A failed assignment rolls back tag creation, journal and task revision together', async t => {
  const { db, call, detail } = fixture(t)
  db.exec("CREATE TRIGGER broken BEFORE INSERT ON task_tags BEGIN SELECT RAISE(ABORT,'test failure'); END")
  await assert.rejects(call({ taskId: 1, name: 'Test' }, 0), /test failure/)
  assert.equal((await detail()).revision, 0)
  for (const table of ['tags', 'task_tags', 'task_changes']) {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ' + table).get()?.n, 0)
  }
})
