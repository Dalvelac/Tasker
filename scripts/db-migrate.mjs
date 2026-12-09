import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  defaultPersistDir,
  findLocalD1Sqlite,
  parseFlagValue,
  runWrangler,
  webDir,
} from './lib.mjs'

const migrationsDir = join(webDir, 'migrations')
const schemaFile = join(webDir, 'schema.sql')

function listMigrationFiles() {
  if (!existsSync(migrationsDir)) return []
  return readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort()
}

function tableColumns(db, table) {
  try {
    return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row.name)))
  } catch {
    return new Set()
  }
}

function tableExists(db, table) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
    .get(table)
  return Boolean(row)
}

function indexExists(db, index) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name=?")
    .get(index)
  return Boolean(row)
}

function detectLegacyApplied(db, migrationName) {
  const taskCols = tableColumns(db, 'tasks')
  const sectionCols = tableColumns(db, 'sections')
  switch (migrationName) {
    case '0001_core_planner.sql':
      return taskCols.has('section_id') && taskCols.has('recurrence_type')
    case '0002_plan_my_day.sql':
      return taskCols.has('day_period')
    case '0003_obsidian_source_path.sql':
      return taskCols.has('source_path')
    case '0004_obsidian_path_key.sql':
      return taskCols.has('source_path_key')
    case '0005_repair_obsidian_path_keys.sql':
      return indexExists(db, 'idx_tasks_section_source_path_key')
    case '0006_planner_integrity.sql':
      return taskCols.has('kind') && taskCols.has('revision') && tableExists(db, 'task_changes')
    case '0007_workspace_customization.sql':
      return sectionCols.has('sort_order') && sectionCols.has('pinned') && sectionCols.has('hidden') && sectionCols.has('archived')
    default:
      return false
  }
}

export function migrateLocal({ persistDir = defaultPersistDir, quiet = false } = {}) {
  const log = quiet ? () => {} : (msg) => console.log(msg)
  const migrations = listMigrationFiles()

  // Ensure Wrangler has provisioned the local D1 database file for tasker-db
  let sqlitePath = findLocalD1Sqlite(persistDir)
  if (!sqlitePath) {
    log('Initializing local D1 database store...')
    runWrangler(
      ['d1', 'execute', 'tasker-db', '--local', '--persist-to', persistDir, '--command', 'SELECT 1;'],
      { persistDir },
    )
    sqlitePath = findLocalD1Sqlite(persistDir)
    if (!sqlitePath) {
      throw new Error(`Could not locate local D1 SQLite file under ${persistDir}.`)
    }
  }

  const db = new DatabaseSync(sqlitePath)
  try {
    db.exec('PRAGMA foreign_keys = ON;')
    const isFresh = !tableExists(db, 'tasks') && !tableExists(db, 'sections')

    if (isFresh) {
      log('Fresh database detected — applying schema.sql...')
      db.exec(readFileSync(schemaFile, 'utf8'))
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          name TEXT PRIMARY KEY,
          applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `)
      const insert = db.prepare('INSERT OR IGNORE INTO schema_migrations (name) VALUES (?)')
      for (const name of migrations) {
        insert.run(name)
      }
      log(`Initialized database with schema.sql (${migrations.length} migrations recorded).`)
      return { fresh: true, applied: [], recorded: migrations, sqlitePath }
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `)

    const recordedSet = new Set(
      db.prepare('SELECT name FROM schema_migrations').all().map((row) => String(row.name)),
    )

    // Backfill migration records for databases created before schema_migrations existed
    const insertRecord = db.prepare('INSERT OR IGNORE INTO schema_migrations (name) VALUES (?)')
    for (const name of migrations) {
      if (!recordedSet.has(name) && detectLegacyApplied(db, name)) {
        insertRecord.run(name)
        recordedSet.add(name)
      }
    }

    const pending = migrations.filter((name) => !recordedSet.has(name))
    if (pending.length === 0) {
      log('Database is up to date (no pending migrations).')
      return { fresh: false, applied: [], recorded: [...recordedSet], sqlitePath }
    }

    const applied = []
    for (const name of pending) {
      const sql = readFileSync(join(migrationsDir, name), 'utf8')
      log(`Applying migration ${name}...`)
      // Migration 0006 rebuilds tables with foreign keys, so run with FK off during rebuild then verify after.
      const needsFkOff = name.startsWith('0006_')
      if (needsFkOff) db.exec('PRAGMA foreign_keys = OFF;')
      db.exec('BEGIN;')
      try {
        db.exec(sql)
        insertRecord.run(name)
        db.exec('COMMIT;')
      } catch (cause) {
        db.exec('ROLLBACK;')
        throw new Error(`Migration ${name} failed: ${cause instanceof Error ? cause.message : String(cause)}`)
      } finally {
        if (needsFkOff) db.exec('PRAGMA foreign_keys = ON;')
      }
      applied.push(name)
    }

    const fkIssues = db.prepare('PRAGMA foreign_key_check;').all()
    if (fkIssues.length > 0) {
      throw new Error(`Foreign key integrity check failed after migration: ${JSON.stringify(fkIssues.slice(0, 5))}`)
    }

    log(`Applied ${applied.length} migration(s): ${applied.join(', ')}`)
    return { fresh: false, applied, recorded: [...recordedSet, ...applied], sqlitePath }
  } finally {
    db.close()
  }
}

function migrateRemote() {
  const migrations = listMigrationFiles()
  console.log('Checking remote Cloudflare D1 database (tasker-db)...')
  runWrangler([
    'd1',
    'execute',
    'tasker-db',
    '--remote',
    '--command',
    'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);',
  ])
  const output = runWrangler([
    'd1',
    'execute',
    'tasker-db',
    '--remote',
    '--json',
    '--command',
    'SELECT name FROM schema_migrations;',
  ])
  const parsed = JSON.parse(output)
  const appliedSet = new Set((parsed?.[0]?.results ?? []).map((row) => String(row.name)))
  const pending = migrations.filter((name) => !appliedSet.has(name))
  if (pending.length === 0) {
    console.log('Remote D1 database is already up to date.')
    return
  }
  for (const name of pending) {
    console.log(`Applying remote migration ${name}...`)
    runWrangler(['d1', 'execute', 'tasker-db', '--remote', '--file', join('migrations', name)], {
      stdio: 'inherit',
    })
    runWrangler([
      'd1',
      'execute',
      'tasker-db',
      '--remote',
      '--command',
      `INSERT OR IGNORE INTO schema_migrations (name) VALUES ('${name.replace(/'/g, "''")}');`,
    ])
  }
  console.log(`Remote migration complete (${pending.length} applied).`)
}

if (resolve(process.argv[1] ?? '') === resolve(new URL(import.meta.url).pathname)) {
  const argv = process.argv.slice(2)
  const isRemote = argv.includes('--remote')
  const quiet = argv.includes('--quiet')
  const customPersist = parseFlagValue(argv, '--persist-to')
  const persistDir = customPersist ? resolve(customPersist) : defaultPersistDir
  try {
    if (isRemote) migrateRemote()
    else migrateLocal({ persistDir, quiet })
  } catch (cause) {
    console.error('Migration error:', cause instanceof Error ? cause.message : cause)
    process.exit(1)
  }
}
