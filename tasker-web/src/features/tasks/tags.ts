import { apiRequest } from '../../lib/api.ts'
import type { Task } from './types'

export type Tag = { id: number; name: string; color: string | null }

export function listTags(): Promise<Tag[]> {
  return apiRequest<Tag[]>('/api/tags')
}

export function tagTask(
  id: number,
  expectedRevision: number,
  name: string,
  color?: string,
  remove = false,
): Promise<{ undoToken?: string }> {
  return apiRequest<{ undoToken?: string }>('/api/tags', {
    method: 'POST',
    headers: { 'If-Match': String(expectedRevision) },
    body: JSON.stringify({ taskId: id, name, color, remove }),
  })
}

export function taskTags(task: Task): Tag[] {
  return task.tags ? JSON.parse(task.tags) : []
}
