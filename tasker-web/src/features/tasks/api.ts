import { apiRequest, buildQuery } from '../../lib/api'
import type { Task, TaskFilters, TaskInput } from './types'

export type Mutation = { ok?: boolean; undoToken?: string }
export function listTasks(filters: TaskFilters = {}, signal?: AbortSignal) {
  return apiRequest<Task[]>(
    '/api/tasks' + buildQuery({ ...filters, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    { signal },
  )
}
export function getTask(id: number, signal?: AbortSignal) {
  return apiRequest<Task>('/api/tasks/' + id, { signal })
}
export function createTask(input: TaskInput) {
  const { requestKey, ...body } = input
  return apiRequest<Mutation & { id: number }>('/api/tasks', {
    method: 'POST',
    headers: requestKey ? { 'Idempotency-Key': requestKey } : undefined,
    body: JSON.stringify(body),
  })
}
export function updateTask(id: number, input: TaskInput) {
  const { expectedRevision, ...body } = input
  return apiRequest<Mutation>('/api/tasks/' + id, {
    method: 'PATCH',
    headers: expectedRevision === undefined ? undefined : { 'If-Match': String(expectedRevision) },
    body: JSON.stringify(body),
  })
}
export function deleteTask(id: number, revision?: number) {
  return apiRequest<Mutation>('/api/tasks/' + id, {
    method: 'DELETE',
    headers: revision === undefined ? undefined : { 'If-Match': String(revision) },
  })
}
export function undoChange(token: string) {
  return apiRequest<Mutation>('/api/undo/' + encodeURIComponent(token), { method: 'POST' })
}

export type BulkTaskAction =
  | 'complete'
  | 'reopen'
  | 'delete'
  | 'reschedule'
  | 'clear_date'
  | 'move_section'
  | 'set_priority'
  | 'set_status'
  | 'duplicate'

export type BulkTaskResult = {
  ok: boolean
  count: number
  ids: number[]
  createdIds: number[]
  undoTokens: string[]
  errors: Array<{ id: number; error: string }>
}

export function bulkTasks(
  ids: number[],
  action: BulkTaskAction,
  options: { date?: string; section_id?: number | null; priority?: string; status?: string } = {},
) {
  return apiRequest<BulkTaskResult>('/api/tasks/bulk', {
    method: 'POST',
    body: JSON.stringify({ ids, action, ...options }),
  })
}

export function listTrashTasks() {
  return apiRequest<Task[]>('/api/tasks/trash')
}

export function restoreTask(id: number) {
  return apiRequest<{ ok: true; id: number }>(`/api/tasks/${id}/restore`, {
    method: 'POST',
  })
}

export type TaskerBackup = {
  format: 'tasker-backup-v1'
  exportedAt: string
  tables: {
    sections: Record<string, unknown>[]
    tasks: Record<string, unknown>[]
    tags: Record<string, unknown>[]
    task_tags: Record<string, unknown>[]
  }
}

export function exportAllData() {
  return apiRequest<TaskerBackup>('/api/data/export')
}

export function importAllData(backup: TaskerBackup, mode: 'merge' | 'replace' = 'merge') {
  return apiRequest<{ ok: true; mode: string; counts: Record<string, number> }>('/api/data/import', {
    method: 'POST',
    body: JSON.stringify({ ...backup, mode }),
  })
}
