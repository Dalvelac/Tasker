import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { defaultPersistDir, findLocalD1Sqlite, parseFlagValue } from './lib.mjs'
import { backupLocal } from './db-backup.mjs'
import { migrateLocal } from './db-migrate.mjs'

function restoreFromJson(sqlitePath, jsonPath) {
  const raw = JSON.parse(readFileSync(jsonPath, 'utf8'))
  if (
    !raw ||
    raw.format !== 'tasker-backup-v1' ||
    !raw.tables ||
    !Array.isArray(raw.tables.sections) ||
    !Array.isArray(raw.tables.tasks)
  ) {
    throw new Error('Invalid backup JSON file: expected format "tasker-backup-v1" with tables.sections and tables.tasks.')
  }
  const db = new DatabaseSync(sqlitePath)
  try {
    db.exec('PRAGMA foreign_keys = OFF;')
    db.exec('BEGIN;')
    try {
      for (const table of ['task_tags', 'task_changes', 'tasks', 'tags', 'sections']) {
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
  } finally {
    db.close()
  }
}

export function restoreLocal(backupFile, { persistDir = defaultPersistDir } = {}) {
  const source = resolve(backupFile)
  if (!existsSync(source)) {
    throw new Error(`Backup file not found: ${source}`)
  }

  let sqlitePath = findLocalD1Sqlite(persistDir)
  if (!sqlitePath) {
    sqlitePath = migrateLocal({ persistDir, quiet: true }).sqlitePath
  } else {
    const safety = backupLocal({ persistDir, label: 'pre-restore' })
    console.log(`Created safety backup before restoring: ${safety.jsonOut}`)
  }

  const ext = extname(source).toLowerCase()
  if (ext === '.sqlite' || ext === '.db') {
    for (const sidecar of [`${sqlitePath}-wal`, `${sqlitePath}-shm`]) {
      rmSync(sidecar, { force: true })
    }
    copyFileSync(source, sqlitePath)
    migrateLocal({ persistDir, quiet: false })
  } else if (ext === '.json') {
    migrateLocal({ persistDir, quiet: true })
    restoreFromJson(sqlitePath, source)
  } else {
    throw new Error(`Unsupported backup extension "${ext}". Provide a .json or .sqlite backup file.`)
  }
  console.log(`Restored database successfully from ${source}.`)
}

if (resolve(process.argv[1] ?? '') === resolve(new URL(import.meta.url).pathname)) {
  const argv = process.argv.slice(2)
  const customPersist = parseFlagValue(argv, '--persist-to')
  const file = argv.find((arg) => !arg.startsWith('-') && arg !== customPersist)
  if (!file) {
    console.error('Usage: npm run db:restore -- <path-to-backup.json|sqlite> [--persist-to <dir>]')
    process.exit(1)
  }
  try {
    restoreLocal(file, { persistDir: customPersist ? resolve(customPersist) : defaultPersistDir })
  } catch (cause) {
    console.error('Restore failed:', cause instanceof Error ? cause.message : cause)
    process.exit(1)
  }
}
