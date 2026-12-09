import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { defaultPersistDir, parseFlagValue } from './lib.mjs'
import { migrateLocal } from './db-migrate.mjs'

function isoDate(offsetDays = 0) {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function seedDemo({ persistDir = defaultPersistDir, quiet = false } = {}) {
  const log = quiet ? () => {} : (msg) => console.log(msg)
  const { sqlitePath } = migrateLocal({ persistDir, quiet: true })
  const db = new DatabaseSync(sqlitePath)
  try {
    const today = isoDate(0)
    const tomorrow = isoDate(1)
    const yesterday = isoDate(-1)
    const inThreeDays = isoDate(3)

    const findSection = db.prepare('SELECT id FROM sections WHERE slug = ?')
    const uni = findSection.get('universidad')?.id ?? null
    const cyber = findSection.get('cybersecurity')?.id ?? null
    const work = findSection.get('trabajo')?.id ?? null
    const personal = findSection.get('personal')?.id ?? null

    // Create a dedicated demo Markdown vault section if missing
    db.prepare(
      `INSERT OR IGNORE INTO sections (name, slug, color, icon, description, is_vault, create_key)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    ).run('Demo Knowledge Vault', 'demo-knowledge-vault', '#38BDF8', 'book', 'Sample Markdown notes with wikilinks', 'demo:vault:main')
    const vaultId = db.prepare('SELECT id FROM sections WHERE slug = ?').get('demo-knowledge-vault')?.id ?? null

    const insertTask = db.prepare(
      `INSERT OR IGNORE INTO tasks (
        title, notes, source_path, source_path_key, section_id, date, due_date, start_time, end_time,
        duration_minutes, priority, status, type, day_period, recurrence_type, recurrence_interval,
        kind, create_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )

    const demoNotes = [
      {
        title: 'Tasker Keyboard Guide',
        notes:
          '# Welcome to Tasker\n\nTasker is designed to be driven from the keyboard.\n\n- Press `Ctrl+K` to open the **Command Palette**\n- Press `c` to quick-add a task with natural language (e.g. `Review PR tomorrow 14:00 30m #trabajo !high`)\n- Press `j` / `k` to focus tasks and `Space` to complete\n- Press `?` to inspect all shortcuts\n\nSee also [[Weekly Planning Checklist]].\n',
        source_path: 'Welcome/Tasker Keyboard Guide.md',
        key: 'demo:note:guide',
      },
      {
        title: 'Weekly Planning Checklist',
        notes:
          '# Weekly Planning Checklist\n\n- [ ] Clear Inbox to zero\n- [ ] Review Overdue items\n- [ ] Schedule deep work blocks\n\nLinked from [[Tasker Keyboard Guide]].\n',
        source_path: 'Planning/Weekly Planning Checklist.md',
        key: 'demo:note:checklist',
      },
    ]

    for (const note of demoNotes) {
      insertTask.run(
        note.title,
        note.notes,
        note.source_path,
        note.source_path.trim().toLowerCase(),
        vaultId,
        null,
        null,
        null,
        null,
        null,
        'normal',
        'pending',
        'task',
        null,
        null,
        null,
        'note',
        note.key,
      )
    }

    const guideNoteId = db.prepare('SELECT id FROM tasks WHERE create_key = ?').get('demo:note:guide')?.id ?? null

    const demoTasks = [
      ['Deep work: Systems architecture review', 'Review API contracts and migration checklist.', work, today, '09:00', '10:30', 90, 'high', 'pending', 'time_block', 'morning', null, null, 'demo:task:1'],
      ['Study networking lecture slides', 'Focus on TCP congestion control and routing.', uni, today, '14:00', '15:00', 60, 'high', 'pending', 'task', 'afternoon', null, null, 'demo:task:2'],
      ['Try keyboard shortcuts & Command Palette', 'Press Ctrl+K or ? to explore actions.', personal, today, null, null, 15, 'normal', 'pending', 'task', 'morning', null, null, 'demo:task:3'],
      ['Complete CTF privilege escalation lab', 'Document findings in the vault.', cyber, tomorrow, '18:00', '19:30', 90, 'urgent', 'pending', 'time_block', 'afternoon', null, null, 'demo:task:4'],
      ['Weekly review & inbox triage', 'Recurring review session.', personal, inThreeDays, null, null, 30, 'normal', 'pending', 'task', null, 'weekly', 1, 'demo:task:5'],
      ['Submit lab report draft', 'Past due demo task for Overdue queue.', uni, yesterday, null, null, 45, 'urgent', 'pending', 'task', null, null, null, 'demo:task:6'],
      ['Capture quick idea in Inbox', 'Unassigned inbox item ready for triage.', null, null, null, null, 20, 'low', 'pending', 'task', null, null, null, 'demo:task:7'],
      ['Explore split-pane workspaces', 'Try Alt+V to split today alongside your vault.', work, null, null, null, 15, 'normal', 'pending', 'task', null, null, null, 'demo:task:8'],
    ]

    let inserted = 0
    for (const t of demoTasks) {
      const res = insertTask.run(
        t[0], t[1], null, null, t[2], t[3], t[3], t[4], t[5], t[6], t[7], t[8], t[9], t[10], t[11], t[12], 'task', t[13],
      )
      inserted += Number(res.changes)
    }

    if (guideNoteId) {
      db.prepare('UPDATE tasks SET linked_note_id = ? WHERE create_key = ? AND linked_note_id IS NULL').run(
        guideNoteId,
        'demo:task:3',
      )
    }

    log(`Demo data ready (${inserted} new task(s) inserted; existing records preserved).`)
  } finally {
    db.close()
  }
}

if (resolve(process.argv[1] ?? '') === resolve(new URL(import.meta.url).pathname)) {
  const argv = process.argv.slice(2)
  const customPersist = parseFlagValue(argv, '--persist-to')
  const persistDir = customPersist ? resolve(customPersist) : defaultPersistDir
  try {
    seedDemo({ persistDir, quiet: argv.includes('--quiet') })
  } catch (cause) {
    console.error('Seed error:', cause instanceof Error ? cause.message : cause)
    process.exit(1)
  }
}
