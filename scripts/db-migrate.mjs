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

export const migrationsDir = join(webDir, 'migrations')
export const schemaFile = join(webDir, 'schema.sql')

export function listMigrationFiles(dir = migrationsDir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort()
}

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`
}

function normalizeWhereClause(sql) {
  if (typeof sql !== 'string') return ''
  const match = /\bwhere\b([\s\S]+)$/i.exec(sql)
  if (!match) return ''
  return match[1].replace(/\s+/g, ' ').trim().toLowerCase()
}

function extractSchemaDescriptor(db) {
  const tables = new Map()
  const tableRows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name;")
    .all()

  for (const row of tableRows) {
    const tableName = String(row.name)
    const colRows = db.prepare(`PRAGMA table_info(${quoteIdent(tableName)});`).all()
    const columnNames = new Set(colRows.map((c) => String(c.name)))
    const pkColumns = colRows
      .filter((c) => Number(c.pk) > 0)
      .sort((a, b) => Number(a.pk) - Number(b.pk))
      .map((c) => String(c.name))

    const fkRaw = db.prepare(`PRAGMA foreign_key_list(${quoteIdent(tableName)});`).all()
    const fkById = new Map()
    for (const fk of fkRaw) {
      const id = Number(fk.id)
      const group = fkById.get(id) ?? []
      group.push(fk)
      fkById.set(id, group)
    }
    const foreignKeys = []
    for (const group of fkById.values()) {
      group.sort((a, b) => Number(a.seq) - Number(b.seq))
      foreignKeys.push({
        from: group.map((g) => String(g.from)),
        table: String(group[0].table),
        to: group.map((g) => String(g.to)),
        on_delete: String(group[0].on_delete || 'NO ACTION').toUpperCase(),
      })
    }

    const indexList = db.prepare(`PRAGMA index_list(${quoteIdent(tableName)});`).all()
    const indexes = indexList.map((idx) => {
      const idxName = String(idx.name)
      const cols = db
        .prepare(`PRAGMA index_info(${quoteIdent(idxName)});`)
        .all()
        .sort((a, b) => Number(a.seqno) - Number(b.seqno))
        .map((c) => String(c.name))
      const partial = Number(idx.partial) === 1
      let whereSql = ''
      if (partial) {
        const sqlRow = db
          .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?;")
          .get(idxName)
        whereSql = normalizeWhereClause(sqlRow?.sql)
      }
      return {
        name: idxName,
        unique: Number(idx.unique) === 1,
        origin: String(idx.origin),
        partial,
        cols,
        whereSql,
      }
    })

    tables.set(tableName, {
      name: tableName,
      columnNames,
      pkColumns,
      foreignKeys,
      indexes,
    })
  }

  return tables
}

const canonicalDescriptorCache = new Map()

function getCanonicalSchemaDescriptor(schema = schemaFile) {
  const sql = readFileSync(schema, 'utf8')
  const cached = canonicalDescriptorCache.get(sql)
  if (cached) return cached
  const refDb = new DatabaseSync(':memory:')
  try {
    refDb.exec(sql)
    const descriptor = extractSchemaDescriptor(refDb)
    canonicalDescriptorCache.set(sql, descriptor)
    return descriptor
  } finally {
    refDb.close()
  }
}

// A restore rebuilds Tasker tables. Check both ends *before* rebuilding or
// applying legacy migrations, which can discard unfamiliar columns. Missing
// objects are handled separately by migration and full schema validation.
export function checkRestoreCompatibility(db, schema = schemaFile) {
  const expected = getCanonicalSchemaDescriptor(schema)
  const objects = db.prepare(
    "SELECT type, name, tbl_name FROM main.sqlite_master WHERE name NOT GLOB 'sqlite_*'",
  ).all()
  const supported = new Set(listMigrationFiles())
  for (const { type, name, tbl_name: owner } of objects) {
    // Managed by Cloudflare, never copied from the source or replaced locally.
    if (owner.startsWith('_cf_') || owner === 'd1_migrations') continue
    const table = expected.get(owner)
    if (type === 'index' && table?.indexes.some((index) => index.name === name)) continue
    if (type !== 'table' || !table) {
      throw new Error(`Unsupported SQLite schema object: ${type} "${name}". Restore would discard it.`)
    }
    const columns = db.prepare(`PRAGMA main.table_xinfo(${quoteIdent(name)})`).all()
    for (const column of columns) {
      if (!table.columnNames.has(column.name)) {
        throw new Error(`Unsupported SQLite column "${name}.${column.name}". Restore would discard its data.`)
      }
    }
    if (name === 'schema_migrations') {
      for (const row of db.prepare('SELECT name FROM main.schema_migrations').all()) {
        if (!supported.has(row.name)) {
          throw new Error(`Unsupported migration "${row.name}". Use a compatible Tasker version to restore.`)
        }
      }
    }
  }
  return [...expected.keys()]
}

export function verifyCanonicalSchema(db, { schema = schemaFile } = {}) {
  const expected = getCanonicalSchemaDescriptor(schema)
  const actual = extractSchemaDescriptor(db)
  const issues = []

  const leftoverTemp = ['tasks_next', 'task_tags_next', 'task_sequence_backup'].filter((t) =>
    actual.has(t),
  )
  if (leftoverTemp.length > 0) {
    issues.push(`Incomplete migration temporary table(s) present: ${leftoverTemp.join(', ')}.`)
  }

  for (const [tableName, ref] of expected.entries()) {
    const act = actual.get(tableName)
    if (!act) {
      issues.push(`Missing required table "${tableName}".`)
      continue
    }

    const missingCols = [...ref.columnNames].filter((col) => !act.columnNames.has(col))
    if (missingCols.length > 0) {
      issues.push(`Table "${tableName}" is missing required column(s): ${missingCols.join(', ')}.`)
    }

    if (JSON.stringify(ref.pkColumns) !== JSON.stringify(act.pkColumns)) {
      issues.push(
        `Table "${tableName}" primary key mismatch: expected (${ref.pkColumns.join(', ')}), found (${act.pkColumns.join(', ') || 'none'}).`,
      )
    }

    const actFkKeys = new Set(
      act.foreignKeys.map(
        (fk) => `${fk.from.join(',')}->${fk.table.toLowerCase()}(${fk.to.join(',')})[${fk.on_delete}]`,
      ),
    )
    for (const fk of ref.foreignKeys) {
      const key = `${fk.from.join(',')}->${fk.table.toLowerCase()}(${fk.to.join(',')})[${fk.on_delete}]`
      if (!actFkKeys.has(key)) {
        issues.push(
          `Table "${tableName}" is missing required foreign key: (${fk.from.join(', ')}) -> ${fk.table}(${fk.to.join(', ')}) ON DELETE ${fk.on_delete}.`,
        )
      }
    }

    const actUniqueKeys = new Set(
      act.indexes
        .filter((idx) => idx.unique)
        .map((idx) => JSON.stringify({ cols: idx.cols, partial: idx.partial, whereSql: idx.whereSql })),
    )
    for (const refIdx of ref.indexes.filter((idx) => idx.unique)) {
      const uKey = JSON.stringify({
        cols: refIdx.cols,
        partial: refIdx.partial,
        whereSql: refIdx.whereSql,
      })
      if (!actUniqueKeys.has(uKey)) {
        issues.push(
          `Table "${tableName}" is missing required UNIQUE constraint on (${refIdx.cols.join(', ')})${refIdx.partial ? ` WHERE ${refIdx.whereSql}` : ''}.`,
        )
      }
    }

    const actNamedByName = new Map(
      act.indexes.filter((idx) => idx.origin === 'c').map((idx) => [idx.name, idx]),
    )
    for (const refIdx of ref.indexes.filter((idx) => idx.origin === 'c')) {
      const found = actNamedByName.get(refIdx.name)
      if (!found) {
        issues.push(
          `Table "${tableName}" is missing required index "${refIdx.name}" on (${refIdx.cols.join(', ')}).`,
        )
        continue
      }
      if (
        found.unique !== refIdx.unique ||
        found.partial !== refIdx.partial ||
        JSON.stringify(found.cols) !== JSON.stringify(refIdx.cols) ||
        found.whereSql !== refIdx.whereSql
      ) {
        issues.push(
          `Table "${tableName}" index "${refIdx.name}" does not match expected definition on (${refIdx.cols.join(', ')}).`,
        )
      }
    }
  }

  if (issues.length > 0) {
    throw new Error(
      `Database schema validation failed (incomplete or incompatible schema):\n  - ${issues.join('\n  - ')}`,
    )
  }
}

function countPresent(set, required) {
  let present = 0
  for (const item of required) {
    if (set.has(item)) present += 1
  }
  return present
}

/**
 * Classify an unrecorded migration purely from inspected SQLite schema metadata.
 * Returns:
 * - 'applied': every expected schema artifact of this migration is verified present.
 * - 'pending': none of the migration's new schema artifacts are present yet.
 * - 'partial': only a subset (or leftover temp tables) exist — indicates an interrupted/half-applied state.
 */
export function classifyMigrationState(snapshot, migrationName) {
  const { tables, indexes, columns } = snapshot
  const taskCols = columns.tasks ?? new Set()
  const sectionCols = columns.sections ?? new Set()

  switch (migrationName) {
    case '0001_core_planner.sql': {
      const addedTaskCols = [
        'section_id',
        'date',
        'start_time',
        'end_time',
        'duration_minutes',
        'type',
        'is_all_day',
        'recurrence_rule',
        'recurrence_type',
        'recurrence_interval',
        'recurrence_days',
        'recurrence_until',
        'parent_task_id',
        'completed_at',
      ]
      const requiredTables = ['sections', 'tasks', 'tags', 'task_tags']
      const presentCols = countPresent(taskCols, addedTaskCols)
      const allTables = countPresent(tables, requiredTables) === requiredTables.length
      if (allTables && presentCols === addedTaskCols.length) return 'applied'
      if (presentCols === 0) return 'pending'
      return 'partial'
    }
    case '0002_plan_my_day.sql': {
      const hasCol = taskCols.has('day_period')
      const hasIdx = indexes.has('idx_tasks_day_period')
      if (hasCol && hasIdx) return 'applied'
      if (!hasCol && !hasIdx) return 'pending'
      return 'partial'
    }
    case '0003_obsidian_source_path.sql': {
      const hasCol = taskCols.has('source_path')
      const hasIdx = indexes.has('idx_tasks_source_path')
      if (hasCol && hasIdx) return 'applied'
      if (!hasCol && !hasIdx) return 'pending'
      return 'partial'
    }
    case '0004_obsidian_path_key.sql': {
      const hasCol = taskCols.has('source_path_key')
      const hasIdx = indexes.has('idx_tasks_section_source_path_key')
      if (hasCol && hasIdx) return 'applied'
      if (!hasCol && !hasIdx) return 'pending'
      return 'partial'
    }
    case '0005_repair_obsidian_path_keys.sql': {
      const has0006 =
        taskCols.has('kind') &&
        taskCols.has('revision') &&
        tables.has('task_changes') &&
        tables.has('migration_0006_unresolved')
      if (has0006) return 'applied'
      if (taskCols.has('source_path_key') && indexes.has('idx_tasks_section_source_path_key')) {
        return 'applied'
      }
      return 'pending'
    }
    case '0006_planner_integrity.sql': {
      const hasTempLeftover =
        tables.has('tasks_next') || tables.has('task_tags_next') || tables.has('task_sequence_backup')
      if (hasTempLeftover) return 'partial'

      const requiredTaskCols = [
        'kind',
        'linked_note_id',
        'spawned_by',
        'anchor_day',
        'revision',
        'change_token',
        'create_key',
        'deleted',
      ]
      const requiredSectionCols = ['is_vault', 'create_key']
      const requiredTables = ['task_changes', 'migration_0006_unresolved']
      const requiredIndexes = ['idx_sections_create_key', 'idx_tasks_spawned_by', 'idx_tasks_kind']

      const present =
        countPresent(taskCols, requiredTaskCols) +
        countPresent(sectionCols, requiredSectionCols) +
        countPresent(tables, requiredTables) +
        countPresent(indexes, requiredIndexes)
      const total =
        requiredTaskCols.length +
        requiredSectionCols.length +
        requiredTables.length +
        requiredIndexes.length

      if (present === total) return 'applied'
      if (present === 0) return 'pending'
      return 'partial'
    }
    case '0007_workspace_customization.sql': {
      const requiredSectionCols = ['sort_order', 'pinned', 'hidden', 'archived']
      const requiredTaskCols = ['sort_order']
      const requiredIndexes = ['idx_sections_order', 'idx_tasks_sort_order']

      const present =
        countPresent(sectionCols, requiredSectionCols) +
        countPresent(taskCols, requiredTaskCols) +
        countPresent(indexes, requiredIndexes)
      const total = requiredSectionCols.length + requiredTaskCols.length + requiredIndexes.length

      if (present === total) return 'applied'
      if (present === 0) return 'pending'
      return 'partial'
    }
    case '0008_import_identities.sql': {
      const hasTable = tables.has('import_identities')
      const hasIdx = indexes.has('idx_import_identities_target')
      if (hasTable && hasIdx) return 'applied'
      if (!hasTable && !hasIdx) return 'pending'
      return 'partial'
    }
    default:
      return 'pending'
  }
}

export function planMigrations(snapshot, migrations) {
  const isFresh = !snapshot.tables.has('tasks') && !snapshot.tables.has('sections')
  if (isFresh) {
    return { fresh: true, backfill: [], pending: [], partial: [] }
  }

  const backfill = []
  const pending = []
  const partial = []

  for (const name of migrations) {
    if (snapshot.recorded.has(name)) continue
    const state = classifyMigrationState(snapshot, name)
    if (state === 'applied') backfill.push(name)
    else if (state === 'partial') partial.push(name)
    else pending.push(name)
  }

  return { fresh: false, backfill, pending, partial }
}

export function inspectSchema(queryRows) {
  const tableRows = queryRows("SELECT name FROM sqlite_master WHERE type = 'table';")
  const indexRows = queryRows("SELECT name FROM sqlite_master WHERE type = 'index';")
  const tables = new Set(tableRows.map((row) => String(row.name)))
  const indexes = new Set(indexRows.map((row) => String(row.name)))
  const columns = {}
  for (const table of ['sections', 'tasks', 'tags', 'task_tags']) {
    if (tables.has(table)) {
      columns[table] = new Set(queryRows(`PRAGMA table_info(${table});`).map((row) => String(row.name)))
    } else {
      columns[table] = new Set()
    }
  }
  const recorded = tables.has('schema_migrations')
    ? new Set(queryRows('SELECT name FROM schema_migrations;').map((row) => String(row.name)))
    : new Set()

  return { tables, indexes, columns, recorded }
}

export function createSqliteExecutor(db) {
  return {
    queryRows(sql) {
      return db.prepare(sql).all()
    },
    execSql(sql) {
      db.exec(sql)
    },
    applySchemaFile(filePath) {
      db.exec('BEGIN;')
      try {
        db.exec(readFileSync(filePath, 'utf8'))
        db.exec('COMMIT;')
      } catch (cause) {
        db.exec('ROLLBACK;')
        throw cause
      }
    },
    applyMigrationFile(name, filePath) {
      const sql = readFileSync(filePath, 'utf8')
      const needsFkOff = name.startsWith('0006_')
      if (needsFkOff) db.exec('PRAGMA foreign_keys = OFF;')
      db.exec('BEGIN;')
      try {
        db.exec(sql)
        db.prepare('INSERT OR IGNORE INTO schema_migrations (name) VALUES (?)').run(name)
        db.exec('COMMIT;')
      } catch (cause) {
        db.exec('ROLLBACK;')
        throw cause
      } finally {
        if (needsFkOff) db.exec('PRAGMA foreign_keys = ON;')
      }
    },
    checkForeignKeys() {
      return db.prepare('PRAGMA foreign_key_check;').all()
    },
    verifySchema(schema = schemaFile) {
      verifyCanonicalSchema(db, { schema })
    },
  }
}

function createRemoteD1Executor() {
  const queryRows = (sql) => {
    const output = runWrangler([
      'd1',
      'execute',
      'tasker-db',
      '--remote',
      '--json',
      '--command',
      sql,
    ])
    const parsed = JSON.parse(output)
    return parsed?.[0]?.results ?? []
  }

  return {
    queryRows,
    execSql(sql) {
      runWrangler(['d1', 'execute', 'tasker-db', '--remote', '--command', sql])
    },
    applySchemaFile() {
      runWrangler(['d1', 'execute', 'tasker-db', '--remote', '--file', 'schema.sql'], {
        stdio: 'inherit',
      })
    },
    applyMigrationFile(name) {
      runWrangler(['d1', 'execute', 'tasker-db', '--remote', '--file', join('migrations', name)], {
        stdio: 'inherit',
      })
      runWrangler([
        'd1',
        'execute',
        'tasker-db',
        '--remote',
        '--command',
        `CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP); INSERT OR IGNORE INTO schema_migrations (name) VALUES (${sqlString(name)});`,
      ])
    },
    checkForeignKeys() {
      return queryRows('PRAGMA foreign_key_check;')
    },
  }
}

export function runMigrationPlan(
  executor,
  { quiet = false, dir = migrationsDir, schema = schemaFile } = {},
) {
  const log = quiet ? () => {} : (msg) => console.log(msg)
  const migrations = listMigrationFiles(dir)
  const snapshot = inspectSchema(executor.queryRows)
  const plan = planMigrations(snapshot, migrations)

  if (plan.fresh) {
    log('Fresh database detected — applying schema.sql...')
    executor.applySchemaFile(schema)
    executor.execSql(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);',
    )
    for (const name of migrations) {
      executor.execSql(`INSERT OR IGNORE INTO schema_migrations (name) VALUES (${sqlString(name)});`)
    }
    const fkIssues = executor.checkForeignKeys()
    if (fkIssues.length > 0) {
      throw new Error(`Foreign key integrity check failed after initialization: ${JSON.stringify(fkIssues.slice(0, 5))}`)
    }
    executor.verifySchema?.(schema)
    log(`Initialized database with schema.sql (${migrations.length} migrations recorded).`)
    return { fresh: true, applied: [], backfilled: [], recorded: [...migrations] }
  }

  if (plan.partial.length > 0) {
    throw new Error(
      `Refusing to run migrations: partially applied migration state detected for ${plan.partial.join(', ')}. Inspect the database schema or restore from backup before retrying.`,
    )
  }

  executor.execSql(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);',
  )

  for (const name of plan.backfill) {
    executor.execSql(`INSERT OR IGNORE INTO schema_migrations (name) VALUES (${sqlString(name)});`)
  }
  if (plan.backfill.length > 0) {
    log(`Recorded ${plan.backfill.length} verified existing migration(s): ${plan.backfill.join(', ')}`)
  }

  if (plan.pending.length === 0) {
    executor.verifySchema?.(schema)
    log('Database is up to date (no pending migrations).')
    return {
      fresh: false,
      applied: [],
      backfilled: plan.backfill,
      recorded: [...new Set([...snapshot.recorded, ...plan.backfill])].sort(),
    }
  }

  const applied = []
  for (const name of plan.pending) {
    log(`Applying migration ${name}...`)
    try {
      executor.applyMigrationFile(name, join(dir, name))
    } catch (cause) {
      throw new Error(`Migration ${name} failed: ${cause instanceof Error ? cause.message : String(cause)}`, {
        cause,
      })
    }
    applied.push(name)
  }

  const fkIssues = executor.checkForeignKeys()
  if (fkIssues.length > 0) {
    throw new Error(`Foreign key integrity check failed after migration: ${JSON.stringify(fkIssues.slice(0, 5))}`)
  }
  executor.verifySchema?.(schema)

  log(`Applied ${applied.length} migration(s): ${applied.join(', ')}`)
  return {
    fresh: false,
    applied,
    backfilled: plan.backfill,
    recorded: [...new Set([...snapshot.recorded, ...plan.backfill, ...applied])].sort(),
  }
}

export function migrateDatabase(db, { quiet = false, dir = migrationsDir, schema = schemaFile } = {}) {
  db.exec('PRAGMA foreign_keys = ON;')
  return runMigrationPlan(createSqliteExecutor(db), { quiet, dir, schema })
}

export function migrateLocal({ persistDir = defaultPersistDir, quiet = false, sqliteFile = null } = {}) {
  const log = quiet ? () => {} : (msg) => console.log(msg)

  let sqlitePath = findLocalD1Sqlite(persistDir, { sqliteFile })
  if (!sqlitePath) {
    log('Initializing local D1 database store...')
    runWrangler(
      ['d1', 'execute', 'tasker-db', '--local', '--persist-to', persistDir, '--command', 'SELECT 1;'],
      { persistDir },
    )
    sqlitePath = findLocalD1Sqlite(persistDir, { sqliteFile })
    if (!sqlitePath) {
      throw new Error(`Could not locate local D1 SQLite file under ${persistDir}.`)
    }
  }

  const db = new DatabaseSync(sqlitePath)
  try {
    const result = migrateDatabase(db, { quiet })
    return { ...result, sqlitePath }
  } finally {
    db.close()
  }
}

export function migrateRemote({ quiet = false } = {}) {
  if (!quiet) console.log('Checking remote Cloudflare D1 database (tasker-db)...')
  return runMigrationPlan(createRemoteD1Executor(), { quiet })
}

if (resolve(process.argv[1] ?? '') === resolve(new URL(import.meta.url).pathname)) {
  const argv = process.argv.slice(2)
  const isRemote = argv.includes('--remote')
  const quiet = argv.includes('--quiet')
  const customPersist = parseFlagValue(argv, '--persist-to')
  const customDb = parseFlagValue(argv, '--db')
  const persistDir = customPersist ? resolve(customPersist) : defaultPersistDir
  try {
    if (isRemote) migrateRemote({ quiet })
    else migrateLocal({ persistDir, quiet, sqliteFile: customDb })
  } catch (cause) {
    console.error('Migration error:', cause instanceof Error ? cause.message : cause)
    process.exit(1)
  }
}
