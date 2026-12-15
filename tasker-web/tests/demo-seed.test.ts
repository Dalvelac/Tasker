import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
// @ts-expect-error plain ESM script without type declarations
import { buildSeedSql, seedDemo } from '../../scripts/db-seed.mjs'
// @ts-expect-error plain ESM script without type declarations
import { findLocalD1Sqlite } from '../../scripts/lib.mjs'

test('demo seed is idempotent, links notes, and produces a populated workspace', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tasker-seed-'))
  try {
    const first = seedDemo({ persistDir: dir, quiet: true, hideDefaultSections: true })
    const second = seedDemo({ persistDir: dir, quiet: true, hideDefaultSections: true })
    const skipped = seedDemo({ persistDir: dir, quiet: true, onlyEmpty: true })
    assert.equal(skipped.added, 0)
    assert.ok(first.added > 40)
    assert.equal(second.added, 0)

    const db = new DatabaseSync(findLocalD1Sqlite(dir))
    try {
      const count = (sql: string) => Number((db.prepare(sql).get() as { n: number }).n)
      assert.ok(count("SELECT COUNT(*) n FROM tasks WHERE kind='note'") >= 4)
      assert.ok(count("SELECT COUNT(*) n FROM tasks WHERE status='done' AND completed_at IS NOT NULL") >= 30)
      assert.ok(count("SELECT COUNT(*) n FROM tasks WHERE kind='task' AND section_id IS NULL AND date IS NULL") >= 3)
      assert.ok(count('SELECT COUNT(*) n FROM tasks WHERE linked_note_id IS NOT NULL') >= 4)
      assert.equal(count('SELECT COUNT(*) n FROM pragma_foreign_key_check'), 0)
      assert.equal(count("SELECT COUNT(*) n FROM sections WHERE slug='gym' AND hidden=1"), 1)
    } finally {
      db.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('seed SQL escapes quotes and is safe to replay on a remote database', () => {
  const sql = buildSeedSql({ baseDate: new Date('2027-01-15T12:00:00Z') })
  assert.match(sql, /^INSERT OR IGNORE INTO sections/)
  assert.ok(!/DROP|DELETE FROM/i.test(sql))
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
  db.exec(sql)
  const before = Number((db.prepare('SELECT COUNT(*) n FROM tasks').get() as { n: number }).n)
  db.exec(sql)
  assert.equal(Number((db.prepare('SELECT COUNT(*) n FROM tasks').get() as { n: number }).n), before)
  db.close()
})
