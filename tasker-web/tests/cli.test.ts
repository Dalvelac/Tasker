import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'

const cli = fileURLToPath(new URL('../../bin/tasker.mjs',import.meta.url))
const run = (args:string[], env:Record<string,string> = {}) => spawnSync(process.execPath,[cli,...args],{env, encoding:'utf8'})
function runAsync(args: string[], env: Record<string, string>) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { env })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  })
}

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
  if (process.platform !== 'win32') {
    const bashScript = run(['completion', 'bash']).stdout.trim()
    const check = spawnSync('bash', ['-c', `${bashScript} && complete -p tasker`], { encoding: 'utf8' })
    assert.equal(check.status, 0, check.stderr)
    assert.match(check.stdout, /complete -W .* tasker/)
  }
  assert.match(run(['add','--priority','urgent']).stderr,/title/)
  assert.match(run(['list','--limit','501']).stderr,/numeric/)
  assert.match(run(['done','2','--key','abc']).stderr,/Unexpected option/)
})

test('CLI authenticates through an isolated HTTPS proxy with Bearer or Cloudflare Access tokens and blocks redirects', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tasker-https-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const keyPath = join(dir, 'key.pem')
  const certPath = join(dir, 'cert.pem')
  const gen = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', keyPath, '-out', certPath,
    '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost',
  ], { encoding: 'utf8' })
  if (gen.status !== 0) {
    t.skip('openssl unavailable for ephemeral HTTPS proxy fixture')
    return
  }

  const receivedHeaders: Array<Record<string, string | string[] | undefined>> = []
  let redirectNext = false
  const server = createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (req, res) => {
    receivedHeaders.push(req.headers)
    if (redirectNext) {
      res.writeHead(302, { Location: 'https://evil.invalid/leak' })
      res.end()
      return
    }
    const authOk =
      req.headers.authorization === 'Bearer top-secret-token' ||
      (req.headers['cf-access-client-id'] === 'cf-id' && req.headers['cf-access-client-secret'] === 'cf-secret')
    if (!authOk) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Unauthorized' }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ data: [{ id: 1, title: 'Protected item', priority: 'normal', status: 'pending' }] }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const { port } = server.address() as AddressInfo
  const httpsUrl = `https://127.0.0.1:${port}`

  const tokenFile = join(dir, 'bearer.token')
  writeFileSync(tokenFile, 'top-secret-token\n', { mode: 0o600 })

  // 1. Bearer token file auth over HTTPS succeeds
  const bearerRes = await runAsync(['list', '--json'], {
    TASKER_URL: httpsUrl,
    TASKER_TOKEN_FILE: tokenFile,
    NODE_EXTRA_CA_CERTS: certPath,
  })
  assert.equal(bearerRes.status, 0, bearerRes.stderr)
  assert.equal(JSON.parse(bearerRes.stdout)[0].title, 'Protected item')
  assert.equal(receivedHeaders.at(-1)?.authorization, 'Bearer top-secret-token')

  // 2. Cloudflare Access service token auth over HTTPS succeeds
  const cfRes = await runAsync(['list', '--json'], {
    TASKER_URL: httpsUrl,
    TASKER_CF_CLIENT_ID: 'cf-id',
    TASKER_CF_CLIENT_SECRET: 'cf-secret',
    NODE_EXTRA_CA_CERTS: certPath,
  })
  assert.equal(cfRes.status, 0, cfRes.stderr)
  assert.equal(JSON.parse(cfRes.stdout)[0].title, 'Protected item')

  // 3. Mixing both auth methods is rejected without leaking secrets
  const mixedRes = await runAsync(['list', '--json'], {
    TASKER_URL: httpsUrl,
    TASKER_TOKEN_FILE: tokenFile,
    TASKER_CF_CLIENT_ID: 'cf-id',
    TASKER_CF_CLIENT_SECRET: 'cf-secret',
    NODE_EXTRA_CA_CERTS: certPath,
  })
  assert.equal(mixedRes.status, 1)
  assert.doesNotMatch(mixedRes.stderr, /top-secret-token|cf-secret/)

  // 4. Redirects fail closed so auth headers are never forwarded
  redirectNext = true
  const redirectRes = await runAsync(['list', '--json'], {
    TASKER_URL: httpsUrl,
    TASKER_TOKEN_FILE: tokenFile,
    NODE_EXTRA_CA_CERTS: certPath,
  })
  assert.equal(redirectRes.status, 1)
  assert.doesNotMatch(redirectRes.stderr, /top-secret-token/)
})
