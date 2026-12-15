import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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
import { findLocalD1Sqlite } from '../../scripts/lib.mjs'
import { readProjectFile } from './support/functionHarness.ts'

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
  assert.deepEqual(legacyRun.applied, ['0006_planner_integrity.sql', '0007_workspace_customization.sql'])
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
  // Retry with normal executor inspects schema, verifies 0007 applied, records it, does NOT rerun ALTER TABLE
  const retryRun = runMigrationPlan(baseExecutor, { quiet: true })
  assert.deepEqual(retryRun.applied, [])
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
