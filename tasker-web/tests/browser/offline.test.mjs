import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { visit, api, until } from './fixtures.mjs'

test('private offline list survives reload, replays a queue and isolates a stale task for explicit resolution', async t => {
  const page = await visit(t,'#/settings')
  const add = title => api(page,'tasks','POST',{ title })
  const a = await add('Draft memo')
  const b = await add('Book desk')
  const c = await add('Stale title')
  page.once('dialog', d => d.accept())
  await page.getByRole('button',{name:'Enable offline tasks'}).click()
  await page.getByRole('button',{name:/Offline tasks · 0 queued/}).waitFor()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await api(page,'tasks/'+c.id,'PATCH',{ title:'New server title' })
  const dialog = page.getByRole('dialog',{name:'Offline tasks'})
  const row = title => dialog.locator('.offline-row').filter({ hasText:title })
  const edit = async (before,after) => {
    await row(before).getByRole('button',{name:'Edit'}).click()
    await dialog.getByLabel('Edit queued title').fill(after)
    await dialog.getByRole('button',{name:'Save',exact:true}).click()
    await row(after).waitFor()
  }
  await page.context().setOffline(true)
  await dialog.waitFor()
  await dialog.getByLabel('Offline task title').fill('Captured without a network')
  await dialog.getByRole('button',{name:'Queue task'}).click()
  await edit('Draft memo','Revise memo')
  await edit('Stale title','My local title')
  await row('Book desk').getByRole('button',{name:'Complete'}).click()
  await dialog.getByText('Offline · 4 queued',{exact:true}).waitFor()
  await page.reload()
  await dialog.getByText('Offline · 4 queued',{exact:true}).waitFor()
  if (process.env.TASKER_SHOTS) await page.screenshot({path:process.env.TASKER_SHOTS+'/offline.png'})
  await page.context().setOffline(false)
  await dialog.getByText(/Server · New server title/).waitFor()
  await dialog.getByText('Offline tasks · 1 queued · 1 conflict',{exact:true}).waitFor()
  await until(() => api(page,'tasks/'+b.id), item => item.status === 'done')
  assert.equal((await api(page,'tasks/'+a.id)).title,'Revise memo')
  assert.equal((await api(page,'tasks/'+c.id)).title,'New server title')
  await dialog.getByRole('button',{name:'Save mine as new'}).click()
  await dialog.getByText('Offline tasks · 0 queued',{exact:true}).waitFor()
  const records = await api(page,'tasks?kind=planner')
  assert.deepEqual(records.map(item => item.title).sort(),['Captured without a network','My local title','New server title','Revise memo'])
  page.once('dialog', d => d.accept())
  await dialog.getByRole('button',{name:'Remove offline copy'}).click()
  await dialog.waitFor({state:'hidden'})
  assert.equal(await page.evaluate(() => localStorage.getItem('tasker.offline.v1')),null)
})

test('retrying an offline creation after a lost response does not duplicate it', async t => {
  const page = await visit(t,'#/settings')
  page.once('dialog', d => d.accept())
  await page.getByRole('button',{name:'Enable offline tasks'}).click()
  await page.getByRole('button',{name:/Offline tasks · 0 queued/}).click()
  const dialog = page.getByRole('dialog',{name:'Offline tasks'})
  await dialog.getByLabel('Offline task title').fill('Single delivery')
  await dialog.getByRole('button',{name:'Queue task'}).click()
  await page.route('**/api/offline',async route => {
    if (route.request().method() !== 'POST') return route.continue()
    const result = await route.fetch()
    assert.equal(result.ok(),true)
    await route.abort()
  })
  await dialog.getByRole('button',{name:'Sync now'}).click()
  await dialog.getByRole('alert').waitFor()
  assert.equal((await api(page,'tasks?kind=planner')).length,1)
  await page.unroute('**/api/offline')
  await dialog.getByRole('button',{name:'Sync now'}).click()
  await dialog.getByText('Offline tasks · 0 queued',{exact:true}).waitFor()
  assert.equal((await api(page,'tasks?kind=planner')).length,1)
})

test('corrupted local offline storage alerts immediately without crashing, syncing, or overwriting browser data', async t => {
  const page = await visit(t, '#/today')
  const validRow = {
    id: 1,
    revision: 1,
    created_at: '2026-10-01 09:00:00',
    title: 'Preserved task',
    date: '2026-10-15',
    priority: 'normal',
  }
  const validChange = {
    key: '11111111-1111-4111-8111-111111111111',
    title: 'Pending local draft',
    base: validRow,
  }
  const validWorkspace = 'a'.repeat(64)
  const payloads = [
    { name: 'invalid JSON syntax', raw: '{broken-json' },
    { name: 'null root value', raw: 'null' },
    { name: 'invalid root object structure', raw: JSON.stringify({ workspace: '', rows: [], queue: [], updated: 1 }) },
    { name: 'non-hex workspace hash', raw: JSON.stringify({ workspace: 'w'.repeat(64), updated: 1000, rows: [validRow], queue: [] }) },
    { name: '36-hyphen malformed UUID key', raw: JSON.stringify({ workspace: validWorkspace, updated: 1000, rows: [validRow], queue: [{ key: '-'.repeat(36), title: 'Unexpected draft from damaged key' }] }) },
    { name: 'nil UUID key', raw: JSON.stringify({ workspace: validWorkspace, updated: 1000, rows: [validRow], queue: [{ key: '00000000-0000-0000-0000-000000000000', title: 'Nil UUID draft' }] }) },
    { name: 'malformed base created_at timestamp', raw: JSON.stringify({ workspace: validWorkspace, updated: 1000, rows: [validRow], queue: [{ key: validChange.key, title: 'Edited cached title', base: { ...validRow, created_at: 'broken-date' } }] }) },
    { name: 'impossible leap-day created_at timestamp', raw: JSON.stringify({ workspace: validWorkspace, updated: 1000, rows: [{ ...validRow, created_at: '2026-02-29 09:00:00' }], queue: [] }) },
    { name: 'null queue entry mixed with valid pending change', raw: JSON.stringify({ workspace: validWorkspace, updated: 1000, rows: [validRow], queue: [validChange, null] }) },
    { name: 'null cached row with unavailable snapshot refresh', raw: JSON.stringify({ workspace: validWorkspace, updated: 1000, rows: [null], queue: [] }), blockOfflineApi: true },
    { name: 'invalid nested base record', raw: JSON.stringify({ workspace: validWorkspace, updated: 1000, rows: [validRow], queue: [{ key: validChange.key, title: 'Edit', base: { id: 'bad' } }] }) },
    { name: 'invalid nested conflict record', raw: JSON.stringify({ workspace: validWorkspace, updated: 1000, rows: [validRow], queue: [{ key: validChange.key, title: 'Edit', base: validRow, conflict: { current: 42 } }] }) },
    { name: 'invalid field types in row', raw: JSON.stringify({ workspace: validWorkspace, updated: 1000, rows: [{ ...validRow, priority: 'critical' }], queue: [] }) },
  ]

  const offlineRequests = []
  await page.route('**/api/offline*', async route => {
    offlineRequests.push({ method: route.request().method(), url: route.request().url() })
    await route.continue()
  })

  for (const scenario of payloads) {
    offlineRequests.length = 0
    if (scenario.blockOfflineApi) {
      await page.route('**/api/offline*', route => {
        offlineRequests.push({ method: route.request().method(), url: route.request().url() })
        return route.abort()
      })
    }

    await page.evaluate(raw => {
      localStorage.setItem('tasker.offline.v1', raw)
    }, scenario.raw)
    await page.reload()

    await page.getByRole('heading', { name: 'Today Command Center' }).waitFor()
    await page.getByRole('alert').filter({ hasText: /Cannot read the local queue\. Preserve browser storage\./ }).waitFor()
    await page.getByRole('button', { name: 'Download offline backup' }).waitFor()
    await page.getByRole('button', { name: 'Clear corrupted copy' }).waitFor()

    assert.equal(
      await page.evaluate(() => localStorage.getItem('tasker.offline.v1')),
      scenario.raw,
      `Raw localStorage must remain unchanged for ${scenario.name}`,
    )
    assert.deepEqual(
      offlineRequests,
      [],
      `Corrupted storage must not trigger /api/offline sync or snapshot requests (${scenario.name})`,
    )

    if (scenario.blockOfflineApi) {
      await page.unroute('**/api/offline*')
      await page.route('**/api/offline*', async route => {
        offlineRequests.push({ method: route.request().method(), url: route.request().url() })
        await route.continue()
      })
    }
  }

  // Unrelated application workflows remain usable while offline storage is corrupted.
  await page.keyboard.press('c')
  const quickAdd = page.getByRole('dialog', { name: 'Quick add task' })
  await quickAdd.getByLabel('Title').fill('Normal task while offline queue corrupted')
  await quickAdd.getByRole('button', { name: 'Add task' }).click()
  await quickAdd.waitFor({ state: 'hidden' })
  await page.goto('/#/inbox')
  await page.getByRole('link', { name: 'Normal task while offline queue corrupted' }).waitFor()
  await page.goto('/#/today')
  await page.getByRole('heading', { name: 'Today Command Center' }).waitFor()

  // Raw backup export preserves the exact stored bytes without modifying localStorage.
  const expectedRaw = payloads[payloads.length - 1].raw
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download offline backup' }).click(),
  ])
  const downloadPath = await download.path()
  assert.ok(downloadPath, 'Download path should exist for raw offline backup')
  assert.equal(await readFile(downloadPath, 'utf8'), expectedRaw)

  if (process.env.TASKER_SHOTS) {
    await page.screenshot({ path: process.env.TASKER_SHOTS + '/offline-corrupted-today.png' })
  }

  // Settings must not expose "Enable offline tasks" while corrupted data exists, and clearing requires explicit confirmation.
  await page.goto('/#/settings')
  await page.getByRole('alert').filter({ hasText: /Cannot read the local queue\. Preserve browser storage\./ }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Enable offline tasks' }).count(), 0)

  if (process.env.TASKER_SHOTS) {
    await page.screenshot({ path: process.env.TASKER_SHOTS + '/offline-corrupted-settings.png' })
  }

  page.once('dialog', d => d.dismiss())
  await page.getByRole('button', { name: 'Clear corrupted copy' }).click()
  assert.equal(await page.evaluate(() => localStorage.getItem('tasker.offline.v1')), expectedRaw)

  page.once('dialog', d => d.accept())
  await page.getByRole('button', { name: 'Clear corrupted copy' }).click()
  await page.getByRole('button', { name: 'Enable offline tasks' }).waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('tasker.offline.v1')), null)
})

test('corrupted offline storage remains recoverable while offline and refuses sync on reconnect', async t => {
  const page = await visit(t, '#/settings')
  await api(page, 'tasks', 'POST', { title: 'Cached task before corruption' })
  page.once('dialog', d => d.accept())
  await page.getByRole('button', { name: 'Enable offline tasks' }).click()
  await page.getByRole('button', { name: /Offline tasks · 0 queued/ }).waitFor()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)

  const offlineRequests = []
  await page.route('**/api/offline*', async route => {
    offlineRequests.push({ method: route.request().method(), url: route.request().url() })
    await route.continue()
  })

  await page.context().setOffline(true)
  const corruptedOfflineRaw = JSON.stringify({
    workspace: 'a'.repeat(64),
    updated: Date.now(),
    rows: [null],
    queue: [null],
  })
  await page.evaluate(raw => {
    localStorage.setItem('tasker.offline.v1', raw)
  }, corruptedOfflineRaw)

  await page.reload()
  await page.getByRole('alert').filter({ hasText: /Cannot read the local queue\. Preserve browser storage\./ }).waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('tasker.offline.v1')), corruptedOfflineRaw)

  // Reconnecting must not sync or overwrite the corrupted offline copy.
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.getByRole('alert').filter({ hasText: /Cannot read the local queue\. Preserve browser storage\./ }).waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('tasker.offline.v1')), corruptedOfflineRaw)
  assert.deepEqual(offlineRequests, [])
})

test('cross-tab storage corruption closes the offline dialog cleanly and resumes when valid storage returns', async t => {
  const page = await visit(t, '#/settings')
  page.once('dialog', d => d.accept())
  await page.getByRole('button', { name: 'Enable offline tasks' }).click()
  await page.getByRole('button', { name: /Offline tasks · 0 queued/ }).click()

  const dialog = page.getByRole('dialog', { name: 'Offline tasks' })
  await dialog.getByLabel('Offline task title').fill('Legitimate queued task')
  await dialog.getByRole('button', { name: 'Queue task' }).click()
  await dialog.getByText('Offline tasks · 1 queued', { exact: true }).waitFor()

  const validRaw = await page.evaluate(() => localStorage.getItem('tasker.offline.v1'))
  assert.ok(validRaw, 'Expected valid offline storage snapshot')
  const corruptedRaw = JSON.stringify({
    ...JSON.parse(validRaw),
    queue: [...JSON.parse(validRaw).queue, null],
  })

  const postAttempts = []
  await page.route('**/api/offline*', async route => {
    if (route.request().method() === 'POST') postAttempts.push(route.request().url())
    await route.continue()
  })

  // Simulate another tab writing corrupted offline storage.
  await page.evaluate(raw => {
    const oldValue = localStorage.getItem('tasker.offline.v1')
    localStorage.setItem('tasker.offline.v1', raw)
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'tasker.offline.v1',
      oldValue,
      newValue: raw,
      storageArea: localStorage,
    }))
  }, corruptedRaw)

  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('alert').filter({ hasText: /Cannot read the local queue\. Preserve browser storage\./ }).waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('tasker.offline.v1')), corruptedRaw)
  assert.deepEqual(postAttempts, [])

  // Simulate valid storage being restored externally — normal offline behavior must resume.
  await page.evaluate(raw => {
    const oldValue = localStorage.getItem('tasker.offline.v1')
    localStorage.setItem('tasker.offline.v1', raw)
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'tasker.offline.v1',
      oldValue,
      newValue: raw,
      storageArea: localStorage,
    }))
  }, validRaw)

  await page.getByRole('button', { name: /Offline tasks · 1 queued/ }).click()
  await dialog.getByText('Legitimate queued task').waitFor()

  // Attempting to synchronize when storage has been corrupted in-place must refuse without posting or overwriting.
  const silentCorruptRaw = JSON.stringify({
    ...JSON.parse(validRaw),
    rows: [null],
  })
  await page.evaluate(raw => {
    localStorage.setItem('tasker.offline.v1', raw)
  }, silentCorruptRaw)
  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('alert').filter({ hasText: /Cannot read the local queue\. Preserve browser storage\./ }).waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('tasker.offline.v1')), silentCorruptRaw)
  assert.deepEqual(postAttempts, [])

  // Restore valid storage again and complete synchronization cleanly.
  await page.evaluate(raw => {
    const oldValue = localStorage.getItem('tasker.offline.v1')
    localStorage.setItem('tasker.offline.v1', raw)
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'tasker.offline.v1',
      oldValue,
      newValue: raw,
      storageArea: localStorage,
    }))
  }, validRaw)

  await page.getByRole('button', { name: /Offline tasks · 1 queued/ }).click()
  await dialog.getByText('Legitimate queued task').waitFor()
  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await dialog.getByText('Offline tasks · 0 queued', { exact: true }).waitFor()
  const tasks = await api(page, 'tasks?kind=planner')
  assert.ok(tasks.some(task => task.title === 'Legitimate queued task'))
})

test('two-tab corruption during in-flight initial sync preserves damaged storage and raw backup', async t => {
  const page = await visit(t, '#/today')
  const otherTab = await page.context().newPage()
  await otherTab.goto('/api/sections')

  const initial = await api(page, 'offline?list=1')
  const validRaw = JSON.stringify({ ...initial, updated: Date.now(), queue: [] })
  const damagedRaw = JSON.stringify({
    ...initial,
    updated: Date.now(),
    queue: [{ key: crypto.randomUUID(), title: 'Only surviving draft in damaged snapshot' }, null],
  })

  await otherTab.evaluate(([k, v]) => localStorage.setItem(k, v), ['tasker.offline.v1', validRaw])

  let releaseGet
  let markGetPaused
  const getHeld = new Promise(resolve => { releaseGet = resolve })
  const getPaused = new Promise(resolve => { markGetPaused = resolve })
  let listGets = 0
  const postCalls = []

  await page.route('**/api/offline*', async route => {
    const req = route.request()
    if (req.method() === 'POST') {
      postCalls.push(req.url())
      return route.continue()
    }
    if (req.url().includes('list=1')) {
      listGets += 1
      if (listGets === 1) {
        const response = await route.fetch()
        markGetPaused()
        await getHeld
        return route.fulfill({ response })
      }
    }
    return route.continue()
  })

  await page.reload()
  await getPaused

  // Real second tab writes a damaged snapshot while Tab 1's initial GET /api/offline?list=1 is in flight.
  await otherTab.evaluate(([k, v]) => localStorage.setItem(k, v), ['tasker.offline.v1', damagedRaw])
  const alert = page.getByRole('alert').filter({ hasText: 'Cannot read the local queue. Preserve browser storage.' })
  await alert.waitFor()

  const [downloadBefore] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download offline backup' }).click(),
  ])
  assert.equal(await readFile(await downloadBefore.path(), 'utf8'), damagedRaw)

  // Release the in-flight GET response — stale snapshot must NOT overwrite damaged storage or clear alert.
  releaseGet()
  await page.getByRole('button', { name: 'Clear corrupted copy' }).waitFor()
  await until(
    () => page.getByRole('button', { name: 'Clear corrupted copy' }).isEnabled(),
    enabled => enabled === true,
  )

  assert.equal(await alert.isVisible(), true)
  assert.equal(await otherTab.evaluate(() => localStorage.getItem('tasker.offline.v1')), damagedRaw)
  assert.deepEqual(postCalls, [])

  const [downloadAfter] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download offline backup' }).click(),
  ])
  assert.equal(await readFile(await downloadAfter.path(), 'utf8'), damagedRaw)
  await page.getByRole('heading', { name: 'Today Command Center' }).waitFor()
})

test('in-flight sync preserves externally replaced valid snapshots and external removals across tabs', async t => {
  const page = await visit(t, '#/today')
  const otherTab = await page.context().newPage()
  await otherTab.goto('/api/sections')

  const initial = await api(page, 'offline?list=1')
  const validInitial = JSON.stringify({ ...initial, updated: Date.now() - 1000, queue: [] })
  const replacedWithDraft = JSON.stringify({
    ...initial,
    updated: Date.now(),
    queue: [{ key: crypto.randomUUID(), title: 'Draft added by second tab during sync' }],
  })

  await otherTab.evaluate(([k, v]) => localStorage.setItem(k, v), ['tasker.offline.v1', validInitial])

  let releaseGet
  let markGetPaused
  const getHeld = new Promise(resolve => { releaseGet = resolve })
  const getPaused = new Promise(resolve => { markGetPaused = resolve })
  let pausedOnce = false

  await page.route('**/api/offline*', async route => {
    if (route.request().method() === 'GET' && route.request().url().includes('list=1') && !pausedOnce) {
      pausedOnce = true
      const response = await route.fetch()
      markGetPaused()
      await getHeld
      return route.fulfill({ response })
    }
    return route.continue()
  })

  await page.reload()
  await getPaused

  await otherTab.evaluate(([k, v]) => localStorage.setItem(k, v), ['tasker.offline.v1', replacedWithDraft])
  await page.getByRole('button', { name: /Offline tasks · 1 queued/ }).waitFor()

  releaseGet()
  await page.getByRole('button', { name: /Offline tasks · 1 queued/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Offline tasks' })
  await dialog.getByText('Draft added by second tab during sync').waitFor()
  assert.equal(await otherTab.evaluate(() => localStorage.getItem('tasker.offline.v1')), replacedWithDraft)

  // Now clicking Sync now cleanly syncs the preserved draft from the replacement snapshot.
  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await dialog.getByText('Offline tasks · 0 queued', { exact: true }).waitFor()
  const syncedTasks = await api(page, 'tasks?kind=planner')
  assert.ok(syncedTasks.some(item => item.title === 'Draft added by second tab during sync'))

  // External removal of the storage key closes the offline dialog cleanly without resurrecting storage.
  await otherTab.evaluate(() => localStorage.removeItem('tasker.offline.v1'))
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await otherTab.evaluate(() => localStorage.getItem('tasker.offline.v1')), null)
})

test('same-document corruption after POST aborts before ack and prevents duplicates on recovery', async t => {
  const page = await visit(t, '#/settings')
  page.once('dialog', d => d.accept())
  await page.getByRole('button', { name: 'Enable offline tasks' }).click()
  await page.getByRole('button', { name: /Offline tasks · 0 queued/ }).click()

  const dialog = page.getByRole('dialog', { name: 'Offline tasks' })
  await dialog.getByLabel('Offline task title').fill('First before interruption')
  await dialog.getByRole('button', { name: 'Queue task' }).click()
  await dialog.getByLabel('Offline task title').fill('Second after interruption')
  await dialog.getByRole('button', { name: 'Queue task' }).click()
  await dialog.getByText('Offline tasks · 2 queued', { exact: true }).waitFor()

  let getCount = 0
  let postCount = 0
  let releaseAckGet
  let markAckPaused
  const ackHeld = new Promise(resolve => { releaseAckGet = resolve })
  const ackPaused = new Promise(resolve => { markAckPaused = resolve })

  await page.route('**/api/offline*', async route => {
    const req = route.request()
    if (req.method() === 'POST') {
      postCount += 1
      return route.continue()
    }
    if (req.url().includes('list=1')) {
      getCount += 1
      if (getCount === 2) {
        const response = await route.fetch()
        markAckPaused()
        await ackHeld
        return route.fulfill({ response })
      }
    }
    return route.continue()
  })

  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await ackPaused

  // Capture the valid post-POST state (first item marked sent: true), then corrupt in-place without a StorageEvent.
  const preCorruptValidRaw = await page.evaluate(() => localStorage.getItem('tasker.offline.v1'))
  assert.ok(preCorruptValidRaw)
  const damagedRaw = JSON.stringify({
    ...JSON.parse(preCorruptValidRaw),
    queue: [...JSON.parse(preCorruptValidRaw).queue, null],
  })
  await page.evaluate(raw => {
    localStorage.setItem('tasker.offline.v1', raw)
  }, damagedRaw)

  releaseAckGet()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('alert').filter({ hasText: 'Cannot read the local queue. Preserve browser storage.' }).waitFor()

  assert.equal(await page.evaluate(() => localStorage.getItem('tasker.offline.v1')), damagedRaw)
  assert.equal(postCount, 1, 'Second queued item must not be sent after storage corruption')
  assert.deepEqual(
    (await api(page, 'tasks?kind=planner')).map(item => item.title),
    ['First before interruption'],
  )

  // Restore the valid pre-corruption snapshot (first item still sent: true) and verify idempotent replay creates zero duplicates.
  await page.unroute('**/api/offline*')
  await page.evaluate(raw => {
    const oldValue = localStorage.getItem('tasker.offline.v1')
    localStorage.setItem('tasker.offline.v1', raw)
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'tasker.offline.v1',
      oldValue,
      newValue: raw,
      storageArea: localStorage,
    }))
  }, preCorruptValidRaw)

  await page.getByRole('button', { name: /Offline tasks · 2 queued/ }).click()
  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await dialog.getByText('Offline tasks · 0 queued', { exact: true }).waitFor()

  const finalTasks = await api(page, 'tasks?kind=planner')
  assert.deepEqual(
    finalTasks.map(item => item.title).sort(),
    ['First before interruption', 'Second after interruption'],
  )
})

test('malformed server offline snapshot preserves valid local queue without triggering corruption deletion UI', async t => {
  const page = await visit(t, '#/settings')
  page.once('dialog', d => d.accept())
  await page.getByRole('button', { name: 'Enable offline tasks' }).click()
  await page.getByRole('button', { name: /Offline tasks · 0 queued/ }).click()

  const dialog = page.getByRole('dialog', { name: 'Offline tasks' })
  await dialog.getByLabel('Offline task title').fill('Keep local queue safe from server bug')
  await dialog.getByRole('button', { name: 'Queue task' }).click()
  await dialog.getByText('Offline tasks · 1 queued', { exact: true }).waitFor()

  const beforeRaw = await page.evaluate(() => localStorage.getItem('tasker.offline.v1'))
  await page.route('**/api/offline?list=1', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: { workspace: JSON.parse(beforeRaw).workspace, rows: [null] } }),
  }))

  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await dialog.getByRole('alert').filter({ hasText: /invalid offline snapshot/i }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Clear corrupted copy' }).count(), 0)
  assert.equal(await page.evaluate(() => localStorage.getItem('tasker.offline.v1')), beforeRaw)
})

test('unconfirmed 204 and empty 200 POST responses preserve queued drafts and succeed on healthy retry', async t => {
  const page = await visit(t, '#/settings')
  const existing = await api(page, 'tasks', 'POST', { title: 'Edit confirmation target' })
  page.once('dialog', d => d.accept())
  await page.getByRole('button', { name: 'Enable offline tasks' }).click()
  await page.getByRole('button', { name: /Offline tasks · 0 queued/ }).click()

  const dialog = page.getByRole('dialog', { name: 'Offline tasks' })
  await dialog.getByLabel('Offline task title').fill('Must survive unconfirmed responses')
  await dialog.getByRole('button', { name: 'Queue task' }).click()
  await dialog.getByText('Offline tasks · 1 queued', { exact: true }).waitFor()

  const createKey = await page.evaluate(() => JSON.parse(localStorage.getItem('tasker.offline.v1')).queue[0].key)
  let postAttempts = 0

  // 1. Simulate HTTP 204 empty response on POST /api/offline (upstream proxy short-circuit)
  await page.route('**/api/offline', route => {
    if (route.request().method() !== 'POST') return route.continue()
    postAttempts += 1
    return route.fulfill({ status: 204, body: '' })
  })
  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await until(() => dialog.getByRole('button', { name: 'Sync now' }).isEnabled(), Boolean)
  await dialog.getByRole('alert').filter({ hasText: /did not confirm/i }).waitFor()
  assert.equal(postAttempts, 1)
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tasker.offline.v1')).queue.length), 1)
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tasker.offline.v1')).queue[0].key), createKey)
  assert.equal((await api(page, 'tasks?kind=planner')).some(item => item.title === 'Must survive unconfirmed responses'), false)

  // 2. Simulate HTTP 200 empty JSON object {} AFTER the backend actually committed the task (proxy stripped response body)
  await page.unroute('**/api/offline')
  await page.route('**/api/offline', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    postAttempts += 1
    const real = await route.fetch()
    assert.equal(real.status(), 201)
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await until(() => postAttempts === 2, Boolean)
  await until(() => dialog.getByRole('button', { name: 'Sync now' }).isEnabled(), Boolean)
  await dialog.getByRole('alert').filter({ hasText: /did not confirm/i }).waitFor()
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tasker.offline.v1')).queue.length), 1)
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tasker.offline.v1')).queue[0].key), createKey)

  // 3. Healthy retry replays the preserved idempotency key, creates ZERO duplicate rows, and drains the queue
  await page.unroute('**/api/offline')
  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await dialog.getByText('Offline tasks · 0 queued', { exact: true }).waitFor()
  const matchingCreated = (await api(page, 'tasks?kind=planner')).filter(
    item => item.title === 'Must survive unconfirmed responses',
  )
  assert.equal(matchingCreated.length, 1)

  // 4. Queued edit/completion receiving HTTP 200 {} (missing ok: true) also preserves the draft and succeeds on retry
  await dialog.locator('.offline-row').filter({ hasText: 'Edit confirmation target' }).getByRole('button', { name: 'Complete' }).click()
  await dialog.getByText('Offline tasks · 1 queued', { exact: true }).waitFor()
  const editKey = await page.evaluate(() => JSON.parse(localStorage.getItem('tasker.offline.v1')).queue[0].key)

  await page.route('**/api/offline', route => {
    if (route.request().method() !== 'POST') return route.continue()
    postAttempts += 1
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await until(() => postAttempts === 3, Boolean)
  await until(() => dialog.getByRole('button', { name: 'Sync now' }).isEnabled(), Boolean)
  await dialog.getByRole('alert').filter({ hasText: /did not confirm/i }).waitFor()
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tasker.offline.v1')).queue[0].key), editKey)
  assert.equal((await api(page, 'tasks/' + existing.id)).status, 'pending')

  await page.unroute('**/api/offline')
  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await dialog.getByText('Offline tasks · 0 queued', { exact: true }).waitFor()
  assert.equal((await api(page, 'tasks/' + existing.id)).status, 'done')
})

test('background snapshot refresh preserves check-sync warning while queued items remain unsynchronized', async t => {
  const page = await visit(t, '#/today')
  const initial = await api(page, 'offline?list=1')
  const seededSnapshot = JSON.stringify({
    ...initial,
    updated: Date.now() - 5000,
    queue: [
      { key: crypto.randomUUID(), title: 'Unsynced draft one' },
      { key: crypto.randomUUID(), title: 'Unsynced draft two' },
    ],
  })
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), ['tasker.offline.v1', seededSnapshot])

  let failedPostSeen = false
  let postFailureRefreshCompleted = false
  await page.route('**/api/offline*', async route => {
    const req = route.request()
    if (req.method() === 'POST') {
      failedPostSeen = true
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Temporary outage' }) })
    }
    if (req.method() === 'GET' && req.url().includes('list=1')) {
      const response = await route.fetch()
      await route.fulfill({ response })
      if (failedPostSeen) postFailureRefreshCompleted = true
      return
    }
    return route.continue()
  })

  await page.reload()
  const warningButton = page.getByRole('button', { name: 'Offline tasks · 2 queued · check sync', exact: true })
  await warningButton.waitFor()

  // Wait for the subsequent background updateSnapshot() GET to finish and commit fresh rows.
  const updatedBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('tasker.offline.v1')).updated)
  await until(() => postFailureRefreshCompleted, Boolean)
  await until(
    () => page.evaluate(() => JSON.parse(localStorage.getItem('tasker.offline.v1')).updated),
    updated => updated > updatedBefore,
  )

  // Warning must still be visible after background refresh because both drafts remain unsynchronized.
  assert.equal(await warningButton.isVisible(), true)
  await warningButton.click()
  const dialog = page.getByRole('dialog', { name: 'Offline tasks' })
  await dialog.getByRole('alert').filter({ hasText: /Temporary outage/i }).waitFor()
  await dialog.getByText('Unsynced draft one').waitFor()
  await dialog.getByText('Unsynced draft two').waitFor()

  // Manual retry succeeds once backend recovers and clears the check-sync warning.
  await page.unroute('**/api/offline*')
  await dialog.getByRole('button', { name: 'Sync now' }).click()
  await dialog.getByText('Offline tasks · 0 queued', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Offline tasks · 0 queued', exact: true }).waitFor()
  const tasks = await api(page, 'tasks?kind=planner')
  assert.ok(tasks.some(item => item.title === 'Unsynced draft one'))
  assert.ok(tasks.some(item => item.title === 'Unsynced draft two'))
})
