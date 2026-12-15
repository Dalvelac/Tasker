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
  assert.equal((await send({...edit,created:'another'})).status,409)
  assert.equal((await send(edit)).status,200)
  assert.equal((await send(edit)).status,200)
  assert.equal((await send({...edit,key:crypto.randomUUID()})).status,409)
  assert.equal(db.prepare('SELECT revision FROM tasks').get()?.revision,1)
  env.TASKER_OFFLINE_ID = 'different-workspace'
  assert.equal((await send(create)).status,409)
  assert.equal((await send(edit)).status,409)
})
