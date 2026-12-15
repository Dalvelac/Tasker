import test from 'node:test'
import assert from 'node:assert/strict'
import { focusTotals, parseSession, prepare, settle, startLinked, toggle } from '../src/features/focus/session.ts'

test('legacy timers settle once after sleep and exclude pauses and breaks from linked work', () => {
  const legacy = parseSession(JSON.stringify({duration: 60, remaining: 45, deadline: 10000}))
  const done = settle(legacy, false, 12000)
  assert.equal(settle(done, false, 13000).history.length, 1)
  assert.equal(done.history[0].ended, 10000)
  const linked = startLinked(done, {id: 4, created_at: 'original'}, 15000)
  const paused = toggle(linked, 35000)
  const resumed = toggle(parseSession(JSON.stringify(paused)), 90000)
  const rest = toggle(prepare(resumed, 'break', 60, 95000), 95000)
  const ended = settle(rest, false, 166000)
  assert.deepEqual(focusTotals(ended.history), { seconds: 85, completed: 1, interrupted: 1,
    tasks: [{ task: null, seconds: 60 }, { task: { id: 4, created: 'original' }, seconds: 25 }] })
  assert.equal(ended.history.length, 3)
})
