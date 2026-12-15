import assert from 'node:assert/strict'
import test from 'node:test'
import { api, card, visit } from './fixtures.mjs'

test('Changing the planner section cannot route Delete to a hidden checkbox', async t => {
  const page = await visit(t, '#/planner')
  const today = await page.evaluate(() => new Date().toISOString().slice(0, 10))
  const first = await api(page, 'tasks', 'POST', { title: 'Hidden selection', date: today, section_id: 1 })
  const second = await api(page, 'tasks', 'POST', { title: 'Visible task', date: today, section_id: 2 })
  await page.reload()
  await card(page, first.id).getByRole('checkbox').check()
  await page.locator('.view-header select').selectOption('2')
  await card(page, first.id).waitFor({ state: 'detached' })
  await card(page, second.id).focus()
  await page.keyboard.press('Delete')
  await page.waitForLoadState('networkidle')
  const trash = await api(page, 'tasks/trash')
  assert.equal(trash.some(row => row.id === first.id), false, 'The hidden item was deleted instead of the focused item.')
})

test('Reopening a task on page one cannot skip a completion on page two', async t => {
  const page = await visit(t, '#/planner')
  const tasks = Array.from({ length: 51 }, (_, n) => ({
    id: 8500 + n, title: 'History record ' + n, status: 'done', section_id: 3,
    date: null, completed_at: '2021-01-01 10:00:00',
  }))
  await api(page, 'data/import', 'POST', {
    format: 'tasker-backup-v1', mode: 'merge', tables: { tasks, task_tags: [], sections: [], tags: [] },
  })
  await page.reload()
  await page.locator('.view-header select').selectOption('3')
  await page.getByRole('button', { name: 'Show done', exact: true }).click()
  await card(page, 8550).getByRole('button', { name: 'Reopen', exact: true }).click()
  await page.waitForLoadState('networkidle')
  assert.equal((await api(page, 'tasks/8550')).status, 'pending')
  const more = page.getByRole('button', { name: 'Load older completed', exact: true })
  for (let n = 0; n < 3 && await more.isVisible(); n++) {
    await more.click()
    await page.waitForLoadState('networkidle')
  }
  const done = await api(page, 'tasks?kind=planner&status=done&sectionId=3')
  assert.equal(done.length, 50)
  assert.equal(await card(page, 8500).count(), 1, 'The last completion is missing after all pages were loaded.')
})

test('Selecting Inbox before Show done loads older unfiled completions', async t => {
  const page = await visit(t, '#/planner')
  const record = { id: 9201, title: 'Archived inbox item', status: 'done', section_id: null, completed_at: '2021-01-01 09:00:00' }
  await api(page, 'data/import', 'POST', {
    format: 'tasker-backup-v1', mode: 'merge', tables: { tasks: [record], task_tags: [], sections: [], tags: [] },
  })
  await page.reload()
  await page.getByLabel('Filter by section').selectOption({ label: 'Inbox' })
  await page.getByRole('button', { name: 'Show done', exact: true }).click()
  await page.waitForLoadState('networkidle')
  const truth = await api(page, 'tasks?kind=planner&status=done&inbox=true')
  assert.ok(truth.some(row => row.id === record.id))
  assert.equal(await card(page, record.id).count(), 1, 'The selected Inbox history omitted the unfiled completion.')
})
