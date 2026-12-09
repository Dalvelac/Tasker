import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { defaultPersistDir, findLocalD1Sqlite, parseFlagValue, rootDir } from './lib.mjs'

function timestamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

export function backupLocal({ persistDir = defaultPersistDir, outDir = join(rootDir, 'backups'), label = '' } = {}) {
  const sqlitePath = findLocalD1Sqlite(persistDir)
  if (!sqlitePath) {
    throw new Error(`No local D1 database found under ${persistDir}. Run \`npm run setup\` first.`)
  }
  mkdirSync(outDir, { recursive: true })
  const suffix = label ? `-${label}` : ''
  const baseName = `tasker-backup-${timestamp()}${suffix}`
  const sqliteOut = join(outDir, `${baseName}.sqlite`)
  const jsonOut = join(outDir, `${baseName}.json`)

  const checkpointDb = new DatabaseSync(sqlitePath)
  try {
    checkpointDb.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  } finally {
    checkpointDb.close()
  }

  copyFileSync(sqlitePath, sqliteOut)

  const db = new DatabaseSync(sqlitePath, { readOnly: true })
  try {
    const safeAll = (table) => {
      try {
        return db.prepare(`SELECT * FROM ${table}`).all()
      } catch {
        return []
      }
    }
    const payload = {
      format: 'tasker-backup-v1',
      exportedAt: new Date().toISOString(),
      tables: {
        sections: safeAll('sections'),
        tasks: safeAll('tasks'),
        tags: safeAll('tags'),
        task_tags: safeAll('task_tags'),
        schema_migrations: safeAll('schema_migrations'),
      },
    }
    writeFileSync(jsonOut, JSON.stringify(payload, null, 2) + '\n', 'utf8')
    return {
      sqliteOut,
      jsonOut,
      counts: {
        sections: payload.tables.sections.length,
        tasks: payload.tables.tasks.length,
        tags: payload.tables.tags.length,
      },
    }
  } finally {
    db.close()
  }
}

if (resolve(process.argv[1] ?? '') === resolve(new URL(import.meta.url).pathname)) {
  const argv = process.argv.slice(2)
  const customPersist = parseFlagValue(argv, '--persist-to')
  const customOut = parseFlagValue(argv, '--out')
  try {
    const result = backupLocal({
      persistDir: customPersist ? resolve(customPersist) : defaultPersistDir,
      outDir: customOut ? resolve(customOut) : join(rootDir, 'backups'),
    })
    console.log('Backup created successfully:')
    console.log(`  SQLite snapshot: ${result.sqliteOut}`)
    console.log(`  Portable JSON:   ${result.jsonOut}`)
    console.log(`  Records:         ${result.counts.sections} sections, ${result.counts.tasks} tasks/notes, ${result.counts.tags} tags`)
  } catch (cause) {
    console.error('Backup failed:', cause instanceof Error ? cause.message : cause)
    process.exit(1)
  }
}
