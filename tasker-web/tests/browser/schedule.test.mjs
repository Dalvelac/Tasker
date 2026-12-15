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
