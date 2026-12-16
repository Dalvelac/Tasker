import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { rootDir } from './lib.mjs'

export const SECTIONS_QUERY = '/api/sections'
export const PLANNER_TASKS_QUERY = '/api/tasks?kind=planner&includeDone=true&limit=500'
export const VAULT_NOTES_QUERY = '/api/tasks?kind=vault&summary=true&includeDone=true'
export const TAGS_QUERY = '/api/tags'

export const SMOKE_TASK_TITLE = 'Docker persistence smoke task'
export const SMOKE_NOTE_TITLE = 'Docker smoke note'
export const SMOKE_NOTE_PATH = 'Smoke/Docker Note.md'
export const SMOKE_NOTE_BODY = '# Persistence check\nStored inside Docker volume.'
export const SMOKE_TAG_NAME = 'docker-smoke'
export const SMOKE_TAG_COLOR = '#22c55e'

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

function assertDockerAvailable() {
  try {
    runDocker(['compose', 'version'], {})
  } catch (cause) {
    throw new Error(
      `Docker Compose v2 ("docker compose") is required to run scripts/docker-smoke.mjs: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
}

async function waitForHealthy(projectName, baseUrl, env, timeoutMs = 120000) {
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
      if (inspect === 'running:healthy') {
        const reachable = await fetch(`${baseUrl}${SECTIONS_QUERY}`)
          .then((res) => res.ok)
          .catch(() => false)
        if (reachable) return cid
      }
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

export async function apiJson(baseUrl, path, init = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
  const body = await res.json().catch(() => ({}))
  assert.ok(res.ok, `${init.method ?? 'GET'} ${path} failed (${res.status}): ${JSON.stringify(body)}`)
  return body.data
}

export async function seedAndVerifyDemoWorkspace(baseUrl) {
  const initialSections = await apiJson(baseUrl, SECTIONS_QUERY)
  const initialTasks = await apiJson(baseUrl, PLANNER_TASKS_QUERY)
  const initialNotes = await apiJson(baseUrl, VAULT_NOTES_QUERY)
  const initialTags = await apiJson(baseUrl, TAGS_QUERY)

  assert.ok(initialSections.length >= 10, `Expected seeded sections (>=10), got ${initialSections.length}`)
  assert.ok(initialTasks.length >= 40, `Expected seeded demo tasks (>=40), got ${initialTasks.length}`)
  assert.ok(initialNotes.length >= 4, `Expected seeded demo notes (>=4), got ${initialNotes.length}`)

  const createdTask = await apiJson(baseUrl, '/api/tasks', {
    method: 'POST',
    body: JSON.stringify({ title: SMOKE_TASK_TITLE, priority: 'high' }),
  })
  const vaultSection = initialSections.find((section) => section.is_vault) ?? initialSections[0]
  assert.ok(vaultSection, 'Expected at least one section for smoke vault note')
  const createdNote = await apiJson(baseUrl, '/api/tasks', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'note',
      create_only: true,
      title: SMOKE_NOTE_TITLE,
      source_path: SMOKE_NOTE_PATH,
      section_id: vaultSection.id,
      notes: SMOKE_NOTE_BODY,
    }),
  })
  await apiJson(baseUrl, '/api/tags', {
    method: 'POST',
    headers: { 'If-Match': '0' },
    body: JSON.stringify({ taskId: createdTask.id, name: SMOKE_TAG_NAME, color: SMOKE_TAG_COLOR }),
  })

  const tagsAfterCreate = await apiJson(baseUrl, TAGS_QUERY)
  const createdTag = tagsAfterCreate.find((tag) => tag.name === SMOKE_TAG_NAME)
  assert.ok(createdTag && Number.isInteger(createdTag.id), 'Created smoke tag was not returned by /api/tags')

  return {
    baseline: {
      sections: initialSections.length,
      tasks: initialTasks.length,
      notes: initialNotes.length,
      tags: initialTags.length,
    },
    created: {
      taskId: createdTask.id,
      noteId: createdNote.id,
      tagId: createdTag.id,
      vaultSectionId: vaultSection.id,
    },
  }
}

export async function verifyDemoPersistence(baseUrl, state, phase) {
  const { baseline, created } = state
  const sections = await apiJson(baseUrl, SECTIONS_QUERY)
  const tasks = await apiJson(baseUrl, PLANNER_TASKS_QUERY)
  const notes = await apiJson(baseUrl, VAULT_NOTES_QUERY)
  const tags = await apiJson(baseUrl, TAGS_QUERY)
  const persistedTask = await apiJson(baseUrl, `/api/tasks/${created.taskId}`)
  const persistedNote = await apiJson(baseUrl, `/api/tasks/${created.noteId}`)

  assert.equal(sections.length, baseline.sections, `Demo seeding duplicated sections after ${phase}`)
  assert.equal(tasks.length, baseline.tasks + 1, `Expected ${baseline.tasks + 1} tasks after ${phase}, got ${tasks.length}`)
  assert.equal(notes.length, baseline.notes + 1, `Expected ${baseline.notes + 1} notes after ${phase}, got ${notes.length}`)
  assert.equal(tags.length, baseline.tags + 1, `Expected ${baseline.tags + 1} tags after ${phase}, got ${tags.length}`)

  // Verify no duplicate seeded or created records by title/path
  assert.equal(
    tasks.filter((task) => task.title === SMOKE_TASK_TITLE).length,
    1,
    `Expected exactly 1 smoke task after ${phase}`,
  )
  assert.equal(
    notes.filter((note) => note.source_path === SMOKE_NOTE_PATH).length,
    1,
    `Expected exactly 1 smoke note after ${phase}`,
  )

  // Verify task identity, title, and tag association
  assert.equal(persistedTask.id, created.taskId, `Smoke task ID changed after ${phase}`)
  assert.equal(persistedTask.title, SMOKE_TASK_TITLE, `Smoke task title mismatch after ${phase}`)
  const taskTags = JSON.parse(persistedTask.tags || '[]')
  assert.ok(
    taskTags.some((tag) => tag.id === created.tagId && tag.name === SMOKE_TAG_NAME),
    `Task tag association missing after ${phase}`,
  )

  // Verify tag identity in global tag list
  const persistedTag = tags.find((tag) => tag.id === created.tagId)
  assert.ok(persistedTag, `Tag ID ${created.tagId} missing after ${phase}`)
  assert.equal(persistedTag.name, SMOKE_TAG_NAME, `Tag name mismatch after ${phase}`)
  assert.equal(persistedTag.color, SMOKE_TAG_COLOR, `Tag color mismatch after ${phase}`)

  // Verify note identity, section, title, and full body
  assert.equal(persistedNote.id, created.noteId, `Smoke note ID changed after ${phase}`)
  assert.equal(persistedNote.kind, 'note', `Smoke note kind mismatch after ${phase}`)
  assert.equal(persistedNote.section_id, created.vaultSectionId, `Smoke note section mismatch after ${phase}`)
  assert.equal(persistedNote.title, SMOKE_NOTE_TITLE, `Smoke note title mismatch after ${phase}`)
  assert.equal(persistedNote.source_path, SMOKE_NOTE_PATH, `Smoke note path mismatch after ${phase}`)
  assert.equal(persistedNote.notes, SMOKE_NOTE_BODY, `Smoke note body did not persist intact after ${phase}`)
}

export async function verifyEmptyWorkspace(baseUrl) {
  const sections = await apiJson(baseUrl, SECTIONS_QUERY)
  const tasks = await apiJson(baseUrl, PLANNER_TASKS_QUERY)
  const notes = await apiJson(baseUrl, VAULT_NOTES_QUERY)
  const tags = await apiJson(baseUrl, TAGS_QUERY)

  assert.equal(sections.length, 9, `Expected 9 default schema sections in non-demo workspace, found ${sections.length}`)
  assert.equal(
    sections.some((section) => section.is_vault),
    false,
    'Non-demo workspace unexpectedly contains demo vault sections',
  )
  assert.equal(tasks.length, 0, `Expected empty non-demo workspace, found ${tasks.length} tasks`)
  assert.equal(notes.length, 0, `Expected empty non-demo vault, found ${notes.length} notes`)
  assert.equal(tags.length, 0, `Expected 0 tags in non-demo workspace, found ${tags.length} tags`)
}

function cleanupProject(projectName, env, { removeImages = false } = {}) {
  const args = ['compose', '-p', projectName, 'down', '-v', '--remove-orphans']
  if (removeImages) args.push('--rmi', 'local')
  try {
    runDocker(args, env)
  } catch {
    /* Best-effort cleanup of disposable smoke resources */
  }
}

async function main() {
  assertDockerAvailable()

  const port = await freePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const suffix = randomBytes(4).toString('hex')
  const demoProject = `tasker-smoke-demo-${suffix}`
  const emptyProject = `tasker-smoke-empty-${suffix}`

  const baseEnv = {
    TASKER_BIND_HOST: '127.0.0.1',
    TASKER_PORT: String(port),
  }

  let cleaned = false
  const cleanupAll = () => {
    if (cleaned) return
    cleaned = true
    cleanupProject(demoProject, baseEnv, { removeImages: true })
    cleanupProject(emptyProject, baseEnv, { removeImages: true })
  }
  const onSignal = (signal) => {
    cleanupAll()
    process.exit(signal === 'SIGINT' ? 130 : 143)
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  try {
    console.log('[docker-smoke] Building image without cache...')
    runDocker(
      ['compose', '-p', demoProject, 'build', '--no-cache'],
      { ...baseEnv, TASKER_SEED_DEMO: '1' },
      { stdio: 'inherit' },
    )

    try {
      console.log(`[docker-smoke] Starting fresh demo volume on ${baseUrl}...`)
      const demoEnv = { ...baseEnv, TASKER_SEED_DEMO: '1' }
      runDocker(['compose', '-p', demoProject, 'up', '-d'], demoEnv, { stdio: 'inherit' })
      await waitForHealthy(demoProject, baseUrl, demoEnv)

      const state = await seedAndVerifyDemoWorkspace(baseUrl)

      console.log('[docker-smoke] Restarting container and verifying persistence...')
      runDocker(['compose', '-p', demoProject, 'restart', 'tasker'], demoEnv, { stdio: 'inherit' })
      await waitForHealthy(demoProject, baseUrl, demoEnv)
      await verifyDemoPersistence(baseUrl, state, 'restart')

      console.log('[docker-smoke] Recreating container and verifying persistence...')
      runDocker(['compose', '-p', demoProject, 'up', '-d', '--force-recreate'], demoEnv, { stdio: 'inherit' })
      await waitForHealthy(demoProject, baseUrl, demoEnv)
      await verifyDemoPersistence(baseUrl, state, 'recreate')
    } finally {
      cleanupProject(demoProject, baseEnv, { removeImages: false })
    }

    try {
      console.log(`[docker-smoke] Starting fresh non-demo volume on ${baseUrl}...`)
      const emptyEnv = { ...baseEnv, TASKER_SEED_DEMO: '0' }
      runDocker(['compose', '-p', emptyProject, 'up', '-d'], emptyEnv, { stdio: 'inherit' })
      await waitForHealthy(emptyProject, baseUrl, emptyEnv)
      await verifyEmptyWorkspace(baseUrl)
    } finally {
      cleanupProject(emptyProject, baseEnv, { removeImages: true })
    }

    console.log(
      '[docker-smoke] All Docker build, CA/TLS, healthcheck, persistence, recreate, and seeding checks passed.',
    )
  } finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    cleanupAll()
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  main().catch((cause) => {
    console.error('[docker-smoke] FAILED:', cause instanceof Error ? cause.message : cause)
    process.exit(1)
  })
}
