import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { api, card, until, visit } from './fixtures.mjs'

async function inbox(t, titles) {
  const page = await visit(t, '#/inbox')
  const ids = new Map()
  for (const title of titles) {
    const { id } = await api(page, 'tasks', 'POST', { title })
    ids.set(title, id)
  }
  await page.reload()
  for (const id of ids.values()) await card(page, id).waitFor()
  const dialog = page.getByRole('dialog', { name: 'Inbox triage', exact: true })
  const current = dialog.getByRole('heading', { level: 3 })
  const read = title => api(page, 'tasks/' + ids.get(title))
  return { page, dialog, current, read }
}

test('Inbox triage advances after each mark, schedules only marked tasks and undoes the batch in one step', async t => {
  const titles = ['Review the release notes', 'Check the migration guide', 'Send the weekly update']
  const { page, dialog, current, read } = await inbox(t, titles)
  await page.keyboard.press('Alt+i')
  await dialog.waitFor()
  const first = await current.innerText()
  assert.ok(titles.includes(first))
  await page.keyboard.press('x')
  const second = await until(() => current.innerText(), title => titles.includes(title) && title !== first)
  if (process.env.TASKER_SHOTS) {
    await mkdir(process.env.TASKER_SHOTS, { recursive: true })
    await page.screenshot({ path: join(process.env.TASKER_SHOTS, 'triage.png'), animations: 'disabled' })
  }
  await page.keyboard.press('x')
  const remaining = titles.find(title => title !== first && title !== second)
  await dialog.getByRole('heading', { level: 3, name: remaining, exact: true }).waitFor()

  const today = await page.evaluate(() => new Date().toISOString().slice(0, 10))
  const dates = async () => Promise.all([first, second, remaining].map(async title => (await read(title)).date))
  await page.keyboard.press('t')
  const scheduled = await until(dates, values => values[0] === today && values[1] === today)
  assert.deepEqual(scheduled, [today, today, null])
  await page.waitForLoadState('networkidle')
  await page.keyboard.press('Control+z')
  await until(dates, values => values.every(value => value === null))
  await until(() => current.innerText(), title => title === first || title === second)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
})

test('Palette triage files a task, tags the next and finishes the queue without leaking input shortcuts', async t => {
  const titles = ['Check the draft', 'Confirm the deadline']
  const { page, dialog, current, read } = await inbox(t, titles)
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  const query = palette.getByRole('combobox')
  await query.fill('>Triage inbox')
  await palette.getByRole('option', { name: /Triage inbox/i }).waitFor()
  await query.press('Enter')
  await dialog.waitFor()
  const first = await current.innerText()
  assert.ok(titles.includes(first))
  const next = titles.find(title => title !== first)
  await page.keyboard.press('s')
  const section = dialog.getByRole('combobox', { name: 'File in section', exact: true })
  await until(() => section.evaluate(el => document.activeElement === el), Boolean)
  await section.selectOption('1')
  await dialog.getByRole('heading', { level: 3, name: next, exact: true }).waitFor()
  assert.equal((await read(first)).section_id, 1)

  const tag = dialog.getByLabel('Tag name', { exact: true })
  await tag.pressSequentially('next steps')
  await tag.press('Enter')
  await dialog.getByText('Queue complete', { exact: true }).waitFor()
  const tagged = await read(next)
  assert.deepEqual(JSON.parse(tagged.tags).map(item => item.name), ['next steps'])
  assert.deepEqual([tagged.section_id, tagged.date, tagged.status], [null, null, 'pending'])
  assert.deepEqual(JSON.parse((await read(first)).tags), [])
})
