import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { checkEnvironment, defaultPersistDir, parseFlagValue, webDir } from './lib.mjs'
import { migrateLocal } from './db-migrate.mjs'
import { seedDemo } from './db-seed.mjs'

const argv = process.argv.slice(2)
const wantDemo = argv.includes('--demo') || argv.includes('--seed')
const forceInstall = argv.includes('--force')
const skipInstall = argv.includes('--skip-install')
const customPersist = parseFlagValue(argv, '--persist-to')
const persistDir = customPersist ? resolve(customPersist) : defaultPersistDir

console.log('Tasker Setup')
console.log('────────────')

// 1. Validate runtime environment
const envCheck = checkEnvironment()
if (!envCheck.ok) {
  console.error('\nEnvironment check failed:')
  for (const issue of envCheck.issues) {
    console.error(`  • ${issue}`)
  }
  process.exit(1)
}
console.log(`✓ Node.js v${process.versions.node}, npm v${envCheck.npmVersion}`)

// 2. Install dependencies if missing or forced
const needsInstall = forceInstall || !existsSync(join(webDir, 'node_modules/wrangler/bin/wrangler.js'))
if (!skipInstall && needsInstall) {
  console.log('\nInstalling tasker-web dependencies...')
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const installArgs = existsSync(join(webDir, 'package-lock.json')) ? ['ci'] : ['install']
  const res = spawnSync(npmCmd, installArgs, { cwd: webDir, stdio: 'inherit' })
  if (res.status !== 0) {
    console.error('\nDependency installation failed. Check your network connection or npm permissions and retry.')
    process.exit(res.status ?? 1)
  }
  console.log('✓ Dependencies installed')
} else {
  console.log('✓ Dependencies already installed (use --force to reinstall)')
}

// 3. Initialize & migrate local D1 database
console.log('\nInitializing and migrating local database...')
try {
  const result = migrateLocal({ persistDir })
  console.log(
    result.fresh
      ? '✓ Local database initialized'
      : `✓ Local database ready (${result.applied.length} pending migration(s) applied)`,
  )
} catch (cause) {
  console.error('\nDatabase setup failed:', cause instanceof Error ? cause.message : cause)
  process.exit(1)
}

// 4. Optional demo data
if (wantDemo) {
  console.log('\nSeeding demonstration data...')
  seedDemo({ persistDir })
  console.log('✓ Demonstration data ready')
}

console.log(`
Setup complete!
───────────────
Start Tasker locally:
  npm run dev

Then open:
  http://127.0.0.1:5173

Helpful commands:
  npm run db:seed       Add sample tasks & Markdown notes
  npm run db:backup     Back up local database (SQLite + JSON)
  npm run db:migrate    Apply any new database migrations
  npm test              Run unit and API tests

Keyboard tips once open:
  Ctrl+K  Command Palette   |   c  Quick Add   |   ?  Shortcuts
`)
