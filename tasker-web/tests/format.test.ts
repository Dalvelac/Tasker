import assert from 'node:assert/strict'
import test from 'node:test'
import { plural } from '../src/lib/format.ts'

test('plural formats zero, singular, and plural counts cleanly', () => {
  assert.equal(plural(0, 'change'), '0 changes')
  assert.equal(plural(1, 'change'), '1 change')
  assert.equal(plural(2, 'change'), '2 changes')
  assert.equal(plural(1, 'conflict'), '1 conflict')
  assert.equal(plural(3, 'conflict'), '3 conflicts')
  assert.equal(plural(1, 'task/note', 'tasks/notes'), '1 task/note')
  assert.equal(plural(4, 'task/note', 'tasks/notes'), '4 tasks/notes')
})
