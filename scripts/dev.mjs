import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  acquireProcessLock,
  assertNoActiveProcessLock,
  checkEnvironment,
  defaultPersistDir,
  parseFlagValue,
  webDir,
  wranglerBin,
  wranglerEnv,
} from './lib.mjs'
import { migrateLocal } from './db-migrate.mjs'

const argv = process.argv.slice(2)
const apiPort = Number(parseFlagValue(argv, '--api-port') ?? process.env.TASKER_API_PORT ?? 8788)
const webPort = Number(parseFlagValue(argv, '--port') ?? process.env.TASKER_PORT ?? 5173)
const customPersist = parseFlagValue(argv, '--persist-to')
const persistDir = customPersist ? resolve(customPersist) : defaultPersistDir

const envCheck = checkEnvironment()
if (!envCheck.ok) {
  console.error('Environment check failed:')
  for (const issue of envCheck.issues) console.error(`  • ${issue}`)
  process.exit(1)
}

if (!existsSync(wranglerBin)) {
  console.error('Dependencies are not installed yet. Run `npm run setup` first.')
  process.exit(1)
}

// Fail early with an actionable message when a port is taken
import { createServer } from 'node:net'
for (const [label, port, flag] of [
  ['API', apiPort, '--api-port'],
  ['web UI', webPort, '--port'],
]) {
  const free = await new Promise((done) => {
    const probe = createServer()
    probe.once('error', () => done(false))
    probe.listen(port, '127.0.0.1', () => probe.close(() => done(true)))
  })
  if (!free) {
    console.error(`Port ${port} (${label}) is already in use. Stop the other process or pass ${flag} <port>.`)
    process.exit(1)
  }
}

// Coordinate exclusive access to persistDir before running migrations or launching servers
let devLock = null
try {
  assertNoActiveProcessLock({ persistDir, action: 'start Tasker dev server' })
} catch (cause) {
  console.error('[db] Startup blocked:', cause instanceof Error ? cause.message : cause)
  process.exit(1)
}

// Auto-initialize / apply any pending migrations before launching servers
let migratedSqlitePath = null
try {
  const migration = migrateLocal({ persistDir, quiet: false })
  migratedSqlitePath = migration.sqlitePath ?? null
  if (migration.applied.length > 0) {
    console.log(`[db] Applied ${migration.applied.length} pending migration(s).`)
  }
} catch (cause) {
  console.error('[db] Automatic migration failed:', cause instanceof Error ? cause.message : cause)
  process.exit(1)
}

try {
  devLock = acquireProcessLock(persistDir, {
    role: 'dev-server',
    apiPort,
    webPort,
    sqlitePath: migratedSqlitePath,
  })
} catch (cause) {
  console.error('[db] Could not lock persistence directory:', cause instanceof Error ? cause.message : cause)
  process.exit(1)
}

process.on('exit', () => {
  devLock?.release()
})

function pipePrefixed(stream, prefix, target) {
  let buffer = ''
  stream.on('data', (chunk) => {
    buffer += chunk.toString()
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (line.trim()) target.write(`${prefix} ${line}\n`)
    }
  })
}

const children = []
let shuttingDown = false

function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  const alive = children.filter((child) => child.exitCode === null && !child.signalCode)
  if (alive.length === 0) {
    devLock?.release()
    process.exit(code)
    return
  }
  let remaining = alive.length
  const finish = () => {
    devLock?.release()
    process.exit(code)
  }
  const timer = setTimeout(finish, 1500)
  timer.unref()
  for (const child of alive) {
    child.once('exit', () => {
      remaining -= 1
      if (remaining <= 0) {
        clearTimeout(timer)
        finish()
      }
    })
    child.kill('SIGTERM')
  }
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

console.log(`[api] Starting Cloudflare Pages Functions on http://127.0.0.1:${apiPort}...`)
const apiProc = spawn(
  process.execPath,
  [
    wranglerBin,
    'pages',
    'dev',
    'public',
    '--ip',
    '127.0.0.1',
    '--port',
    String(apiPort),
    '--persist-to',
    persistDir,
  ],
  {
    cwd: webDir,
    env: wranglerEnv(persistDir),
    stdio: ['ignore', 'pipe', 'pipe'],
  },
)
children.push(apiProc)
pipePrefixed(apiProc.stdout, '[api]', process.stdout)
pipePrefixed(apiProc.stderr, '[api]', process.stderr)

apiProc.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[api] Exited unexpectedly with code ${code}.`)
    shutdown(code ?? 1)
  }
})

// Wait for API health check before launching Vite
const deadline = Date.now() + 30000
while (Date.now() < deadline) {
  if (apiProc.exitCode !== null) break
  const healthy = await fetch(`http://127.0.0.1:${apiPort}/api/sections`)
    .then((res) => res.ok)
    .catch(() => false)
  if (healthy) break
  await delay(150)
}

if (apiProc.exitCode !== null) {
  process.exit(apiProc.exitCode ?? 1)
}

const viteBin = join(webDir, 'node_modules/vite/bin/vite.js')
console.log(`[web] Starting Vite frontend on http://127.0.0.1:${webPort}...`)
const webProc = spawn(
  process.execPath,
  [viteBin, '--host', '127.0.0.1', '--port', String(webPort)],
  {
    cwd: webDir,
    env: { ...process.env, TASKER_API_URL: `http://127.0.0.1:${apiPort}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
)
children.push(webProc)
pipePrefixed(webProc.stdout, '[web]', process.stdout)
pipePrefixed(webProc.stderr, '[web]', process.stderr)

webProc.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[web] Exited unexpectedly with code ${code}.`)
    shutdown(code ?? 1)
  }
})

console.log(`\nTasker is running → http://127.0.0.1:${webPort} (API: http://127.0.0.1:${apiPort})\nPress Ctrl+C to stop.`)
