import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { backupLocal } from '../../scripts/db-backup.mjs'
import { restoreLocal } from '../../scripts/db-restore.mjs'
import { readProjectFile } from './support/functionHarness.ts'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'tasker-compatibility-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const sqliteFile = join(root, 'target.sqlite')
  const source = join(root, 'source.sqlite')
  const options = { sqliteFile, outDir: join(root, 'backups') }
  for (const [file, title] of [[sqliteFile, 'local'], [source, 'source']]) {
    const db = new DatabaseSync(file)
    try {
      db.exec(readProjectFile('schema.sql'))
      db.prepare('INSERT INTO tasks(title) VALUES (?)').run(title)
    } finally {
      db.close()
    }
  }
  function titles() {
    const db = new DatabaseSync(sqliteFile, { readOnly: true })
    try {
      return db.prepare('SELECT title FROM tasks ORDER BY id').all().map(row => row.title)
    } finally {
      db.close()
    }
  }
  return { source, options, titles }
}

test('SQLite restore includes committed source rows still in the WAL', t => {
  const { source, options, titles } = fixture(t)
  const writer = new DatabaseSync(source)
  try {
    writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; INSERT INTO tasks(title) VALUES('in WAL')")
    restoreLocal(source, options)
    assert.deepEqual(titles(), ['source', 'in WAL'])
  } finally {
    writer.close()
  }
})

test('SQLite restore refuses unknown migration names, tables and columns before replacement', t => {
  const { source, options, titles } = fixture(t)
  for (const [sql, message] of [
    ["INSERT INTO schema_migrations(name) VALUES('9999_future.sql')", /unsupported migration/i],
    ["DELETE FROM schema_migrations WHERE name='9999_future.sql'; CREATE TABLE context(info TEXT)", /unsupported.*context/i],
    ["DROP TABLE context; ALTER TABLE tasks ADD COLUMN extra_context TEXT; UPDATE tasks SET extra_context='retain me'", /tasks.extra_context/i],
  ] as const) {
    const db = new DatabaseSync(source)
    db.exec(sql)
    db.close()
    assert.throws(() => restoreLocal(source, options), message)
    assert.deepEqual(titles(), ['local'])
  }
})

test('SQLite restore refuses to drop unsupported objects on the destination', t => {
  const { source, options, titles } = fixture(t)
  const db = new DatabaseSync(options.sqliteFile)
  db.exec("CREATE TABLE custom_notes(body TEXT); INSERT INTO custom_notes VALUES('untouched')")
  db.close()
  assert.throws(() => restoreLocal(source, options), /custom_notes/)
  assert.deepEqual(titles(), ['local'])
  const after = new DatabaseSync(options.sqliteFile, { readOnly: true })
  try {
    assert.equal(after.prepare('SELECT body FROM custom_notes').get()?.body, 'untouched')
  } finally {
    after.close()
  }
})

test('Restore keeps local D1 metadata and sequence counters independent of the source', t => {
  const { source, options, titles } = fixture(t)
  for (const [file, id] of [[source, 11], [options.sqliteFile, 30]] as const) {
    const db = new DatabaseSync(file)
    db.exec('CREATE TABLE _cf_KV(id INTEGER PRIMARY KEY AUTOINCREMENT); CREATE TABLE d1_migrations(id INTEGER)')
    db.prepare('INSERT INTO _cf_KV(id) VALUES (?)').run(id)
    db.prepare('INSERT INTO d1_migrations(id) VALUES (?)').run(id)
    db.exec('DELETE FROM _cf_KV')
    db.close()
  }
  restoreLocal(source, options)
  assert.deepEqual(titles(), ['source'])
  const db = new DatabaseSync(options.sqliteFile)
  try {
    assert.equal(db.prepare('SELECT id FROM d1_migrations').get()?.id, 30)
    assert.equal(db.prepare('INSERT INTO _cf_KV DEFAULT VALUES').run().lastInsertRowid, 31)
  } finally {
    db.close()
  }
})

test('Portable JSON round trip retains task merge identities, supporting legacy archives without them', t => {
  const { options, titles } = fixture(t)
  const fingerprint = 'a'.repeat(64)
  const db = new DatabaseSync(options.sqliteFile)
  db.prepare("INSERT INTO import_identities(entity_type, fingerprint, target_id) VALUES('task', ?, 1)").run(fingerprint)
  db.close()
  const { jsonOut } = backupLocal(options)
  const archive = JSON.parse(readFileSync(jsonOut, 'utf8'))
  assert.equal(archive.tables.import_identities[0].fingerprint, fingerprint)
  const legacy = { ...archive, tables: { ...archive.tables } }
  delete legacy.tables.import_identities
  legacy.tables.tasks = [{ id: 2, title: 'legacy' }]
  const legacyPath = join(options.outDir, 'legacy.json')
  writeFileSync(legacyPath, JSON.stringify(legacy))
  restoreLocal(legacyPath, options)
  assert.deepEqual(titles(), ['legacy'])
  restoreLocal(jsonOut, options)
  assert.deepEqual(titles(), ['local'])
  const restored = new DatabaseSync(options.sqliteFile, { readOnly: true })
  try {
    const mapping = restored.prepare('SELECT * FROM import_identities').get()
    assert.deepEqual({ ...mapping }, archive.tables.import_identities[0])
  } finally {
    restored.close()
  }
})

test('Malformed or dangling JSON merge identities are rejected without touching the live workspace', t => {
  const { options, titles } = fixture(t)
  const { jsonOut } = backupLocal(options)
  const archive = JSON.parse(readFileSync(jsonOut, 'utf8'))
  const identity = { entity_type: 'task', fingerprint: 'b'.repeat(64), target_id: 1 }
  const invalidPath = join(options.outDir, 'invalid.json')
  archive.tables.tasks[0].title = 'wrong'
  for (const rows of [
    null, [identity, identity], [{ ...identity, entity_type: 'tag' }],
    [{ ...identity, fingerprint: 'Z'.repeat(64) }], [{ ...identity, target_id: 99 }],
  ]) {
    archive.tables.import_identities = rows
    writeFileSync(invalidPath, JSON.stringify(archive))
    assert.throws(() => restoreLocal(invalidPath, options), /import_identities/)
    assert.deepEqual(titles(), ['local'])
  }
})
