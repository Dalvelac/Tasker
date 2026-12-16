import type { AppContext } from '../_shared/db'
import { error, json, readJson } from '../_shared/http'
import { activeSql, requestDay } from '../_shared/planner'
import { changeTask, insertTask } from '../_shared/taskWrites'
import {
  isValidOfflineRevision,
  isValidOfflineTaskId,
  isValidOfflineTimestamp,
  isValidOfflineTitle,
  isValidOfflineUuid,
  isValidOfflineWorkspace,
  MAX_OFFLINE_TITLE_LENGTH,
} from '../../shared/offlineValidation'

async function hash(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

// Only a host that explicitly identifies a single private workspace can opt in.
// This is a replay boundary. Authentication stays at the deployment's access proxy.
async function workspace({ env }: AppContext) {
  const id = env.TASKER_OFFLINE_ID
  return id && /^[a-zA-Z0-9_-]{16,128}$/.test(id) ? hash(id) : null
}

export async function onRequestGet(context: AppContext) {
  const scope = await workspace(context)
  const headers = { 'Cache-Control': 'no-store' }
  if (!scope || !new URL(context.request.url).searchParams.has('list')) return json({ workspace: scope }, { headers })
  const day = requestDay(context.request)
  if (!day) return error('Invalid time zone')
  const rows = await context.env.DB.prepare(
    "SELECT id,created_at,revision,title,date,priority FROM tasks WHERE kind='task' AND " + activeSql +
    ' ORDER BY date IS NULL, date, start_time, id DESC LIMIT 250',
  ).bind(day.today).all()
  return json({ workspace: scope, rows: rows.results }, { headers })
}

export async function onRequestPost(context: AppContext) {
  const scope = await workspace(context)
  if (!scope) return error('Offline access is disabled.', 403)
  const body = await readJson<unknown>(context.request)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return error('Invalid offline change.')
  const { workspace: target, key, id, revision, created, title, done } = body as Record<string, unknown>
  if (!isValidOfflineWorkspace(target)) return error('Invalid offline workspace.')
  if (target !== scope) return error('Different offline workspace.', 409)
  if (!isValidOfflineUuid(key)) return error('Invalid offline change key.')
  if ((title !== undefined && !isValidOfflineTitle(title, MAX_OFFLINE_TITLE_LENGTH)) ||
    (done !== undefined && done !== true) || (title === undefined && done === undefined)) {
    return error('Invalid offline change.')
  }
  if (id === undefined) {
    if (title === undefined || revision !== undefined || created !== undefined) {
      return error('Invalid offline task creation.')
    }
  } else if (!isValidOfflineTaskId(id) || !isValidOfflineRevision(revision) || !isValidOfflineTimestamp(created)) {
    return error('A valid task reference, revision, and creation timestamp are required for an edit.')
  }
  const patch = { ...(title !== undefined ? { title } : {}), ...(done ? { status: 'done' } : {}) }
  const token = 'sync-' + await hash(JSON.stringify([scope, key, id, revision, created, patch]))
  const db = context.env.DB
  const headers = new Headers(context.request.headers)
  const child = () => ({ ...context, request: new Request(context.request.url, { method: 'POST', headers }) })
  if (id === undefined) {
    headers.set('Idempotency-Key', token)
    return insertTask(child(), patch)
  }
  const replay = () => db.prepare('SELECT task_id FROM task_changes WHERE token=? AND task_id=?').bind(token, id).first()
  if (await replay()) return json({ ok: true, undoToken: token })
  headers.set('If-Match', String(revision))
  const result = await changeTask(child(), id, patch, 'patch', { token, created: created as string })
  if (result.status === 409 && await replay()) return json({ ok: true, undoToken: token })
  return result
}
