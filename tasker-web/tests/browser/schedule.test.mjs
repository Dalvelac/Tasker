import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import test from 'node:test'
import { api, visit, until } from './fixtures.mjs'

test('Plan My Day avoids conflicts, accepts suggestions via Enter and undoes without changing the deadline', async t => {
  const page = await visit(t,'#/plan')
  const date = '2038-02-11'
  for (const [title,start_time,end_time] of [['Design','09:00','10:00'], ['Meeting','09:45','10:30']])
    await api(page,'tasks','POST',{title,date,start_time,end_time})
  const {id} = await api(page,'tasks','POST',{ title:'Write agenda', duration_minutes:45, priority:'urgent', date:'2038-02-10' })
  await page.reload()
  await page.locator('summary').filter({hasText:'Suggested times'}).click()
  await page.getByLabel('Planning date').fill(date)
  await page.getByText('2 tasks overlap',{exact:false}).waitFor()
  const accept = page.getByRole('button',{name:'Schedule Write agenda at 10:30'})
  await accept.focus()
  if (process.env.TASKER_SHOTS) await page.screenshot({path:process.env.TASKER_SHOTS+'/schedule.png'})
  await page.keyboard.press('Enter')
  const updated = await until(() => api(page,'tasks/'+id), t => t.start_time === '10:30')
  assert.deepEqual([updated.date,updated.end_time,updated.due_date],[date,'11:15','2038-02-10'])
  await page.getByText(/Scheduled Write agenda/).waitFor()
  await page.keyboard.press('Control+z')
  await until(() => api(page,'tasks/'+id), t => t.start_time === null && t.date === '2038-02-10')
})

test('Plan My Day rejects a slot that another client has since occupied', async t => {
  const page = await visit(t, '#/plan')
  const date = '2038-02-11'
  const { id } = await api(page, 'tasks', 'POST', {
    title: 'Release notes', date, priority: 'urgent', duration_minutes: 45,
  })
  await page.reload()
  await page.locator('summary').filter({ hasText: 'Suggested times' }).click()
  await page.getByLabel('Planning date').fill(date)
  const slot = page.getByRole('button', { name: 'Schedule Release notes at 09:00' })
  await slot.waitFor()
  // This is a separate client write, after the first page calculated the suggestion.
  await api(page, 'tasks', 'POST', {
    title: 'Meeting booked elsewhere', date, start_time: '09:00', end_time: '10:00',
  })
  if (await slot.isVisible()) {
    await slot.press('Enter')
    await page.locator('.calendar-connect [role=status]').waitFor()
    t.diagnostic(await page.locator('.calendar-connect [role=status]').innerText())
  }
  const task = await api(page, 'tasks/' + id)
  assert.equal(task.start_time, null, 'The planner booked a stale suggestion on top of a meeting')
  assert.equal(await slot.isVisible(), false, 'The occupied slot is still offered')
})

test('two concurrent browser sessions cannot double-book the same suggested slot', async t => {
  const pageA = await visit(t, '#/plan')
  const date = '2038-02-12'
  const taskA = await api(pageA, 'tasks', 'POST', {
    title: 'Draft RFC', date, priority: 'urgent', duration_minutes: 60,
  })
  const taskB = await api(pageA, 'tasks', 'POST', {
    title: 'Prepare demo', date, priority: 'high', duration_minutes: 60,
  })
  const pageB = await visit(t, '#/plan')

  for (const page of [pageA, pageB]) {
    await page.reload()
    await page.locator('summary').filter({ hasText: 'Suggested times' }).click()
    await page.getByLabel('Planning date').fill(date)
    await page.getByRole('button', { name: 'Schedule Draft RFC at 09:00' }).waitFor()
  }

  // Session B accepts the 09:00 slot first; Session A still shows the stale 09:00 button.
  await pageB.getByRole('button', { name: 'Schedule Draft RFC at 09:00' }).click()
  await pageB.getByText(/Scheduled Draft RFC/).waitFor()

  // Session A attempts to book the stale suggestion — server rejects revision/slot conflict and refreshes.
  await pageA.getByRole('button', { name: 'Schedule Draft RFC at 09:00' }).click()
  await pageA.locator('.calendar-connect [role=status]').waitFor()
  assert.equal(await pageA.getByRole('button', { name: 'Schedule Draft RFC at 09:00' }).isVisible(), false)
  // After refresh, Session A now offers Prepare demo at 10:00 (after Draft RFC's 09:00-10:00 slot).
  await pageA.getByRole('button', { name: 'Schedule Prepare demo at 10:00' }).waitFor()
  assert.equal((await api(pageA, 'tasks/' + taskA.id)).start_time, '09:00')
  assert.equal((await api(pageA, 'tasks/' + taskB.id)).start_time, null)
})

test('CLI scheduling while Plan My Day is open prevents double-booking and refreshes suggestions', async t => {
  const page = await visit(t, '#/plan')
  const date = '2038-02-13'
  const planned = await api(page, 'tasks', 'POST', {
    title: 'Ship patch', date, priority: 'urgent', duration_minutes: 45,
  })
  const other = await api(page, 'tasks', 'POST', {
    title: 'External call', date, priority: 'normal',
  })
  await page.reload()
  await page.locator('summary').filter({ hasText: 'Suggested times' }).click()
  await page.getByLabel('Planning date').fill(date)
  const slot = page.getByRole('button', { name: 'Schedule Ship patch at 09:00' })
  await slot.waitFor()

  // Schedule the other task via the real standalone CLI while the planner stays open.
  const cli = fileURLToPath(new URL('../../../bin/tasker.mjs', import.meta.url))
  const env = { ...process.env, TASKER_URL: new URL(page.url()).origin, TZ: 'UTC' }
  await promisify(execFile)(process.execPath, [cli, 'schedule', String(other.id), date, '09:00', '10:00', '--json'], { env })

  await slot.click()
  const status = page.locator('.calendar-connect [role=status]')
  await status.waitFor()
  assert.match(await status.innerText(), /no longer available|conflicts with External call/i)
  assert.equal(await slot.isVisible(), false)
  await page.getByRole('button', { name: 'Schedule Ship patch at 10:00' }).waitFor()
  assert.equal((await api(page, 'tasks/' + planned.id)).start_time, null)
})

test('changed working hours in storage invalidate stale suggestions before patching', async t => {
  const page = await visit(t, '#/plan')
  const date = '2038-02-14'
  const { id } = await api(page, 'tasks', 'POST', {
    title: 'Morning review', date, priority: 'urgent', duration_minutes: 30,
  })
  await page.reload()
  await page.locator('summary').filter({ hasText: 'Suggested times' }).click()
  await page.getByLabel('Planning date').fill(date)
  const slot = page.getByRole('button', { name: 'Schedule Morning review at 09:00' })
  await slot.waitFor()

  // Simulate another tab updating working hours to start at 11:00.
  await page.evaluate(() => {
    localStorage.setItem('tasker.hours.v1', JSON.stringify({ from: '11:00', until: '17:00' }))
  })
  await slot.click()
  const status = page.locator('.calendar-connect [role=status]')
  await status.waitFor()
  assert.match(await status.innerText(), /Availability changed/i)
  assert.equal((await api(page, 'tasks/' + id)).start_time, null)
  await page.getByRole('button', { name: 'Schedule Morning review at 11:00' }).waitFor()
})

test('external Google Calendar busy events block suggestions and keep read-only tab-local limits explicit', async t => {
  const page = await visit(t, '#/calendar?date=2038-02-15')
  const date = '2038-02-15'
  const { id } = await api(page, 'tasks', 'POST', {
    title: 'Write docs', date, priority: 'urgent', duration_minutes: 30,
  })
  await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.google={accounts:{oauth2:{initTokenClient(o){
      return {requestAccessToken(){o.callback({access_token:'fixture-token',expires_in:3600})}}
    }}}}`,
  }))
  await page.route('https://www.googleapis.com/**', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (url.pathname.endsWith('calendarList')) {
      return route.fulfill({ headers, json: { items: [{ id: 'primary', summary: 'Work', primary: true }] } })
    }
    return route.fulfill({
      headers,
      json: {
        nextSyncToken: 'tok-1',
        items: [
          {
            id: 'busy-1',
            iCalUID: 'busy-1',
            summary: 'Client sync',
            start: { dateTime: `${date}T09:00:00Z` },
            end: { dateTime: `${date}T10:30:00Z` },
          },
        ],
      },
    })
  })
  await page.route('**/?oauth*', async route => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      body: (await response.text()).replace('<head>', '<head><meta name="tasker-google-client-id" content="fixture">'),
    })
  })

  await page.goto(`/?oauth=1#/calendar?date=${date}`)
  await page.locator('.calendar-connect summary').click()
  await page.getByRole('button', { name: 'Load Google sign-in', exact: true }).click()
  await page.getByRole('button', { name: 'Connect Google', exact: true }).click()
  await page.getByRole('button', { name: 'Sync this month', exact: true }).click()
  await page.locator('.mini-task').filter({ hasText: 'Client sync' }).waitFor()

  // Navigate in-app to Plan My Day (keeping in-memory Google Calendar connection)
  await page.evaluate(() => { location.hash = '#/plan' })
  await page.locator('summary').filter({ hasText: 'Suggested times' }).click()
  await page.getByLabel('Planning date').fill(date)
  await page.getByText(/read-only and checked in this tab only/i).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Schedule Write docs at 09:00' }).isVisible(), false)
  const slot = page.getByRole('button', { name: 'Schedule Write docs at 10:30' })
  await slot.waitFor()
  await slot.click()
  await until(() => api(page, 'tasks/' + id), row => row.start_time === '10:30' && row.end_time === '11:00')
})

test('Quick Add overnight task blocks next-day midnight suggestions until its spillover ends', async t => {
  const page = await visit(t, '#/inbox')
  await page.getByRole('heading', { name: 'Quick capture' }).waitFor()
  const candidate = await api(page, 'tasks', 'POST', {
    title: 'Renew staging certificate', date: '2036-11-10', priority: 'high', duration_minutes: 25,
  })
  await page.reload()
  await page.getByRole('heading', { name: 'Quick capture' }).waitFor()

  // Create overnight task through real natural-language Quick Add
  await page.keyboard.press('c')
  const modal = page.getByRole('dialog', { name: 'Quick add task' })
  await modal.getByLabel('Title').fill('Overnight train 2036-11-10 23:30 90m')
  await modal.getByRole('button', { name: 'Add task' }).click()
  await modal.waitFor({ state: 'hidden' })

  await page.goto('/#/plan')
  await page.locator('summary').filter({ hasText: 'Suggested times' }).click()
  await page.getByLabel('Planning date').fill('2036-11-11')
  await page.getByLabel('Work starts').fill('00:00')

  // Midnight 00:00 must NOT be offered because Overnight train occupies 00:00-01:00
  assert.equal(
    await page.getByRole('button', { name: 'Schedule Renew staging certificate at 00:00' }).isVisible(),
    false,
  )
  const firstFree = page.getByRole('button', { name: 'Schedule Renew staging certificate at 01:00' })
  await firstFree.waitFor()
  if (process.env.TASKER_SHOTS) await page.screenshot({ path: process.env.TASKER_SHOTS + '/overnight-plan.png' })
  await firstFree.click()

  const updated = await until(() => api(page, 'tasks/' + candidate.id), row => row.start_time === '01:00')
  assert.deepEqual([updated.date, updated.end_time, updated.due_date], ['2036-11-11', '01:25', '2036-11-10'])

  // Wait for client response & undo receipt registration, then undo cleanly
  await page.getByText(/Scheduled Renew staging certificate/).waitFor()
  await page.keyboard.press('Control+z')
  await until(() => api(page, 'tasks/' + candidate.id), row => row.start_time === null && row.date === '2036-11-10')
})

test('stale midnight suggestion is rejected and refreshed when an overnight task is created elsewhere', async t => {
  const page = await visit(t, '#/plan')
  const candidate = await api(page, 'tasks', 'POST', {
    title: 'Midnight deploy check', date: '2036-11-11', priority: 'urgent', duration_minutes: 30,
  })
  await page.reload()
  await page.locator('summary').filter({ hasText: 'Suggested times' }).click()
  await page.getByLabel('Planning date').fill('2036-11-11')
  await page.getByLabel('Work starts').fill('00:00')
  const staleSlot = page.getByRole('button', { name: 'Schedule Midnight deploy check at 00:00' })
  await staleSlot.waitFor()

  // Another client creates an overnight task on the previous evening that spills until 01:00
  await api(page, 'tasks', 'POST', {
    title: 'Overnight train', date: '2036-11-10', start_time: '23:30', duration_minutes: 90,
  })

  await staleSlot.click()
  const status = page.locator('.calendar-connect [role=status]')
  await status.waitFor()
  assert.match(await status.innerText(), /no longer available|conflicts with Overnight train/i)
  assert.equal((await api(page, 'tasks/' + candidate.id)).start_time, null)
  assert.equal(await staleSlot.isVisible(), false)
  await page.getByRole('button', { name: 'Schedule Midnight deploy check at 01:00' }).waitFor()
  if (process.env.TASKER_SHOTS) await page.screenshot({ path: process.env.TASKER_SHOTS + '/overnight-stale-conflict.png' })
})

test('Calendar shows overnight carryover, per-day conflicts, pre-grid spillover, filters, original task link, and mobile layout', async t => {
  const page = await visit(t, '#/calendar?date=2037-01-01', { viewport: { width: 1440, height: 960 } })
  const train = await api(page, 'tasks', 'POST', {
    title: 'Year end train',
    date: '2036-12-31',
    start_time: '23:30',
    duration_minutes: 90,
    priority: 'high',
  })
  await api(page, 'tasks', 'POST', {
    title: 'Night transfer',
    date: '2037-01-01',
    start_time: '00:10',
    end_time: '00:20',
  })
  await api(page, 'tasks', 'POST', {
    title: 'Next morning',
    date: '2037-01-01',
    start_time: '01:00',
    duration_minutes: 30,
  })
  // Historical completed task beginning BEFORE the visible January 2037 grid (starts 2036-12-28 23:30 90m -> spills into 2036-12-29)
  await api(page, 'tasks', 'POST', {
    title: 'Pre-grid completed spillover',
    date: '2036-12-28',
    start_time: '23:30',
    duration_minutes: 90,
    status: 'done',
  })

  await page.reload()
  const cell = date => page.getByRole('button', { name: date, exact: true })
  const jan1 = cell('2037-01-01')
  const dec31 = cell('2036-12-31')
  const dec29 = cell('2036-12-29')

  await jan1.filter({ hasText: 'Year end train' }).waitFor()
  await dec29.filter({ hasText: 'Pre-grid completed spillover' }).waitFor()

  // Dec 31 must show Year end train (count 1) with NO Overlap badge because the overlap occurs exclusively on Jan 1.
  const dec31Text = await dec31.innerText()
  assert.match(dec31Text, /\b1\b/)
  assert.match(dec31Text, /23:30 Year end train/)
  assert.equal(dec31Text.includes('Overlap'), false, 'Dec 31 must not display Overlap when conflict is only on Jan 1')

  // Jan 1 must include Year end train (count 3), show Overlap, and list all three tasks cleanly in clipped time order.
  const jan1Text = await jan1.innerText()
  assert.match(jan1Text, /\b3\b/)
  assert.match(jan1Text, /Overlap/)
  assert.match(jan1Text, /00:00 Year end train/)
  assert.match(jan1Text, /00:10 Night transfer/)
  assert.match(jan1Text, /01:00 Next morning/)

  // Pre-grid completed spillover appears on 2036-12-29 without triggering Overlap.
  const dec29Text = await dec29.innerText()
  assert.match(dec29Text, /\b1\b/)
  assert.equal(dec29Text.includes('Overlap'), false)

  // Day summary for Jan 1 lists carried-over Year end train with accurate timing and Overlap markers.
  const summary = page.locator('aside')
  const trainRow = summary.locator('.mini-task').filter({ hasText: 'Year end train' })
  await trainRow.waitFor()
  assert.match(await trainRow.innerText(), /Overlap/)
  assert.match(await trainRow.innerText(), /00:00–01:00 · From previous day/)

  const transferRow = summary.locator('.mini-task').filter({ hasText: 'Night transfer' })
  assert.match(await transferRow.innerText(), /Overlap/)
  assert.match(await transferRow.innerText(), /00:10-00:20/)

  const morningRow = summary.locator('.mini-task').filter({ hasText: 'Next morning' })
  assert.equal((await morningRow.innerText()).includes('Overlap'), false)

  if (process.env.TASKER_SHOTS) {
    await page.screenshot({ path: process.env.TASKER_SHOTS + '/calendar-overnight-jan1.png' })
  }

  // Clicking the carried-over entry opens the exact original task (with its original 2036-12-31 date).
  await trainRow.getByRole('link').click()
  const detailDialog = page.getByRole('dialog', { name: 'Task details' })
  await detailDialog.waitFor()
  await detailDialog.getByText('Year end train').waitFor()
  assert.equal(await detailDialog.getByLabel('Task date').inputValue(), '2036-12-31')
  assert.match(page.url(), new RegExp(`task=${train.id}`))
  await page.keyboard.press('Escape')
  await detailDialog.waitFor({ state: 'hidden' })

  // Selecting Dec 31 shows Continues tomorrow and NO Overlap in Day summary.
  await dec31.click()
  const dec31SummaryRow = summary.locator('.mini-task').filter({ hasText: 'Year end train' })
  await dec31SummaryRow.waitFor()
  assert.match(await dec31SummaryRow.innerText(), /23:30–00:00 · Continues tomorrow/)
  assert.equal((await dec31SummaryRow.innerText()).includes('Overlap'), false)

  if (process.env.TASKER_SHOTS) {
    await page.screenshot({ path: process.env.TASKER_SHOTS + '/calendar-overnight-dec31.png' })
  }

  // Filtering by priority=high keeps Year end train on both days and preserves its Jan 1 conflict indicator.
  await jan1.click()
  await page.getByLabel('Filter by priority').selectOption('high')
  assert.equal(await summary.locator('.mini-task').count(), 1)
  assert.match(await summary.locator('.mini-task').first().innerText(), /Year end train/)
  assert.match(await summary.locator('.mini-task').first().innerText(), /Overlap/)
  await page.getByLabel('Filter by priority').selectOption('all')

  // Filtering by status=done shows the historical pre-grid spillover on 2036-12-29 cleanly.
  await page.getByLabel('Filter by status').selectOption('done')
  await dec29.click()
  assert.match(await summary.locator('.mini-task').first().innerText(), /Pre-grid completed spillover/)
  assert.match(await summary.locator('.mini-task').first().innerText(), /00:00–01:00 · From previous day/)
  await page.getByLabel('Filter by status').selectOption('all')

  // Plan My Day agrees on Jan 1 conflicts.
  await page.goto('/#/plan')
  await page.locator('summary').filter({ hasText: 'Suggested times' }).click()
  await page.getByLabel('Planning date').fill('2037-01-01')
  await page.getByLabel('Work starts').fill('00:00')
  await page.getByText(/Overlap · Year end train, Night transfer/).waitFor()

  // Mobile layout (375px) renders Day summary with carried-over overnight task and zero horizontal overflow.
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/#/calendar?date=2037-01-01')
  await summary.locator('.mini-task').filter({ hasText: '00:00–01:00 · From previous day' }).waitFor()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 0, `Expected zero horizontal overflow on 375px mobile calendar, got ${overflow}px`)
  if (process.env.TASKER_SHOTS) {
    await page.screenshot({ path: process.env.TASKER_SHOTS + '/calendar-overnight-mobile.png' })
  }
})
