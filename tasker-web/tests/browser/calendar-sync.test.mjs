import test from 'node:test'
import assert from 'node:assert/strict'
import { visit } from './fixtures.mjs'

test('Google read-only connection is opt-in, tab-local, merges calendars and handles deltas', async t => {
  const page = await visit(t, '#/calendar?date=2026-03-20')
  const requests = []
  await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.google={accounts:{oauth2:{initTokenClient(o){
      if(o.include_granted_scopes || o.scope.split(' ').length !== 2 || !o.scope.split(' ').every(s => s.endsWith('.readonly'))) throw Error('scope');
      return {requestAccessToken(){o.callback({access_token:'test-memory-token',expires_in:3600})}}
    }}}}`,
  }))
  await page.route('https://www.googleapis.com/**', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status:204, headers })
    assert.equal(req.method(), 'GET')
    assert.equal(req.headers().authorization, 'Bearer test-memory-token')
    requests.push(url)
    if (url.pathname.endsWith('calendarList')) return route.fulfill({ headers, json:{ items:[
      {id:'one',summary:'Work',primary:true},{id:'two',summary:'Family'}] } })
    const changed = url.searchParams.has('syncToken')
    return route.fulfill({ headers, json: { nextSyncToken:'delta',items: changed ? [{id:'m',status:'cancelled'}] : [
      {id:'m',iCalUID:'meeting',summary:'Design review',start:{dateTime:'2026-03-20T14:00:00+02:00'},end:{dateTime:'2026-03-20T15:00:00+02:00'}},
      {id:'a',iCalUID:'birthday',summary:'Day away',start:{date:'2026-03-20'},end:{date:'2026-03-21'},transparency:'transparent'},
    ] } })
  })
  await page.route('**/?oauth*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body:(await response.text()).replace('<head>','<head><meta name="tasker-google-client-id" content="fixture">') })
  })
  await page.goto('/?oauth=1#/calendar?date=2026-03-20')
  await page.locator('.calendar-connect summary').click()
  assert.equal(requests.length,0)
  const click = name => page.getByRole('button',{name,exact:true}).click()
  await click('Load Google sign-in')
  await click('Connect Google')
  await page.getByLabel('Family').check()
  await click('Sync this month')
  const rows = page.locator('.mini-task').filter({ hasText: 'Design review' })
  await rows.waitFor()
  assert.equal(await rows.count(),1)
  assert.match(await rows.innerText(),/12:00–13:00/)
  assert.equal(requests.length,3)
  assert.equal(await page.evaluate(() => JSON.stringify([localStorage,sessionStorage]).includes('test-memory-token')),false)
  if (process.env.TASKER_SHOTS) await page.screenshot({path:process.env.TASKER_SHOTS+'/calendar-sync.png'})
  await click('Sync this month')
  await rows.waitFor({state:'hidden'})
  assert.equal(requests.filter(u => u.searchParams.has('syncToken')).length,2)
  await click('Disconnect')
  await page.locator('.mini-task').filter({ hasText: 'Day away' }).waitFor({state:'hidden'})
})

test('Google Calendar preserves snapshot on failed refresh and disconnects cleanly on token expiry', async t => {
  const page = await visit(t, '#/calendar?date=2026-03-20')
  let failRefresh = false
  await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.google={accounts:{oauth2:{initTokenClient(o){
      return {requestAccessToken(){o.callback({access_token:'expiring-token',expires_in:2})}}
    }}}}`,
  }))
  await page.route('https://www.googleapis.com/**', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (url.pathname.endsWith('calendarList')) {
      return route.fulfill({ headers, json: { items: [{ id: 'one', summary: 'Work', primary: true }] } })
    }
    if (failRefresh) return route.fulfill({ status: 500, headers, json: { error: { message: 'Temporary error' } } })
    return route.fulfill({
      headers,
      json: {
        nextSyncToken: 'delta',
        items: [{
          id: 'm', iCalUID: 'meeting', summary: 'Standup',
          start: { dateTime: '2026-03-20T14:00:00Z' }, end: { dateTime: '2026-03-20T14:30:00Z' },
        }],
      },
    })
  })
  await page.route('**/?oauth*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: (await response.text()).replace('<head>', '<head><meta name="tasker-google-client-id" content="fixture">') })
  })

  await page.goto('/?oauth=1#/calendar?date=2026-03-20')
  await page.locator('.calendar-connect summary').click()
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await click('Load Google sign-in')
  await click('Connect Google')
  await click('Sync this month')
  const eventRow = page.locator('.mini-task').filter({ hasText: 'Standup' })
  await eventRow.waitFor()

  // Failed refresh reports an error while keeping the previously synced snapshot visible
  failRefresh = true
  await click('Sync this month')
  await page.getByText(/Google Calendar could not refresh/i).waitFor()
  assert.equal(await eventRow.isVisible(), true)

  // Token expiry (expires_in: 2s) clears cached events and prompts reconnection
  await page.getByText(/Access expired\. Reconnect to refresh\./i).waitFor()
  await eventRow.waitFor({ state: 'hidden' })
})
