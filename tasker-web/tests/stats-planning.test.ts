import assert from 'node:assert/strict'
import test from 'node:test'
import { planner } from './support/plannerHarness.ts'
import { loadFunction } from './support/functionHarness.ts'
import { isActionable } from '../shared/planner.ts'
import type { AppContext } from '../functions/_shared/db.ts'
import type { Task } from '../src/features/tasks/types.ts'
import { getHistoricalCompletedTasks, groupPlannerTasks } from '../src/features/tasks/utils.ts'
const overview = loadFunction<{ onRequestGet: (context: AppContext) => Promise<Response> }>(
  'functions/api/stats/overview.ts',
).onRequestGet
const today = loadFunction<{ onRequestGet: (context: AppContext) => Promise<Response> }>(
  'functions/api/dashboard/today.ts',
).onRequestGet
const sections = loadFunction<{ onRequestGet: (context: AppContext) => Promise<Response> }>(
  'functions/api/sections/index.ts',
).onRequestGet

test('local completion days cover DST and the streak is independent of the heatmap window', async (t) => {
  const h = planner(t)
  const put = h.sql.prepare("INSERT INTO tasks(title,status,completed_at) VALUES('Finished','done',?)")
  for (let day = 0; day < 160; day++) {
    const date = new Date(Date.UTC(2026, 10, 1 - day, 18))
    put.run(date.toISOString().slice(0, 19).replace('T', ' '))
  }
  put.run('2026-11-02 07:30:00') // Still Nov 1 in Los Angeles after the fall transition.
  const get = async (zone: string) =>
    (
      await (
        await overview({
          env: h.env,
          request: new Request('https://test/api/stats/overview?days=7&today=2026-11-01&timeZone=' + zone),
        })
      ).json()
    ).data
  const local = await get('America/Los_Angeles')
  assert.equal(local.totals.current_streak, 160)
  assert.equal(local.totals.completed_today, 2)
  assert.equal(local.totals.completed_week, 8)
  assert.equal(local.heatmap.length, 7)
  assert.equal((await get('UTC')).totals.completed_today, 1)
  assert.equal(
    (await overview({ env: h.env, request: new Request('https://test/api/stats/overview?timeZone=Invalid') }))
      .status,
    400,
  )
})
test('planner queues, section counts and summaries agree about notes, cancellation and return dates', async (t) => {
  const h = planner(t)
  const data = [
    { kind: 'task', status: 'cancelled', date: '2026-10-03' },
    { kind: 'task', status: 'postponed', date: '2026-11-02' },
    { kind: 'task', status: 'postponed', date: '2026-11-01' },
    { kind: 'task', status: 'postponed', date: null },
    { kind: 'note', status: 'pending', date: null },
    { kind: 'review', status: 'in_progress', date: '2026-10-10' },
  ]
  for (const row of data)
    h.sql
      .prepare("INSERT INTO tasks(title,section_id,kind,status,date,priority) VALUES('Entry',1,?,?,?,'urgent')")
      .run(row.kind, row.status, row.date)
  const request = new Request('https://test/api/test?today=2026-11-01&date=2026-11-01')
  const ctx = { env: h.env, request }
  assert.equal(data.filter((row) => isActionable(row, '2026-11-01')).length, 2)
  assert.equal((await (await overview(ctx)).json()).data.totals.pending_total, 2)
  assert.equal((await (await sections(ctx)).json()).data.find((s: { id: number }) => s.id === 1).pending_count, 2)
  const {onRequestGet:list}=loadFunction<typeof import('../functions/api/tasks/index.ts')>('functions/api/tasks/index.ts')
  const search=await list({env:h.env,request:new Request('https://test/api/tasks?includeDone=true&kind=planner&today=2026-11-01&q=pending')})
  assert.equal((await search.json()).data.length,1)
  const dashboard = (await (await today(ctx)).json()).data
  assert.equal(dashboard.overdue.length, 1)
  assert.equal(dashboard.urgent.length, 2)
  assert.equal(dashboard.tasks.length, 1)
})

test('search matches full Markdown, returns a short matching excerpt and reserves undo tokens for writers', async (t) => {
  const h = planner(t)
  const get = loadFunction<{ onRequestGet: (ctx: AppContext) => Promise<Response> }>(
    'functions/api/tasks/index.ts',
  ).onRequestGet
  const body = 'chapter '.repeat(80) + 'orchard marker ' + 'end '.repeat(60)
  const { id } = (await (await h.create({ title: 'Travel', notes: body }, 'private-write-token')).json()).data
  async function rows(query: string) {
    return (await (await get({ env: h.env, request: new Request('https://test/api/tasks' + query) })).json()).data
  }
  const [summary] = await rows('?summary=true&q=orchard')
  assert.equal(summary.id, id)
  assert.equal(summary.truncated, 1)
  assert.match(summary.notes, /orchard/)
  assert.ok(summary.notes.length <= 140)
  const [detail] = await rows('')
  assert.equal(detail.notes, body)
  for (const item of [summary, detail]) {
    assert.equal(item.create_key, undefined)
    assert.equal(item.change_token, undefined)
  }
})

test('getHistoricalCompletedTasks includes past dated and undated completions in reverse chronological order without duplicates', () => {
  const today = '2026-06-15'
  const mk = (overrides: Partial<Task>): Task =>
    ({
      id: 1,
      title: 'Task',
      notes: null,
      source_path: null,
      section_id: 1,
      date: null,
      due_date: null,
      start_time: null,
      end_time: null,
      duration_minutes: null,
      priority: 'normal',
      status: 'done',
      type: 'task',
      is_all_day: 0,
      day_period: null,
      recurrence_rule: null,
      recurrence_type: null,
      recurrence_interval: null,
      recurrence_days: null,
      recurrence_until: null,
      parent_task_id: null,
      created_at: '2020-01-01 00:00:00',
      updated_at: '2020-01-01 00:00:00',
      completed_at: null,
      kind: 'task',
      linked_note_id: null,
      revision: 0,
      sort_order: 0,
      section_name: null,
      section_color: null,
      ...overrides,
    }) as Task

  const tasks: Task[] = [
    mk({ id: 1, title: 'Done today (in active group)', date: today, completed_at: '2026-06-15 10:00:00' }),
    mk({ id: 2, title: 'Done in 2020', date: '2020-01-30', completed_at: '2020-01-30 12:00:00' }),
    mk({ id: 3, title: 'Done undated', date: null, completed_at: '2026-05-01 09:00:00' }),
    mk({ id: 3, title: 'Done undated', date: null, completed_at: '2026-05-01 09:00:00' }), // duplicate id
    mk({ id: 4, title: 'Pending old', date: '2020-01-01', status: 'pending' }),
    mk({ id: 5, title: 'Done yesterday', date: '2026-06-14', completed_at: '2026-06-14 18:00:00' }),
  ]

  const groups = groupPlannerTasks(tasks, today)
  assert.deepEqual(groups[0].items.map((t) => t.id), [1])

  const history = getHistoricalCompletedTasks(tasks, today)
  assert.deepEqual(
    history.map((t) => t.id),
    [5, 3, 2],
  )
})
