import assert from 'node:assert/strict'
import test from 'node:test'
import type { Section, SectionInput } from '../src/features/sections/types.ts'
import type { Task, TaskInput } from '../src/features/tasks/types.ts'
import {
  createNotebookActionSet,
  ImportConflictError,
  type NotebookActionApi,
} from '../src/features/notebooks/actionCore.ts'
import { uniqueNotebookName } from '../src/features/notebooks/utils.ts'

function createHarness(tasks: Task[] = [], sections: Section[] = []) {
  const createdSections: SectionInput[] = []
  const createdTasks: TaskInput[] = []
  const updatedSections: Array<[number, Partial<SectionInput>]> = []
  const updatedTasks: Array<[number, TaskInput]> = []
  const errors: Array<string | null> = []
  let refreshes = 0

  const api: NotebookActionApi = {
    createSection: async (input) => {
      createdSections.push(input)
      return { id: 50, ...input } as Section
    },
    createTask: async (input) => {
      createdTasks.push(input)
      return { id: 100 + createdTasks.length, ...input } as Task
    },
    updateSection: async (id, input) => {
      updatedSections.push([id, input])
      return { id, ...input } as Section
    },
    uniqueNotebookName,
    updateTask: async (id, input) => {
      updatedTasks.push([id, input])
      return { id, ...input } as Task
    },
  }
  const actions = createNotebookActionSet(
    {
      refresh: async () => {
        refreshes += 1
      },
      sections,
      setError: (error) => errors.push(error),
      tasks,
    },
    api,
  )

  return {
    actions,
    api,
    createdSections,
    createdTasks,
    errors,
    get refreshes() {
      return refreshes
    },
    updatedSections,
    updatedTasks,
  }
}

test('creates a notebook with a unique name and refreshes once', async () => {
  const harness = createHarness([], [{ name: 'Research' }, { name: 'Research 2' }] as Section[])
  const id = await harness.actions.createVault('Research')
  assert.equal(id, 50)
  assert.equal(harness.createdSections[0].name, 'Research 3')
  assert.equal(harness.refreshes, 1)
  assert.deepEqual(harness.errors, [null])
})

test('updates matching notes and creates missing notes during import', async () => {
  const existing = [{ id: 7, section_id: 3, title: 'Existing', source_path: 'Folder/Existing.md' }] as Task[]
  const harness = createHarness(existing)
  await harness.actions.importNotesIntoSection(3, {
    sectionName: 'Vault',
    notes: [
      { title: 'New', path: 'New.md', content: '# New' },
      { title: 'Existing changed', path: 'folder/existing.md', content: '# Updated' },
    ],
  })
  assert.equal(harness.createdTasks.length, 1)
  assert.deepEqual(harness.updatedTasks, [
    [
      7,
      {
        title: 'Existing changed',
        notes: '# Updated',
        source_path: 'folder/existing.md',
      },
    ],
  ])
  assert.equal(harness.refreshes, 1)
})

test('root notes do not overwrite nested notes with the same title', async () => {
  const harness = createHarness([
    { id: 7, section_id: 3, title: 'Meeting', source_path: 'Work/Meeting.md' },
  ] as Task[])
  await harness.actions.importNotesIntoSection(3, {
    sectionName: 'Vault',
    notes: [{ title: 'Meeting', path: 'Meeting.md', content: '# Root note' }],
  })
  assert.equal(harness.createdTasks.length, 1)
  assert.equal(harness.createdTasks[0].source_path, 'Meeting.md')
  assert.deepEqual(harness.updatedTasks, [])
})

test('imports target the oldest historical duplicate regardless of task ordering', async () => {
  const harness = createHarness([
    { id: 7, section_id: 3, title: 'École', source_path: 'École.md' },
    { id: 12, section_id: 3, title: 'école', source_path: 'école.md' },
  ] as Task[])
  await harness.actions.importNotesIntoSection(3, {
    sectionName: 'Vault',
    notes: [{ title: 'école', path: 'école.md', content: 'updated' }],
  })
  assert.equal(harness.updatedTasks[0][0], 7)
  assert.equal(harness.updatedTasks.length, 1)
  assert.equal(harness.createdTasks.length, 0)
})

test('ambiguous pathless records are preserved when an import shares their title', async () => {
  const harness = createHarness([{ id: 7, section_id: 3, title: 'Meeting', source_path: null }] as Task[])
  await harness.actions.importNotesIntoSection(3, {
    sectionName: 'Vault',
    notes: [{ title: 'Meeting', path: 'Meeting.md', content: '# Updated' }],
  })
  assert.equal(harness.createdTasks.length, 1)
  assert.equal(harness.updatedTasks.length, 0)
})

test('detects case-colliding paths before writing and supports keep-both, skip, and replace with revision protection', async () => {
  // Without an explicit conflict policy, colliding paths must not silently overwrite
  const defaultHarness = createHarness()
  const progress = { completed: [] as number[] }
  await assert.rejects(
    defaultHarness.actions.importNotesIntoSection(3, {
      sectionName: 'Vault',
      progress,
      notes: [
        { title: 'Memo', path: 'Memo.md', content: 'First file' },
        { title: 'memo', path: 'memo.md', content: 'Second file' },
      ],
    }),
    (err) => err instanceof ImportConflictError && err.collisions.length === 1,
  )
  assert.equal(defaultHarness.createdTasks.length, 0)
  assert.equal(defaultHarness.updatedTasks.length, 0)

  // keep-both preserves both bodies under distinct paths
  const keepBothHarness = createHarness([], [{ id: 3, name: 'Vault' } as Section])
  const keepBothMsg = await keepBothHarness.actions.importNotesIntoSection(3, {
    sectionName: 'Vault',
    conflictPolicy: 'keep-both',
    notes: [
      { title: 'Memo', path: 'Memo.md', content: 'First file' },
      { title: 'memo', path: 'memo.md', content: 'Second file' },
    ],
  })
  assert.equal(keepBothHarness.createdTasks.length, 2)
  assert.deepEqual(
    keepBothHarness.createdTasks.map((t) => [t.source_path, t.notes]),
    [
      ['Memo.md', 'First file'],
      ['memo 2.md', 'Second file'],
    ],
  )
  assert.match(keepBothMsg, /Saved 2 notes \(1 renamed to keep both\)/)

  // skip keeps only the first file and reports skipped conflicts accurately
  const skipHarness = createHarness([], [{ id: 3, name: 'Vault' } as Section])
  const skipMsg = await skipHarness.actions.importNotesIntoSection(3, {
    sectionName: 'Vault',
    conflictPolicy: 'skip',
    notes: [
      { title: 'Memo', path: 'Memo.md', content: 'First file' },
      { title: 'memo', path: 'memo.md', content: 'Second file' },
    ],
  })
  assert.equal(skipHarness.createdTasks.length, 1)
  assert.match(skipMsg, /Saved 1 note, skipped 1 conflicting file/)

  // replace against an existing note passes expectedRevision for optimistic concurrency
  const replaceHarness = createHarness(
    [{ id: 7, section_id: 3, revision: 4, title: 'Memo', source_path: 'Memo.md', kind: 'note' } as Task],
    [{ id: 3, name: 'Vault' } as Section],
  )
  await replaceHarness.actions.importNotesIntoSection(3, {
    sectionName: 'Vault',
    conflictPolicy: 'replace',
    notes: [{ title: 'Memo', path: 'memo.md', content: 'Replaced body' }],
  })
  assert.deepEqual(replaceHarness.updatedTasks, [
    [
      7,
      {
        title: 'Memo',
        notes: 'Replaced body',
        source_path: 'memo.md',
        expectedRevision: 4,
      },
    ],
  ])
})

test('stale client import enforces create_only, refreshes 409 server collisions, and requires explicit Replace with If-Match', async () => {
  // Simulate Tab B creating Memo.md and Unicode Café.md after Tab A loaded an empty vault.
  const serverNotes: Task[] = [
    {
      id: 41,
      section_id: 3,
      revision: 2,
      title: 'Memo',
      notes: 'Saved in tab B',
      source_path: 'Memo.md',
      kind: 'note',
    } as Task,
    {
      id: 42,
      section_id: 3,
      revision: 5,
      title: 'Café',
      notes: 'Unicode note in tab B',
      source_path: 'Café.md',
      kind: 'note',
    } as Task,
  ]

  const harness = createHarness([], [{ id: 3, name: 'Concurrent Vault' } as Section])
  const createPayloads: TaskInput[] = []
  harness.api.listSectionNotes = async () => serverNotes.map((n) => ({ ...n }))
  harness.api.createTask = async (input) => {
    createPayloads.push(input)
    assert.equal(input.create_only, true, 'All new-file imports must enforce create_only: true')
    assert.equal(input.kind, 'note')
    const norm = (input.source_path ?? '').normalize('NFC').toLowerCase()
    const clash = serverNotes.find((n) => (n.source_path ?? '').normalize('NFC').toLowerCase() === norm)
    if (clash) {
      const err = new Error(`POST /api/tasks (409): Another record already uses this path (${clash.source_path})`) as Error & {
        status?: number
        body?: Record<string, unknown>
      }
      err.status = 409
      err.body = {
        code: 'PATH_CONFLICT',
        conflict: { id: clash.id, source_path: clash.source_path, revision: clash.revision, kind: 'note' },
      }
      throw err
    }
    const created = {
      id: 100 + createPayloads.length,
      revision: 0,
      section_id: input.section_id ?? 3,
      title: input.title ?? 'Untitled',
      notes: input.notes ?? null,
      source_path: input.source_path ?? null,
      kind: 'note',
    } as Task
    serverNotes.push(created)
    return created
  }

  // Batch has 1 brand-new file + 2 stale collisions (case & Unicode NFD vs NFC).
  const progress = { completed: [] as number[] }
  await assert.rejects(
    harness.actions.importNotesIntoSection(3, {
      sectionName: 'Concurrent Vault',
      progress,
      notes: [
        { title: 'Fresh', path: 'Fresh.md', content: 'Brand new note' },
        { title: 'memo', path: 'memo.md', content: 'Tab A memo' },
        { title: 'Cafe', path: 'Cafe\u0301.md', content: 'Tab A unicode' },
      ],
    }),
    (err: unknown) =>
      err instanceof ImportConflictError &&
      err.collisions.length === 2 &&
      err.collisions.some((c) => c.existingId === 41 && c.existingRevision === 2) &&
      err.collisions.some((c) => c.existingId === 42 && c.existingRevision === 5),
  )

  // File 0 succeeded and was checkpointed; neither server note was overwritten.
  assert.deepEqual(progress.completed, [0])
  assert.equal(harness.updatedTasks.length, 0)
  assert.equal(serverNotes.find((n) => n.id === 41)?.notes, 'Saved in tab B')
  assert.equal(serverNotes.find((n) => n.id === 42)?.notes, 'Unicode note in tab B')

  // Resolving with explicit Replace resumes from checkpoint and sends fresh expectedRevision (If-Match).
  await harness.actions.importNotesIntoSection(3, {
    sectionName: 'Concurrent Vault',
    progress,
    conflictPolicy: 'replace',
    notes: [
      { title: 'Fresh', path: 'Fresh.md', content: 'Brand new note' },
      { title: 'memo', path: 'memo.md', content: 'Tab A memo' },
      { title: 'Cafe', path: 'Cafe\u0301.md', content: 'Tab A unicode' },
    ],
  })
  assert.deepEqual(progress.completed, [0, 1, 2])
  assert.deepEqual(harness.updatedTasks, [
    [41, { title: 'memo', notes: 'Tab A memo', source_path: 'memo.md', expectedRevision: 2 }],
    [42, { title: 'Cafe', notes: 'Tab A unicode', source_path: 'Cafe\u0301.md', expectedRevision: 5 }],
  ])
})

test('reports a useful fallback error and refreshes after a failed action', async () => {
  const harness = createHarness()
  harness.api.createSection = async () => {
    throw null
  }
  await assert.rejects(harness.actions.createVault('Broken'), /Could not create Markdown folder/)
  assert.deepEqual(harness.errors, [null, 'Could not create Markdown folder'])
  assert.equal(harness.refreshes, 1)
})
