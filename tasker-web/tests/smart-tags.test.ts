import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateSmartWorkspace, buildUpdatedSmartFilters } from '../src/features/workspaces/smartFilter.ts'
import { createDefaultConfig, validateConfig } from '../src/features/config/store.ts'
import type { Task } from '../src/features/tasks/types'

test('saved filters intersect tag names, dates, status, priority, section and duration', () => {
  const a = { id: 1, title: 'Release notes', kind: 'task', section_id: null, status: 'postponed',
    priority: 'high', duration_minutes: 25, date: '2026-01-02', tags: '[{"name":"ship"},{"name":"docs"}]' } as Task
  const filters = buildUpdatedSmartFilters(undefined, { tags: ['docs','ship'], priorities: ['high'], sectionIds: [-1, 5],
    statuses: ['pending'], dateWindow: 'today', maxDurationMinutes: '25', query: '', hasLinkedNote: false })
  const ws = { ...createDefaultConfig().smartWorkspaces[0], filters }
  const input = [a, ...[{ tags: '[{"name":"docs"}]' }, { status: 'done' }, { priority: 'normal' }, { section_id: 3 },
    { date: '2026-01-01' }, { duration_minutes: 26 }].map(patch => ({ ...a, ...patch } as Task))]
  assert.deepEqual(evaluateSmartWorkspace(input, ws, '2026-01-02'), [a])
  assert.deepEqual(evaluateSmartWorkspace([a], { ...ws, filters: { dateWindow: "overdue" } }, "2026-01-03"), [a])
  const result = validateConfig({ version: 1, smartWorkspaces: [ws] })
  assert.ok(result.ok)
  assert.deepEqual(result.config.smartWorkspaces[0].filters, filters)
  assert.equal(validateConfig({ version: 1, smartWorkspaces: [{ ...ws, filters: { tags: [null] } }] }).ok, false)
})
