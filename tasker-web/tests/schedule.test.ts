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
