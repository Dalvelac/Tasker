import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { defaultPersistDir, findLocalD1Sqlite, parseFlagValue, rootDir } from './lib.mjs'
import { listMigrationFiles, schemaFile, verifyCanonicalSchema } from './db-migrate.mjs'

const requiredBackupTables = ['sections', 'tasks', 'tags', 'task_tags']
const requiredBaselineColumns = {
  sections: ['id', 'name', 'slug'],
  tasks: ['id', 'title', 'notes', 'status', 'priority'],
  tags: ['id', 'name'],
  task_tags: ['task_id', 'tag_id'],
}

function timestamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function uniqueOutputPair(outDir, baseName) {
  let candidate = baseName
  let attempt = 1
  while (existsSync(join(outDir, `${candidate}.sqlite`)) || existsSync(join(outDir, `${candidate}.json`))) {
    attempt += 1
    candidate = `${baseName}-${attempt}`
  }
  return {
    sqliteOut: join(outDir, `${candidate}.sqlite`),
    jsonOut: join(outDir, `${candidate}.json`),
  }
}

export function verifySqliteSnapshot(db, { strictSchema = false, schema = schemaFile } = {}) {
  const integrityRows = db.prepare('PRAGMA integrity_check;').all()
  const integrityOk =
    integrityRows.length === 1 && String(integrityRows[0]?.integrity_check ?? '').toLowerCase() === 'ok'
  if (!integrityOk) {
    throw new Error(`SQLite integrity check failed: ${JSON.stringify(integrityRows.slice(0, 5))}`)
  }

  const fkIssues = db.prepare('PRAGMA foreign_key_check;').all()
  if (fkIssues.length > 0) {
    throw new Error(`SQLite foreign key integrity check failed: ${JSON.stringify(fkIssues.slice(0, 5))}`)
  }

  const tables = new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table';")
      .all()
      .map((row) => String(row.name)),
  )
  const missing = requiredBackupTables.filter((table) => !tables.has(table))
  if (missing.length > 0) {
    throw new Error(`Database snapshot is missing required table(s): ${missing.join(', ')}`)
  }

  for (const [table, cols] of Object.entries(requiredBaselineColumns)) {
    const present = new Set(db.prepare(`PRAGMA table_info("${table}");`).all().map((row) => String(row.name)))
    const missingCols = cols.filter((col) => !present.has(col))
    if (missingCols.length > 0) {
      throw new Error(
        `Database snapshot schema is incomplete: table "${table}" is missing required column(s): ${missingCols.join(', ')}.`,
      )
    }
  }

  let claimsLatestSchema = false
  if (!strictSchema && tables.has('schema_migrations')) {
    const allMigrations = listMigrationFiles()
    const recorded = new Set(
      db
        .prepare('SELECT name FROM schema_migrations;')
        .all()
        .map((row) => String(row.name)),
    )
    claimsLatestSchema = allMigrations.length > 0 && allMigrations.every((name) => recorded.has(name))
  }

  if (strictSchema || claimsLatestSchema) {
    verifyCanonicalSchema(db, { schema })
  }

  return tables
}

export function createBackupFromOpenDb(
  sourceDb,
  { outDir = join(rootDir, 'backups'), label = '', strictSchema = false } = {},
) {
  mkdirSync(outDir, { recursive: true })
  const suffix = label ? `-${label}` : ''
  const baseName = `tasker-backup-${timestamp()}${suffix}`
  const { sqliteOut, jsonOut } = uniqueOutputPair(outDir, baseName)
  const tmpToken = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
  const sqliteTmp = join(outDir, `.${baseName}.${tmpToken}.sqlite.tmp`)
  const jsonTmp = join(outDir, `.${baseName}.${tmpToken}.json.tmp`)

  try {
    // Use SQLite VACUUM INTO to create a consistent, self-contained snapshot
    // that includes all committed WAL changes even while readers hold older snapshots.
    sourceDb.prepare('VACUUM INTO ?').run(sqliteTmp)

    // Verify integrity, foreign keys, schema, and generate JSON strictly from the same snapshot.
    const snapshotDb = new DatabaseSync(sqliteTmp, { readOnly: true })
    let payload
    try {
      const tables = verifySqliteSnapshot(snapshotDb, { strictSchema })
      const sections = snapshotDb.prepare('SELECT * FROM sections ORDER BY id ASC').all()
      const tasks = snapshotDb.prepare('SELECT * FROM tasks ORDER BY id ASC').all()
      const tags = snapshotDb.prepare('SELECT * FROM tags ORDER BY id ASC').all()
      const taskTags = snapshotDb.prepare('SELECT * FROM task_tags ORDER BY task_id ASC, tag_id ASC').all()
      const identities = tables.has('import_identities')
        ? snapshotDb.prepare('SELECT * FROM import_identities ORDER BY entity_type, fingerprint').all()
        : []
      const schemaMigrations = tables.has('schema_migrations')
        ? snapshotDb.prepare('SELECT * FROM schema_migrations ORDER BY name ASC').all()
        : []

      payload = {
        format: 'tasker-backup-v1',
        exportedAt: new Date().toISOString(),
        tables: {
          sections,
          tasks,
          tags,
          task_tags: taskTags,
          schema_migrations: schemaMigrations,
          import_identities: identities,
        },
      }
    } finally {
      snapshotDb.close()
    }

    writeFileSync(jsonTmp, JSON.stringify(payload, null, 2) + '\n', 'utf8')
    renameSync(sqliteTmp, sqliteOut)
    renameSync(jsonTmp, jsonOut)

    return {
      sqliteOut,
      jsonOut,
      counts: {
        sections: payload.tables.sections.length,
        tasks: payload.tables.tasks.length,
        tags: payload.tables.tags.length,
        task_tags: payload.tables.task_tags.length,
      },
    }
  } catch (cause) {
    rmSync(sqliteTmp, { force: true })
    rmSync(jsonTmp, { force: true })
    throw cause
  }
}

export function backupLocal({
  persistDir = defaultPersistDir,
  outDir = join(rootDir, 'backups'),
  label = '',
  sqliteFile = null,
} = {}) {
  const sqlitePath = findLocalD1Sqlite(persistDir, { sqliteFile })
  if (!sqlitePath) {
    throw new Error(`No local D1 database found under ${persistDir}. Run \`npm run setup\` first.`)
  }
  const sourceDb = new DatabaseSync(sqlitePath, { readOnly: true })
  try {
    sourceDb.exec('PRAGMA busy_timeout = 5000;')
    return createBackupFromOpenDb(sourceDb, { outDir, label })
  } finally {
    sourceDb.close()
  }
}

if (resolve(process.argv[1] ?? '') === resolve(new URL(import.meta.url).pathname)) {
  const argv = process.argv.slice(2)
  const customPersist = parseFlagValue(argv, '--persist-to')
  const customOut = parseFlagValue(argv, '--out')
  const customDb = parseFlagValue(argv, '--db')
  try {
    const result = backupLocal({
      persistDir: customPersist ? resolve(customPersist) : defaultPersistDir,
      outDir: customOut ? resolve(customOut) : join(rootDir, 'backups'),
      sqliteFile: customDb,
    })
    console.log('Backup created successfully:')
    console.log(`  SQLite snapshot: ${result.sqliteOut}`)
    console.log(`  Portable JSON:   ${result.jsonOut}`)
    console.log(
      `  Records:         ${result.counts.sections} sections, ${result.counts.tasks} tasks/notes, ${result.counts.tags} tags`,
    )
  } catch (cause) {
    console.error('Backup failed:', cause instanceof Error ? cause.message : cause)
    process.exit(1)
  }
}
