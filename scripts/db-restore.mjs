import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  acquireProcessLock,
  assertNoActiveProcessLock,
  defaultPersistDir,
  findLocalD1Sqlite,
  inferPersistDirFromSqlite,
  parseFlagValue,
} from './lib.mjs'
import { createBackupFromOpenDb, verifySqliteSnapshot } from './db-backup.mjs'
import { migrateDatabase, migrateLocal, schemaFile, verifyCanonicalSchema } from './db-migrate.mjs'

const requiredJsonTables = ['sections', 'tasks', 'tags', 'task_tags']

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isObjectArray(value) {
  return Array.isArray(value) && value.every((item) => isPlainObject(item))
}

function validateJsonBackup(raw) {
  if (!isPlainObject(raw) || raw.format !== 'tasker-backup-v1' || !isPlainObject(raw.tables)) {
    throw new Error('Invalid backup JSON file: expected format "tasker-backup-v1" with a tables object.')
  }
  for (const table of requiredJsonTables) {
    if (!(table in raw.tables) || !isObjectArray(raw.tables[table])) {
      throw new Error(`Invalid backup JSON file: missing or malformed required table "${table}".`)
    }
  }
  const sectionIds = new Set()
  for (const row of raw.tables.sections) {
    if (!Number.isSafeInteger(row.id) || row.id <= 0) throw new Error('Invalid section id in JSON backup.')
    if (typeof row.name !== 'string' || !row.name.trim()) throw new Error('Invalid section name in JSON backup.')
    if (typeof row.slug !== 'string' || !row.slug.trim()) throw new Error('Invalid section slug in JSON backup.')
    sectionIds.add(row.id)
  }
  const tagIds = new Set()
  for (const row of raw.tables.tags) {
    if (!Number.isSafeInteger(row.id) || row.id <= 0) throw new Error('Invalid tag id in JSON backup.')
    if (typeof row.name !== 'string' || !row.name.trim()) throw new Error('Invalid tag name in JSON backup.')
    tagIds.add(row.id)
  }
  const taskKindById = new Map()
  for (const row of raw.tables.tasks) {
    if (!Number.isSafeInteger(row.id) || row.id <= 0) throw new Error('Invalid task id in JSON backup.')
    if (typeof row.title !== 'string' || !row.title.trim()) throw new Error('Invalid task title in JSON backup.')
    const kind = row.kind ?? 'task'
    if (kind !== 'task' && kind !== 'note' && kind !== 'review') {
      throw new Error(`Invalid task kind "${String(kind)}" for task ${row.id}.`)
    }
    taskKindById.set(row.id, kind)
  }
  for (const row of raw.tables.tasks) {
    if (row.section_id != null && !sectionIds.has(row.section_id)) {
      throw new Error(`Task ${row.id} references missing section_id ${row.section_id}.`)
    }
    if (row.parent_task_id != null && !taskKindById.has(row.parent_task_id)) {
      throw new Error(`Task ${row.id} references missing parent_task_id ${row.parent_task_id}.`)
    }
    if (row.spawned_by != null && !taskKindById.has(row.spawned_by)) {
      throw new Error(`Task ${row.id} references missing spawned_by ${row.spawned_by}.`)
    }
    if (row.linked_note_id != null) {
      if (taskKindById.get(row.linked_note_id) !== 'note') {
        throw new Error(`Task ${row.id} linked_note_id ${row.linked_note_id} must reference a note.`)
      }
    }
  }
  for (const row of raw.tables.task_tags) {
    if (!taskKindById.has(row.task_id) || !tagIds.has(row.tag_id)) {
      throw new Error(`task_tags entry (${row.task_id}, ${row.tag_id}) references missing task or tag.`)
    }
  }
}

function buildStagedJsonDatabase(stagedPath, validatedPath, jsonPath) {
  let raw
  try {
    raw = JSON.parse(readFileSync(jsonPath, 'utf8'))
  } catch (cause) {
    throw new Error(`Invalid JSON backup file: ${cause instanceof Error ? cause.message : String(cause)}`, {
      cause,
    })
  }
  validateJsonBackup(raw)

  const db = new DatabaseSync(stagedPath)
  try {
    db.exec(readFileSync(schemaFile, 'utf8'))
    db.exec('PRAGMA foreign_keys = OFF;')
    db.exec('BEGIN;')
    try {
      for (const table of ['task_tags', 'task_changes', 'import_identities', 'tasks', 'tags', 'sections']) {
        db.exec(`DELETE FROM ${table};`)
      }
      const insertRows = (table, rows) => {
        if (!Array.isArray(rows) || rows.length === 0) return
        const validCols = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => String(c.name)))
        for (const row of rows) {
          const cols = Object.keys(row).filter((col) => validCols.has(col))
          if (cols.length === 0) continue
          const placeholders = cols.map(() => '?').join(', ')
          db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`).run(
            ...cols.map((col) => row[col] ?? null),
          )
        }
      }
      insertRows('sections', raw.tables.sections)
      insertRows('tags', raw.tables.tags)
      insertRows('tasks', raw.tables.tasks)
      insertRows('task_tags', raw.tables.task_tags)

      const fkIssues = db.prepare('PRAGMA foreign_key_check;').all()
      if (fkIssues.length > 0) {
        throw new Error(`Foreign key integrity check failed after restore: ${JSON.stringify(fkIssues.slice(0, 5))}`)
      }
      db.exec('COMMIT;')
    } catch (cause) {
      db.exec('ROLLBACK;')
      throw cause
    } finally {
      db.exec('PRAGMA foreign_keys = ON;')
    }

    verifySqliteSnapshot(db, { strictSchema: true })
    db.prepare('VACUUM INTO ?').run(validatedPath)
  } finally {
    db.close()
  }
}

function buildStagedSqliteDatabase(stagedPath, validatedPath, sourcePath) {
  copyFileSync(sourcePath, stagedPath)
  const db = new DatabaseSync(stagedPath)
  try {
    const initialIntegrity = db.prepare('PRAGMA integrity_check;').all()
    const ok =
      initialIntegrity.length === 1 &&
      String(initialIntegrity[0]?.integrity_check ?? '').toLowerCase() === 'ok'
    if (!ok) {
      throw new Error(`Restored SQLite file failed integrity check: ${JSON.stringify(initialIntegrity.slice(0, 5))}`)
    }
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table';")
        .all()
        .map((row) => String(row.name)),
    )
    if (!tables.has('tasks') || !tables.has('sections')) {
      throw new Error('Restored SQLite file is not a valid Tasker database (missing tasks/sections tables).')
    }

    migrateDatabase(db, { quiet: true })
    verifySqliteSnapshot(db, { strictSchema: true })
    db.prepare('VACUUM INTO ?').run(validatedPath)
  } finally {
    db.close()
  }
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`
}

function isSqliteBusyError(cause) {
  if (!cause || typeof cause !== 'object') return false
  if (cause.errcode === 5 || cause.errcode === 6) return true
  const msg = String(cause.message ?? '')
  return /database is locked|database is busy|sqlite_busy|sqlite_locked/i.test(msg)
}

function openExclusiveTargetDb(sqlitePath) {
  const db = new DatabaseSync(sqlitePath)
  try {
    db.exec('PRAGMA busy_timeout = 0;')
    const origJournalMode = String(db.prepare('PRAGMA journal_mode;').get()?.journal_mode ?? 'delete').toLowerCase()
    db.exec('PRAGMA locking_mode = EXCLUSIVE;')
    db.exec('BEGIN EXCLUSIVE;')
    db.exec('COMMIT;')
    return { db, origJournalMode }
  } catch (cause) {
    try {
      db.close()
    } catch {
      // Ignore close error after failed exclusive lock acquisition.
    }
    if (isSqliteBusyError(cause)) {
      throw new Error(
        `Cannot restore database while active connections are open (${sqlitePath}): database is locked. Stop Tasker and close all open database connections before restoring.`,
        { cause },
      )
    }
    throw cause
  }
}

function applyValidatedDatabaseInPlace(targetDb, validatedPath, { origJournalMode, schema = schemaFile }) {
  const schemaSql = readFileSync(schema, 'utf8')
  targetDb.exec('PRAGMA foreign_keys = OFF;')
  targetDb.prepare('ATTACH DATABASE ? AS restore_src').run(validatedPath)

  let inTx = false
  try {
    targetDb.exec('BEGIN EXCLUSIVE;')
    inTx = true

    // Drop existing Tasker objects in main (preserving internal sqlite_* and Cloudflare _cf_* tables).
    const existingViews = targetDb
      .prepare("SELECT name FROM main.sqlite_master WHERE type = 'view' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%';")
      .all()
      .map((r) => String(r.name))
    for (const view of existingViews) {
      targetDb.exec(`DROP VIEW main.${quoteIdent(view)};`)
    }

    const existingTriggers = targetDb
      .prepare("SELECT name FROM main.sqlite_master WHERE type = 'trigger' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%';")
      .all()
      .map((r) => String(r.name))
    for (const trigger of existingTriggers) {
      targetDb.exec(`DROP TRIGGER main.${quoteIdent(trigger)};`)
    }

    const existingTables = targetDb
      .prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%';")
      .all()
      .map((r) => String(r.name))
    for (const table of existingTables) {
      targetDb.exec(`DROP TABLE main.${quoteIdent(table)};`)
    }

    // Recreate canonical schema in main and clear default seed rows.
    targetDb.exec(schemaSql)
    const canonicalTables = targetDb
      .prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%';")
      .all()
      .map((r) => String(r.name))
    for (const table of canonicalTables) {
      targetDb.exec(`DELETE FROM main.${quoteIdent(table)};`)
    }

    // Copy every canonical table present in the validated snapshot.
    const srcTables = new Set(
      targetDb
        .prepare("SELECT name FROM restore_src.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%';")
        .all()
        .map((r) => String(r.name)),
    )
    for (const table of canonicalTables) {
      if (!srcTables.has(table)) continue
      const destCols = new Set(
        targetDb
          .prepare(`PRAGMA main.table_info(${quoteIdent(table)});`)
          .all()
          .map((c) => String(c.name)),
      )
      const sharedCols = targetDb
        .prepare(`PRAGMA restore_src.table_info(${quoteIdent(table)});`)
        .all()
        .map((c) => String(c.name))
        .filter((col) => destCols.has(col))
      if (sharedCols.length === 0) continue
      const quoted = sharedCols.map(quoteIdent).join(', ')
      targetDb.exec(
        `INSERT INTO main.${quoteIdent(table)} (${quoted}) SELECT ${quoted} FROM restore_src.${quoteIdent(table)};`,
      )
    }

    // Preserve AUTOINCREMENT sequence counters from the validated snapshot.
    const hasMainSeq = Boolean(
      targetDb.prepare("SELECT 1 FROM main.sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence';").get(),
    )
    const hasSrcSeq = Boolean(
      targetDb
        .prepare("SELECT 1 FROM restore_src.sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence';")
        .get(),
    )
    if (hasMainSeq && hasSrcSeq) {
      targetDb.exec('DELETE FROM main.sqlite_sequence;')
      targetDb.exec(
        'INSERT INTO main.sqlite_sequence (name, seq) SELECT name, seq FROM restore_src.sqlite_sequence;',
      )
    }

    const fkIssues = targetDb.prepare('PRAGMA main.foreign_key_check;').all()
    if (fkIssues.length > 0) {
      throw new Error(`Foreign key integrity check failed during restore: ${JSON.stringify(fkIssues.slice(0, 5))}`)
    }
    verifyCanonicalSchema(targetDb, { schema })

    targetDb.exec('COMMIT;')
    inTx = false
  } catch (cause) {
    if (inTx) {
      try {
        targetDb.exec('ROLLBACK;')
      } catch {
        // Ignore rollback failure if SQLite already aborted the transaction.
      }
    }
    throw cause
  } finally {
    try {
      targetDb.exec('DETACH DATABASE restore_src;')
    } catch {
      // Ignore detach error if already detached.
    }
    targetDb.exec('PRAGMA foreign_keys = ON;')
  }

  if (origJournalMode === 'wal') {
    targetDb.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  }
  targetDb.exec('PRAGMA locking_mode = NORMAL;')
  targetDb.prepare('SELECT 1;').get()
}

export function restoreLocal(
  backupFile,
  { persistDir = defaultPersistDir, sqliteFile = null, outDir } = {},
) {
  const source = resolve(backupFile)
  if (!existsSync(source)) {
    throw new Error(`Backup file not found: ${source}`)
  }

  const ext = extname(source).toLowerCase()
  if (ext !== '.sqlite' && ext !== '.db' && ext !== '.json') {
    throw new Error(`Unsupported backup extension "${ext}". Provide a .json or .sqlite backup file.`)
  }

  // Resolve target database first (rejects ambiguous multi-DB directories before doing any work).
  let sqlitePath = findLocalD1Sqlite(persistDir, { sqliteFile })
  const effectivePersistDir = sqliteFile ? inferPersistDirFromSqlite(sqlitePath) : persistDir

  // Refuse immediately if the dev server or another managed Tasker process owns this database.
  assertNoActiveProcessLock({
    persistDir: effectivePersistDir,
    sqlitePath,
    action: 'restore database',
  })

  // Stage, migrate, and verify the replacement completely BEFORE acquiring write locks or touching active DB.
  const stagingDir = mkdtempSync(join(tmpdir(), 'tasker-restore-stage-'))
  const stagedPath = join(stagingDir, 'staged.sqlite')
  const validatedPath = join(stagingDir, 'validated.sqlite')
  let processLock = null
  try {
    if (ext === '.sqlite' || ext === '.db') {
      buildStagedSqliteDatabase(stagedPath, validatedPath, source)
    } else {
      buildStagedJsonDatabase(stagedPath, validatedPath, source)
    }

    const lockDir = effectivePersistDir ?? (sqlitePath ? dirname(sqlitePath) : persistDir)
    processLock = acquireProcessLock(lockDir, { role: 'db-restore', sqlitePath })

    let safetyBackup = null
    const hadExistingDb = Boolean(sqlitePath)
    if (!sqlitePath) {
      sqlitePath = migrateLocal({ persistDir, quiet: true, sqliteFile }).sqlitePath
    }

    // Acquire an exclusive SQLite lock so live WAL/active connections are refused safely
    // without ever unlinking active WAL/SHM files or replacing the database inode.
    const { db: targetDb, origJournalMode } = openExclusiveTargetDb(sqlitePath)
    try {
      if (hadExistingDb) {
        safetyBackup = createBackupFromOpenDb(targetDb, {
          ...(outDir ? { outDir } : {}),
          label: 'pre-restore',
        })
        console.log(`Created safety backup before restoring: ${safetyBackup.jsonOut}`)
      }
      applyValidatedDatabaseInPlace(targetDb, validatedPath, { origJournalMode })
    } finally {
      targetDb.close()
    }

    console.log(`Restored database successfully from ${source}.`)
    return { sqlitePath, safetyBackup }
  } finally {
    processLock?.release()
    rmSync(stagingDir, { recursive: true, force: true })
  }
}

if (resolve(process.argv[1] ?? '') === resolve(new URL(import.meta.url).pathname)) {
  const argv = process.argv.slice(2)
  const customPersist = parseFlagValue(argv, '--persist-to')
  const customDb = parseFlagValue(argv, '--db')
  const customOut = parseFlagValue(argv, '--out')
  const flagValues = new Set([customPersist, customDb, customOut].filter(Boolean))
  const file = argv.find((arg) => !arg.startsWith('-') && !flagValues.has(arg))
  if (!file) {
    console.error('Usage: npm run db:restore -- <path-to-backup.json|sqlite> [--persist-to <dir>] [--db <file>]')
    process.exit(1)
  }
  try {
    restoreLocal(file, {
      persistDir: customPersist ? resolve(customPersist) : defaultPersistDir,
      sqliteFile: customDb,
      ...(customOut ? { outDir: resolve(customOut) } : {}),
    })
  } catch (cause) {
    console.error('Restore failed:', cause instanceof Error ? cause.message : cause)
    process.exit(1)
  }
}
