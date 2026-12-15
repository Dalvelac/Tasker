import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import test from 'node:test'
import { api, visit } from './fixtures.mjs'

test('standalone CLI uses local Pages API for capture, search, revisions and completion', async t => {
  const page = await visit(t,'#/today')
  const cli = fileURLToPath(new URL('../../../bin/tasker.mjs',import.meta.url))
  const env = { TASKER_URL:new URL(page.url()).origin, TZ:'UTC' }
  const run = async (...args) => JSON.parse((await promisify(execFile)(process.execPath,[cli,...args,'--json'],{env})).stdout)
  const add = () => run('add','CLI example','--priority','high','--key','capture-001')
  const task = await add()
  assert.equal((await add()).id,task.id)
  assert.equal((await run('inbox')).length,1)
  assert.equal((await run('search','example'))[0].priority,'high')
  const id = String(task.id)
  const today = new Date().toISOString().slice(0,10)
  const moved = await run('schedule',id,today,'09:00','10:00')
  assert.equal(moved.duration_minutes,60)
  assert.equal((await run('today'))[0].id,task.id)
  await assert.rejects(run('done',id,'--revision',String(task.revision)), /Conflict/)
  assert.equal((await run('done',id)).status,'done')
  assert.equal((await api(page,'tasks/'+id)).status,'done')
  assert.deepEqual(await run('list'),[])
})
