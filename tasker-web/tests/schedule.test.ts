import test from 'node:test'
import assert from 'node:assert/strict'
import { commitments, conflicts, suggest } from '../src/features/calendar/schedule.ts'
import type { Task } from '../src/features/tasks/types'

const date = '2026-03-21'
function task(id: number, patch: Partial<Task> = {}) {
  return { id, type:'task', status:'pending', kind:'task', date, priority:'normal', ...patch } as Task
}
const stamp = (time: string) => new Date(date + 'T' + time).toISOString()
const event = {id:'a', title:'External', start:stamp('09:30'), end:stamp('10:30'), busy:true, allDay:false}

test('availability excludes busy calendar entries, nested task overlaps and occupied boundaries', () => {
  const tasks = [task(1,{ start_time:'09:15', end_time:'09:45' }),task(2,{start_time:'10:30', end_time:'11:00'}),
    task(3,{start_time:'10:00',end_time:'10:10'}),task(4,{priority:'urgent'}), task(5,{due_date:'2026-03-20',duration_minutes:15})]
  const busy = commitments(tasks,[event],date)
  assert.deepEqual([...conflicts(busy)].sort(),[1,3])
  assert.deepEqual(suggest(tasks,busy,date,'09:00','12:00',0).map(s => [s.task.id,s.start,s.end]),
    [[5,'09:00','09:15'],[4,'11:00','11:30']])
  assert.equal(suggest(tasks,busy,date,'09:00','12:00',709).length,0)
})

test('all-day busy events block the day, transparent events do not, and priorities break deadline ties', () => {
  const all = { ...event, start:date, end:'2026-03-22', allDay:true }
  const tasks = [task(1),task(2,{priority:'urgent'}), task(3,{status:'cancelled'})]
  const slots = (busy: boolean) => suggest(tasks,commitments(tasks,[{ ...all, busy }],date),date,'08:00','09:00',0)
  assert.deepEqual(slots(true),[])
  assert.deepEqual(slots(false).map(s => s.task.id),[2,1])
})

test('completed, cancelled and note records do not block suggestions, while all-day tasks and midnight-crossing events do', () => {
  const tasks = [
    task(1, { start_time: '09:00', end_time: '10:00', status: 'done' }),
    task(2, { start_time: '09:00', end_time: '10:00', status: 'cancelled' }),
    task(3, { start_time: '09:00', end_time: '10:00', kind: 'note' }),
    task(4, { priority: 'high', duration_minutes: 30 }),
  ]
  const busy = commitments(tasks, [], date)
  assert.deepEqual(busy, [])
  assert.deepEqual(
    suggest(tasks, busy, date, '09:00', '10:00', 0).map((s) => [s.task.id, s.start, s.end]),
    [[4, '09:00', '09:30']],
  )

  // All-day active task blocks the entire day
  const allDayBusy = commitments([...tasks, task(5, { is_all_day: 1 })], [], date)
  assert.deepEqual(suggest(tasks, allDayBusy, date, '09:00', '17:00', 0), [])

  // Midnight-crossing external busy event blocks tail of day 1 and head of day 2
  const overnight = {
    id: 'night',
    title: 'Maintenance window',
    start: new Date('2026-03-21T23:00:00').toISOString(),
    end: new Date('2026-03-22T01:00:00').toISOString(),
    busy: true,
    allDay: false,
  }
  const day1Tasks = [task(10, { date: '2026-03-21', duration_minutes: 30 })]
  const day2Tasks = [task(11, { date: '2026-03-22', duration_minutes: 30 })]
  assert.deepEqual(
    suggest(day1Tasks, commitments(day1Tasks, [overnight], '2026-03-21'), '2026-03-21', '22:30', '23:59', 0).map(
      (s) => [s.start, s.end],
    ),
    [['22:30', '23:00']],
  )
  assert.deepEqual(
    suggest(day2Tasks, commitments(day2Tasks, [overnight], '2026-03-22'), '2026-03-22', '00:00', '02:00', 0).map(
      (s) => [s.start, s.end],
    ),
    [['01:00', '01:30']],
  )
})

test('overnight and multi-day tasks clip onto subsequent calendar days across month, leap-year, year, and DST boundaries', () => {
  // 23:30 + 90m blocks next day until 01:00; 00:59 conflicts, 01:00 is free.
  const train = task(100, { date: '2036-11-10', start_time: '23:30', end_time: null, duration_minutes: 90 })
  const candidate = task(101, { date: '2036-11-11', duration_minutes: 30 })
  const busyNextDay = commitments([train, candidate], [], '2036-11-11')
  assert.deepEqual(busyNextDay, [{ task: 100, start: 0, end: 60 }])
  assert.deepEqual(
    suggest([train, candidate], busyNextDay, '2036-11-11', '00:00', '02:00', 0).map((s) => [s.start, s.end]),
    [['01:00', '01:30']],
  )

  // Task ending exactly at midnight (23:30 + 30m) does NOT block 00:00 on the next day.
  const exactMidnight = task(102, { date: '2036-11-10', start_time: '23:30', end_time: null, duration_minutes: 30 })
  assert.deepEqual(commitments([exactMidnight], [], '2036-11-11'), [])
  assert.deepEqual(commitments([exactMidnight], [], '2036-11-10'), [{ task: 102, start: 1410, end: 1440 }])

  // Multiple overlapping overnight commitments report conflicts and push suggestions past the latest end.
  const secondOvernight = task(103, { date: '2036-11-10', start_time: '23:00', end_time: null, duration_minutes: 150 })
  const multiBusy = commitments([train, secondOvernight, candidate], [], '2036-11-11')
  assert.deepEqual([...conflicts(multiBusy)].sort((a, b) => a - b), [100, 103])
  assert.deepEqual(
    suggest([train, secondOvernight, candidate], multiBusy, '2036-11-11', '00:00', '03:00', 0).map((s) => [s.start, s.end]),
    [['01:30', '02:00']],
  )

  // Calendar boundaries: month-end, year-end, leap year (2036-02-28 -> 02-29 -> 03-01), non-leap (2035-02-28 -> 03-01), DST days.
  const boundaries: Array<[string, string]> = [
    ['2036-01-31', '2036-02-01'],
    ['2036-02-28', '2036-02-29'],
    ['2036-02-29', '2036-03-01'],
    ['2035-02-28', '2035-03-01'],
    ['2036-03-08', '2036-03-09'],
    ['2036-11-01', '2036-11-02'],
    ['2036-12-31', '2037-01-01'],
  ]
  for (const [startDay, nextDay] of boundaries) {
    const overnight = task(200, { date: startDay, start_time: '23:30', end_time: null, duration_minutes: 90 })
    assert.deepEqual(commitments([overnight], [], nextDay), [{ task: 200, start: 0, end: 60 }], `${startDay} -> ${nextDay}`)
  }

  // Multi-day duration (48h starting 2036-11-10 22:00 -> ends 2036-11-12 22:00).
  const multiDay = task(300, { date: '2036-11-10', start_time: '22:00', end_time: null, duration_minutes: 2880 })
  assert.deepEqual(commitments([multiDay], [], '2036-11-10'), [{ task: 300, start: 1320, end: 1440 }])
  assert.deepEqual(commitments([multiDay], [], '2036-11-11'), [{ task: 300, start: 0, end: 1440 }])
  assert.deepEqual(commitments([multiDay], [], '2036-11-12'), [{ task: 300, start: 0, end: 1320 }])
  assert.deepEqual(commitments([multiDay], [], '2036-11-13'), [])

  // Completed, cancelled, note overnight tasks and prior-day all-day tasks do not bleed into the next day.
  const ignored = [
    task(401, { date: '2036-11-10', start_time: '23:30', end_time: null, duration_minutes: 90, status: 'done' }),
    task(402, { date: '2036-11-10', start_time: '23:30', end_time: null, duration_minutes: 90, status: 'cancelled' }),
    task(403, { date: '2036-11-10', start_time: '23:30', end_time: null, duration_minutes: 90, kind: 'note' }),
    task(404, { date: '2036-11-10', is_all_day: 1 }),
  ]
  assert.deepEqual(commitments(ignored, [], '2036-11-11'), [])
})
