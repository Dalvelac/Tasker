import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { backupLocal } from '../../scripts/db-backup.mjs'
import {
  createSqliteExecutor,
  listMigrationFiles,
  migrateDatabase,
  runMigrationPlan,
} from '../../scripts/db-migrate.mjs'
import { restoreLocal } from '../../scripts/db-restore.mjs'
import { buildSeedSql } from '../../scripts/db-seed.mjs'
import {
  VAULT_NOTES_QUERY,
  apiJson,
  seedAndVerifyDemoWorkspace,
  verifyDemoPersistence,
  verifyEmptyWorkspace,
} from '../../scripts/docker-smoke.mjs'
import {
  acquireProcessLock,
  findLocalD1Sqlite,
  processLockPathForDir,
} from '../../scripts/lib.mjs'
import type { AppContext } from '../functions/_shared/db.ts'
import { loadFunction, readProjectFile, sqliteBinding } from './support/functionHarness.ts'

function makeTempPersist(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(tmpdir(), 'tasker-db-reliability-'))
  const d1Dir = join(root, 'v3/d1/miniflare-D1DatabaseObject')
  const backupsDir = join(root, 'backups')
  mkdirSync(d1Dir, { recursive: true })
  mkdirSync(backupsDir, { recursive: true })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, d1Dir, backupsDir }
}

test('SQLite and JSON backups both include a committed edit when a reader holds an old snapshot', (t) => {
  const { root, d1Dir, backupsDir } = makeTempPersist(t)
  const file = join(d1Dir, 'fixture.sqlite')
  const writer = new DatabaseSync(file)
  const reader = new DatabaseSync(file)
  t.after(() => {
    reader.close()
    writer.close()
  })

  writer.exec('PRAGMA journal_mode=WAL')
  writer.exec(readProjectFile('schema.sql'))
  writer.exec("INSERT INTO tasks(title) VALUES ('Initial')")
  writer.exec('PRAGMA wal_checkpoint(TRUNCATE)')

  reader.exec('BEGIN')
  reader.prepare('SELECT * FROM tasks').all()
  writer.exec("INSERT INTO tasks(title) VALUES ('Committed')")

  const { sqliteOut, jsonOut } = backupLocal({ persistDir: root, outDir: backupsDir })
  reader.exec('COMMIT')

  const snapshot = new DatabaseSync(sqliteOut, { readOnly: true })
  try {
    const sqlite = snapshot.prepare('SELECT count(*) n FROM tasks').get()?.n
    const json = JSON.parse(readFileSync(jsonOut, 'utf8')).tables.tasks.length
    assert.deepEqual({ sqlite, json }, { sqlite: 2, json: 2 })
  } finally {
    snapshot.close()
  }
})

test('backup fails instead of silently writing empty tables when a required table is missing', (t) => {
  const { root, d1Dir, backupsDir } = makeTempPersist(t)
  const file = join(d1Dir, 'broken.sqlite')
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE sections (id INTEGER PRIMARY KEY, name TEXT);')
  db.close()

  assert.throws(
    () => backupLocal({ persistDir: root, outDir: backupsDir }),
    /missing required table/i,
  )
  assert.equal(readdirSync(backupsDir).length, 0)
})

test('findLocalD1Sqlite rejects ambiguous directories with multiple SQLite files unless --db is explicit', (t) => {
  const { root, d1Dir } = makeTempPersist(t)
  const dbA = join(d1Dir, 'alpha.sqlite')
  const dbB = join(d1Dir, 'beta.sqlite')
  new DatabaseSync(dbA).close()
  new DatabaseSync(dbB).close()

  assert.throws(() => findLocalD1Sqlite(root), /Multiple local D1 SQLite files/i)
  assert.equal(findLocalD1Sqlite(root, { sqliteFile: dbB }), dbB)
})

test('restore validates SQLite and JSON backups before overwriting active DB and preserves safety backup', (t) => {
  const { root, d1Dir, backupsDir } = makeTempPersist(t)
  const activePath = join(d1Dir, 'active.sqlite')
  const db = new DatabaseSync(activePath)
  db.exec(readProjectFile('schema.sql'))
  db.exec("INSERT INTO tasks(title) VALUES ('Active task 1')")
  db.close()

  const firstBackup = backupLocal({ persistDir: root, outDir: backupsDir })

  // Mutate active DB
  const db2 = new DatabaseSync(activePath)
  db2.exec("INSERT INTO tasks(title) VALUES ('Active task 2')")
  db2.close()

  // Reject corrupt SQLite file without touching active DB
  const corruptSqlite = join(root, 'corrupt.sqlite')
  writeFileSync(corruptSqlite, 'not a sqlite database', 'utf8')
  assert.throws(() => restoreLocal(corruptSqlite, { persistDir: root, outDir: backupsDir }))

  // Reject incomplete JSON file without touching active DB
  const badJson = join(root, 'bad.json')
  writeFileSync(badJson, JSON.stringify({ format: 'tasker-backup-v1', tables: {} }), 'utf8')
  assert.throws(() => restoreLocal(badJson, { persistDir: root, outDir: backupsDir }), /missing or malformed/i)

  const checkStillIntact = new DatabaseSync(activePath, { readOnly: true })
  assert.equal(checkStillIntact.prepare('SELECT count(*) n FROM tasks').get()?.n, 2)
  checkStillIntact.close()

  // Valid JSON restore succeeds and creates pre-restore safety backup
  const jsonRestore = restoreLocal(firstBackup.jsonOut, { persistDir: root, outDir: backupsDir })
  assert.ok(jsonRestore.safetyBackup && existsSync(jsonRestore.safetyBackup.sqliteOut))
  const afterJson = new DatabaseSync(activePath, { readOnly: true })
  assert.equal(afterJson.prepare('SELECT count(*) n FROM tasks').get()?.n, 1)
  afterJson.close()

  // Restore back to the 2-task state from the pre-restore SQLite safety backup
  restoreLocal(jsonRestore.safetyBackup.sqliteOut, { persistDir: root, outDir: backupsDir })
  const afterSqlite = new DatabaseSync(activePath, { readOnly: true })
  assert.equal(afterSqlite.prepare('SELECT count(*) n FROM tasks').get()?.n, 2)
  assert.deepEqual(afterSqlite.prepare('PRAGMA foreign_key_check').all(), [])
  afterSqlite.close()
})

test('fresh schema.sql installation records all baseline migrations so remote and local upgrades are no-ops', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(readProjectFile('schema.sql'))

  const recorded = db
    .prepare('SELECT name FROM schema_migrations')
    .all()
    .map((row) => String(row.name))
  const migrationFiles = listMigrationFiles()
  const pending = migrationFiles.filter((file) => !recorded.includes(file))
  assert.equal(pending.length, 0)

  // Repeated execution via shared migration runner is a no-op
  const runResult = migrateDatabase(db, { quiet: true })
  assert.equal(runResult.fresh, false)
  assert.deepEqual(runResult.applied, [])
  assert.deepEqual(runResult.backfilled, [])
})

test('migration runner handles fresh DB, untracked schema.sql DB, legacy upgrades, and interrupted retries safely', (t) => {
  // 1. Fresh DB bootstrap
  const freshDb = new DatabaseSync(':memory:')
  t.after(() => freshDb.close())
  const freshRun = migrateDatabase(freshDb, { quiet: true })
  assert.equal(freshRun.fresh, true)
  assert.equal(freshRun.recorded.length, listMigrationFiles().length)
  assert.deepEqual(migrateDatabase(freshDb, { quiet: true }).applied, [])

  // 2. Existing schema.sql DB whose schema_migrations table was empty (pre-v0.2.4 remote D1)
  const untrackedDb = new DatabaseSync(':memory:')
  t.after(() => untrackedDb.close())
  untrackedDb.exec(readProjectFile('schema.sql'))
  untrackedDb.exec('DELETE FROM schema_migrations;')
  untrackedDb.exec("INSERT INTO tasks(title) VALUES ('Preserve remote task')")
  const untrackedRun = migrateDatabase(untrackedDb, { quiet: true })
  assert.equal(untrackedRun.applied.length, 0)
  assert.equal(untrackedRun.backfilled.length, listMigrationFiles().length)
  assert.equal(untrackedDb.prepare('SELECT title FROM tasks').get()?.title, 'Preserve remote task')

  // 3. Legacy database at 0001..0005 with no schema_migrations table
  const legacyDb = new DatabaseSync(':memory:')
  t.after(() => legacyDb.close())
  for (const name of [
    '0001_core_planner.sql',
    '0002_plan_my_day.sql',
    '0003_obsidian_source_path.sql',
    '0004_obsidian_path_key.sql',
    '0005_repair_obsidian_path_keys.sql',
  ]) {
    legacyDb.exec(readProjectFile(`migrations/${name}`))
  }
  legacyDb.exec("INSERT INTO tasks(id, title, section_id) VALUES (42, 'Legacy user task', 1)")
  const legacyRun = migrateDatabase(legacyDb, { quiet: true })
  assert.deepEqual(legacyRun.applied, [
    '0006_planner_integrity.sql',
    '0007_workspace_customization.sql',
    '0008_import_identities.sql',
  ])
  assert.equal(legacyDb.prepare('SELECT title FROM tasks WHERE id = 42').get()?.title, 'Legacy user task')
  assert.deepEqual(legacyDb.prepare('PRAGMA foreign_key_check').all(), [])

  // 4. Interrupted remote migration: SQL applied, failed right before recording schema_migrations -> retry succeeds
  const interruptedDb = new DatabaseSync(':memory:')
  t.after(() => interruptedDb.close())
  for (const name of [
    '0001_core_planner.sql',
    '0002_plan_my_day.sql',
    '0003_obsidian_source_path.sql',
    '0004_obsidian_path_key.sql',
    '0005_repair_obsidian_path_keys.sql',
    '0006_planner_integrity.sql',
  ]) {
    interruptedDb.exec(readProjectFile(`migrations/${name}`))
  }
  interruptedDb.exec("INSERT INTO tasks(title) VALUES ('Survives interrupted upgrade')")
  const baseExecutor = createSqliteExecutor(interruptedDb)
  const failingRecordExecutor = {
    ...baseExecutor,
    applyMigrationFile(name: string, filePath: string) {
      interruptedDb.exec(readFileSync(filePath, 'utf8'))
      throw new Error(`Simulated network drop before recording ${name}`)
    },
  }
  assert.throws(
    () => runMigrationPlan(failingRecordExecutor, { quiet: true }),
    /Simulated network drop/,
  )
  // Retry with normal executor inspects schema, verifies 0007 applied, records it, does NOT rerun ALTER TABLE, then applies 0008
  const retryRun = runMigrationPlan(baseExecutor, { quiet: true })
  assert.deepEqual(retryRun.applied, ['0008_import_identities.sql'])
  assert.ok(retryRun.backfilled.includes('0007_workspace_customization.sql'))
  assert.equal(interruptedDb.prepare('SELECT title FROM tasks').get()?.title, 'Survives interrupted upgrade')

  // 5. Partially applied migration state refuses to blindly re-run non-idempotent DDL
  const partialDb = new DatabaseSync(':memory:')
  t.after(() => partialDb.close())
  for (const name of [
    '0001_core_planner.sql',
    '0002_plan_my_day.sql',
    '0003_obsidian_source_path.sql',
    '0004_obsidian_path_key.sql',
    '0005_repair_obsidian_path_keys.sql',
    '0006_planner_integrity.sql',
  ]) {
    partialDb.exec(readProjectFile(`migrations/${name}`))
  }
  // Simulate partial 0007 where only one column was added before abort
  partialDb.exec('ALTER TABLE sections ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;')
  assert.throws(
    () => migrateDatabase(partialDb, { quiet: true }),
    /partially applied migration state/i,
  )
})

test('restore refuses live WAL database connections without losing acknowledged writes', (t) => {
  const { root, d1Dir, backupsDir } = makeTempPersist(t)
  const sqliteFile = join(d1Dir, 'active.sqlite')
  const active = new DatabaseSync(sqliteFile)
  active.exec('PRAGMA journal_mode = WAL;')
  active.exec(readProjectFile('schema.sql'))
  active.exec("INSERT INTO tasks(title) VALUES ('original')")

  try {
    const backup = backupLocal({ persistDir: root, outDir: backupsDir })
    active.exec("INSERT INTO tasks(title) VALUES ('before restore')")

    assert.throws(
      () => restoreLocal(backup.sqliteOut, { persistDir: root, outDir: backupsDir }),
      /active connections|database is locked/i,
    )

    // Active connection must remain usable and subsequent writes must survive reopen.
    active.exec("INSERT INTO tasks(title) VALUES ('after restore')")
  } finally {
    active.close()
  }

  const reopened = new DatabaseSync(sqliteFile, { readOnly: true })
  try {
    const titles = reopened
      .prepare('SELECT title FROM tasks ORDER BY id ASC')
      .all()
      .map((row) => String(row.title))
    assert.deepEqual(titles, ['original', 'before restore', 'after restore'])
  } finally {
    reopened.close()
  }
})

test('restore coordinates with managed process lockfile and cleans stale dead-PID locks', (t) => {
  const { root, d1Dir, backupsDir } = makeTempPersist(t)
  const sqliteFile = join(d1Dir, 'active.sqlite')
  const db = new DatabaseSync(sqliteFile)
  db.exec(readProjectFile('schema.sql'))
  db.exec("INSERT INTO tasks(title) VALUES ('v1')")
  db.close()

  const backup = backupLocal({ persistDir: root, outDir: backupsDir })

  // Active lock held by current live PID blocks restore before touching DB.
  const liveLock = acquireProcessLock(root, { role: 'dev-server', sqlitePath: sqliteFile })
  try {
    assert.throws(
      () => restoreLocal(backup.sqliteOut, { persistDir: root, outDir: backupsDir }),
      /dev-server.*running/i,
    )
  } finally {
    liveLock.release()
  }

  // Stale lock referencing a dead PID is cleared automatically and restore proceeds.
  writeFileSync(
    processLockPathForDir(root),
    JSON.stringify({ pid: 99999999, role: 'dev-server', sqlitePath: sqliteFile }),
    'utf8',
  )
  const result = restoreLocal(backup.sqliteOut, { persistDir: root, outDir: backupsDir })
  assert.equal(result.sqlitePath, sqliteFile)
})

test('restore verifies full SQLite schema independently of schema_migrations while preserving legacy upgrades', (t) => {
  const { root, d1Dir, backupsDir } = makeTempPersist(t)
  const sqliteFile = join(d1Dir, 'active.sqlite')
  const active = new DatabaseSync(sqliteFile)
  active.exec(readProjectFile('schema.sql'))
  active.exec("INSERT INTO tasks(title) VALUES ('keep-active')")
  active.close()

  // 1. Missing required app column (tasks.notes) even though schema_migrations is complete
  const missingColFile = join(root, 'missing-notes.sqlite')
  const missingCol = new DatabaseSync(missingColFile)
  missingCol.exec(readProjectFile('schema.sql'))
  missingCol.exec('ALTER TABLE tasks DROP COLUMN notes;')
  missingCol.close()
  assert.throws(
    () => restoreLocal(missingColFile, { persistDir: root, outDir: backupsDir }),
    /missing required column.*notes/i,
  )

  // 2. Missing essential index even though tables/columns and schema_migrations look complete
  const missingIdxFile = join(root, 'missing-index.sqlite')
  const missingIdx = new DatabaseSync(missingIdxFile)
  missingIdx.exec(readProjectFile('schema.sql'))
  missingIdx.exec('DROP INDEX idx_tasks_section_source_path_key;')
  missingIdx.close()
  assert.throws(
    () => restoreLocal(missingIdxFile, { persistDir: root, outDir: backupsDir }),
    /idx_tasks_section_source_path_key/i,
  )

  // 3. Missing foreign key constraint on task_tags
  const missingFkFile = join(root, 'missing-fk.sqlite')
  const missingFk = new DatabaseSync(missingFkFile)
  missingFk.exec(readProjectFile('schema.sql'))
  missingFk.exec('DROP TABLE task_tags; CREATE TABLE task_tags (task_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, PRIMARY KEY (task_id, tag_id));')
  missingFk.close()
  assert.throws(
    () => restoreLocal(missingFkFile, { persistDir: root, outDir: backupsDir }),
    /missing required foreign key/i,
  )

  // Active database must remain untouched after all rejected restores.
  const stillIntact = new DatabaseSync(sqliteFile, { readOnly: true })
  assert.equal(stillIntact.prepare('SELECT title FROM tasks').get()?.title, 'keep-active')
  stillIntact.close()

  // 4. Legitimate legacy 0001..0005 backup upgrades cleanly and passes full canonical schema verification
  const legacyFile = join(root, 'legacy-0005.sqlite')
  const legacy = new DatabaseSync(legacyFile)
  for (const name of [
    '0001_core_planner.sql',
    '0002_plan_my_day.sql',
    '0003_obsidian_source_path.sql',
    '0004_obsidian_path_key.sql',
    '0005_repair_obsidian_path_keys.sql',
  ]) {
    legacy.exec(readProjectFile(`migrations/${name}`))
  }
  legacy.exec("INSERT INTO tasks(id, title, section_id) VALUES (77, 'Legacy restored task', 1)")
  legacy.close()

  restoreLocal(legacyFile, { persistDir: root, outDir: backupsDir })
  const afterLegacy = new DatabaseSync(sqliteFile, { readOnly: true })
  try {
    assert.equal(afterLegacy.prepare('SELECT title FROM tasks WHERE id = 77').get()?.title, 'Legacy restored task')
    assert.deepEqual(afterLegacy.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    afterLegacy.close()
  }
})

test('Dockerfile installs ca-certificates cleanly, preserves TLS validation, and Compose defaults to localhost', () => {
  const repoRoot = new URL('../../', import.meta.url)
  const dockerfile = readFileSync(new URL('Dockerfile', repoRoot), 'utf8')
  const compose = readFileSync(new URL('docker-compose.yml', repoRoot), 'utf8')
  const dockerignore = readFileSync(new URL('.dockerignore', repoRoot), 'utf8')

  assert.match(dockerfile, /apt-get install -y --no-install-recommends ca-certificates/)
  assert.match(dockerfile, /rm -rf \/var\/lib\/apt\/lists\/\*/)
  assert.doesNotMatch(dockerfile, /NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*0/i)
  assert.match(dockerfile, /HEALTHCHECK/)
  assert.match(compose, /127\.0\.0\.1/)
  assert.match(dockerignore, /\.wrangler/)
  assert.match(dockerignore, /\.env/)
  assert.match(dockerignore, /\.dev\.vars/)
  assert.match(dockerignore, /\*\.sqlite/)
})

test('docker-smoke verification helpers query vault notes with includeDone=true and validate persistence and empty workspaces', async (t) => {
  assert.equal(VAULT_NOTES_QUERY, '/api/tasks?kind=vault&summary=true&includeDone=true')

  type Handler = (context: AppContext) => Promise<Response>
  const sectionsApi = loadFunction<{ onRequestGet: Handler }>('functions/api/sections/index.ts')
  const tasksApi = loadFunction<{ onRequestGet: Handler; onRequestPost: Handler }>('functions/api/tasks/index.ts')
  const taskByIdApi = loadFunction<{ onRequestGet: Handler }>('functions/api/tasks/[id]/index.ts')
  const tagsApi = loadFunction<{ onRequestGet: Handler; onRequestPost: Handler }>('functions/api/tags.ts')

  const schemaSql = readProjectFile('schema.sql')
  const seedSql = buildSeedSql({ baseDate: new Date('2027-01-15T12:00:00Z') })
  let db = new DatabaseSync(':memory:')
  db.exec(schemaSql)
  db.exec(seedSql)
  t.after(() => db.close())

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      const rawBody = chunks.length ? Buffer.concat(chunks) : undefined
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v)
      }
      const webReq = new Request(url.toString(), {
        method: req.method,
        headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : rawBody,
      })
      const ctx: AppContext = { env: { DB: sqliteBinding(db) }, request: webReq }
      let webRes: Response
      if (url.pathname === '/api/sections' && req.method === 'GET') {
        webRes = await sectionsApi.onRequestGet(ctx)
      } else if (url.pathname === '/api/tasks' && req.method === 'GET') {
        webRes = await tasksApi.onRequestGet(ctx)
      } else if (url.pathname === '/api/tasks' && req.method === 'POST') {
        webRes = await tasksApi.onRequestPost(ctx)
      } else if (/^\/api\/tasks\/\d+$/.test(url.pathname) && req.method === 'GET') {
        const id = url.pathname.split('/').pop()!
        webRes = await taskByIdApi.onRequestGet({ ...ctx, params: { id } })
      } else if (url.pathname === '/api/tags' && req.method === 'GET') {
        webRes = await tagsApi.onRequestGet(ctx)
      } else if (url.pathname === '/api/tags' && req.method === 'POST') {
        webRes = await tagsApi.onRequestPost(ctx)
      } else {
        webRes = new Response(JSON.stringify({ error: 'Not found' }), { status: 404 })
      }
      res.writeHead(webRes.status, { 'Content-Type': 'application/json' })
      res.end(await webRes.text())
    } catch (cause) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: cause instanceof Error ? cause.message : String(cause) }))
    }
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const { port } = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${port}`

  // Confirm existing active-task API semantics remain unchanged while smoke query sees all seeded notes
  const withoutIncludeDone = await apiJson(baseUrl, '/api/tasks?kind=vault&summary=true')
  assert.equal(withoutIncludeDone.length, 0)
  const withIncludeDone = await apiJson(baseUrl, VAULT_NOTES_QUERY)
  assert.ok(withIncludeDone.length >= 4)

  // Seed + create smoke task/note/tag, then verify persistence across idempotent re-seeding
  const state = await seedAndVerifyDemoWorkspace(baseUrl)
  await verifyDemoPersistence(baseUrl, state, 'restart')
  db.exec(seedSql) // Simulate container recreation with TASKER_SEED_DEMO=1
  await verifyDemoPersistence(baseUrl, state, 'recreate')

  // Fresh non-demo workspace (TASKER_SEED_DEMO=0)
  db.close()
  db = new DatabaseSync(':memory:')
  db.exec(schemaSql)
  await verifyEmptyWorkspace(baseUrl)
})
