import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const webDir = join(rootDir, 'tasker-web')
export const wranglerBin = join(webDir, 'node_modules/wrangler/bin/wrangler.js')
export const defaultPersistDir = join(webDir, '.wrangler/state')

export function parseMinNode(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number)
  return major > 22 || (major === 22 && minor >= 19)
}

export function checkEnvironment() {
  const issues = []
  if (!parseMinNode()) {
    issues.push(
      `Node.js >= 22.19.0 is required (found v${process.versions.node}). Install Node 22.19+ from https://nodejs.org or via nvm.`,
    )
  }
  const npmCheck = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (npmCheck.status !== 0) {
    issues.push('npm was not found on PATH. Reinstall Node.js or ensure npm is available.')
  }
  if (!existsSync(join(webDir, 'package.json'))) {
    issues.push(`Expected tasker-web/package.json under ${rootDir}. Run commands from the Tasker repository root.`)
  }
  return { ok: issues.length === 0, issues, npmVersion: npmCheck.stdout?.trim() ?? '' }
}

function isWritableDir(dir) {
  try {
    mkdirSync(dir, { recursive: true })
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

export function wranglerEnv(persistDir = defaultPersistDir) {
  const env = {
    ...process.env,
    WRANGLER_SEND_METRICS: 'false',
  }
  const preferredConfig = env.XDG_CONFIG_HOME
    ? join(env.XDG_CONFIG_HOME, '.wrangler')
    : join(homedir(), '.config', '.wrangler')

  if (!isWritableDir(preferredConfig)) {
    const fallbackConfig = join(persistDir, 'xdg-config')
    mkdirSync(fallbackConfig, { recursive: true })
    env.XDG_CONFIG_HOME = fallbackConfig
  }
  if (!env.WRANGLER_LOG_PATH) {
    const logDir = join(persistDir, 'logs')
    mkdirSync(logDir, { recursive: true })
    env.WRANGLER_LOG_PATH = join(logDir, 'wrangler.log')
  }
  return env
}

export function runWrangler(args, { persistDir = defaultPersistDir, stdio = 'pipe' } = {}) {
  if (!existsSync(wranglerBin)) {
    throw new Error('Wrangler is not installed yet. Run `npm run setup` first to install dependencies.')
  }
  return execFileSync(process.execPath, [wranglerBin, ...args], {
    cwd: webDir,
    env: wranglerEnv(persistDir),
    encoding: 'utf8',
    stdio,
  })
}

export function listLocalD1Sqlites(persistDir = defaultPersistDir) {
  const d1Dir = join(persistDir, 'v3/d1/miniflare-D1DatabaseObject')
  if (!existsSync(d1Dir)) return []
  return readdirSync(d1Dir)
    .filter((name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite' && !name.includes('.tmp-'))
    .map((name) => {
      const fullPath = join(d1Dir, name)
      return { name, fullPath, mtimeMs: statSync(fullPath).mtimeMs }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function findLocalD1Sqlite(persistDir = defaultPersistDir, { sqliteFile = null } = {}) {
  if (sqliteFile) {
    const resolved = resolve(sqliteFile)
    if (!existsSync(resolved)) {
      throw new Error(`Specified SQLite database file does not exist: ${resolved}`)
    }
    return resolved
  }
  const candidates = listLocalD1Sqlites(persistDir)
  if (candidates.length === 0) return null
  if (candidates.length > 1) {
    const listing = candidates.map((entry) => `  - ${entry.fullPath}`).join('\n')
    throw new Error(
      `Multiple local D1 SQLite files found under ${persistDir}:\n${listing}\nPass --db <path-to-sqlite> to choose the target database explicitly.`,
    )
  }
  return candidates[0].fullPath
}

export function parseFlagValue(argv, flag) {
  const eq = argv.find((arg) => arg.startsWith(`${flag}=`))
  if (eq) return eq.slice(flag.length + 1)
  const index = argv.indexOf(flag)
  if (index !== -1 && argv[index + 1] && !argv[index + 1].startsWith('-')) {
    return argv[index + 1]
  }
  return null
}

const PROCESS_LOCK_FILENAME = '.tasker-db.lock'

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (cause) {
    // EPERM means the process exists but belongs to another user.
    return Boolean(cause && typeof cause === 'object' && cause.code === 'EPERM')
  }
}

export function inferPersistDirFromSqlite(sqlitePath) {
  if (!sqlitePath) return null
  const resolved = resolve(sqlitePath)
  const d1Dir = dirname(resolved)
  if (basename(d1Dir) === 'miniflare-D1DatabaseObject') {
    const d1Parent = dirname(d1Dir)
    if (basename(d1Parent) === 'd1') {
      const v3Parent = dirname(d1Parent)
      if (basename(v3Parent) === 'v3') {
        return dirname(v3Parent)
      }
    }
  }
  return null
}

export function processLockPathForDir(dir) {
  return join(resolve(dir), PROCESS_LOCK_FILENAME)
}

function readProcessLock(lockPath) {
  if (!existsSync(lockPath)) return null
  try {
    const parsed = JSON.parse(readFileSync(lockPath, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return null
    return parsed
  } catch {
    return null
  }
}

export function collectLockPaths({ persistDir = null, sqlitePath = null } = {}) {
  const paths = new Set()
  if (persistDir) paths.add(processLockPathForDir(persistDir))
  if (sqlitePath) {
    const inferred = inferPersistDirFromSqlite(sqlitePath)
    if (inferred) paths.add(processLockPathForDir(inferred))
    paths.add(processLockPathForDir(dirname(resolve(sqlitePath))))
  }
  return [...paths]
}

export function assertNoActiveProcessLock({ persistDir = null, sqlitePath = null, action = 'modify database' } = {}) {
  for (const lockPath of collectLockPaths({ persistDir, sqlitePath })) {
    const info = readProcessLock(lockPath)
    if (!info) continue
    const pid = Number(info.pid)
    if (isProcessAlive(pid)) {
      const role = typeof info.role === 'string' ? info.role : 'tasker process'
      throw new Error(
        `Cannot ${action} while ${role} (PID ${pid}) is running (lock: ${lockPath}). Stop the running process first and retry.`,
      )
    }
    // Stale lock from an exited/crashed process: clean it up safely.
    rmSync(lockPath, { force: true })
  }
}

export function acquireProcessLock(dir, metadata = {}) {
  const targetDir = resolve(dir)
  mkdirSync(targetDir, { recursive: true })
  const lockPath = processLockPathForDir(targetDir)
  const payload = JSON.stringify(
    {
      pid: process.pid,
      role: metadata.role ?? 'tasker',
      startedAt: new Date().toISOString(),
      ...metadata,
    },
    null,
    2,
  )

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(lockPath, 'wx')
      try {
        writeFileSync(fd, payload + '\n', 'utf8')
      } finally {
        closeSync(fd)
      }
      let released = false
      return {
        lockPath,
        release() {
          if (released) return
          released = true
          try {
            const current = readProcessLock(lockPath)
            if (!current || Number(current.pid) === process.pid) {
              rmSync(lockPath, { force: true })
            }
          } catch {
            // Best-effort lock cleanup on process exit.
          }
        },
      }
    } catch (cause) {
      if (!cause || typeof cause !== 'object' || cause.code !== 'EEXIST') throw cause
      const existing = readProcessLock(lockPath)
      const existingPid = Number(existing?.pid)
      if (existing && isProcessAlive(existingPid)) {
        const role = typeof existing.role === 'string' ? existing.role : 'tasker process'
        throw new Error(
          `Database directory ${targetDir} is currently locked by active ${role} (PID ${existingPid}). Stop that process first and retry.`,
        )
      }
      // Lock file is stale or malformed; remove and retry atomic acquisition once.
      rmSync(lockPath, { force: true })
    }
  }

  throw new Error(`Could not acquire database lock at ${lockPath}. Another process may have just started.`)
}
