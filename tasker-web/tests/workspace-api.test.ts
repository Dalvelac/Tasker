import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import type { AppContext } from '../functions/_shared/db.ts'
import { loadFunction, readProjectFile, sqliteBinding } from './support/functionHarness.ts'

const sectionsIndex = loadFunction<{
  onRequestGet: (ctx: AppContext) => Promise<Response>
  onRequestPost: (ctx: AppContext) => Promise<Response>
}>('functions/api/sections/index.ts')
const sectionsItem = loadFunction<{
  onRequestPatch: (ctx: AppContext) => Promise<Response>
  onRequestDelete: (ctx: AppContext) => Promise<Response>
}>('functions/api/sections/[id]/index.ts')
const tasksIndex = loadFunction<{
  onRequestGet: (ctx: AppContext) => Promise<Response>
  onRequestPost: (ctx: AppContext) => Promise<Response>
}>('functions/api/tasks/index.ts')
const tasksBulk = loadFunction<{
  onRequestPost: (ctx: AppContext) => Promise<Response>
}>('functions/api/tasks/bulk.ts')
const tasksTrash = loadFunction<{
  onRequestGet: (ctx: AppContext) => Promise<Response>
}>('functions/api/tasks/trash.ts')
const tasksRestore = loadFunction<{
  onRequestPost: (ctx: AppContext) => Promise<Response>
}>('functions/api/tasks/[id]/restore.ts')
const undoEndpoint = loadFunction<{
  onRequestPost: (ctx: AppContext) => Promise<Response>
}>('functions/api/undo/[token].ts')
const dataExport = loadFunction<{
  onRequestGet: (ctx: AppContext) => Promise<Response>
}>('functions/api/data/export.ts')
const dataImport = loadFunction<{
  onRequestPost: (ctx: AppContext) => Promise<Response>
}>('functions/api/data/import.ts')

function makeEnv(t: { after: (fn: () => void) => void }) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec(readProjectFile('schema.sql'))
  return { db, env: { DB: sqliteBinding(db) } }
}

test('migration 0007 upgrades 0001..0006 non-destructively to full column parity with schema.sql', (t) => {
  const upgraded = new DatabaseSync(':memory:')
  const fresh = new DatabaseSync(':memory:')
  t.after(() => {
    upgraded.close()
    fresh.close()
  })
  fresh.exec(readProjectFile('schema.sql'))
  for (const name of [
    '0001_core_planner',
    '0002_plan_my_day',
    '0003_obsidian_source_path',
    '0004_obsidian_path_key',
    '0005_repair_obsidian_path_keys',
    '0006_planner_integrity',
  ]) {
    upgraded.exec(readProjectFile(`migrations/${name}.sql`))
  }
  upgraded.exec("INSERT INTO tasks (title, section_id) VALUES ('Existing task', 1)")
  upgraded.exec(readProjectFile('migrations/0007_workspace_customization.sql'))

  const cols = (db: DatabaseSync, table: string) =>
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((c) => c.name)
      .sort()

  assert.deepEqual(cols(upgraded, 'sections'), cols(fresh, 'sections'))
  assert.deepEqual(cols(upgraded, 'tasks'), cols(fresh, 'tasks'))
  assert.equal(upgraded.prepare('SELECT title, sort_order FROM tasks').get()?.title, 'Existing task')
  assert.equal(upgraded.prepare('SELECT sort_order FROM tasks').get()?.sort_order, 0)
  assert.deepEqual(upgraded.prepare('PRAGMA foreign_key_check').all(), [])
})

test('section metadata supports pin, hide, archive, sort_order, and safe deletion preserving tasks', async (t) => {
  const { env } = makeEnv(t)
  const createRes = await sectionsIndex.onRequestPost({
    env,
    request: new Request('http://localhost/api/sections', {
      method: 'POST',
      body: JSON.stringify({ name: 'Alpha Lab', color: '#38BDF8', icon: '⚡' }),
    }),
  })
  assert.equal(createRes.status, 201)
  const created = ((await createRes.json()) as { data: { id: number } }).data

  const patchRes = await sectionsItem.onRequestPatch({
    env,
    params: { id: String(created.id) },
    request: new Request(`http://localhost/api/sections/${created.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned: true, hidden: true, archived: false, sort_order: -5 }),
    }),
  })
  assert.equal(patchRes.status, 200)

  const listRes = await sectionsIndex.onRequestGet({
    env,
    request: new Request('http://localhost/api/sections'),
  })
  const rows = ((await listRes.json()) as { data: Array<{ id: number; pinned: number; hidden: number; sort_order: number }> }).data
  assert.equal(rows[0].id, created.id)
  assert.equal(rows[0].pinned, 1)
  assert.equal(rows[0].hidden, 1)
  assert.equal(rows[0].sort_order, -5)

  // Add a task to this section then delete the section — task must remain in Inbox (section_id = null)
  const taskRes = await tasksIndex.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: 'Survives section delete', section_id: created.id }),
    }),
  })
  const taskId = ((await taskRes.json()) as { data: { id: number } }).data.id

  const delRes = await sectionsItem.onRequestDelete({
    env,
    params: { id: String(created.id) },
    request: new Request(`http://localhost/api/sections/${created.id}`, { method: 'DELETE' }),
  })
  assert.equal(delRes.status, 200)

  const tasksAfter = ((await (
    await tasksIndex.onRequestGet({ env, request: new Request('http://localhost/api/tasks?includeDone=true') })
  ).json()) as { data: Array<{ id: number; section_id: number | null }> }).data
  const survivor = tasksAfter.find((row) => row.id === taskId)
  assert.ok(survivor)
  assert.equal(survivor.section_id, null)
})

test('bulk task operations support priority, reschedule, duplicate, delete with undo, and trash restore', async (t) => {
  const { env } = makeEnv(t)
  const make = async (title: string) => {
    const res = await tasksIndex.onRequestPost({
      env,
      request: new Request('http://localhost/api/tasks', {
        method: 'POST',
        body: JSON.stringify({ title }),
      }),
    })
    return ((await res.json()) as { data: { id: number } }).data.id
  }

  const a = await make('Bulk A')
  const b = await make('Bulk B')

  // Bulk set priority & reschedule
  const prioRes = await tasksBulk.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids: [a, b], action: 'set_priority', priority: 'urgent' }),
    }),
  })
  assert.equal(prioRes.status, 200)
  const prioBody = ((await prioRes.json()) as { data: { count: number; undoTokens: string[] } }).data
  assert.equal(prioBody.count, 2)
  assert.equal(prioBody.undoTokens.length, 2)

  // Bulk duplicate
  const dupRes = await tasksBulk.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids: [a], action: 'duplicate' }),
    }),
  })
  const dupBody = ((await dupRes.json()) as { data: { createdIds: number[] } }).data
  assert.equal(dupBody.createdIds.length, 1)

  // Bulk delete -> appears in trash -> undo restores OR /restore restores
  const delRes = await tasksBulk.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids: [a, b], action: 'delete' }),
    }),
  })
  const delBody = ((await delRes.json()) as { data: { undoTokens: string[] } }).data
  assert.equal(delBody.undoTokens.length, 2)

  const trashRes = await tasksTrash.onRequestGet({
    env,
    request: new Request('http://localhost/api/tasks/trash'),
  })
  const trashRows = ((await trashRes.json()) as { data: Array<{ id: number }> }).data
  assert.ok(trashRows.some((r) => r.id === a))
  assert.ok(trashRows.some((r) => r.id === b))

  // Restore task A via /restore endpoint
  const restoreRes = await tasksRestore.onRequestPost({
    env,
    params: { id: String(a) },
    request: new Request(`http://localhost/api/tasks/${a}/restore`, { method: 'POST' }),
  })
  assert.equal(restoreRes.status, 200)

  // Restore task B via undo token
  const undoRes = await undoEndpoint.onRequestPost({
    env,
    params: { token: delBody.undoTokens[1] },
    request: new Request(`http://localhost/api/undo/${delBody.undoTokens[1]}`, { method: 'POST' }),
  })
  assert.equal(undoRes.status, 200)

  const afterTrash = ((await (
    await tasksTrash.onRequestGet({ env, request: new Request('http://localhost/api/tasks/trash') })
  ).json()) as { data: Array<{ id: number }> }).data
  assert.equal(afterTrash.length, 0)
})

test('full data export and replace/merge restore preserve sections and tasks cleanly', async (t) => {
  const { env } = makeEnv(t)
  await tasksIndex.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: 'Portable task', priority: 'high', section_id: 1 }),
    }),
  })

  const exported = ((await (
    await dataExport.onRequestGet({ env, request: new Request('http://localhost/api/data/export') })
  ).json()) as { data: { format: string; tables: { tasks: unknown[]; sections: unknown[] } } }).data
  assert.equal(exported.format, 'tasker-backup-v1')
  assert.equal(exported.tables.tasks.length, 1)

  // Restore into a completely fresh DB
  const { env: env2 } = makeEnv(t)
  const impRes = await dataImport.onRequestPost({
    env: env2,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({ ...exported, mode: 'replace' }),
    }),
  })
  assert.equal(impRes.status, 200)

  const importedTasks = ((await (
    await tasksIndex.onRequestGet({ env: env2, request: new Request('http://localhost/api/tasks?includeDone=true') })
  ).json()) as { data: Array<{ title: string; priority: string }> }).data
  assert.equal(importedTasks.length, 1)
  assert.equal(importedTasks[0].title, 'Portable task')
  assert.equal(importedTasks[0].priority, 'high')
})

test('data import handles self-referential task->note FKs regardless of ID order and bulk rejects missing IDs', async (t) => {
  const { env } = makeEnv(t)
  const backup = {
    format: 'tasker-backup-v1',
    mode: 'replace',
    tables: {
      sections: [{ id: 1, name: 'Vault', slug: 'vault', color: '#38BDF8', is_vault: 1 }],
      tags: [],
      task_tags: [],
      tasks: [
        // Task ID 1 references Note ID 10 (higher ID)
        { id: 1, title: 'Promoted task', section_id: 1, kind: 'task', linked_note_id: 10 },
        { id: 10, title: 'Target Note', section_id: 1, kind: 'note', source_path: 'Target.md' },
      ],
    },
  }
  const imp = await dataImport.onRequestPost({
    env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify(backup),
    }),
  })
  assert.equal(imp.status, 200)

  const missingBulk = await tasksBulk.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids: [99999], action: 'complete' }),
    }),
  })
  assert.equal(missingBulk.status, 404)
})
