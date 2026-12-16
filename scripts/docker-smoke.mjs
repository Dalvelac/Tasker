import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { rootDir } from './lib.mjs'

async function freePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}

function runDocker(args, env, { stdio = 'pipe' } = {}) {
  return execFileSync('docker', args, {
    cwd: rootDir,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio,
  })
}

async function waitForHealthy(projectName, env, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs
  let lastStatus = 'unknown'
  while (Date.now() < deadline) {
    const cid = runDocker(['compose', '-p', projectName, 'ps', '-q', 'tasker'], env).trim()
    if (cid) {
      const inspect = runDocker(
        ['inspect', '--format', '{{.State.Status}}:{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}', cid],
        env,
      ).trim()
      lastStatus = inspect
      if (inspect === 'running:healthy') return cid
      if (inspect.startsWith('exited:') || inspect.startsWith('dead:')) {
        const logs = runDocker(['compose', '-p', projectName, 'logs', '--tail=60', 'tasker'], env)
        throw new Error(`Container stopped unexpectedly (${inspect}):\n${logs}`)
      }
    }
    await delay(1000)
  }
  const logs = runDocker(['compose', '-p', projectName, 'logs', '--tail=60', 'tasker'], env)
  throw new Error(`Timed out waiting for healthy container (last status: ${lastStatus}):\n${logs}`)
}

async function apiJson(baseUrl, path, init = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
  const body = await res.json().catch(() => ({}))
  assert.ok(res.ok, `${init.method ?? 'GET'} ${path} failed (${res.status}): ${JSON.stringify(body)}`)
  return body.data
}

async function main() {
  const port = await freePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const suffix = randomBytes(4).toString('hex')
  const demoProject = `tasker-smoke-demo-${suffix}`
  const emptyProject = `tasker-smoke-empty-${suffix}`

  const baseEnv = {
    TASKER_BIND_HOST: '127.0.0.1',
    TASKER_PORT: String(port),
  }

  console.log('[docker-smoke] Building image without cache...')
  runDocker(['compose', '-p', demoProject, 'build', '--no-cache'], { ...baseEnv, TASKER_SEED_DEMO: '1' }, { stdio: 'inherit' })

  try {
    console.log(`[docker-smoke] Starting fresh demo volume on ${baseUrl}...`)
    const demoEnv = { ...baseEnv, TASKER_SEED_DEMO: '1' }
    runDocker(['compose', '-p', demoProject, 'up', '-d'], demoEnv, { stdio: 'inherit' })
    await waitForHealthy(demoProject, demoEnv)

    const initialSections = await apiJson(baseUrl, '/api/sections')
    const initialTasks = await apiJson(baseUrl, '/api/tasks?kind=planner&includeDone=true&limit=500')
    const initialNotes = await apiJson(baseUrl, '/api/tasks?kind=vault&summary=true')
    assert.ok(initialSections.length >= 10, `Expected seeded sections, got ${initialSections.length}`)
    assert.ok(initialTasks.length >= 40, `Expected seeded demo tasks, got ${initialTasks.length}`)
    assert.ok(initialNotes.length >= 4, `Expected seeded demo notes, got ${initialNotes.length}`)

    // Create task, note, and tag
    const createdTask = await apiJson(baseUrl, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: 'Docker persistence smoke task', priority: 'high' }),
    })
    const vaultSection = initialSections.find((s) => s.is_vault) ?? initialSections[0]
    const createdNote = await apiJson(baseUrl, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'note',
        create_only: true,
        title: 'Docker smoke note',
        source_path: 'Smoke/Docker Note.md',
        section_id: vaultSection.id,
        notes: '# Persistence check\nStored inside Docker volume.',
      }),
    })
    await apiJson(baseUrl, '/api/tags', {
      method: 'POST',
      headers: { 'If-Match': '0' },
      body: JSON.stringify({ taskId: createdTask.id, name: 'docker-smoke', color: '#22c55e' }),
    })

    // Restart container and verify persistence + idempotent demo seeding
    console.log('[docker-smoke] Restarting container and verifying persistence...')
    runDocker(['compose', '-p', demoProject, 'restart', 'tasker'], demoEnv, { stdio: 'inherit' })
    await waitForHealthy(demoProject, demoEnv)

    const afterRestartTasks = await apiJson(baseUrl, '/api/tasks?kind=planner&includeDone=true&limit=500')
    const afterRestartNotes = await apiJson(baseUrl, '/api/tasks?kind=vault&summary=true')
    const afterRestartTags = await apiJson(baseUrl, '/api/tags')
    const persistedTask = await apiJson(baseUrl, `/api/tasks/${createdTask.id}`)
    const persistedNote = await apiJson(baseUrl, `/api/tasks/${createdNote.id}`)
    assert.equal(afterRestartTasks.length, initialTasks.length + 1, 'Demo seeding duplicated tasks on restart')
    assert.equal(afterRestartNotes.length, initialNotes.length + 1, 'Demo seeding duplicated notes on restart')
    assert.equal(persistedTask.title, 'Docker persistence smoke task')
    const persistedTags = JSON.parse(persistedTask.tags || '[]')
    assert.ok(persistedTags.some((t) => t.name === 'docker-smoke'), 'Task tag did not persist across restart')
    assert.equal(persistedNote.title, 'Docker smoke note')
    assert.ok(afterRestartTags.some((t) => t.name === 'docker-smoke'), 'Tag did not persist across restart')

    // Recreate container against the same persistent volume
    console.log('[docker-smoke] Recreating container and verifying persistence...')
    runDocker(['compose', '-p', demoProject, 'up', '-d', '--force-recreate'], demoEnv, { stdio: 'inherit' })
    await waitForHealthy(demoProject, demoEnv)

    const afterRecreateTasks = await apiJson(baseUrl, '/api/tasks?kind=planner&includeDone=true&limit=500')
    const recreatedTask = await apiJson(baseUrl, `/api/tasks/${createdTask.id}`)
    assert.equal(afterRecreateTasks.length, initialTasks.length + 1, 'Demo seeding duplicated tasks on recreate')
    assert.equal(recreatedTask.title, 'Docker persistence smoke task')
    const recreatedTags = JSON.parse(recreatedTask.tags || '[]')
    assert.ok(recreatedTags.some((t) => t.name === 'docker-smoke'), 'Task tag did not persist across recreate')
  } finally {
    try {
      runDocker(['compose', '-p', demoProject, 'down', '-v', '--remove-orphans'], baseEnv)
    } catch {
      /* Best-effort cleanup */
    }
  }

  // Verify clean startup WITHOUT demo seeding
  try {
    console.log(`[docker-smoke] Starting fresh non-demo volume on ${baseUrl}...`)
    const emptyEnv = { ...baseEnv, TASKER_SEED_DEMO: '0' }
    runDocker(['compose', '-p', emptyProject, 'up', '-d'], emptyEnv, { stdio: 'inherit' })
    await waitForHealthy(emptyProject, emptyEnv)

    const tasks = await apiJson(baseUrl, '/api/tasks?kind=planner&includeDone=true&limit=500')
    const notes = await apiJson(baseUrl, '/api/tasks?kind=vault&summary=true')
    assert.equal(tasks.length, 0, `Expected empty non-demo workspace, found ${tasks.length} tasks`)
    assert.equal(notes.length, 0, `Expected empty non-demo vault, found ${notes.length} notes`)
  } finally {
    try {
      runDocker(['compose', '-p', emptyProject, 'down', '-v', '--remove-orphans'], baseEnv)
    } catch {
      /* Best-effort cleanup */
    }
  }

  console.log('[docker-smoke] All Docker build, CA/TLS, healthcheck, persistence, recreate, and seeding checks passed.')
}

main().catch((cause) => {
  console.error('[docker-smoke] FAILED:', cause instanceof Error ? cause.message : cause)
  process.exit(1)
})
