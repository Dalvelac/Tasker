import assert from 'node:assert/strict'
import test from 'node:test'
import { api, visit, unavailable } from './fixtures.mjs'

test('Retrying a batch after reload does not extend Replace to a new collision', async t => {
  const page = await visit(t, '#/obsidian')
  const vault = await api(page, 'sections', 'POST', { name: 'Retry conflict', is_vault: true })
  const add = name => api(page, 'tasks', 'POST', {
    section_id: vault.id, title: name, kind: 'note', source_path: name + '.md', notes: name + ' local', create_only: true,
  })
  const first = await add('Alpha')
  await page.goto('/#/obsidian?vault=' + vault.id)
  await page.reload()
  const toolbar = page.locator('.obsidian-vault__toolbar')
  const files = ['Alpha', 'Bravo'].map(name => ({
    name: name + '.md', mimeType: 'text/markdown', buffer: Buffer.from(name + ' imported'),
  }))
  const chooseFiles = () => toolbar.locator('input[aria-label="Add files"]').setInputFiles(files)
  const block = async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON().source_path === 'Bravo.md')
      return route.fulfill(unavailable)
    return route.continue()
  }
  await page.route('**/api/tasks', block)
  await chooseFiles()
  await toolbar.getByRole('button', { name: 'Replace', exact: true }).click()
  await toolbar.getByRole('button', { name: 'Retry remaining files' }).waitFor()
  assert.equal((await api(page, 'tasks/' + first.id)).notes, 'Alpha imported')
  await page.unroute('**/api/tasks', block)
  const second = await add('Bravo')
  await page.reload()
  await page.waitForLoadState('networkidle')
  await chooseFiles()
  await toolbar.locator('.obsidian-dropzone__message').waitFor()
  await page.waitForLoadState('networkidle')
  const after = await api(page, 'tasks/' + second.id)
  assert.equal(after.notes, 'Bravo local', 'Replace was approved before Bravo.md existed. Re-prompt on this new conflict.')
  await toolbar.getByRole('button', { name: 'Keep both' }).click()
  await toolbar.getByText(/renamed to keep both/).waitFor()
  const rows = await api(page, 'tasks?kind=vault&includeDone=true&sectionId=' + vault.id)
  assert.deepEqual(rows.map(row => row.notes).sort(), ['Alpha imported', 'Bravo imported', 'Bravo local'])
})
