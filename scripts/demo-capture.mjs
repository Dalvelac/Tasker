// Captures README / demo screenshots from the real app against a disposable seeded database.
// Usage: node scripts/demo-capture.mjs [--out docs/assets] [--keep]
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '../tasker-web/node_modules/playwright/index.mjs'
import { seedDemo } from './db-seed.mjs'
import { migrateLocal } from './db-migrate.mjs'
import { parseFlagValue, webDir, wranglerBin, wranglerEnv } from './lib.mjs'

const argv = process.argv.slice(2)
const outDir = resolve(parseFlagValue(argv, '--out') ?? 'docs/assets')
const persistDir = mkdtempSync(join(tmpdir(), 'tasker-capture-'))
mkdirSync(outDir, { recursive: true })

async function freePort() {
  const s = createServer()
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  const { port } = s.address()
  await new Promise((r) => s.close(r))
  return port
}

migrateLocal({ persistDir, quiet: true })
seedDemo({ persistDir, quiet: true, hideDefaultSections: true })
const port = await freePort()
const server = spawn(
  process.execPath,
  [wranglerBin, 'pages', 'dev', 'dist', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(await freePort()), '--persist-to', persistDir],
  { cwd: webDir, env: wranglerEnv(persistDir), stdio: 'ignore' },
)
const base = `http://127.0.0.1:${port}`
try {
  for (let i = 0; i < 200; i++) {
    if (await fetch(base + '/api/sections').then((r) => r.ok).catch(() => false)) break
    await delay(150)
  }
  const browser = await chromium.launch()
  const shot = async (name, theme, setup, size = { width: 1440, height: 860 }) => {
    const ctx = await browser.newContext({ viewport: size, timezoneId: 'UTC', deviceScaleFactor: 2 })
    await ctx.addInitScript((t) => {
      localStorage.setItem('tasker.config.v1', JSON.stringify({ version: 1, theme: t }))
    }, theme)
    const page = await ctx.newPage()
    await page.route(/^https:\/\//, (r) => r.abort())
    await setup(page)
    await delay(500)
    await page.screenshot({ path: join(outDir, name) })
    await ctx.close()
  }
  const goto = (hash) => async (p) => {
    await p.goto(base + '/' + hash)
    await p.locator('.view-title').first().waitFor()
  }
  await shot('today-dark.png', 'dark', goto('#/today'))
  await shot('today-light.png', 'light', goto('#/today'))
  await shot('dashboard-dark.png', 'dark', goto('#/dashboard'))
  await shot('split-vault-dark.png', 'dark', async (p) => {
    await goto('#/today')(p)
    await p.keyboard.press('Alt+V')
    await p.locator('[data-pane="secondary"]').waitFor()
    await p.keyboard.press('j')
  })
  await shot('palette-dark.png', 'dark', async (p) => {
    await goto('#/today')(p)
    await p.keyboard.press('j')
    await p.keyboard.press('Control+k')
    await p.getByRole('dialog', { name: 'Command palette' }).waitFor()
  })
  await shot('shortcuts-dark.png', 'dark', async (p) => {
    await goto('#/inbox')(p)
    await p.keyboard.press('?')
    await p.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor()
  })
  await shot('mobile-today-dark.png', 'dark', goto('#/today'), { width: 390, height: 844 })
  await browser.close()
  console.log('Screenshots written to', outDir)
} finally {
  server.kill('SIGTERM')
  await once(server, 'exit').catch(() => {})
  if (!argv.includes('--keep')) rmSync(persistDir, { recursive: true, force: true })
}
