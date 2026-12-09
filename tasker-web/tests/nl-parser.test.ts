import assert from 'node:assert/strict'
import test from 'node:test'
import { parseNaturalTaskInput } from '../shared/nlParser.ts'

const sections = [
  { id: 1, name: 'Universidad', slug: 'universidad' },
  { id: 2, name: 'Cybersecurity', slug: 'cybersecurity' },
  { id: 3, name: 'Side Projects', slug: 'side-projects' },
]

test('parses dates, times, duration, priority, section and recurrence deterministically', () => {
  const result = parseNaturalTaskInput(
    'Study networking tomorrow 14:00 45m #universidad !high every week',
    sections,
    '2026-12-09',
  )
  assert.equal(result.title, 'Study networking')
  assert.equal(result.date, '2026-12-10')
  assert.equal(result.start_time, '14:00')
  assert.equal(result.duration_minutes, 45)
  assert.equal(result.section_id, 1)
  assert.equal(result.priority, 'high')
  assert.equal(result.recurrence_type, 'weekly')
  assert.equal(result.recurrence_interval, 1)
  assert.ok(result.tokens.length >= 6)
})

test('parses time ranges into start, end, and computed duration', () => {
  const result = parseNaturalTaskInput('Lab block 2-3:30pm #cyber p1', sections, '2026-12-09')
  assert.equal(result.title, 'Lab block')
  assert.equal(result.start_time, '14:00')
  assert.equal(result.end_time, '15:30')
  assert.equal(result.duration_minutes, 90)
  assert.equal(result.section_id, 2)
  assert.equal(result.priority, 'urgent')
})

test('supports quoted section names, relative offsets, weekdays, and recurrence days', () => {
  const result = parseNaturalTaskInput(
    'Ship release in 3d #"Side Projects" 1h30m every mon, wed',
    sections,
    '2026-12-09',
  )
  assert.equal(result.title, 'Ship release')
  assert.equal(result.date, '2026-12-12')
  assert.equal(result.section_id, 3)
  assert.equal(result.duration_minutes, 90)
  assert.equal(result.recurrence_type, 'weekly')
  assert.equal(result.recurrence_days, '1,3')
})

test('respects backslash escapes and ignores ambiguous bare words', () => {
  const escaped = parseNaturalTaskInput(
    'Read \\tomorrow about sun and sat \\!high',
    sections,
    '2026-12-09',
  )
  assert.equal(escaped.title, 'Read tomorrow about sun and sat !high')
  assert.equal(escaped.date, null)
  assert.equal(escaped.priority, null)
  assert.equal(escaped.tokens.length, 0)
})
