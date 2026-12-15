import type { AppContext } from '../_shared/db'
import { error, json, readJson } from '../_shared/http'
import { activeSql, requestDay } from '../_shared/planner'
import { changeTask, insertTask } from '../_shared/taskWrites'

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
  const { workspace: target, key, id, revision, created, title, done } = await readJson<Record<string, unknown>>(context.request)
  if (target !== scope) return error('Different offline workspace.', 409)
  if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/i.test(key) ||
    (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 2000)) ||
    (done !== undefined && done !== true) || (!title && !done)) return error('Invalid offline change.')
  if (id === undefined ? !title : typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 ||
      !Number.isSafeInteger(revision) || typeof created !== 'string' || !created)
    return error('A task reference and revision are required for an edit.')
  const patch = { ...(title ? { title } : {}), ...(done ? { status: 'done' } : {}) }
  const token = 'sync-' + await hash(JSON.stringify([scope, key, id, revision, created, patch]))
  const db = context.env.DB
  const headers = new Headers(context.request.headers)
  const child = () => ({ ...context, request: new Request(context.request.url, { method: 'POST', headers }) })
  if (typeof id !== 'number') {
    headers.set('Idempotency-Key',token)
    return insertTask(child(), patch)
  }
  const replay = () => db.prepare('SELECT task_id FROM task_changes WHERE token=? AND task_id=?').bind(token,id).first()
  if (await replay()) return json({ ok: true, undoToken: token })
  headers.set('If-Match',String(revision))
  const result = await changeTask(child(), id, patch, 'patch', { token, created: String(created) })
  if (result.status === 409 && await replay()) return json({ ok: true, undoToken: token })
  return result
}
