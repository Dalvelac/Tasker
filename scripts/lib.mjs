import { accessSync, constants, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const webDir = join(rootDir, 'tasker-web')
export const wranglerBin = join(webDir, 'node_modules/wrangler/bin/wrangler.js')
export const defaultPersistDir = join(webDir, '.wrangler/state')

export function parseMinNode(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number)
  return major > 22 || (major === 22 && minor >= 13)
}

export function checkEnvironment() {
  const issues = []
  if (!parseMinNode()) {
    issues.push(
      `Node.js >= 22.13.0 is required (found v${process.versions.node}). Install Node 22.13+ from https://nodejs.org or via nvm.`,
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

export function findLocalD1Sqlite(persistDir = defaultPersistDir) {
  const d1Dir = join(persistDir, 'v3/d1/miniflare-D1DatabaseObject')
  if (!existsSync(d1Dir)) return null
  const candidates = readdirSync(d1Dir)
    .filter((name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite')
    .map((name) => {
      const fullPath = join(d1Dir, name)
      return { fullPath, mtimeMs: statSync(fullPath).mtimeMs }
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
  return candidates[0]?.fullPath ?? null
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
