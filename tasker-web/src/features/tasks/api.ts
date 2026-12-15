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

export type BulkTaskError = {
  id: number
  error: string
  status?: number
  retryable?: boolean
  current?: Task
}

export type BulkTaskResult = {
  ok: boolean
  count: number
  ids: number[]
  createdIds: number[]
  undoTokens: string[]
  errors: BulkTaskError[]
}

export function bulkTasks(
  ids: number[],
  action: BulkTaskAction,
  options: {
    date?: string
    section_id?: number | null
    priority?: string
    status?: string
    revisions?: Record<number, number>
  } = {},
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
    import_identities?: Record<string, unknown>[]
  }
}

export type BackupTableCounts = {
  sections: number
  tasks: number
  tags: number
  task_tags: number
}

export type BackupPreviewCounts = {
  sections: number
  tasks: number
  notes: number
  tags: number
  task_tags: number
}

export type BackupImportConflict = {
  table: 'sections' | 'tasks' | 'tags' | 'task_tags'
  sourceId: number | string
  targetId?: number
  reason: string
  resolution: 'remapped' | 'skipped' | 'cleared_relation' | 'rejected'
}

export type BackupImportResult = {
  ok: true
  dryRun?: boolean
  mode: 'merge' | 'replace'
  counts: BackupTableCounts
  inserted: BackupTableCounts
  skipped: BackupTableCounts
  remapped: {
    sections: Record<string, number>
    tasks: Record<string, number>
    tags: Record<string, number>
  }
  conflicts: BackupImportConflict[]
  incoming?: BackupPreviewCounts
  current?: BackupPreviewCounts
  isEmptyArchive?: boolean
}

export function exportAllData() {
  return apiRequest<TaskerBackup>('/api/data/export')
}

export function importAllData(
  backup: unknown,
  mode: 'merge' | 'replace' = 'merge',
  options: { dryRun?: boolean } = {},
) {
  const payload =
    backup && typeof backup === 'object' && !Array.isArray(backup)
      ? { ...(backup as Record<string, unknown>), mode, ...(options.dryRun ? { dryRun: true } : {}) }
      : { mode, ...(options.dryRun ? { dryRun: true } : {}) }
  return apiRequest<BackupImportResult>('/api/data/import', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}
