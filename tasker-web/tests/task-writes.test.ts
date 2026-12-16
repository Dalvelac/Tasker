import assert from 'node:assert/strict'
import test from 'node:test'
import { loadFunction } from './support/functionHarness.ts'
import { planner } from './support/plannerHarness.ts'

test('retries create once and restores the original identity, completion and tags across chained undo', async (t) => {
  const h = planner(t)
  const make = () => h.create({ title: 'Log', status: 'done' }, 'retry-key')
  const [a, b] = await Promise.all([make(), make()])
  const first = (await a.json()).data
  assert.equal((await b.json()).data.id, first.id)
  const stamp = h.row(first.id).completed_at
  h.sql.exec("INSERT INTO tags(id,name) VALUES(1,'Tagged')")
  h.sql.prepare('INSERT INTO task_tags VALUES(?,1)').run(first.id)
  const edit = (await (await h.patch(first.id, { title: 'Renamed' }, 0)).json()).data
  assert.equal((await h.patch(first.id, { title: 'Stale' }, 0)).status, 409)
  const del = (await (await h.remove(first.id)).json()).data
  assert.equal(h.row(first.id).deleted, 1)
  assert.equal((await h.undo(del.undoToken)).status, 200)
  assert.equal(h.row(first.id).completed_at, stamp)
  assert.equal((await h.undo(edit.undoToken)).status, 200)
  assert.equal(h.row(first.id).title, 'Log')
  assert.equal(h.sql.prepare('SELECT task_id FROM task_tags').get()?.task_id, first.id)
  assert.equal((await h.undo(first.undoToken)).status, 200)
  assert.equal((await h.undo(first.undoToken)).status, 200)
  assert.equal(h.sql.prepare('SELECT COUNT(*) n FROM tasks WHERE deleted=0').get()?.n, 0)
})
test('completion uses the edited schedule, creates one successor concurrently and protects an edited successor on undo', async (t) => {
  const h = planner(t)
  const { id } = (
    await (await h.create({ title: 'Original', date: '2026-11-18', recurrence_type: 'daily' })).json()
  ).data
  const input = {
    title: 'Revised',
    date: '2026-11-20',
    recurrence_type: 'weekly',
    recurrence_days: '5,0',
    status: 'done',
  }
  const change = (await (await h.patch(id, input)).json()).data
  const child = h.sql.prepare('SELECT * FROM tasks WHERE spawned_by=?').get(id)!
  assert.equal(child.date, '2026-11-22')
  assert.equal(child.title, 'Revised')
  assert.equal((await h.undo(change.undoToken)).status, 200)
  assert.equal(h.row(Number(child.id)).deleted, 1)
  const responses = await Promise.all([h.patch(id, { status: 'done' }), h.patch(id, { status: 'done' })])
  const bodies = await Promise.all(responses.map((r) => r.json()))
  const token = bodies.find((b) => b.data?.undoToken)?.data.undoToken
  assert.ok(token)
  const remaining = h.sql.prepare('SELECT * FROM tasks WHERE spawned_by=? AND deleted=0').all(id)
  assert.equal(remaining.length, 1)
  await h.patch(Number(remaining[0].id), { notes: 'Keep this work' })
  assert.equal((await h.undo(token)).status, 409)
  assert.equal(h.row(Number(remaining[0].id)).notes, 'Keep this work')
})
test('month-end anchor, alternate weeks including Sunday, and inclusive end dates survive completion', async (t) => {
  const h = planner(t)
  async function series(input: object) {
    return (await (await h.create({ title: 'Recurring', ...input })).json()).data.id
  }
  async function next(id: number) {
    await h.patch(id, { status: 'done' })
    return h.sql.prepare('SELECT id,date FROM tasks WHERE spawned_by=? AND deleted=0').get(id)
  }
  const root = await series({ date: '2027-01-31', recurrence_type: 'monthly', recurrence_until: '2027-03-31' })
  const feb = await next(root)
  assert.equal(feb?.date, '2027-02-28')
  const march = await next(Number(feb?.id))
  assert.equal(march?.date, '2027-03-31')
  assert.equal(await next(Number(march?.id)), undefined)
  const sunday = await series({
    date: '2026-11-22',
    recurrence_type: 'weekly',
    recurrence_days: '1,0',
    recurrence_interval: 2,
  })
  assert.equal((await next(sunday))?.date, '2026-11-30')
})
test('validates schedule values and distinguishes missing or conflicting records', async (t) => {
  const h = planner(t)
  for (const input of [
    { date: '2027-02-30' },
    { start_time: '25:80' },
    { duration_minutes: -1 },
    { type: 'time_block' },
    { status: 'postponed' },
    { status: 'postponed', date: '2000-01-01' },
  ]) {
    assert.equal((await h.create({ title: 'Invalid', ...input })).status, 400)
  }
  assert.equal((await h.patch(54321, { title: 'Missing' })).status, 404)
  assert.equal((await h.remove(54321)).status, 404)
})

test('a returned task can be rescheduled without postponing it again', async (t) => {
  const h = planner(t)
  const { lastInsertRowid } = h.sql
    .prepare("INSERT INTO tasks(title,status,date) VALUES('Return','postponed','2000-01-01')")
    .run()
  const id = Number(lastInsertRowid)
  assert.equal((await h.patch(id, { date: '2090-01-01' })).status, 200)
  assert.equal(h.row(id).status, 'pending')
  assert.equal((await h.patch(id, { status: 'postponed', date: '2000-01-01' })).status, 400)
  assert.equal(h.row(id).date, '2090-01-01')
})

test('a promoted task stays editable when its source is deleted and regains its link on undo', async (t) => {
  const h = planner(t)
  const get = loadFunction<typeof import('../functions/api/tasks/[id]/index.ts')>(
    'functions/api/tasks/[id]/index.ts',
  ).onRequestGet
  const note = (await (await h.create({ title: 'Reference', kind: 'note', source_path: 'Reference.md' })).json())
    .data
  const task = (await (await h.create({ title: 'Follow up', linked_note_id: note.id })).json()).data
  async function detail() {
    return (await (await h.request(get, 'GET', { id: String(task.id) })).json()).data
  }
  const removal = (await (await h.remove(note.id)).json()).data
  assert.equal((await detail()).linked_note_id, null)
  assert.equal((await h.patch(task.id, { title: 'Still actionable' })).status, 200)
  assert.equal((await h.undo(removal.undoToken)).status, 200)
  assert.equal((await detail()).linked_note_id, note.id)
})

test('renaming historical tasks preserves independent due dates, estimates and unknown completion timestamps',async t=>{
  const h=planner(t)
  const insert=h.sql.prepare("INSERT INTO tasks(title,status,date,due_date,start_time,end_time,duration_minutes) VALUES('Old entry','done','2024-12-01','2024-12-05','10:00','11:00',45)").run()
  const id=Number(insert.lastInsertRowid)
  assert.equal((await h.patch(id,{title:'Updated label'})).status,200)
  const row=h.row(id)
  assert.equal(row.completed_at,null)
  assert.equal(row.due_date,'2024-12-05')
  assert.equal(row.duration_minutes,45)
})

test('undo restores pre-0007 task_changes receipts missing sort_order by defaulting sort_order to 0', async (t) => {
  const h = planner(t)
  const created = (await (await h.create({ title: 'After edit', sort_order: 7 })).json()).data as { id: number }
  const current = h.row(created.id) as Record<string, unknown>

  // Simulate a pre-0007 receipt snapshot that has no sort_order property
  const legacyBefore: Record<string, unknown> = { ...current }
  delete legacyBefore.id
  delete legacyBefore.revision
  delete legacyBefore.created_at
  delete legacyBefore.updated_at
  delete legacyBefore.sort_order
  legacyBefore.title = 'Original pre-0007 title'
  legacyBefore.change_token = null
  legacyBefore.deleted = 0

  const token = 'pre-0007-undo-token'
  h.sql.prepare('UPDATE tasks SET change_token = ? WHERE id = ?').run(token, created.id)
  h.sql
    .prepare('INSERT INTO task_changes (token, task_id, before_json) VALUES (?, ?, ?)')
    .run(token, created.id, JSON.stringify(legacyBefore))

  const undoRes = await h.undo(token)
  assert.equal(undoRes.status, 200)
  const restored = h.row(created.id)
  assert.equal(restored.title, 'Original pre-0007 title')
  assert.equal(restored.sort_order, 0)
})

test('requireAvailable atomically blocks competing suggestions, partial/nested overlaps and all-day tasks while allowing adjacent slots and manual overlaps', async (t) => {
  const h = planner(t)
  const date = '2038-02-11'
  const create = async (body: object) => (await (await h.create(body)).json()).data as { id: number }

  const candidateA = await create({ title: 'Candidate A', date: '2038-02-10', duration_minutes: 60 })
  const candidateB = await create({ title: 'Candidate B', date: '2038-02-10', duration_minutes: 60 })

  // Simultaneous acceptance of competing suggestions into the same slot: exactly one wins.
  const [resA, resB] = await Promise.all([
    h.patch(
      candidateA.id,
      { date, start_time: '09:00', end_time: '10:00', preserveDeadline: true, requireAvailable: true },
      0,
    ),
    h.patch(
      candidateB.id,
      { date, start_time: '09:00', end_time: '10:00', preserveDeadline: true, requireAvailable: true },
      0,
    ),
  ])
  const statuses = [resA.status, resB.status].sort()
  assert.deepEqual(statuses, [200, 409])
  const winnerId = resA.status === 200 ? candidateA.id : candidateB.id
  const loserId = resA.status === 200 ? candidateB.id : candidateA.id
  const winnerBody = await (resA.status === 200 ? resA : resB).json()
  const loserBody = await (resA.status === 200 ? resB : resA).json()
  assert.equal(loserBody.code, 'SLOT_CONFLICT')
  assert.equal(h.row(winnerId).start_time, '09:00')
  assert.equal(h.row(winnerId).due_date, '2038-02-10')
  assert.equal(h.row(loserId).start_time, null)
  assert.equal(h.row(loserId).revision, 0)

  // Partial and nested overlaps against winner (09:00-10:00) must all be rejected.
  for (const [start_time, end_time] of [
    ['08:30', '09:15'], // partial overlap at start
    ['09:45', '10:30'], // partial overlap at end
    ['09:15', '09:45'], // nested inside
    ['08:30', '10:30'], // enclosing outer overlap
  ]) {
    const res = await h.patch(
      loserId,
      { date, start_time, end_time, preserveDeadline: true, requireAvailable: true },
      0,
    )
    assert.equal(res.status, 409, `Expected overlap conflict for ${start_time}-${end_time}`)
    assert.equal((await res.json()).code, 'SLOT_CONFLICT')
  }

  // Adjacent non-overlapping intervals before (08:00-09:00) and after (10:00-11:00) succeed.
  const adjacentBefore = await create({ title: 'Before', date })
  assert.equal(
    (await h.patch(adjacentBefore.id, { date, start_time: '08:00', end_time: '09:00', requireAvailable: true }, 0))
      .status,
    200,
  )
  const adjacentAfter = await create({ title: 'After', date })
  assert.equal(
    (await h.patch(adjacentAfter.id, { date, start_time: '10:00', end_time: '11:00', requireAvailable: true }, 0))
      .status,
    200,
  )

  // Implicit 30-minute default duration when an existing commitment has start_time without end_time.
  await create({ title: 'Quick check-in', date, start_time: '11:15' })
  assert.equal(
    (await h.patch(loserId, { date, start_time: '11:30', end_time: '12:00', requireAvailable: true }, 0)).status,
    409,
  )
  assert.equal(
    (await h.patch(loserId, { date, start_time: '11:45', end_time: '12:15', requireAvailable: true }, 0)).status,
    200,
  )

  // Undo frees the winner's slot and restores its original date/deadline so another task can claim 09:00-10:00.
  assert.equal((await h.undo(winnerBody.data.undoToken)).status, 200)
  assert.equal(h.row(winnerId).start_time, null)
  assert.equal(h.row(winnerId).date, '2038-02-10')
  const replacement = await create({ title: 'Replacement', date })
  assert.equal(
    (await h.patch(replacement.id, { date, start_time: '09:00', end_time: '10:00', requireAvailable: true }, 0)).status,
    200,
  )

  // Intentional manual scheduling without requireAvailable can still overlap.
  const manualOverlap = await create({ title: 'Intentional overlap', date })
  assert.equal(
    (await h.patch(manualOverlap.id, { date, start_time: '09:15', end_time: '09:45' }, 0)).status,
    200,
  )

  // Stale revision is rejected even when the slot is free.
  const stale = await create({ title: 'Stale target', date })
  assert.equal((await h.patch(stale.id, { title: 'Edited elsewhere' }, 0)).status, 200)
  const staleRes = await h.patch(
    stale.id,
    { date, start_time: '13:00', end_time: '13:30', requireAvailable: true },
    0,
  )
  assert.equal(staleRes.status, 409)
  assert.equal(h.row(stale.id).start_time, null)

  // All-day commitment blocks any suggested slot on that day.
  const allDayDate = '2038-02-12'
  await create({ title: 'Conference day', date: allDayDate, is_all_day: true })
  const blocked = await create({ title: 'Cannot fit', date: allDayDate })
  const allDayRes = await h.patch(
    blocked.id,
    { date: allDayDate, start_time: '14:00', end_time: '14:30', requireAvailable: true },
    0,
  )
  assert.equal(allDayRes.status, 409)
  assert.equal((await allDayRes.json()).code, 'SLOT_CONFLICT')
})

test('requireAvailable ignores deleted, completed, cancelled and note records and respects midnight/date boundaries', async (t) => {
  const h = planner(t)
  const date = '2038-02-15'
  const nextDate = '2038-02-16'
  const create = async (body: object) => (await (await h.create(body)).json()).data as { id: number }

  const deletedTask = await create({ title: 'Deleted meeting', date, start_time: '09:00', end_time: '10:00' })
  assert.equal((await h.remove(deletedTask.id)).status, 200)
  await create({ title: 'Done meeting', date, start_time: '09:00', end_time: '10:00', status: 'done' })
  await create({ title: 'Cancelled meeting', date, start_time: '09:00', end_time: '10:00', status: 'cancelled' })
  await create({ title: 'Note entry', kind: 'note', source_path: 'Notes/Meeting.md', date, start_time: '09:00', end_time: '10:00' })

  const candidate = await create({ title: 'Fits cleanly', date })
  assert.equal(
    (await h.patch(candidate.id, { date, start_time: '09:00', end_time: '10:00', requireAvailable: true }, 0)).status,
    200,
  )

  // Midnight & date boundary checks:
  // 23:45 with default 30m duration on day 1 runs until 00:15 on day 2:
  // blocks 23:30-23:55 on day 1 and 00:00-00:30 on day 2, allows 23:00-23:45 on day 1 and 00:15-00:45 on day 2.
  await create({ title: 'Late deploy', date, start_time: '23:45' })
  const lateOverlap = await create({ title: 'Late overlap', date })
  assert.equal(
    (await h.patch(lateOverlap.id, { date, start_time: '23:30', end_time: '23:55', requireAvailable: true }, 0)).status,
    409,
  )
  assert.equal(
    (await h.patch(lateOverlap.id, { date, start_time: '23:00', end_time: '23:45', requireAvailable: true }, 0)).status,
    200,
  )
  const nextDayEarly = await create({ title: 'Next day early', date: nextDate })
  assert.equal(
    (await h.patch(nextDayEarly.id, { date: nextDate, start_time: '00:00', end_time: '00:30', requireAvailable: true }, 0))
      .status,
    409,
  )
  assert.equal(
    (await h.patch(nextDayEarly.id, { date: nextDate, start_time: '00:15', end_time: '00:45', requireAvailable: true }, 0))
      .status,
    200,
  )
})

test('requireAvailable enforces overnight and multi-day conflicts across calendar boundaries atomically', async (t) => {
  const h = planner(t)
  const create = async (body: object) => (await (await h.create(body)).json()).data as { id: number }

  // 1. 23:30 + 90m blocks the next day until 01:00: 00:00-00:30 & 00:59-01:29 rejected, 01:00-01:30 accepted.
  await create({ title: 'Overnight train', date: '2036-11-10', start_time: '23:30', duration_minutes: 90 })
  const nextMorning = await create({ title: 'Next morning', date: '2036-11-09', duration_minutes: 30 })

  for (const [start_time, end_time] of [
    ['00:00', '00:30'],
    ['00:59', '01:29'],
  ]) {
    const res = await h.patch(
      nextMorning.id,
      { date: '2036-11-11', start_time, end_time, preserveDeadline: true, requireAvailable: true },
      0,
    )
    assert.equal(res.status, 409, `Expected overnight conflict for ${start_time}-${end_time}`)
    const body = await res.json()
    assert.equal(body.code, 'SLOT_CONFLICT')
    assert.equal(h.row(nextMorning.id).revision, 0)
    assert.equal(h.row(nextMorning.id).start_time, null)
    assert.equal(
      h.sql.prepare('SELECT COUNT(*) n FROM task_changes WHERE task_id = ?').get(nextMorning.id)?.n,
      1, // only initial create receipt, no stray patch journal row
    )
  }

  // Exact boundary 01:00-01:30 succeeds, preserves deadline, and undoes cleanly.
  const okRes = await h.patch(
    nextMorning.id,
    { date: '2036-11-11', start_time: '01:00', end_time: '01:30', preserveDeadline: true, requireAvailable: true },
    0,
  )
  assert.equal(okRes.status, 200)
  const okBody = await okRes.json()
  assert.equal(h.row(nextMorning.id).due_date, '2036-11-09')
  assert.equal((await h.undo(okBody.data.undoToken)).status, 200)
  assert.equal(h.row(nextMorning.id).start_time, null)
  assert.equal(h.row(nextMorning.id).date, '2036-11-09')

  // Intentional manual overlap without requireAvailable remains allowed.
  const manual = await create({ title: 'Manual overnight overlap' })
  assert.equal(
    (await h.patch(manual.id, { date: '2036-11-11', start_time: '00:15', end_time: '00:45' }, 0)).status,
    200,
  )

  // 2. Task ending exactly at midnight (23:30 + 30m) does NOT block 00:00 on the next day.
  await create({ title: 'Ends at midnight', date: '2036-12-10', start_time: '23:30', duration_minutes: 30 })
  const atMidnight = await create({ title: 'Midnight start' })
  assert.equal(
    (await h.patch(atMidnight.id, { date: '2036-12-11', start_time: '00:00', end_time: '00:30', requireAvailable: true }, 0))
      .status,
    200,
  )

  // 3. Multiple overlapping overnight commitments block until the latest spillover (01:30).
  await create({ title: 'Shift A', date: '2036-10-10', start_time: '23:30', duration_minutes: 90 }) // ends 01:00
  await create({ title: 'Shift B', date: '2036-10-10', start_time: '23:00', duration_minutes: 150 }) // ends 01:30
  const afterShifts = await create({ title: 'Post-shift check' })
  assert.equal(
    (await h.patch(afterShifts.id, { date: '2036-10-11', start_time: '01:15', end_time: '01:45', requireAvailable: true }, 0))
      .status,
    409,
  )
  assert.equal(
    (await h.patch(afterShifts.id, { date: '2036-10-11', start_time: '01:30', end_time: '02:00', requireAvailable: true }, 0))
      .status,
    200,
  )

  // 4. Month-end, Dec 31 -> Jan 1, and leap-year (2036-02-28 -> 02-29 -> 03-01) transitions.
  for (const [startDay, nextDay] of [
    ['2036-01-31', '2036-02-01'],
    ['2036-12-31', '2037-01-01'],
    ['2036-02-28', '2036-02-29'],
    ['2036-02-29', '2036-03-01'],
    ['2035-02-28', '2035-03-01'],
  ]) {
    await create({ title: `Boundary ${startDay}`, date: startDay, start_time: '23:30', duration_minutes: 90 })
    const probe = await create({ title: `Probe ${nextDay}` })
    assert.equal(
      (await h.patch(probe.id, { date: nextDay, start_time: '00:30', end_time: '01:00', requireAvailable: true }, 0)).status,
      409,
      `Expected conflict across ${startDay} -> ${nextDay}`,
    )
    assert.equal(
      (await h.patch(probe.id, { date: nextDay, start_time: '01:00', end_time: '01:30', requireAvailable: true }, 0)).status,
      200,
      `Expected 01:00 free across ${startDay} -> ${nextDay}`,
    )
  }

  // 5. Multi-day duration (48h from 2036-05-10 22:00 -> ends 2036-05-12 22:00) blocks day 2 and day 3 until 22:00.
  await create({ title: '48h maintenance', date: '2036-05-10', start_time: '22:00', duration_minutes: 2880 })
  const day2Probe = await create({ title: 'Day 2 probe' })
  assert.equal(
    (await h.patch(day2Probe.id, { date: '2036-05-11', start_time: '12:00', end_time: '12:30', requireAvailable: true }, 0))
      .status,
    409,
  )
  const day3Probe = await create({ title: 'Day 3 probe' })
  assert.equal(
    (await h.patch(day3Probe.id, { date: '2036-05-12', start_time: '21:59', end_time: '22:29', requireAvailable: true }, 0))
      .status,
    409,
  )
  assert.equal(
    (await h.patch(day3Probe.id, { date: '2036-05-12', start_time: '22:00', end_time: '22:30', requireAvailable: true }, 0))
      .status,
    200,
  )

  // 6. Completed, cancelled, deleted, note overnight records & prior-day all-day tasks do NOT block next day.
  const del = await create({ title: 'Deleted overnight', date: '2036-06-10', start_time: '23:30', duration_minutes: 90 })
  await h.remove(del.id)
  await create({ title: 'Done overnight', date: '2036-06-10', start_time: '23:30', duration_minutes: 90, status: 'done' })
  await create({ title: 'Cancelled overnight', date: '2036-06-10', start_time: '23:30', duration_minutes: 90, status: 'cancelled' })
  await create({ title: 'Note overnight', kind: 'note', source_path: 'Overnight.md', date: '2036-06-10', start_time: '23:30', duration_minutes: 90 })
  await create({ title: 'Prior all-day', date: '2036-06-10', is_all_day: true })
  const juneNext = await create({ title: 'June 11 clear' })
  assert.equal(
    (await h.patch(juneNext.id, { date: '2036-06-11', start_time: '00:00', end_time: '00:30', requireAvailable: true }, 0))
      .status,
    200,
  )

  // 7. Simultaneous competing overnight + next-day requests: exactly one succeeds.
  const overnightRacer = await create({ title: 'Overnight racer' })
  const morningRacer = await create({ title: 'Morning racer' })
  const [r1, r2] = await Promise.all([
    h.patch(overnightRacer.id, { date: '2036-07-10', start_time: '23:30', duration_minutes: 90, requireAvailable: true }, 0),
    h.patch(morningRacer.id, { date: '2036-07-11', start_time: '00:15', end_time: '00:45', requireAvailable: true }, 0),
  ])
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409])
})
