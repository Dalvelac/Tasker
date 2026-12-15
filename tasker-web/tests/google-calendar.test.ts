import test from 'node:test'
import assert from 'node:assert/strict'
import { syncCalendar, forDay, ExpiredCursor, type GoogleRead } from '../src/features/calendar/google.ts'

const raw = { id: 'm', summary: 'Training', start: {date:'2026-03-20'}, end: {date:'2026-03-22'} }
const read = (items: unknown[], cursor: string) => (async () => ({items, nextSyncToken: cursor})) as GoogleRead

test('calendar sync pages before commit, preserves exclusive all-day ends, cancels and rebuilds expired cursors', async () => {
  const events = (fn: GoogleRead, feed?: Awaited<ReturnType<typeof syncCalendar>>) =>
    syncCalendar(fn, 'test/primary', '2026-03-01','2026-03-31', feed)
  const first = await events((async (path, params) => {
    assert.equal(path, 'calendars/test%2Fprimary/events')
    assert.ok(params.get('timeMin'))
    return params.has('pageToken') ? {items:[raw], nextSyncToken: 'one'} : {items:[], nextPageToken:'two'}
  }) as GoogleRead)
  assert.equal(first.cursor,'one')
  assert.equal(forDay([...first.events.values()], '2026-03-21').length,1)
  assert.equal(forDay([...first.events.values()], '2026-03-22').length,0)
  const dropped = await events((async (_, params) => {
    assert.equal(params.get('syncToken'), 'one')
    assert.equal(params.has('timeMin'), false)
    return { items:[{id:'m', status:'cancelled'}], nextSyncToken: 'two' }
  }) as GoogleRead, first)
  assert.equal(first.events.size,1)
  assert.equal(dropped.events.size,0)
  const recovered = await events(async (path, query) => {
    if (query.has('syncToken')) throw new ExpiredCursor()
    return read([raw,raw],'new')(path,query)
  }, dropped)
  assert.equal(recovered.cursor, 'new')
  assert.equal(recovered.events.size, 1)
  await assert.rejects(events(async () => { throw new Error('offline') }, recovered))
  assert.equal(recovered.events.size, 1)
})
