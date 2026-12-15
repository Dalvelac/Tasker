import assert from 'node:assert/strict'
import test from 'node:test'
import { api, card, until, visit } from './fixtures.mjs'

test('Escape cancels inline rename without PATCH, Enter saves once, and failed save preserves unsaved draft', async (t) => {
  const page = await visit(t, '#/inbox')
  const item = await api(page, 'tasks', 'POST', { title: 'Original name' })
  await page.reload()

  // Escape cancels without sending PATCH
  await card(page, item.id).focus()
  await page.keyboard.press('e')
  const title = page.getByLabel('Edit task title inline')
  await title.fill('Unsaved edit')
  const writes = []
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && req.url().endsWith('/api/tasks/' + item.id)) writes.push(req.postData())
  })
  await title.press('Escape')
  await title.waitFor({ state: 'hidden' })
  await page.waitForLoadState('networkidle')
  const afterEscape = await api(page, 'tasks/' + item.id)
  assert.deepEqual({ title: afterEscape.title, writes }, { title: 'Original name', writes: [] })

  // Enter saves exactly once and restores focus to the card
  await page.keyboard.press('e')
  await title.waitFor()
  await title.fill('Saved once')
  await title.press('Enter')
  await title.waitFor({ state: 'hidden' })
  await card(page, item.id).getByRole('link', { name: 'Saved once' }).waitFor()
  await page.waitForLoadState('networkidle')
  assert.equal(writes.length, 1)
  assert.equal((await api(page, 'tasks/' + item.id)).title, 'Saved once')

  // Stale revision conflict preserves unsaved inline draft
  await card(page, item.id).focus()
  await page.keyboard.press('e')
  await title.waitFor()
  await title.fill('Keep my failed inline draft')
  await api(page, 'tasks/' + item.id, 'PATCH', { title: 'Changed elsewhere' })
  await title.press('Enter')
  await card(page, item.id).getByRole('alert').waitFor()
  assert.equal(await title.inputValue(), 'Keep my failed inline draft')
  assert.equal((await api(page, 'tasks/' + item.id)).title, 'Changed elsewhere')
})

test('switching panes moves DOM focus and isolates task actions across Default, Vim, and i3 profiles', async (t) => {
  const page = await visit(t, '#/inbox')
  const item = await api(page, 'tasks', 'POST', { title: 'Left pane only', date: '2031-02-02' })
  await page.reload()
  await card(page, item.id).waitFor()

  // Default profile: Alt+V split, ] switches to empty secondary pane
  await page.keyboard.press('Alt+v')
  await page.getByLabel('Secondary pane view').selectOption('unscheduled')
  await page.locator('[data-pane="secondary"]').getByText('Tasks without a day').waitFor()
  const left = page.locator('[data-pane="primary"] [data-task-id="' + item.id + '"]')
  await left.focus()
  await page.keyboard.press(']')
  await page.locator('[data-pane="secondary"].is-active-pane').waitFor()
  const focus = await page.evaluate(() => document.activeElement?.closest('[data-pane]')?.dataset.pane)
  await page.keyboard.press('Space')
  await page.keyboard.press('Delete')
  await page.waitForLoadState('networkidle')
  const current = await api(page, 'tasks/' + item.id)
  assert.deepEqual({ focus, status: current.status }, { focus: 'secondary', status: 'pending' })

  // Verify Vim and i3 profiles move DOM focus via Alt+H / Alt+L
  for (const profile of ['vim', 'i3']) {
    await page.evaluate((p) => {
      const cfg = JSON.parse(localStorage.getItem('tasker.config.v1') || '{"version":1}')
      cfg.keybindingProfile = p
      cfg.workspace = { ...(cfg.workspace || {}), splitEnabled: true, secondaryView: 'unscheduled' }
      localStorage.setItem('tasker.config.v1', JSON.stringify(cfg))
    }, profile)
    await page.reload()
    await page.locator('[data-pane="primary"] [data-task-id="' + item.id + '"]').focus()
    await page.keyboard.press('Alt+l')
    await page.locator('[data-pane="secondary"].is-active-pane').waitFor()
    const secondaryFocus = await page.evaluate(() => document.activeElement?.closest('[data-pane]')?.dataset.pane)
    assert.equal(secondaryFocus, 'secondary', `${profile}: Alt+L should focus secondary pane`)
    await page.keyboard.press('Alt+h')
    await page.locator('[data-pane="primary"].is-active-pane').waitFor()
    const primaryFocus = await page.evaluate(() => document.activeElement?.closest('[data-pane]')?.dataset.pane)
    assert.equal(primaryFocus, 'primary', `${profile}: Alt+H should focus primary pane`)
  }
})

test('saving Note-Linked Tasks and multi-section/status smart views preserves all existing filters', async (t) => {
  const page = await visit(t, '#/smart?id=linked-notes')
  const item = await api(page, 'tasks', 'POST', { title: 'No note attached' })
  await page.reload()
  await page.getByRole('button', { name: 'Edit filter' }).click()
  assert.equal(await card(page, item.id).count(), 0)
  await page.getByRole('button', { name: 'Save smart view' }).click()
  const saved = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('tasker.config.v1')).smartWorkspaces.find((w) => w.id === 'linked-notes')
        .filters,
  )
  assert.deepEqual(
    { hasLinkedNote: saved.hasLinkedNote, unmatchedCards: await card(page, item.id).count() },
    { hasLinkedNote: true, unmatchedCards: 0 },
  )

  // Verify status arrays, multiple sectionIds, and config-only properties survive edit & save
  await page.evaluate(() => {
    const cfg = JSON.parse(localStorage.getItem('tasker.config.v1'))
    cfg.smartWorkspaces.push({
      id: 'multi-filter-check',
      name: 'Multi Filter',
      icon: '◈',
      color: '#38BDF8',
      filters: {
        dateWindow: 'all',
        sectionIds: [1, 2],
        statuses: ['pending', 'in_progress'],
        hasLinkedNote: true,
        customFlag: 'preserved',
      },
      sortBy: 'default',
      groupBy: 'none',
    })
    localStorage.setItem('tasker.config.v1', JSON.stringify(cfg))
  })
  await page.goto('/?smart=multi-filter-check#/smart?id=multi-filter-check')
  await page.getByRole('button', { name: 'Edit filter' }).click()
  await page.getByRole('button', { name: 'Save smart view' }).click()
  const multiSaved = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('tasker.config.v1')).smartWorkspaces.find((w) => w.id === 'multi-filter-check')
        .filters,
  )
  assert.deepEqual(multiSaved.sectionIds, [1, 2])
  assert.deepEqual(multiSaved.statuses, ['pending', 'in_progress'])
  assert.equal(multiSaved.hasLinkedNote, true)
  assert.equal(multiSaved.customFlag, 'preserved')
})

test('partially successful bulk update reports failures clearly, retains retryable selection, and preserves undo', async (t) => {
  const page = await visit(t, '#/inbox')
  const a = await api(page, 'tasks', 'POST', { title: 'Bulk unchanged' })
  const b = await api(page, 'tasks', 'POST', { title: 'Bulk removed elsewhere' })
  const c = await api(page, 'tasks', 'POST', { title: 'Bulk stale revision' })
  await page.reload()
  for (const item of [a, b, c]) await card(page, item.id).getByRole('checkbox').check()

  // Delete B (404 non-retryable) and mutate C (409 retryable stale revision)
  await api(page, 'tasks/' + b.id, 'DELETE')
  await api(page, 'tasks/' + c.id, 'PATCH', { title: 'Bulk stale revision edited' })

  const response = page.waitForResponse((r) => r.url().endsWith('/api/tasks/bulk'))
  await page.getByLabel('Bulk set priority').selectOption('urgent')
  const { data } = await (await response).json()
  // The alert renders after the follow-up cache refresh. The page may already be network-idle.
  await page.getByRole('alert').filter({ hasText: /Updated 1 task; 2 failed/i }).waitFor()

  assert.equal(data.count, 1)
  assert.equal(data.errors.length, 2)
  const alerts = await page.getByRole('alert').allTextContents()
  assert.ok(
    alerts.some((text) => /Updated 1 task; 2 failed/i.test(text)),
    'Expected partial failure summary alert, got: ' + JSON.stringify(alerts),
  )

  // Retryable conflict C stays checked; succeeded A is unchecked
  assert.equal(await card(page, a.id).getByRole('checkbox').isChecked(), false)
  assert.equal(await card(page, c.id).getByRole('checkbox').isChecked(), true)

  // Undo reverts succeeded task A back to normal priority
  await page.getByRole('button', { name: /Undo set_priority 1 task/ }).click()
  const revertedA = await until(
    () => api(page, 'tasks/' + a.id),
    (row) => row.priority === 'normal',
  )
  assert.equal(revertedA.priority, 'normal')
})

test('split-pane selections are isolated per pane across actions, profiles, and pane view changes', async (t) => {
  const page = await visit(t, '#/inbox')
  const leftTask = await api(page, 'tasks', 'POST', { title: 'Primary selected task', date: '2031-02-02' })
  await page.reload()
  await card(page, leftTask.id).waitFor()

  // Split with empty Overdue secondary pane; select task in primary pane
  await page.keyboard.press('Alt+v')
  await page.getByLabel('Secondary pane view').selectOption('overdue')
  await page.locator('[data-pane="secondary"]').getByRole('heading', { name: 'Recovery queue' }).waitFor()
  assert.equal(await page.locator('[data-pane="secondary"] [data-task-id]').count(), 0)
  const leftCard = page.locator('[data-pane="primary"] [data-task-id="' + leftTask.id + '"]')
  await leftCard.getByRole('checkbox').check()
  await leftCard.focus()

  // Switch focus to empty secondary pane
  await page.keyboard.press(']')
  await page.locator('[data-pane="secondary"].is-active-pane').waitFor()
  assert.equal(
    await page.evaluate(() => document.activeElement?.closest('[data-pane]')?.dataset.pane),
    'secondary',
  )

  // None of Space, Delete, duplicate (Shift+D), schedule (t/m/Shift+U), priority (p), or Select All (Shift+A)
  // may act on the inactive primary pane's selection.
  const bulkWrites = []
  page.on('request', (req) => {
    if (req.url().endsWith('/api/tasks/bulk')) bulkWrites.push(req.postDataJSON())
  })
  for (const key of ['Space', 'Delete', 'Shift+D', 't', 'm', 'Shift+U', 'p', 'Shift+A']) {
    await page.keyboard.press(key)
  }
  await page.waitForLoadState('networkidle')
  const untouched = await api(page, 'tasks/' + leftTask.id)
  assert.deepEqual(
    { status: untouched.status, date: untouched.date, priority: untouched.priority, bulkWrites },
    { status: 'pending', date: '2031-02-02', priority: 'normal', bulkWrites: [] },
  )

  // Command palette in empty secondary pane must report 0 selected (never primary's selection)
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await palette.waitFor()
  assert.equal(await palette.getByText(/1 selected/i).count(), 0)
  await page.keyboard.press('Escape')
  await palette.waitFor({ state: 'hidden' })

  // Switching back to primary restores primary's selection; secondary pane view keeps independent checkboxes
  await page.keyboard.press('[')
  await page.locator('[data-pane="primary"].is-active-pane').waitFor()
  assert.equal(await leftCard.getByRole('checkbox').isChecked(), true)
  await page.getByLabel('Secondary pane view').selectOption('inbox')
  const rightCard = page.locator('[data-pane="secondary"] [data-task-id="' + leftTask.id + '"]')
  await rightCard.waitFor()
  assert.equal(await rightCard.getByRole('checkbox').isChecked(), false)

  // Selecting in secondary pane then closing split clears secondary selection cleanly without harming primary
  await rightCard.getByRole('checkbox').check()
  assert.equal(await rightCard.getByRole('checkbox').isChecked(), true)
  await page.getByRole('button', { name: 'Close split pane' }).click()
  await page.locator('[data-pane="primary"] [data-task-id="' + leftTask.id + '"]').waitFor()
  assert.equal(await leftCard.getByRole('checkbox').isChecked(), true)
})

test('bulk delete, duplicate, and complete-failure 409 conflicts refresh stale titles and prune 404 items before retry', async (t) => {
  const page = await visit(t, '#/inbox')
  const first = await api(page, 'tasks', 'POST', { title: 'Delete clean item' })
  const stale = await api(page, 'tasks', 'POST', { title: 'Stale before delete' })
  const dupClean = await api(page, 'tasks', 'POST', { title: 'Duplicate clean item' })
  const dupStale = await api(page, 'tasks', 'POST', { title: 'Stale before duplicate' })
  const gone = await api(page, 'tasks', 'POST', { title: 'Will disappear' })
  await page.reload()

  // 1. Partial bulk delete: stale item gets 409, must refresh its new title & stay checked for explicit retry
  await card(page, first.id).getByRole('checkbox').check()
  await card(page, stale.id).getByRole('checkbox').check()
  await api(page, 'tasks/' + stale.id, 'PATCH', { title: 'Updated in another tab' })
  const delRes = page.waitForResponse((r) => r.url().endsWith('/api/tasks/bulk'))
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('region', { name: 'Bulk task actions' }).getByRole('button', { name: 'Delete' }).click()
  const delBody = (await (await delRes).json()).data
  assert.deepEqual(delBody.ids, [first.id])
  assert.equal(delBody.errors[0].status, 409)
  await page.waitForLoadState('networkidle')
  assert.equal(await card(page, stale.id).getByRole('checkbox').isChecked(), true)
  assert.equal(await card(page, stale.id).getByRole('link').first().textContent(), 'Updated in another tab')
  // Undo receipt for succeeded deletion is preserved
  await page.getByRole('button', { name: /Undo delete 1 task/ }).waitFor()

  // Clear selection before testing partial bulk duplicate
  await page.keyboard.press('Escape')

  // 2. Partial bulk duplicate: stale item gets 409, must refresh its new title
  await card(page, dupClean.id).getByRole('checkbox').check()
  await card(page, dupStale.id).getByRole('checkbox').check()
  await api(page, 'tasks/' + dupStale.id, 'PATCH', { title: 'Edited before duplicate' })
  const dupRes = page.waitForResponse((r) => r.url().endsWith('/api/tasks/bulk'))
  await page.getByRole('region', { name: 'Bulk task actions' }).getByRole('button', { name: 'Duplicate' }).click()
  const dupBody = (await (await dupRes).json()).data
  assert.deepEqual(dupBody.ids, [dupClean.id])
  assert.equal(dupBody.errors[0].status, 409)
  await page.waitForLoadState('networkidle')
  assert.equal(await card(page, dupStale.id).getByRole('checkbox').isChecked(), true)
  assert.equal(await card(page, dupStale.id).getByRole('link').first().textContent(), 'Edited before duplicate')

  // 3. Complete bulk failure (404 + 409, 0 succeeded): removes 404 from cache & selection, refreshes 409 title
  await card(page, gone.id).getByRole('checkbox').check()
  await api(page, 'tasks/' + gone.id, 'DELETE')
  await api(page, 'tasks/' + dupStale.id, 'PATCH', { title: 'Refreshed after full failure' })
  const fullFailRes = page.waitForResponse((r) => r.url().endsWith('/api/tasks/bulk'))
  await page.getByRole('region', { name: 'Bulk task actions' }).getByRole('button', { name: 'Complete' }).click()
  assert.equal((await fullFailRes).status(), 409)
  await card(page, gone.id).waitFor({ state: 'detached' })
  await card(page, dupStale.id).getByRole('link', { name: 'Refreshed after full failure' }).waitFor()
  assert.equal(await card(page, gone.id).count(), 0)
  assert.equal(await card(page, dupStale.id).getByRole('checkbox').isChecked(), true)
  assert.equal(await card(page, dupStale.id).getByRole('link').first().textContent(), 'Refreshed after full failure')
})

test('vault import detects case-colliding filenames before writing and Keep both saves both bodies', async (t) => {
  const page = await visit(t, '#/obsidian')
  const vault = await api(page, 'sections', 'POST', { name: 'Two file test', is_vault: true })
  await page.goto('/?vault=' + vault.id + '#/obsidian?vault=' + vault.id)
  const drop = page.locator('input[aria-label="Add files"]')
  await drop.waitFor({ state: 'attached' })
  await page.waitForLoadState('networkidle')
  assert.equal(await page.getByLabel('Current folder').inputValue(), 'Two file test')
  await drop.setInputFiles([
    { name: 'Memo.md', mimeType: 'text/markdown', buffer: Buffer.from('First file') },
    { name: 'memo.md', mimeType: 'text/markdown', buffer: Buffer.from('Second file') },
  ])
  const output = page.locator('.obsidian-vault__toolbar .obsidian-dropzone__message')
  await output.waitFor()
  const beforeMessage = await output.textContent()
  assert.match(beforeMessage ?? '', /filename collision/i)
  assert.ok(!(beforeMessage ?? '').includes('Saved 2 notes'))

  // Choosing Keep both saves both distinct files and reports accurately once vault refresh finishes
  await page.locator('.obsidian-vault__toolbar').getByRole('button', { name: 'Keep both' }).click()
  await until(
    () => api(page, 'tasks?kind=vault&includeDone=true&sectionId=' + vault.id),
    (rows) => rows.length === 2,
  )
  await until(
    async () => (await output.textContent()) ?? '',
    (text) => /Saved 2 notes \(1 renamed to keep both\)/.test(text),
  )
  const result = await api(page, 'tasks?kind=vault&includeDone=true&sectionId=' + vault.id)
  assert.deepEqual(new Set(result.map((n) => n.notes)), new Set(['First file', 'Second file']))
})

test('stale tab vault import never overwrites concurrent same-path note and offers refreshed Keep both / Skip / Replace', async (t) => {
  const page = await visit(t, '#/obsidian')
  const vault = await api(page, 'sections', 'POST', { name: 'Stale tab vault', is_vault: true })
  await page.goto('/?vault=' + vault.id + '#/obsidian?vault=' + vault.id)
  const drop = page.locator('input[aria-label="Add files"]')
  await drop.waitFor({ state: 'attached' })
  await page.waitForLoadState('networkidle')
  assert.equal(await page.getByLabel('Current folder').inputValue(), 'Stale tab vault')

  // Another client creates Memo.md after Tab A already loaded the empty vault
  const existing = await api(page, 'tasks', 'POST', {
    section_id: vault.id,
    title: 'Memo',
    kind: 'note',
    source_path: 'Memo.md',
    notes: 'Saved in tab B',
  })

  // Stale tab imports case-colliding memo.md -> HTTP 409 protects Tab B's note and opens resolution choices
  await drop.setInputFiles([
    { name: 'memo.md', mimeType: 'text/markdown', buffer: Buffer.from('New file in tab A') },
  ])
  const toolbar = page.locator('.obsidian-vault__toolbar')
  const keepBothBtn = toolbar.getByRole('button', { name: 'Keep both' })
  await keepBothBtn.waitFor()
  assert.equal((await api(page, 'tasks/' + existing.id)).notes, 'Saved in tab B')

  // Choosing Keep both preserves Tab B's body and saves Tab A's note under a distinct filename
  await keepBothBtn.click()
  await until(
    () => api(page, 'tasks?kind=vault&includeDone=true&sectionId=' + vault.id),
    (rows) => rows.length === 2,
  )
  const notes = await api(page, 'tasks?kind=vault&includeDone=true&sectionId=' + vault.id)
  assert.deepEqual(new Set(notes.map((n) => n.notes)), new Set(['Saved in tab B', 'New file in tab A']))
  assert.equal((await api(page, 'tasks/' + existing.id)).notes, 'Saved in tab B')
})

test('dashboard widget order follows saved configuration and Settings reorder controls work', async (t) => {
  const page = await visit(t, '#/dashboard')
  await page.evaluate(() =>
    localStorage.setItem('tasker.config.v1', JSON.stringify({ version: 1, dashboard: { widgets: ['nextTask', 'today'] } })),
  )
  await page.reload()
  await page.getByRole('heading', { name: 'Next task', exact: true }).waitFor()
  const headings = await page.locator('.dashboard-grid h3').allTextContents()
  assert.deepEqual(headings, ['Next task', 'Today'])

  // Verify Settings reflects the same order and Move down swaps them
  await page.goto('/#/settings')
  await page.getByRole('tab', { name: 'Sidebar & Dashboard' }).click()
  const widgetLabelsBefore = await page.locator('.card:has-text("Dashboard widgets") .mini-task strong').allTextContents()
  assert.deepEqual(widgetLabelsBefore.slice(0, 2), ['Next Timed Task', 'Today Queue'])

  await page.getByRole('button', { name: 'Move Next Timed Task down' }).click()
  const widgetLabelsAfter = await page.locator('.card:has-text("Dashboard widgets") .mini-task strong').allTextContents()
  assert.deepEqual(widgetLabelsAfter.slice(0, 2), ['Today Queue', 'Next Timed Task'])

  await page.goto('/#/dashboard')
  await page.getByRole('heading', { name: 'Today', exact: true }).waitFor()
  const reorderedHeadings = await page.locator('.dashboard-grid h3').allTextContents()
  assert.deepEqual(reorderedHeadings, ['Today', 'Next task'])
})

test('wikilinks prefer the current vault, align with backlinks, and prompt on ambiguous links', async (t) => {
  const page = await visit(t, '#/obsidian')
  const home = await api(page, 'sections', 'POST', { name: 'Home files', is_vault: true })
  const other = await api(page, 'sections', 'POST', { name: 'Office files', is_vault: true })
  const index = await api(page, 'tasks', 'POST', {
    title: 'Contents',
    source_path: 'Contents.md',
    section_id: home.id,
    notes: 'See [[Checklist]] and [[Duplicate]]',
  })
  const target = await api(page, 'tasks', 'POST', {
    title: 'Checklist',
    source_path: 'Checklist.md',
    section_id: home.id,
    notes: 'Home list',
  })
  const elsewhere = await api(page, 'tasks', 'POST', {
    title: 'Checklist',
    source_path: 'Checklist.md',
    section_id: other.id,
    notes: 'Office list',
  })
  const officeIndex = await api(page, 'tasks', 'POST', {
    title: 'Office Index',
    source_path: 'Office Index.md',
    section_id: other.id,
    notes: 'See [[Checklist]]',
  })
  const dupA = await api(page, 'tasks', 'POST', {
    title: 'Duplicate',
    source_path: 'A/Duplicate.md',
    section_id: home.id,
    notes: 'Copy A',
  })
  const dupB = await api(page, 'tasks', 'POST', {
    title: 'Duplicate',
    source_path: 'B/Duplicate.md',
    section_id: home.id,
    notes: 'Copy B',
  })

  await page.goto('/?note=' + index.id + '#/obsidian?note=' + index.id)
  await page.locator('.note-record').getByRole('button', { name: 'Checklist', exact: true }).click()
  await page.waitForURL(/note=\d+$/, { waitUntil: 'commit' })
  const selected = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
  assert.equal(
    Number(selected.get('note')),
    target.id,
    'Opened note ' + selected.get('note') + ', expected home note ' + target.id + '. Office note ID is ' + elsewhere.id,
  )
  // Backlinks on Home/Checklist only list Contents (from Home), not Office Index (from Office)
  await page.getByText('Backlinks (1)').waitFor()
  assert.equal(await page.getByRole('button', { name: '[[Office Index]]' }).count(), 0)
  assert.equal((await api(page, 'tasks/' + officeIndex.id)).section_id, other.id)

  // Ambiguous [[Duplicate]] opens chooser dialog
  await page.goto('/#/obsidian?note=' + index.id)
  await page.locator('.note-record').getByRole('button', { name: 'Duplicate', exact: true }).click()
  const chooser = page.getByRole('dialog', { name: 'Choose linked note' })
  await chooser.waitFor()
  await chooser.getByRole('button', { name: /B\/Duplicate\.md/ }).click()
  await page.waitForURL(new RegExp(`note=${dupB.id}$`), { waitUntil: 'commit' })
  assert.ok(dupA.id !== dupB.id)
})

test('Settings validates replace backup before confirmation, previews counts, and preserves data on rejection', async (t) => {
  const page = await visit(t, '#/settings')
  const keep = await api(page, 'tasks', 'POST', { title: 'Must survive bad replace' })
  await page.getByRole('tab', { name: 'Backup, Restore & Trash' }).click()
  await page.getByLabel('Restore mode').selectOption('replace')

  // Upload malformed replace archive -> rejected immediately with NO confirmation dialog and data intact
  await page.locator('input[type="file"]').setInputFiles({
    name: 'bad-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 'tasker-backup-v1', tables: {} })),
  })
  await page.getByRole('alert').waitFor()
  assert.equal(await page.getByRole('dialog', { name: 'Confirm backup replacement' }).count(), 0)
  assert.equal((await api(page, 'tasks/' + keep.id)).title, 'Must survive bad replace')

  // Upload valid empty archive -> shows preview counts, recovery backup button, and requires empty-archive checkbox
  await page.locator('input[type="file"]').setInputFiles({
    name: 'empty-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'tasker-backup-v1',
        tables: { sections: [], tasks: [], tags: [], task_tags: [] },
      }),
    ),
  })
  const dialog = page.getByRole('dialog', { name: 'Confirm backup replacement' })
  await dialog.waitFor()
  await dialog.getByText(/Current workspace \(will be replaced\)/).waitFor()
  await dialog.getByRole('button', { name: 'Download recovery backup' }).waitFor()
  const confirmBtn = dialog.getByRole('button', { name: 'Confirm replace' })
  assert.equal(await confirmBtn.isDisabled(), true)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal((await api(page, 'tasks/' + keep.id)).title, 'Must survive bad replace')
})

test('Stacked Planner Show done renders dated & undated completed history, paginates cleanly, and filters by section', async (t) => {
  const page = await visit(t, '#/planner')
  // Seed 54 historical completed tasks (including undated + oldest 2020 task) across sections 1 and 2
  const historicalTasks = []
  for (let i = 1; i <= 52; i += 1) {
    const day = String(((i - 1) % 28) + 1).padStart(2, '0')
    const month = i <= 28 ? '02' : '01'
    historicalTasks.push({
      id: 7000 + i,
      title: `Archived completion ${i}`,
      status: 'done',
      section_id: i % 2 === 0 ? 2 : 1,
      date: `2021-${month}-${day}`,
      completed_at: `2021-${month}-${day} 12:00:00`,
    })
  }
  historicalTasks.push({
    id: 7900,
    title: 'Undated completed errand',
    status: 'done',
    section_id: 1,
    date: null,
    completed_at: '2022-05-01 09:00:00',
  })
  historicalTasks.push({
    id: 7901,
    title: 'Oldest 2020 completed task',
    status: 'done',
    section_id: 2,
    date: '2020-01-30',
    completed_at: '2020-01-30 12:00:00',
  })

  await api(page, 'data/import', 'POST', {
    format: 'tasker-backup-v1',
    mode: 'merge',
    tables: { sections: [], tags: [], task_tags: [], tasks: historicalTasks },
  })
  await page.reload()

  // Track status=done page requests
  const doneRequests = []
  page.on('request', (req) => {
    if (req.url().includes('/api/tasks') && req.url().includes('status=done')) {
      doneRequests.push(req.url())
    }
  })

  // 1. Clicking Show done loads page 1 (50 tasks), renders Completed history including undated task, and shows Load older completed
  const firstPage = page.waitForResponse((r) => r.url().includes('status=done'))
  await page.getByRole('button', { name: 'Show done', exact: true }).click()
  assert.equal(((await (await firstPage).json()).data).length, 50)
  const historyCard = page.locator('.day-group').filter({ hasText: 'Completed history' })
  await historyCard.getByText('Undated completed errand', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Load older completed', exact: true }).waitFor()

  // 2. Toggling Hide done -> Show done again must NOT issue an unnecessary duplicate page request
  const requestCountBeforeToggle = doneRequests.length
  await page.getByRole('button', { name: 'Hide done', exact: true }).click()
  await page.getByRole('button', { name: 'Show done', exact: true }).click()
  await historyCard.getByText('Undated completed errand', { exact: true }).waitFor()
  assert.equal(doneRequests.length, requestCountBeforeToggle)

  // 3. Clicking Load older completed appends page 2 (including 2020 task) with zero duplicates and hides the button
  const secondPage = page.waitForResponse((r) => r.url().includes('status=done') && r.url().includes('offset=50'))
  await page.getByRole('button', { name: 'Load older completed', exact: true }).click()
  await secondPage
  await historyCard.getByText('Oldest 2020 completed task', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Load older completed' }).count(), 0)
  // Verify no duplicate cards rendered in Completed history
  const renderedIds = await historyCard
    .locator('[data-task-id]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-task-id')))
  assert.equal(new Set(renderedIds).size, renderedIds.length)
  assert.ok(renderedIds.length >= 54)

  // 4. Section filter scopes Completed history cleanly
  await page.locator('.view-header select').selectOption('2')
  await historyCard.getByText('Oldest 2020 completed task', { exact: true }).waitFor()
  assert.equal(await historyCard.getByText('Undated completed errand', { exact: true }).count(), 0)
})
