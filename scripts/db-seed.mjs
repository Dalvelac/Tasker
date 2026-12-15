import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { buildDemoDataset } from '../tasker-web/shared/demoDataset.mjs'
import { defaultPersistDir, parseFlagValue } from './lib.mjs'
import { migrateLocal } from './db-migrate.mjs'

const DEFAULT_SECTION_SLUGS = [
  'universidad',
  'cybersecurity',
  'gym',
  'personal',
  'trabajo',
  'proyectos',
  'erasmus',
  'salud',
  'finanzas',
]

const lit = (value) => {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? '1' : '0'
  return `'${String(value).replace(/'/g, "''")}'`
}
const pathKey = (path) => path.trim().replace(/^\/+/, '').normalize('NFC').toLowerCase()
const sectionRef = (slug) => (slug ? `(SELECT id FROM sections WHERE slug = ${lit(slug)})` : 'NULL')

/**
 * Idempotent SQL for the demo workspace. Used verbatim for local SQLite and for
 * `wrangler d1 execute --file` against a remote demo database.
 */
export function buildSeedSql({ baseDate = new Date(), hideDefaultSections = false } = {}) {
  const data = buildDemoDataset(baseDate)
  const out = []
  for (const s of data.sections) {
    out.push(
      `INSERT OR IGNORE INTO sections (name, slug, color, icon, description, is_vault, pinned, sort_order, create_key) VALUES (${[
        s.name, s.slug, s.color, s.icon, s.description, s.is_vault, s.pinned, s.sort_order, s.create_key,
      ].map(lit).join(', ')});`,
    )
  }
  const cols =
    'title, notes, source_path, source_path_key, section_id, date, due_date, start_time, end_time, duration_minutes, priority, status, type, day_period, recurrence_type, recurrence_interval, completed_at, kind, create_key'
  for (const n of data.notes) {
    out.push(
      `INSERT OR IGNORE INTO tasks (${cols}) VALUES (${lit(n.title)}, ${lit(n.notes)}, ${lit(n.source_path)}, ${lit(pathKey(n.source_path))}, ${sectionRef(n.section_slug)}, NULL, NULL, NULL, NULL, NULL, 'normal', 'pending', 'task', NULL, NULL, NULL, NULL, 'note', ${lit(n.create_key)});`,
    )
  }
  for (const t of data.tasks) {
    out.push(
      `INSERT OR IGNORE INTO tasks (${cols}) VALUES (${lit(t.title)}, ${lit(t.notes ?? null)}, NULL, NULL, ${sectionRef(t.section_slug)}, ${lit(t.date)}, ${lit(t.date)}, ${lit(t.start_time ?? null)}, ${lit(t.end_time ?? null)}, ${lit(t.duration_minutes ?? null)}, ${lit(t.priority)}, ${lit(t.status)}, ${lit(t.type)}, ${lit(t.day_period ?? null)}, ${lit(t.recurrence_type ?? null)}, ${lit(t.recurrence_interval ?? null)}, ${lit(t.completed_at ?? null)}, 'task', ${lit(t.create_key)});`,
    )
    if (t.linked_note_key) {
      out.push(
        `UPDATE tasks SET linked_note_id = (SELECT id FROM tasks WHERE create_key = ${lit(t.linked_note_key)}) WHERE create_key = ${lit(t.create_key)} AND linked_note_id IS NULL;`,
      )
    }
  }
  if (hideDefaultSections) {
    out.push(
      `UPDATE sections SET hidden = 1 WHERE slug IN (${DEFAULT_SECTION_SLUGS.map(lit).join(', ')}) AND NOT EXISTS (SELECT 1 FROM tasks WHERE tasks.section_id = sections.id);`,
    )
  }
  return out.join('\n') + '\n'
}

export function seedDemo({ persistDir = defaultPersistDir, quiet = false, hideDefaultSections = false, onlyEmpty = false } = {}) {
  const log = quiet ? () => {} : (msg) => console.log(msg)
  const { sqlitePath } = migrateLocal({ persistDir, quiet: true })
  const db = new DatabaseSync(sqlitePath)
  try {
    const before = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n
    if (onlyEmpty && before > 0) return { added: 0 }
    db.exec('BEGIN')
    try {
      db.exec(buildSeedSql({ hideDefaultSections }))
      db.exec('COMMIT')
    } catch (cause) {
      db.exec('ROLLBACK')
      throw cause
    }
    const added = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n - before
    log(`Demo workspace ready (${added} record(s) added; existing records preserved).`)
    return { added }
  } finally {
    db.close()
  }
}

if (resolve(process.argv[1] ?? '') === resolve(new URL(import.meta.url).pathname)) {
  const argv = process.argv.slice(2)
  const sqlOut = parseFlagValue(argv, '--sql-out')
  const hideDefaultSections = argv.includes('--hide-defaults')
  try {
    if (sqlOut) {
      writeFileSync(resolve(sqlOut), buildSeedSql({ hideDefaultSections }))
      console.log(`Wrote idempotent demo SQL to ${resolve(sqlOut)}`)
    } else {
      const customPersist = parseFlagValue(argv, '--persist-to')
      seedDemo({
        persistDir: customPersist ? resolve(customPersist) : defaultPersistDir,
        quiet: argv.includes('--quiet'),
        onlyEmpty: argv.includes('--only-empty'),
        hideDefaultSections,
      })
    }
  } catch (cause) {
    console.error('Seed error:', cause instanceof Error ? cause.message : cause)
    process.exit(1)
  }
}
