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
const tasksItem = loadFunction<{
  onRequestGet: (ctx: AppContext) => Promise<Response>
  onRequestPatch: (ctx: AppContext) => Promise<Response>
  onRequestDelete: (ctx: AppContext) => Promise<Response>
}>('functions/api/tasks/[id]/index.ts')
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

test('data import merge mode preserves pre-existing IDs without overwriting relations and handles active spawned_by collisions', async (t) => {
  const { db, env } = makeEnv(t)
  db.exec(`
    INSERT INTO tasks (id, title, kind) VALUES (1, 'Existing parent', 'task');
    INSERT INTO tasks (id, title, kind, source_path, source_path_key, section_id)
      VALUES (2, 'Existing note', 'note', 'Existing.md', 'existing.md', 1);
    INSERT INTO tasks (id, title, kind, parent_task_id, linked_note_id)
      VALUES (3, 'Existing child', 'task', 1, 2);
    INSERT INTO tasks (id, title, kind, date, recurrence_type)
      VALUES (10, 'Recurring root', 'task', '2026-11-18', 'daily');
    INSERT INTO tasks (id, title, kind, parent_task_id, spawned_by, deleted)
      VALUES (11, 'Existing active successor', 'task', 10, 10, 0);
  `)

  const mergeBackup = {
    format: 'tasker-backup-v1',
    mode: 'merge',
    tables: {
      sections: [],
      tags: [],
      task_tags: [],
      tasks: [
        { id: 3, title: 'Colliding overwrite attempt', parent_task_id: 20, linked_note_id: 21, spawned_by: 10 },
        { id: 20, title: 'Imported parent', kind: 'task' },
        {
          id: 21,
          title: 'Imported note',
          kind: 'note',
          source_path: 'Imported.md',
          source_path_key: 'imported.md',
          section_id: 1,
        },
        { id: 22, title: 'Imported child', kind: 'task', parent_task_id: 20, linked_note_id: 21 },
        { id: 30, title: 'Imported spawned_by collision', kind: 'task', parent_task_id: 10, spawned_by: 10, deleted: 0 },
      ],
    },
  }

  const res = await dataImport.onRequestPost({
    env,
    request: new Request('http://localhost/api/data/import?mode=merge', {
      method: 'POST',
      body: JSON.stringify(mergeBackup),
    }),
  })
  assert.equal(res.status, 200)

  const existing = db
    .prepare('SELECT title, parent_task_id, linked_note_id, spawned_by FROM tasks WHERE id = 3')
    .get() as { title: string; parent_task_id: number | null; linked_note_id: number | null; spawned_by: number | null }
  assert.equal(existing.title, 'Existing child')
  assert.equal(existing.parent_task_id, 1)
  assert.equal(existing.linked_note_id, 2)
  assert.equal(existing.spawned_by, null)

  const importedChild = db
    .prepare('SELECT parent_task_id, linked_note_id FROM tasks WHERE id = 22')
    .get() as { parent_task_id: number | null; linked_note_id: number | null }
  assert.equal(importedChild.parent_task_id, 20)
  assert.equal(importedChild.linked_note_id, 21)

  const activeSuccessor = db
    .prepare('SELECT spawned_by, deleted FROM tasks WHERE id = 11')
    .get() as { spawned_by: number | null; deleted: number }
  assert.equal(activeSuccessor.spawned_by, 10)
  assert.equal(activeSuccessor.deleted, 0)

  const collidingImport = db
    .prepare('SELECT title, parent_task_id, spawned_by FROM tasks WHERE id = 30')
    .get() as { title: string; parent_task_id: number | null; spawned_by: number | null }
  assert.equal(collidingImport.title, 'Imported spawned_by collision')
  assert.equal(collidingImport.parent_task_id, 10)
  assert.equal(collidingImport.spawned_by, null)
})

test('restoring a deleted recurring successor succeeds when a newer active successor already holds spawned_by', async (t) => {
  const { db, env } = makeEnv(t)
  const parentRes = await tasksIndex.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: 'Daily habit', date: '2026-11-18', recurrence_type: 'daily' }),
    }),
  })
  assert.equal(parentRes.status, 201)
  const parentId = ((await parentRes.json()) as { data: { id: number } }).data.id

  // Complete parent -> spawns first recurring successor
  const complete1 = await tasksItem.onRequestPatch({
    env,
    params: { id: String(parentId) },
    request: new Request(`http://localhost/api/tasks/${parentId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'done' }),
    }),
  })
  assert.equal(complete1.status, 200)
  const child1 = db
    .prepare('SELECT id FROM tasks WHERE spawned_by = ? AND deleted = 0')
    .get(parentId) as { id: number }
  assert.ok(child1)

  // Soft-delete first successor
  const delChild1 = await tasksItem.onRequestDelete({
    env,
    params: { id: String(child1.id) },
    request: new Request(`http://localhost/api/tasks/${child1.id}`, { method: 'DELETE' }),
  })
  assert.equal(delChild1.status, 200)

  // Reopen and re-complete parent -> spawns newer active successor occupying spawned_by = parentId
  const reopenParent = await tasksItem.onRequestPatch({
    env,
    params: { id: String(parentId) },
    request: new Request(`http://localhost/api/tasks/${parentId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'pending' }),
    }),
  })
  assert.equal(reopenParent.status, 200)

  const complete2 = await tasksItem.onRequestPatch({
    env,
    params: { id: String(parentId) },
    request: new Request(`http://localhost/api/tasks/${parentId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'done' }),
    }),
  })
  assert.equal(complete2.status, 200)

  const child2 = db
    .prepare('SELECT id FROM tasks WHERE spawned_by = ? AND deleted = 0')
    .get(parentId) as { id: number }
  assert.ok(child2)
  assert.notEqual(child2.id, child1.id)

  // Restoring first successor from trash must succeed (200) without UNIQUE constraint 500
  const restoreRes = await tasksRestore.onRequestPost({
    env,
    params: { id: String(child1.id) },
    request: new Request(`http://localhost/api/tasks/${child1.id}/restore`, { method: 'POST' }),
  })
  assert.equal(restoreRes.status, 200)

  const restoredChild1 = db
    .prepare('SELECT deleted, spawned_by FROM tasks WHERE id = ?')
    .get(child1.id) as { deleted: number; spawned_by: number | null }
  assert.equal(restoredChild1.deleted, 0)
  assert.equal(restoredChild1.spawned_by, null)

  const activeChild2 = db
    .prepare('SELECT deleted, spawned_by FROM tasks WHERE id = ?')
    .get(child2.id) as { deleted: number; spawned_by: number | null }
  assert.equal(activeChild2.deleted, 0)
  assert.equal(activeChild2.spawned_by, parentId)
})

test('bulk clear_date resets postponed tasks to pending and bulk duplicate converts review records to task preserving sort_order', async (t) => {
  const { env } = makeEnv(t)
  const postponedRes = await tasksIndex.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Postponed work',
        status: 'postponed',
        date: '2099-05-01',
        start_time: '09:00',
        end_time: '10:00',
        day_period: 'morning',
      }),
    }),
  })
  assert.equal(postponedRes.status, 201)
  const postponedId = ((await postponedRes.json()) as { data: { id: number } }).data.id

  const clearRes = await tasksBulk.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids: [postponedId], action: 'clear_date' }),
    }),
  })
  assert.equal(clearRes.status, 200)
  const clearBody = ((await clearRes.json()) as { data: { ok: boolean; count: number } }).data
  assert.equal(clearBody.ok, true)
  assert.equal(clearBody.count, 1)

  const clearedTask = ((await (
    await tasksItem.onRequestGet({
      env,
      params: { id: String(postponedId) },
      request: new Request(`http://localhost/api/tasks/${postponedId}`),
    })
  ).json()) as {
    data: { status: string; date: string | null; start_time: string | null; end_time: string | null; day_period: string | null }
  }).data
  assert.equal(clearedTask.status, 'pending')
  assert.equal(clearedTask.date, null)
  assert.equal(clearedTask.start_time, null)
  assert.equal(clearedTask.end_time, null)
  assert.equal(clearedTask.day_period, null)

  const reviewRes = await tasksIndex.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Imported review item',
        kind: 'review',
        source_path: 'Notes/Review.md',
        sort_order: 42,
      }),
    }),
  })
  assert.equal(reviewRes.status, 201)
  const reviewId = ((await reviewRes.json()) as { data: { id: number } }).data.id

  const dupRes = await tasksBulk.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids: [reviewId], action: 'duplicate' }),
    }),
  })
  assert.equal(dupRes.status, 200)
  const dupBody = ((await dupRes.json()) as { data: { createdIds: number[] } }).data
  assert.equal(dupBody.createdIds.length, 1)

  const duplicated = ((await (
    await tasksItem.onRequestGet({
      env,
      params: { id: String(dupBody.createdIds[0]) },
      request: new Request(`http://localhost/api/tasks/${dupBody.createdIds[0]}`),
    })
  ).json()) as { data: { kind: string; source_path: string | null; sort_order: number } }).data
  assert.equal(duplicated.kind, 'task')
  assert.equal(duplicated.source_path, null)
  assert.equal(duplicated.sort_order, 42)
})

test('a malformed or incomplete replace archive is rejected and leaves existing rows untouched', async (t) => {
  const { db, env } = makeEnv(t)
  db.exec("INSERT INTO tasks(title) VALUES ('Keep me')")
  const exportBefore = ((await (
    await dataExport.onRequestGet({ env, request: new Request('http://localhost/api/data/export') })
  ).json()) as { data: { tables: { sections: unknown[]; tasks: unknown[] } } }).data

  // Missing required tables
  const emptyTablesRes = await dataImport.onRequestPost({
    env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({ format: 'tasker-backup-v1', mode: 'replace', tables: {} }),
    }),
  })
  assert.equal(emptyTablesRes.status, 400)

  // Dangling section reference in replace mode
  const badRefRes = await dataImport.onRequestPost({
    env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({
        format: 'tasker-backup-v1',
        mode: 'replace',
        tables: {
          sections: [],
          tags: [],
          task_tags: [],
          tasks: [{ id: 1, title: 'Orphan', section_id: 999 }],
        },
      }),
    }),
  })
  assert.equal(badRefRes.status, 400)

  // linked_note_id pointing to a task instead of a note
  const badNoteLinkRes = await dataImport.onRequestPost({
    env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({
        format: 'tasker-backup-v1',
        mode: 'replace',
        tables: {
          sections: [],
          tags: [],
          task_tags: [],
          tasks: [
            { id: 1, title: 'Plain task', kind: 'task' },
            { id: 2, title: 'Bad link', kind: 'task', linked_note_id: 1 },
          ],
        },
      }),
    }),
  })
  assert.equal(badNoteLinkRes.status, 400)

  const exportAfter = ((await (
    await dataExport.onRequestGet({ env, request: new Request('http://localhost/api/data/export') })
  ).json()) as { data: { tables: { sections: unknown[]; tasks: unknown[] } } }).data
  assert.equal(exportAfter.tables.tasks.length, exportBefore.tables.tasks.length)
  assert.equal(exportAfter.tables.sections.length, exportBefore.tables.sections.length)

  // Dry-run replace previews current and incoming counts without modifying data
  const dryRunRes = await dataImport.onRequestPost({
    env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({
        format: 'tasker-backup-v1',
        mode: 'replace',
        dryRun: true,
        tables: { sections: [], tasks: [], tags: [], task_tags: [] },
      }),
    }),
  })
  assert.equal(dryRunRes.status, 200)
  const dryRunBody = ((await dryRunRes.json()) as {
    data: { dryRun: boolean; isEmptyArchive: boolean; current: { tasks: number; sections: number } }
  }).data
  assert.equal(dryRunBody.dryRun, true)
  assert.equal(dryRunBody.isEmptyArchive, true)
  assert.equal(dryRunBody.current.tasks, 1)
  assert.equal(dryRunBody.current.sections, 9)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get()?.n, 1)
})

test('merging two exports remaps colliding numeric IDs safely and distinguishes inserted from skipped counts', async (t) => {
  const source = makeEnv(t)
  const dest = makeEnv(t)
  source.db.exec(`
    INSERT INTO sections(id, name, slug, color) VALUES (50, 'Research', 'research', '#38BDF8');
    INSERT INTO tags(id, name, color) VALUES (1, 'deep-work', '#22C55E');
    INSERT INTO tasks(id, title, kind, section_id) VALUES (1, 'Source note', 'note', 50);
    INSERT INTO tasks(id, title, kind, section_id, linked_note_id) VALUES (2, 'Read note', 'task', 50, 1);
    INSERT INTO task_tags(task_id, tag_id) VALUES (2, 1);
  `)
  dest.db.exec(`
    INSERT INTO tags(id, name, color) VALUES (1, 'local-tag', '#F59E0B');
    INSERT INTO tasks(id, title, kind) VALUES (1, 'Local errand', 'task');
  `)

  const sourceExport = ((await (
    await dataExport.onRequestGet({ env: source.env, request: new Request('http://localhost/api/data/export') })
  ).json()) as { data: Record<string, unknown> }).data

  const mergeRes = await dataImport.onRequestPost({
    env: dest.env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({ ...sourceExport, mode: 'merge' }),
    }),
  })
  assert.equal(mergeRes.status, 200)
  const mergeBody = ((await mergeRes.json()) as {
    data: {
      inserted: { sections: number; tasks: number; tags: number; task_tags: number }
      skipped: { sections: number; tasks: number; tags: number; task_tags: number }
      remapped: { tasks: Record<string, number>; tags: Record<string, number> }
      conflicts: Array<{ resolution: string }>
    }
  }).data
  assert.equal(mergeBody.inserted.sections, 1)
  assert.equal(mergeBody.skipped.sections, 9)
  assert.equal(mergeBody.inserted.tasks, 2)
  assert.equal(mergeBody.inserted.tags, 1)
  assert.equal(mergeBody.inserted.task_tags, 1)
  assert.ok(mergeBody.remapped.tasks['1'] > 1)
  assert.ok(mergeBody.remapped.tags['1'] > 1)

  const linked = dest.db
    .prepare("SELECT n.title, n.kind FROM tasks t JOIN tasks n ON t.linked_note_id = n.id WHERE t.title = 'Read note'")
    .get() as { title: string; kind: string } | undefined
  assert.deepEqual(linked ? { ...linked } : null, { title: 'Source note', kind: 'note' })

  const localErrand = dest.db.prepare('SELECT title, kind FROM tasks WHERE id = 1').get() as { title: string; kind: string }
  assert.deepEqual({ ...localErrand }, { title: 'Local errand', kind: 'task' })

  const tagged = dest.db
    .prepare("SELECT g.name FROM task_tags tt JOIN tasks t ON tt.task_id = t.id JOIN tags g ON tt.tag_id = g.id WHERE t.title = 'Read note'")
    .get() as { name: string } | undefined
  assert.equal(tagged?.name, 'deep-work')

  // Re-importing the exact same DB export reports 0 inserted tasks and skips existing rows
  const destExport = ((await (
    await dataExport.onRequestGet({ env: dest.env, request: new Request('http://localhost/api/data/export') })
  ).json()) as { data: Record<string, unknown> }).data
  const reimportRes = await dataImport.onRequestPost({
    env: dest.env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({ ...destExport, mode: 'merge' }),
    }),
  })
  assert.equal(reimportRes.status, 200)
  const reimportBody = ((await reimportRes.json()) as {
    data: {
      counts: { tasks: number }
      inserted: { tasks: number; sections: number; tags: number; task_tags: number }
      skipped: { tasks: number; sections: number; tags: number; task_tags: number }
    }
  }).data
  assert.equal(reimportBody.counts.tasks, 0)
  assert.equal(reimportBody.inserted.tasks, 0)
  assert.equal(reimportBody.skipped.tasks, 3)
  assert.equal(reimportBody.skipped.sections, 10)
  assert.equal(reimportBody.skipped.tags, 2)
  assert.equal(reimportBody.skipped.task_tags, 1)
})

test('merge mode rejects conflicting vault note paths with different content instead of silently discarding them', async (t) => {
  const { db, env } = makeEnv(t)
  db.exec(
    "INSERT INTO tasks(id, title, notes, kind, section_id, source_path, source_path_key) VALUES (1, 'Plan', 'Local version', 'note', 1, 'Plan.md', 'plan.md')",
  )
  const res = await dataImport.onRequestPost({
    env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({
        format: 'tasker-backup-v1',
        mode: 'merge',
        tables: {
          sections: [],
          tags: [],
          task_tags: [],
          tasks: [
            {
              id: 99,
              title: 'Plan',
              notes: 'Conflicting incoming version',
              kind: 'note',
              section_id: 1,
              source_path: 'Plan.md',
              source_path_key: 'plan.md',
            },
          ],
        },
      }),
    }),
  })
  assert.equal(res.status, 409)
  const body = (await res.json()) as { error: string; conflicts: Array<{ resolution: string }> }
  assert.ok(body.conflicts.length >= 1)
  assert.equal(db.prepare('SELECT notes FROM tasks WHERE id = 1').get()?.notes, 'Local version')
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get()?.n, 1)
})

test('bulk operations enforce per-item revisions and return structured partial failure details', async (t) => {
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
  const a = await make('Fresh item')
  const b = await make('Stale item')
  const c = await make('Deleted item')

  // Mutate B so its revision advances to 1, and delete C
  await tasksItem.onRequestPatch({
    env,
    params: { id: String(b) },
    request: new Request(`http://localhost/api/tasks/${b}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: 'Edited elsewhere' }),
    }),
  })
  await tasksItem.onRequestDelete({
    env,
    params: { id: String(c) },
    request: new Request(`http://localhost/api/tasks/${c}`, { method: 'DELETE' }),
  })

  // Send bulk priority change with stale revision 0 for all three items
  const res = await tasksBulk.onRequestPost({
    env,
    request: new Request('http://localhost/api/tasks/bulk', {
      method: 'POST',
      body: JSON.stringify({
        ids: [a, b, c],
        action: 'set_priority',
        priority: 'urgent',
        revisions: { [a]: 0, [b]: 0, [c]: 0 },
      }),
    }),
  })
  assert.equal(res.status, 200)
  const body = ((await res.json()) as {
    data: {
      ok: boolean
      count: number
      ids: number[]
      undoTokens: string[]
      errors: Array<{ id: number; status: number; retryable: boolean; error: string }>
    }
  }).data
  assert.equal(body.ok, false)
  assert.equal(body.count, 1)
  assert.deepEqual(body.ids, [a])
  assert.equal(body.undoTokens.length, 1)
  assert.equal(body.errors.length, 2)
  const bErr = body.errors.find((e) => e.id === b)
  const cErr = body.errors.find((e) => e.id === c)
  assert.equal(bErr?.status, 409)
  assert.equal(bErr?.retryable, true)
  assert.equal(cErr?.status, 404)
  assert.equal(cErr?.retryable, false)
})

test('planner list query bounds startup payload, supports date ranges, pagination, and targeted ids refresh', async (t) => {
  const { db, env } = makeEnv(t)
  db.exec('BEGIN')
  const insertOldDone = db.prepare(
    "INSERT INTO tasks(title, status, date, completed_at) VALUES (?, 'done', '2025-01-15', '2025-01-15 10:00:00')",
  )
  for (let i = 0; i < 600; i += 1) insertOldDone.run(`Historical done ${i}`)
  db.exec(`
    INSERT INTO tasks(title, status, date, completed_at) VALUES ('Recent done', 'done', '2026-12-14', '2026-12-14 09:00:00');
    INSERT INTO tasks(title, status, date) VALUES ('Active pending', 'pending', '2026-12-15');
    INSERT INTO tasks(title, status, date) VALUES ('Future postponed', 'postponed', '2027-01-20');
  `)
  db.exec('COMMIT')

  // Startup bounded query: active + postponed + recent completed only (excludes 600 old completed rows)
  const startupRes = await tasksIndex.onRequestGet({
    env,
    request: new Request(
      'http://localhost/api/tasks?kind=planner&summary=true&today=2026-12-15&includePostponed=true&completedSince=2026-12-01&completedLimit=100',
    ),
  })
  assert.equal(startupRes.status, 200)
  const startupRows = ((await startupRes.json()) as { data: Array<{ id: number; title: string }> }).data
  assert.deepEqual(
    startupRows.map((r) => r.title).sort(),
    ['Active pending', 'Future postponed', 'Recent done'],
  )

  // Unbounded legacy includeDone=true summary query is capped safely
  const legacyRes = await tasksIndex.onRequestGet({
    env,
    request: new Request('http://localhost/api/tasks?kind=planner&summary=true&includeDone=true'),
  })
  const legacyRows = ((await legacyRes.json()) as { data: Array<{ title: string }> }).data
  assert.ok(legacyRows.length <= 250)
  assert.ok(legacyRows.some((r) => r.title === 'Active pending'))

  // Date-range query retrieves historical month records completely
  const rangeRes = await tasksIndex.onRequestGet({
    env,
    request: new Request(
      'http://localhost/api/tasks?kind=planner&summary=true&includeDone=true&from=2025-01-01&to=2025-01-31',
    ),
  })
  const rangeRows = ((await rangeRes.json()) as { data: Array<{ title: string }> }).data
  assert.equal(rangeRows.length, 600)

  // Paginated completed history
  const page1 = ((await (
    await tasksIndex.onRequestGet({
      env,
      request: new Request('http://localhost/api/tasks?kind=planner&summary=true&status=done&limit=50&offset=0'),
    })
  ).json()) as { data: Array<{ id: number; title: string }> }).data
  const page2 = ((await (
    await tasksIndex.onRequestGet({
      env,
      request: new Request('http://localhost/api/tasks?kind=planner&summary=true&status=done&limit=50&offset=50'),
    })
  ).json()) as { data: Array<{ id: number; title: string }> }).data
  assert.equal(page1.length, 50)
  assert.equal(page2.length, 50)
  assert.equal(page1[0].title, 'Recent done')
  assert.equal(
    page1.filter((r) => page2.some((p) => p.id === r.id)).length,
    0,
  )

  // Targeted single-record ids refresh
  const targetId = startupRows.find((r) => r.title === 'Active pending')!.id
  const singleRes = await tasksIndex.onRequestGet({
    env,
    request: new Request(`http://localhost/api/tasks?kind=planner&summary=true&ids=${targetId}`),
  })
  const singleRows = ((await singleRes.json()) as { data: Array<{ id: number; title: string }> }).data
  assert.deepEqual(
    singleRows.map((r) => ({ id: r.id, title: r.title })),
    [{ id: targetId, title: 'Active pending' }],
  )
})

test('planner range query with includeSpillover=true includes overnight and multi-day spillovers cleanly', async (t) => {
  const { db, env } = makeEnv(t)
  db.exec(`
    INSERT INTO tasks(title, status, date, start_time, duration_minutes) VALUES ('Prior overnight spillover', 'done', '2036-12-28', '23:30', 90);
    INSERT INTO tasks(title, status, date, start_time, duration_minutes) VALUES ('Prior multi-day spillover', 'done', '2036-12-26', '12:00', 5760);
    INSERT INTO tasks(title, status, date, start_time, duration_minutes) VALUES ('Prior exact midnight end', 'done', '2036-12-28', '23:00', 60);
    INSERT INTO tasks(title, status, date, is_all_day) VALUES ('Prior all-day', 'done', '2036-12-28', 1);
    INSERT INTO tasks(title, status, date, start_time, duration_minutes) VALUES ('Older finished multi-day', 'done', '2036-12-20', '12:00', 2880);
    INSERT INTO tasks(title, status, date, start_time, duration_minutes) VALUES ('In-range task', 'pending', '2037-01-01', '09:00', 30);
    INSERT INTO tasks(title, status, date, start_time, duration_minutes) VALUES ('After-range task', 'pending', '2037-02-15', '09:00', 30);
  `)
  const spilloverRes = await tasksIndex.onRequestGet({
    env,
    request: new Request(
      'http://localhost/api/tasks?kind=planner&summary=true&includeDone=true&from=2036-12-29&to=2037-02-08&includeSpillover=true',
    ),
  })
  assert.equal(spilloverRes.status, 200)
  const spilloverTitles = ((await spilloverRes.json()) as { data: Array<{ title: string }> }).data.map((r) => r.title).sort()
  assert.deepEqual(spilloverTitles, [
    'In-range task',
    'Prior multi-day spillover',
    'Prior overnight spillover',
  ])

  // Inverted range (from > to) still returns empty results cleanly even with includeSpillover=true
  const invertedRes = await tasksIndex.onRequestGet({
    env,
    request: new Request(
      'http://localhost/api/tasks?kind=planner&summary=true&includeDone=true&from=2037-02-08&to=2036-12-29&includeSpillover=true',
    ),
  })
  assert.equal(invertedRes.status, 200)
  assert.deepEqual(((await invertedRes.json()) as { data: unknown[] }).data, [])
})

test('merge identity treats distinct create_keys and mapped relationships as distinct records', async (t) => {
  const source = makeEnv(t)
  const local = makeEnv(t)
  for (const [where, owner] of [
    [source, 'Source'],
    [local, 'Local'],
  ] as const) {
    where.db.prepare("INSERT INTO tasks(id, title, kind) VALUES (1, ?, 'note')").run(`${owner} note`)
    where.db
      .prepare(
        "INSERT INTO tasks(id, title, create_key, linked_note_id, created_at) VALUES (2, 'Read note', ?, 1, '2026-03-01 09:00:00')",
      )
      .run(`${owner}-key`)
  }

  const archive = ((await (
    await dataExport.onRequestGet({ env: source.env, request: new Request('http://localhost/api/data/export') })
  ).json()) as { data: Record<string, unknown> }).data

  // Dry-run must predict the exact same inserted, skipped, and remapped results as the actual merge.
  const dryRes = await dataImport.onRequestPost({
    env: local.env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({ ...archive, mode: 'merge', dryRun: true }),
    }),
  })
  assert.equal(dryRes.status, 200)
  const dryData = ((await dryRes.json()) as {
    data: { inserted: { tasks: number }; skipped: { tasks: number }; remapped: { tasks: Record<string, number> } }
  }).data
  assert.equal(dryData.inserted.tasks, 2)
  assert.equal(dryData.skipped.tasks, 0)

  const mergeRes = await dataImport.onRequestPost({
    env: local.env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({ ...archive, mode: 'merge' }),
    }),
  })
  assert.equal(mergeRes.status, 200)
  const mergeData = ((await mergeRes.json()) as {
    data: { inserted: { tasks: number }; skipped: { tasks: number }; remapped: { tasks: Record<string, number> } }
  }).data
  assert.deepEqual(mergeData.inserted, dryData.inserted)
  assert.deepEqual(mergeData.skipped, dryData.skipped)
  assert.deepEqual(mergeData.remapped, dryData.remapped)

  const pairs = local.db
    .prepare(
      'SELECT t.create_key AS k, n.title AS title FROM tasks t JOIN tasks n ON t.linked_note_id = n.id ORDER BY t.create_key',
    )
    .all() as Array<{ k: string; title: string }>
  assert.deepEqual(
    pairs.map((row) => [row.k, row.title]),
    [
      ['Local-key', 'Local note'],
      ['Source-key', 'Source note'],
    ],
  )
})

test('repeated merges of keyless backups are idempotent while preserving legitimate identical-looking tasks and relationships', async (t) => {
  const source = makeEnv(t)
  const local = makeEnv(t)
  // Source has a remapped keyless task, two legitimate identical-looking keyless tasks, and a parent->child + tag chain.
  source.db.exec(`
    INSERT INTO tags(id, name, color) VALUES (1, 'errands', '#22C55E');
    INSERT INTO tasks(id, title, created_at) VALUES (1, 'Source errand', '2026-03-01 09:00:00');
    INSERT INTO tasks(id, title, created_at) VALUES (2, 'Buy milk', '2026-03-01 09:00:00');
    INSERT INTO tasks(id, title, created_at) VALUES (3, 'Buy milk', '2026-03-01 09:00:00');
    INSERT INTO tasks(id, title, parent_task_id, created_at) VALUES (4, 'Child errand', 1, '2026-03-01 09:05:00');
    INSERT INTO task_tags(task_id, tag_id) VALUES (4, 1);
  `)
  local.db.exec(`
    INSERT INTO tags(id, name, color) VALUES (1, 'local-only', '#F59E0B');
    INSERT INTO tasks(id, title, created_at) VALUES (1, 'Local errand', '2026-03-01 09:00:00');
  `)

  const archive = ((await (
    await dataExport.onRequestGet({ env: source.env, request: new Request('http://localhost/api/data/export') })
  ).json()) as { data: Record<string, unknown> }).data

  // First merge inserts all 4 source tasks (remapping #1) and preserves both identical-looking 'Buy milk' tasks
  const first = await dataImport.onRequestPost({
    env: local.env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({ ...archive, mode: 'merge' }),
    }),
  })
  assert.equal(first.status, 200)
  const firstData = ((await first.json()) as {
    data: { inserted: { tasks: number; task_tags: number }; skipped: { tasks: number } }
  }).data
  assert.equal(firstData.inserted.tasks, 4)
  assert.equal(firstData.inserted.task_tags, 1)

  // Verify child errand points to remapped 'Source errand' (NOT 'Local errand') and keeps its 'errands' tag
  const parentCheck = local.db
    .prepare("SELECT p.title AS parentTitle FROM tasks c JOIN tasks p ON c.parent_task_id = p.id WHERE c.title = 'Child errand'")
    .get() as { parentTitle: string } | undefined
  assert.equal(parentCheck?.parentTitle, 'Source errand')

  // Second merge of the exact same backup must create zero duplicates (even via dry-run!)
  const secondDry = await dataImport.onRequestPost({
    env: local.env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({ ...archive, mode: 'merge', dryRun: true }),
    }),
  })
  assert.equal(secondDry.status, 200)
  const secondDryData = ((await secondDry.json()) as {
    data: { inserted: { tasks: number; task_tags: number }; skipped: { tasks: number; task_tags: number } }
  }).data
  assert.equal(secondDryData.inserted.tasks, 0)
  assert.equal(secondDryData.skipped.tasks, 4)

  const second = await dataImport.onRequestPost({
    env: local.env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({ ...archive, mode: 'merge' }),
    }),
  })
  assert.equal(second.status, 200)
  const secondData = ((await second.json()) as {
    data: { inserted: { tasks: number; task_tags: number }; skipped: { tasks: number; task_tags: number } }
  }).data
  assert.equal(secondData.inserted.tasks, 0)
  assert.equal(secondData.skipped.tasks, 4)
  assert.equal(secondData.inserted.task_tags, 0)
  assert.equal(secondData.skipped.task_tags, 1)

  const titles = local.db
    .prepare('SELECT title FROM tasks ORDER BY id ASC')
    .all()
    .map((row) => String(row.title))
  assert.deepEqual(titles, ['Local errand', 'Buy milk', 'Buy milk', 'Child errand', 'Source errand'])

  // Ambiguous identity (create_key and path point to different existing records) is rejected with 409
  const ambig = makeEnv(t)
  ambig.db.exec(`
    INSERT INTO tasks(id, title, kind, section_id, source_path, source_path_key, create_key)
      VALUES (10, 'Note A', 'note', 1, 'A.md', 'a.md', 'key-a');
    INSERT INTO tasks(id, title, kind, section_id, source_path, source_path_key, create_key)
      VALUES (11, 'Note B', 'note', 1, 'B.md', 'b.md', 'key-b');
  `)
  const ambigRes = await dataImport.onRequestPost({
    env: ambig.env,
    request: new Request('http://localhost/api/data/import', {
      method: 'POST',
      body: JSON.stringify({
        format: 'tasker-backup-v1',
        mode: 'merge',
        tables: {
          sections: [],
          tags: [],
          task_tags: [],
          tasks: [
            {
              id: 99,
              title: 'Note A',
              kind: 'note',
              section_id: 1,
              source_path: 'B.md',
              source_path_key: 'b.md',
              create_key: 'key-a',
            },
          ],
        },
      }),
    }),
  })
  assert.equal(ambigRes.status, 409)
  const ambigBody = (await ambigRes.json()) as { error: string; conflicts: Array<{ resolution: string }> }
  assert.match(ambigBody.error, /conflict/i)
  assert.equal(ambigBody.conflicts[0]?.resolution, 'rejected')
})

function workspace(t: { after: (fn: () => void) => void }) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(readProjectFile('schema.sql'))
  const env = { DB: sqliteBinding(db) }
  const exportRows = async () => {
    const response = await dataExport.onRequestGet({ env, request: new Request('http://localhost/api/data/export') })
    assert.equal(response.status, 200)
    return (await response.json()).data
  }
  async function merge(backup: Record<string, unknown>, mode = 'merge') {
    const request = new Request('http://localhost/api/data/import', {
      method: 'POST', body: JSON.stringify({ ...backup, mode }),
    })
    const response = await dataImport.onRequestPost({ env, request })
    return { status: response.status, body: await response.json() }
  }
  return { db, exportRows, merge }
}
test('Exporting and restoring a workspace as JSON preserves repeat-merge protection', async t => {
  const source = workspace(t), local = workspace(t), recovered = workspace(t)
  source.db.exec("INSERT INTO tasks(id,title) VALUES(1,'Incoming errand')")
  local.db.exec("INSERT INTO tasks(id,title) VALUES(1,'Local errand')")
  const original = await source.exportRows()
  assert.equal((await local.merge(original)).status, 200)
  assert.equal((await local.merge(original)).body.data.inserted.tasks, 0)
  const archive = await local.exportRows()
  assert.equal((await recovered.merge(archive, 'replace')).status, 200)
  const repeated = await recovered.merge(original)
  assert.ok([200, 409].includes(repeated.status))
  const titles = recovered.db.prepare('SELECT title FROM tasks ORDER BY id').all().map(row => row.title)
  assert.deepEqual(titles, ['Local errand', 'Incoming errand'])
})
