import test from 'node:test'
import assert from 'node:assert/strict'
import { api, visit, until } from './fixtures.mjs'

test('review compares Markdown before writing and merges with grouped undo', async t => {
  const page = await visit(t,'#/obsidian')
  const vault = await api(page,'sections','POST',{ name:'Release vault',is_vault:true })
  const note = await api(page,'tasks','POST',{ kind:'note',title:'Readme',source_path:'Readme.md',section_id:vault.id,notes:'Local body' })
  await api(page,'tasks','POST',{title:'Readme'})
  await page.goto('/?review=1#/obsidian?vault='+vault.id)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button',{name:'Review files'}).click()
  await (await chooser).setFiles(['Readme','Changelog'].map(name => ({
    name:name+'.md',mimeType:'text/markdown',buffer:Buffer.from('New '+name),
  })))
  const dialog = page.getByRole('dialog',{name:'Review Markdown import'})
  await dialog.getByText('Local body',{exact:true}).waitFor()
  await dialog.getByText('New Readme',{exact:true}).waitFor()
  await dialog.getByText(/Matching planner title/).waitFor()
  const action = dialog.getByLabel('Action for Readme.md')
  assert.equal(await action.inputValue(),'skip')
  await dialog.getByRole('button',{name:'Apply 1 change'}).waitFor()
  await action.selectOption('merge')
  const list = () => api(page,'tasks?kind=vault&includeDone=true&sectionId='+vault.id)
  assert.equal((await list()).length,1)
  if (process.env.TASKER_SHOTS) await page.screenshot({path:process.env.TASKER_SHOTS+'/review.png'})
  await dialog.getByRole('button',{name:'Apply 2 changes'}).click()
  await dialog.waitFor({state:'hidden'})
  assert.equal((await api(page,'tasks/'+note.id)).notes,'Local body\n\n---\n\nNew Readme')
  assert.equal((await list()).length,2)
  await page.getByRole('button',{name:'Undo Markdown import'}).click()
  await until(list, rows => rows.length === 1 && rows[0].notes === 'Local body')
})
