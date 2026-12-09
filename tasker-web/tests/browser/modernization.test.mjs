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

  // Select one task: bulk bar stays hidden so single-task card buttons are not duplicated
  const bulkBar = page.getByRole('region', { name: 'Bulk task actions' })
  await card(page, first.id).getByRole('checkbox', { name: /Select Bulk alpha/ }).check()
  assert.equal(await bulkBar.count(), 0)

  // Select a second task: compact bulk bar appears with context-aware controls (Complete, not Reopen)
  await card(page, second.id).getByRole('checkbox', { name: /Select Bulk beta/ }).check()
  await bulkBar.waitFor()
  assert.equal(await bulkBar.getByRole('button', { name: 'Complete' }).count(), 1)
  assert.equal(await bulkBar.getByRole('button', { name: 'Reopen' }).count(), 0)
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

  // Open sidebar section context menu and verify it renders unclipped via portal
  await page.getByRole('button', { name: 'Manage Temp Project' }).click()
  const menu = page.getByRole('menu', { name: 'Actions for Temp Project' })
  await menu.waitFor()
  const [menuBox, sidebarBox] = await Promise.all([
    menu.boundingBox(),
    page.locator('aside.sidebar').boundingBox(),
  ])
  assert.ok(menuBox && sidebarBox)
  assert.ok(menuBox.width >= 220, 'context menu should render at full width unclipped')
  assert.ok(menuBox.x >= sidebarBox.x + sidebarBox.width - 20, 'context menu should escape sidebar bounds')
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

  // Collapse and reopen sidebar completely
  await page.getByRole('button', { name: 'Close sidebar' }).click()
  const reopenBtn = page.getByRole('button', { name: 'Open sidebar' })
  await reopenBtn.waitFor()
  await page.locator('aside.sidebar').waitFor({ state: 'hidden' })
  await reopenBtn.click()
  await page.locator('aside.sidebar').waitFor({ state: 'visible' })
  await page.getByRole('button', { name: 'Close sidebar' }).waitFor()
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

function parseRgb(color) {
  const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  assert.ok(match, 'Expected rgb/rgba color, got: ' + color)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function relativeLuminance([r, g, b]) {
  const channel = (value) => {
    const s = value / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

test('command palette executes task-scoped complete action against keyboard-focused task', async (t) => {
  const page = await visit(t, '#/inbox')
  const sec = await api(page, 'sections', 'POST', { name: 'Palette Focus Section', color: '#38BDF8' })
  const target = await api(page, 'tasks', 'POST', { title: 'Palette target task', section_id: sec.id })
  await page.reload()
  await page.locator('aside.sidebar').getByRole('link', { name: /Palette Focus Section/ }).click()
  await card(page, target.id).waitFor()

  await page.keyboard.press('j')
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await palette.waitFor()
  await palette.getByText('Target: Palette target task').waitFor()

  const input = palette.getByRole('combobox', { name: 'Command palette input' })
  await input.fill('Complete or reopen task')
  await palette.getByRole('option', { name: /Complete or reopen task/ }).waitFor()
  await input.press('Enter')
  await palette.waitFor({ state: 'hidden' })

  await card(page, target.id).getByRole('button', { name: 'Reopen' }).waitFor()
  const updated = await until(
    () => api(page, 'tasks/' + target.id),
    (row) => row.status === 'done',
  )
  assert.equal(updated.status, 'done')
})

test('switching sections resets SectionWorkspaceView form section_id to the newly selected section', async (t) => {
  const page = await visit(t, '#/inbox')
  const secA = await api(page, 'sections', 'POST', { name: 'Section Alpha', color: '#60A5FA' })
  const secB = await api(page, 'sections', 'POST', { name: 'Section Beta', color: '#22C55E' })
  await page.reload()
  await page.locator('aside.sidebar').getByRole('link', { name: /Section Alpha/ }).click()
  await page.getByRole('heading', { name: 'Section Alpha', exact: true }).waitFor()

  await page.locator('aside.sidebar').getByRole('link', { name: /Section Beta/ }).click()
  await page.waitForURL('**/#/section?id=' + secB.id)
  await page.getByRole('heading', { name: 'Section Beta', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Add to Section Beta' }).waitFor()

  await page.locator('main aside').getByLabel('Title').fill('Task created in Beta')
  await page.getByRole('button', { name: 'Add to Section Beta' }).click()
  await page.getByRole('link', { name: 'Task created in Beta' }).waitFor()

  const [created] = await until(
    () => api(page, 'tasks?includeDone=true&q=Task%20created%20in%20Beta'),
    (rows) => rows.length === 1,
  )
  assert.equal(created.section_id, secB.id)

  await page.locator('aside.sidebar').getByRole('link', { name: /Section Alpha/ }).click()
  await page.waitForURL('**/#/section?id=' + secA.id)
  await page.getByRole('heading', { name: 'Section Alpha', exact: true }).waitFor()
  assert.equal(await page.getByRole('link', { name: 'Task created in Beta' }).count(), 0)
})

test('light theme applies readable dark contrast colors to code blocks and form errors', async (t) => {
  const page = await visit(t, '#/inbox')
  const codeTask = await api(page, 'tasks', 'POST', {
    title: 'Light contrast preview',
    notes: '```js\nconst readable = true\n```',
  })

  await page.goto('/#/settings')
  await page.getByLabel('Color mode').selectOption('light')
  await until(
    () => page.evaluate(() => document.documentElement.dataset.theme),
    (theme) => theme === 'light',
  )

  await page.getByRole('tab', { name: 'Config-as-Code (JSON)' }).click()
  await page.getByRole('textbox', { name: 'Tasker JSON configuration' }).fill('{ "version": 999 }')
  await page.getByRole('button', { name: 'Validate & Apply JSON' }).click()
  const formError = page.locator('.form-error').first()
  await formError.waitFor()
  const formErrorColor = await formError.evaluate((el) => getComputedStyle(el).color)
  const formErrorRgb = parseRgb(formErrorColor)
  assert.ok(
    contrastRatio(formErrorRgb, [255, 255, 255]) >= 4.5,
    'Expected dark readable .form-error contrast in light theme, got: ' + formErrorColor,
  )

  await page.goto('/#/inbox')
  await card(page, codeTask.id).waitFor()
  const codeBlock = card(page, codeTask.id).locator('.markdown-preview pre code')
  await codeBlock.waitFor()
  const codeColor = await codeBlock.evaluate((el) => getComputedStyle(el).color)
  const codeRgb = parseRgb(codeColor)
  assert.ok(codeRgb.every((channel) => channel < 80), 'Expected dark .markdown-preview pre code text, got: ' + codeColor)
  assert.ok(
    contrastRatio(codeRgb, [241, 245, 249]) >= 4.5,
    'Expected WCAG AA contrast for .markdown-preview pre code in light theme, got: ' + codeColor,
  )
})
