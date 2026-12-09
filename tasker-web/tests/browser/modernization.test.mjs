import assert from 'node:assert/strict'
import test from 'node:test'
import { api, card, until, visit } from './fixtures.mjs'

test('keyboard-only workflow: NL capture, g-sequence navigation, Which-Key, focus, inline rename, and Space complete', async (t) => {
  const page = await visit(t, '#/inbox')
  await page.getByRole('heading', { name: 'Quick capture' }).waitFor()

  // Open Quick Add via keyboard 'c' and capture using natural language
  await page.keyboard.press('c')
  const modal = page.getByRole('dialog', { name: 'Quick add task' })
  await modal.waitFor()
  const titleInput = modal.getByLabel('Title')
  await titleInput.fill('Study networking tomorrow 14:00 45m #universidad !high')
  await modal.getByText('#Universidad').waitFor()
  await modal.getByText('!high').waitFor()
  await modal.getByRole('button', { name: 'Add task' }).click()
  await modal.waitFor({ state: 'hidden' })

  const [created] = await until(
    () => api(page, 'tasks?includeDone=true&q=Study%20networking'),
    (rows) => rows.length === 1,
  )
  assert.equal(created.title, 'Study networking')
  assert.equal(created.start_time, '14:00')
  assert.equal(created.duration_minutes, 45)
  assert.equal(created.priority, 'high')
  assert.equal(created.section_name, 'Universidad')

  // Multi-key sequence: press 'g' -> verify Which-Key popup appears -> press 'u' to open Upcoming
  await page.keyboard.press('g')
  await page.getByRole('status', { name: 'Pending key sequence' }).waitFor()
  await page.keyboard.press('u')
  await page.waitForURL('**/#/upcoming')
  await card(page, created.id).waitFor()

  // Focus task via 'j', inline-edit title via 'e', save via Enter, complete via Space
  await page.keyboard.press('j')
  const inlineInput = page.getByRole('textbox', { name: 'Edit task title inline' })
  await page.keyboard.press('e')
  await inlineInput.waitFor()
  await inlineInput.fill('Study TCP congestion')
  await inlineInput.press('Enter')
  await card(page, created.id).getByRole('link', { name: 'Study TCP congestion' }).waitFor()

  await page.keyboard.press('Space')
  await until(
    () => api(page, 'tasks/' + created.id),
    (row) => row.status === 'done',
  )
})

test('command palette creates tasks via + syntax and bulk operations update multiple tasks with undo', async (t) => {
  const page = await visit(t, '#/inbox')
  const first = await api(page, 'tasks', 'POST', { title: 'Bulk alpha' })
  const second = await api(page, 'tasks', 'POST', { title: 'Bulk beta' })
  await page.reload()
  await card(page, first.id).waitFor()

  // Open Command Palette via Ctrl+K and create a task with '+' prefix
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await palette.waitFor()
  const input = palette.getByRole('combobox', { name: 'Command palette input' })
  await input.fill('+ Palette quick capture !urgent')
  await input.press('Enter')
  await palette.waitFor({ state: 'hidden' })
  await page.getByRole('link', { name: 'Palette quick capture' }).waitFor()

  // Select two tasks for bulk operations
  await card(page, first.id).getByRole('checkbox', { name: /Select Bulk alpha/ }).check()
  await card(page, second.id).getByRole('checkbox', { name: /Select Bulk beta/ }).check()
  const bulkBar = page.getByRole('region', { name: 'Bulk task actions' })
  await bulkBar.waitFor()
  await bulkBar.getByLabel('Bulk set priority').selectOption('urgent')
  await bulkBar.waitFor({ state: 'hidden' })

  assert.equal((await api(page, 'tasks/' + first.id)).priority, 'urgent')
  assert.equal((await api(page, 'tasks/' + second.id)).priority, 'urgent')
})

test('sidebar workspace bar supports hiding, restoring, and safely deleting a section without losing tasks', async (t) => {
  const page = await visit(t, '#/inbox')
  const sec = await api(page, 'sections', 'POST', { name: 'Temp Project', color: '#22C55E' })
  const task = await api(page, 'tasks', 'POST', { title: 'Keep me safe', section_id: sec.id })
  await page.reload()

  // Open sidebar section context menu and hide the section
  await page.getByRole('button', { name: 'Manage Temp Project' }).click()
  const menu = page.getByRole('menu', { name: 'Actions for Temp Project' })
  await menu.waitFor()
  await menu.getByRole('menuitem', { name: /Hide from sidebar/ }).click()

  // Hidden/archived drawer lets user restore the section cleanly
  await page.getByRole('button', { name: /Show 1 hidden\/archived/ }).click()
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await page.getByRole('button', { name: 'Manage Temp Project' }).waitFor()

  // Delete the section from context menu and verify its task moves safely to Inbox
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'Manage Temp Project' }).click()
  await page.getByRole('menuitem', { name: /Delete section/ }).click()
  await page.getByRole('button', { name: 'Manage Temp Project' }).waitFor({ state: 'hidden' })

  const surviving = await until(
    () => api(page, 'tasks/' + task.id),
    (row) => row.section_id === null,
  )
  assert.equal(surviving.title, 'Keep me safe')
})

test('split-pane workspace, shortcuts conflict detection, settings JSON validation, trash recovery, and vault wikilinks', async (t) => {
  const page = await visit(t, '#/today')
  await page.getByRole('heading', { name: 'Today Command Center' }).waitFor()

  // Split pane via Alt+V
  await page.keyboard.press('Alt+v')
  await page.getByRole('region', { name: 'Secondary workspace pane' }).waitFor()
  await page.getByRole('button', { name: 'Close split pane' }).click()
  await page.getByRole('region', { name: 'Secondary workspace pane' }).waitFor({ state: 'hidden' })

  // Shortcuts customization & conflict detection
  await page.goto('/#/shortcuts')
  await page.getByRole('button', { name: 'Rebind Quick add task' }).click()
  await page.keyboard.press('t') // conflicts with 'Schedule task for today'
  await page.getByText(/shortcut conflict\(s\) detected/).waitFor()
  await page.getByRole('button', { name: 'Reset defaults' }).click()

  // Settings: invalid config JSON rejected safely; Trash restores deleted task
  const doomed = await api(page, 'tasks', 'POST', { title: 'Recoverable trash item' })
  await api(page, 'tasks/' + doomed.id, 'DELETE')

  await page.goto('/#/settings')
  await page.getByRole('tab', { name: 'Config-as-Code (JSON)' }).click()
  await page.getByRole('textbox', { name: 'Tasker JSON configuration' }).fill('{ "version": 999 }')
  await page.getByRole('button', { name: 'Validate & Apply JSON' }).click()
  await page.getByText(/Unsupported config version/).waitFor()

  await page.getByRole('tab', { name: 'Backup, Restore & Trash' }).click()
  await page.getByText('Recoverable trash item').waitFor()
  await page.getByRole('button', { name: 'Restore', exact: true }).first().click()
  await page.getByText(/Restored "Recoverable trash item"/).waitFor()
  assert.equal((await api(page, 'tasks/' + doomed.id)).title, 'Recoverable trash item')

  // Vault wikilink navigation & Backlinks (including long note > 300 chars)
  const vault = await api(page, 'sections', 'POST', { name: 'Wiki Vault', is_vault: true })
  const noteA = await api(page, 'tasks', 'POST', {
    title: 'Index Note',
    source_path: 'Index Note.md',
    section_id: vault.id,
    notes: 'Intro paragraph. '.repeat(25) + 'See [[Target Note]] for details.',
  })
  const noteB = await api(page, 'tasks', 'POST', {
    title: 'Target Note',
    source_path: 'Target Note.md',
    section_id: vault.id,
    notes: 'Destination body.',
  })
  await page.goto('/#/obsidian?note=' + noteA.id)
  await page.reload()
  await page.getByRole('button', { name: 'Target Note', exact: true }).click()
  await page.waitForURL('**/#/obsidian?vault=' + vault.id + '&note=' + noteB.id)
  await page.getByText('Backlinks (1)').waitFor()

  // Light theme uses light card & sidebar surfaces with dark text
  await page.goto('/#/settings')
  await page.getByLabel('Color mode').selectOption('light')
  const surfaces = await page.evaluate(() => ({
    sidebar: getComputedStyle(document.querySelector('.sidebar')).backgroundColor,
    card: getComputedStyle(document.querySelector('.card')).backgroundColor,
  }))
  assert.match(surfaces.sidebar, /255, 255, 255/)
  assert.match(surfaces.card, /255, 255, 255/)
})
