import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'

const cli = fileURLToPath(new URL('../../bin/tasker.mjs',import.meta.url))
const run = (args:string[], env:Record<string,string> = {}) => spawnSync(process.execPath,[cli,...args],{env, encoding:'utf8'})

test('CLI only sends credentials over HTTPS, never echoes secrets and rejects unsafe token files', t => {
  const dir = mkdtempSync(join(tmpdir(),'tasker-cli-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  const path = join(dir,'token')
  writeFileSync(path,'private-value',{mode:0o644})
  for (const url of ['http://example.org','http://localhost:8788','https://user:private-value@example.org']) {
    const result = run(['list','--json'], { TASKER_URL:url, TASKER_TOKEN_FILE:path })
    assert.equal(result.status,1)
    assert.doesNotMatch(result.stderr,/private-value/)
    assert.match(JSON.parse(result.stderr).error,/HTTPS/)
  }
  if (process.platform !== 'win32') {
    const result = run(['list'], { TASKER_URL:'https://example.invalid',TASKER_TOKEN_FILE:path })
    assert.match(result.stderr,/mode 600/)
  }
})

test('CLI completion and argument validation work without a running API', () => {
  for (const shell of ['bash','zsh','fish']) assert.match(run(['completion',shell]).stdout,/schedule focus/)
  assert.match(run(['add','--priority','urgent']).stderr,/title/)
  assert.match(run(['list','--limit','501']).stderr,/numeric/)
  assert.match(run(['done','2','--key','abc']).stderr,/Unexpected option/)
})
