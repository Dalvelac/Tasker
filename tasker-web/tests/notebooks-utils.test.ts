import assert from 'node:assert/strict'
import test from 'node:test'
import type { Section } from '../src/features/sections/types.ts'
import type { Task } from '../src/features/tasks/types.ts'
import { groupNotes, normalizePath, noteWordCount, uniqueNotebookName, uniquePath } from '../src/features/notebooks/utils.ts'
import { extractWikilinks, noteLinksToTarget, resolveWikilink } from '../src/features/notebooks/wikilinks.ts'

function note(id: number, path: string, sectionId = 1, notes: string | null = null): Task {
  return {
    id,
    kind: 'note',
    section_id: sectionId,
    title: path.split('/').pop()!.replace(/\.md$/, ''),
    notes,
    source_path: path,
  } as Task
}

test('normalizes Markdown paths without losing nested folders', () => {
  assert.equal(normalizePath(' Projects \\ Weekly plan '), 'Projects/Weekly plan.md')
  assert.equal(normalizePath('already.md'), 'already.md')
  assert.equal(normalizePath('///'), 'Untitled.md')
})

test('creates a case-insensitive unique note path', () => {
  const notes = [note(1, 'Ideas.md'), note(2, 'Ideas 2.md')]
  assert.equal(uniquePath('ideas', notes), 'ideas 3.md')
  assert.equal(uniquePath('Archive/Ideas', notes), 'Archive/Ideas.md')
})

test('groups notes by folder and sorts groups and files naturally', () => {
  const groups = groupNotes([note(1, 'Work/Note 10.md'), note(2, 'Root.md'), note(3, 'Work/Note 2.md')])
  assert.deepEqual(groups.map(([name, notes]) => [name, notes.map((item) => item.source_path)]), [
    ['Root', ['Root.md']],
    ['Work', ['Work/Note 2.md', 'Work/Note 10.md']],
  ])
})

test('counts words and generates collision-free notebook names', () => {
  assert.equal(noteWordCount('  one\n two   three '), 3)
  assert.equal(noteWordCount('  '), 0)
  const sections = [{ name: 'Ideas' }, { name: 'ideas 2' }] as Section[]
  assert.equal(uniqueNotebookName('ideas', sections), 'ideas 3')
})

test('wikilinks prefer exact paths and current vault, report ambiguity explicitly, and align with backlinks', () => {
  const officeChecklist = note(1, 'Checklist.md', 20, 'Office items')
  const homeIndex = note(2, 'Contents.md', 10, 'See [[Checklist]] and [[Sub/Plan#Goals|plan]]')
  const homeChecklist = note(3, 'Checklist.md', 10, 'Home items')
  const homeSubPlan = note(4, 'Sub/Plan.md', 10, 'Sub plan')
  const officeIndex = note(5, 'Index.md', 20, 'See [[Checklist]]')
  const dupA = note(6, 'A/Shared.md', 10, 'A')
  const dupB = note(7, 'B/Shared.md', 10, 'B')
  const all = [officeChecklist, homeIndex, homeChecklist, homeSubPlan, officeIndex, dupA, dupB]

  // Unqualified [[Checklist]] from Home resolves to Home's copy even when Office appears first in allNotes
  const resolvedHome = resolveWikilink('Checklist', homeIndex, all)
  assert.equal(resolvedHome.status, 'resolved')
  assert.equal(resolvedHome.note.id, homeChecklist.id)

  // Exact nested path with heading and alias resolves unambiguously
  const resolvedSub = resolveWikilink('Sub/Plan#Goals|plan', homeIndex, all)
  assert.equal(resolvedSub.status, 'resolved')
  assert.equal(resolvedSub.note.id, homeSubPlan.id)

  // Ambiguous unqualified reference inside same vault is reported explicitly
  const ambiguous = resolveWikilink('Shared', homeIndex, all)
  assert.equal(ambiguous.status, 'ambiguous')
  assert.deepEqual(
    ambiguous.candidates.map((c) => c.id),
    [dupA.id, dupB.id],
  )

  // Backlinks follow the exact same vault-scoped resolution rules
  assert.equal(noteLinksToTarget(homeIndex, homeChecklist, all), true)
  assert.equal(noteLinksToTarget(officeIndex, homeChecklist, all), false)
  assert.equal(noteLinksToTarget(officeIndex, officeChecklist, all), true)

  // extractWikilinks ignores code blocks, inline code, comments, and embeds
  const links = extractWikilinks('```\n[[IgnoredCode]]\n```\n`[[Inline]]` %%[[Comment]]%% ![[Embed.png]] [[Real|Alias]]')
  assert.deepEqual(links, ['Real'])
})
