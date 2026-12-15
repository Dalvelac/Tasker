import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import type { AppContext } from '../functions/_shared/db.ts'
import { loadFunction, readProjectFile, sqliteBinding } from './support/functionHarness.ts'

test('one stale Markdown replacement rolls back earlier creates and receipts in the same D1 batch', async t => {
  const { onRequestPost } = loadFunction<{onRequestPost: (ctx:AppContext) => Promise<Response>}>('functions/api/markdown.ts')
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(readProjectFile('schema.sql'))
  db.exec("INSERT INTO tasks(title,section_id,kind,notes,source_path,source_path_key,revision) VALUES('Local',1,'note','Current','A.md','a.md',2)")
  const call = (revision:number) => onRequestPost({env:{ DB:sqliteBinding(db) },request:new Request('http://localhost/api/markdown',{
    method:'POST',body:JSON.stringify({ sectionId:1,changes:[
      {path:'B.md',title:'New',content:'Create me'},
      {path:'A.md',id:1,revision,title:'Local',content:'Merged'},
    ] }),
  })})
  assert.equal((await call(1)).status,409)
  assert.equal(db.prepare('SELECT * FROM task_changes').all().length,0)
  assert.deepEqual(db.prepare('SELECT notes FROM tasks').all().map(row => row.notes),['Current'])
  assert.equal((await call(2)).status,200)
  assert.deepEqual(db.prepare('SELECT notes FROM tasks ORDER BY id').all().map(row => row.notes),['Merged','Create me'])
})
