import assert from 'node:assert/strict'
import test from 'node:test'
import { api, card, visit } from './fixtures.mjs'

// The fixture shares D1 between tests. Present an empty initial planner to this
// tab only, then let all captures and targeted refreshes use the real API.
async function emptyWorkspace(page) {
  await page.route(/\/api\/tasks\?/, async route => {
    const params = new URL(route.request().url()).searchParams
    if (params.get('kind') === 'planner' && params.has('completedSince')) {
      return route.fulfill({ json: { data: [] } })
    }
    return route.continue()
  })
  await page.reload()
  const strip = page.getByRole('region', { name: 'Quickstart' })
  await strip.waitFor()
  return strip
}

test('first-run capture respects keymap overrides and disappears after saving', async t => {
  const page = await visit(t, '#/inbox', { viewport: { width: 320, height: 720 } })
  await page.evaluate(() => localStorage.setItem('tasker.config.v1', JSON.stringify({
    version: 1, keybindingProfile: 'i3', keybindings: { 'task.quickAdd': 'Alt+Q', 'pane.toggleSplit': null },
  })))
  const strip = await emptyWorkspace(page)
  assert.deepEqual(await strip.locator('kbd').allTextContents(), ['Alt+Q', 'Alt+D', '?'])
  assert.ok(await strip.evaluate(el => el.scrollWidth <= el.clientWidth))
  const dismiss = await strip.getByRole('button', { name: 'Dismiss quickstart' }).boundingBox()
  assert.ok(dismiss.width >= 32 && dismiss.height >= 32)
  await strip.getByRole('button', { name: 'Add first task' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Quick add task' })
  await dialog.getByLabel('Title').fill('First keyboard capture !high')
  await dialog.getByRole('button', { name: 'Add task' }).press('Enter')
  await dialog.waitFor({ state: 'hidden' })
  await strip.waitFor({ state: 'hidden' })
  const [created] = await api(page, 'tasks?q=First%20keyboard%20capture')
  assert.equal(created.priority, 'high')
  await card(page, created.id).waitFor()
})

test('quickstart dismissal survives reload and navigation in an empty workspace', async t => {
  const page = await visit(t, '#/today')
  const strip = await emptyWorkspace(page)
  await strip.getByRole('button', { name: 'Dismiss quickstart' }).click()
  await strip.waitFor({ state: 'hidden' })
  await page.goto('/#/inbox')
  await page.reload()
  await page.getByRole('heading', { name: 'Quick capture', exact: true, level: 2 }).waitFor()
  assert.equal(await strip.count(), 0)
})

test('S files a focused task or selection and Alt+S persists sidebar visibility', async t => {
  const page = await visit(t, '#/inbox')
  const section = await api(page, 'sections', 'POST', { name: 'Keyboard filing' })
  const tasks = await Promise.all(['single', 'batch A', 'batch B'].map(title =>
    api(page, 'tasks', 'POST', { title: 'Keyboard filing ' + title })))
  await page.reload()
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  async function file(item) {
    await card(page, item.id).press('s')
    const input = palette.getByRole('combobox')
    await input.waitFor()
    assert.ok(await input.evaluate(el => document.activeElement === el))
    await input.fill('Keyboard filing')
    await input.press('Enter')
    await palette.waitFor({ state: 'hidden' })
    assert.equal((await api(page, 'tasks/' + item.id)).section_id, section.id)
  }
  await file(tasks[0])
  for (const item of tasks.slice(1)) await card(page, item.id).press('x')
  await file(tasks[1])
  assert.equal((await api(page, 'tasks/' + tasks[2].id)).section_id, section.id)
  await page.keyboard.press('Alt+s')
  const reopen = page.getByRole('button', { name: 'Open sidebar' })
  await reopen.waitFor()
  await page.reload()
  await reopen.waitFor()
  assert.match(await reopen.getAttribute('title'), /Alt\+S/)
  await page.keyboard.press('Alt+s')
  await page.getByRole('button', { name: 'Close sidebar' }).waitFor()
})

test('shortcut help changes profile live, persists the choice and opens customization', async t => {
  const page = await visit(t, '#/inbox')
  await page.getByRole('heading', { name: 'Quick capture', exact: true, level: 2 }).waitFor()
  await page.keyboard.press('?')
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  const profiles = help.getByRole('group', { name: 'Switch keymap profile' })
  await profiles.getByRole('button', { name: 'Vim' }).press('Enter')
  assert.equal(await profiles.getByRole('button', { name: 'Vim' }).getAttribute('aria-pressed'), 'true')
  assert.equal(await help.locator('.shortcut-row').filter({ hasText: 'Quick add task' }).locator('kbd').textContent(), 'O')
  await page.keyboard.press('Escape')
  await page.reload()
  await page.getByRole('heading', { name: 'Quick capture', exact: true, level: 2 }).waitFor()
  await page.keyboard.press('o')
  await page.getByRole('dialog', { name: 'Quick add task' }).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('?')
  await help.getByRole('button', { name: 'Customize' }).press('Enter')
  await page.waitForURL(/#\/shortcuts$/)
  await page.getByRole('button', { name: 'Rebind Quick add task' }).waitFor()
})

test('calendar arrows move by days and weeks across month boundaries without consuming modified keys', async t => {
  const page = await visit(t, '#/calendar?date=2028-05-01')
  const day = date => page.getByRole('button', { name: date, exact: true })
  await day('2028-05-01').focus()
  for (const [key, date] of [
    ['ArrowLeft', '2028-04-30'], ['ArrowRight', '2028-05-01'], ['ArrowUp', '2028-04-24'],
    ['ArrowDown', '2028-05-01'], ['Shift+ArrowDown', '2028-05-01'],
  ]) {
    await page.keyboard.press(key)
    assert.equal(await day(date).getAttribute('aria-pressed'), 'true')
    assert.ok(await day(date).evaluate(el => el === document.activeElement))
  }
})
