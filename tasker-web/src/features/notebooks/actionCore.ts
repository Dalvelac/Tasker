import {
  allocateUniqueImportPath,
  detectImportCollisions,
  type ImportCollision,
  type ImportProgress,
  type ObsidianImport,
} from '../import/obsidian.ts'
import type { Section, SectionInput } from '../sections/types'
import type { Task, TaskInput } from '../tasks/types'
import { notePathKey } from '../../../shared/notePathKey.ts'

const notebookColors = ['#60A5FA', '#A78BFA', '#22C55E', '#F472B6', '#F59E0B', '#38BDF8', '#FB7185']

export class ImportConflictError extends Error {
  collisions: ImportCollision[]

  constructor(collisions: ImportCollision[]) {
    const sample = collisions
      .slice(0, 3)
      .map((c) => c.paths.join(' / '))
      .join('; ')
    super(
      `Detected ${collisions.length} filename collision${collisions.length === 1 ? '' : 's'} (${sample}). Choose Keep both, Skip conflicts, or Replace to continue.`,
    )
    this.name = 'ImportConflictError'
    this.collisions = collisions
  }
}

export type NotebookActionDependencies = {
  refresh: () => Promise<void>
  sections: Section[]
  setError: (message: string | null) => void
  tasks: Task[]
}

export type NotebookActionApi = {
  createSection: (input: SectionInput) => Promise<{ id: number; name?: string }>
  createTask: (input: TaskInput) => Promise<{ id: number }>
  updateSection: (id: number, input: Partial<SectionInput>) => Promise<unknown>
  updateTask: (id: number, input: TaskInput) => Promise<unknown>
  uniqueNotebookName: (name: string, sections: Section[]) => string
}

export type ImportSaveSummary = {
  saved: number
  created: number
  updated: number
  renamed: number
  skipped: number
  replaced: number
}

function titleFromPath(path: string, fallback: string) {
  const leaf = path.split('/').pop()?.replace(/\.md$/i, '').trim()
  return leaf || fallback
}

function formatSaveMessage(
  verb: 'Imported' | 'Saved',
  prep: 'into' | 'in',
  sectionName: string,
  summary: ImportSaveSummary,
) {
  const uniqueSaved = Math.max(0, summary.saved - summary.replaced)
  const noteWord = (n: number) => `${n} note${n === 1 ? '' : 's'}`
  if (summary.replaced > 0) {
    return `${verb} ${noteWord(uniqueSaved)} (${summary.replaced} colliding file${summary.replaced === 1 ? '' : 's'} replaced) ${prep} “${sectionName}”.`
  }
  if (summary.skipped > 0 && summary.renamed > 0) {
    return `${verb} ${noteWord(summary.saved)} (${summary.renamed} renamed, ${summary.skipped} skipped) ${prep} “${sectionName}”.`
  }
  if (summary.skipped > 0) {
    return `${verb} ${noteWord(summary.saved)}, skipped ${summary.skipped} conflicting file${summary.skipped === 1 ? '' : 's'} ${prep} “${sectionName}”.`
  }
  if (summary.renamed > 0) {
    return `${verb} ${noteWord(summary.saved)} (${summary.renamed} renamed to keep both) ${prep} “${sectionName}”.`
  }
  return `${verb} ${noteWord(summary.saved)} ${prep} “${sectionName}”.`
}

export function createNotebookActionSet(
  { refresh, sections, setError, tasks }: NotebookActionDependencies,
  api: NotebookActionApi,
) {
  async function run<T>(fallbackMessage: string, action: () => Promise<T>) {
    try {
      setError(null)
      const result = await action()
      await refresh().catch(() => setError('Saved. Refresh to load the latest records.'))
      return result
    } catch (error) {
      // A batch may have written earlier notes before one request failed. Refresh
      // so those notes are visible and a retry can match them by path.
      try {
        await refresh()
      } catch {
        // Preserve the original action error for the user.
      }
      if (error instanceof ImportConflictError) {
        setError(error.message)
        throw error
      }
      const message = error instanceof Error && error.message ? error.message : fallbackMessage
      setError(message)
      throw new Error(message, { cause: error })
    }
  }

  async function saveNotes(
    sectionId: number,
    input: ObsidianImport,
    progress: ImportProgress = input.progress ?? { completed: [] },
  ): Promise<ImportSaveSummary> {
    progress.skipped ??= []
    progress.resolvedPaths ??= {}
    const policy = input.conflictPolicy ?? progress.conflictPolicy
    if (policy) progress.conflictPolicy = policy

    const existingByPath = new Map<string, { id: number; revision?: number; source_path: string }>()
    tasks
      .filter((task) => task.section_id === sectionId)
      .forEach((task) => {
        if (!task.source_path || task.kind === 'task' || task.kind === 'review') return
        const key = notePathKey(task.source_path)
        const prev = existingByPath.get(key)
        // Match the backend's legacy duplicate policy regardless of task sorting.
        if (!prev || task.id < prev.id) {
          existingByPath.set(key, { id: task.id, revision: task.revision, source_path: task.source_path })
        }
      })

    const batchCollisions = detectImportCollisions(input.notes, [], progress.completed, progress.skipped)
    if (batchCollisions.length > 0 && !policy) {
      progress.unresolved = [...new Set(batchCollisions.flatMap((c) => c.indices))]
      input.onProgress?.(progress)
      throw new ImportConflictError(batchCollisions)
    }
    progress.unresolved = []

    const occupiedKeys = new Set<string>(existingByPath.keys())
    const seenBatchKeys = new Set<string>()
    for (const doneIdx of progress.completed) {
      const resolved = progress.resolvedPaths[doneIdx] ?? input.notes[doneIdx]?.path
      if (resolved) {
        const key = notePathKey(resolved)
        seenBatchKeys.add(key)
        occupiedKeys.add(key)
      }
    }

    let created = 0
    let updated = 0
    let replaced = 0

    for (let index = 0; index < input.notes.length; index += 1) {
      if (progress.completed.includes(index) || progress.skipped.includes(index)) continue
      const note = input.notes[index]
      let targetPath = progress.resolvedPaths[index] ?? note.path
      let targetTitle = progress.resolvedPaths[index] ? titleFromPath(targetPath, note.title) : note.title
      let pathKey = notePathKey(targetPath)

      const existing = existingByPath.get(pathKey)
      const batchCollision = seenBatchKeys.has(pathKey)
      const hasCollision = batchCollision || Boolean(existing)

      if (hasCollision && policy === 'skip') {
        progress.skipped.push(index)
        input.onProgress?.(progress)
        continue
      }

      if (hasCollision && policy === 'keep-both') {
        if (!progress.resolvedPaths[index]) {
          targetPath = allocateUniqueImportPath(note.path, occupiedKeys)
          targetTitle = titleFromPath(targetPath, note.title)
          progress.resolvedPaths[index] = targetPath
          pathKey = notePathKey(targetPath)
        }
        const createdNote = await api.createTask({
          title: targetTitle,
          notes: note.content,
          source_path: targetPath,
          kind: 'note',
          create_only: true,
          section_id: sectionId,
          priority: 'normal',
          status: 'pending',
          type: 'task',
        })
        existingByPath.set(pathKey, { id: createdNote.id, revision: 0, source_path: targetPath })
        occupiedKeys.add(pathKey)
        seenBatchKeys.add(pathKey)
        created += 1
        progress.completed.push(index)
        input.onProgress?.(progress)
        continue
      }

      if (existing) {
        const updatePayload: TaskInput = {
          title: targetTitle,
          notes: note.content,
          source_path: targetPath,
          ...(typeof existing.revision === 'number' ? { expectedRevision: existing.revision } : {}),
        }
        await api.updateTask(existing.id, updatePayload)
        if (typeof existing.revision === 'number') {
          existing.revision += 1
        }
        updated += 1
        if (batchCollision) replaced += 1
        seenBatchKeys.add(pathKey)
        occupiedKeys.add(pathKey)
      } else {
        const createdNote = await api.createTask({
          title: targetTitle,
          notes: note.content,
          source_path: targetPath,
          section_id: sectionId,
          priority: 'normal',
          status: 'pending',
          type: 'task',
        })
        existingByPath.set(pathKey, { id: createdNote.id, revision: 0, source_path: targetPath })
        occupiedKeys.add(pathKey)
        seenBatchKeys.add(pathKey)
        created += 1
      }
      progress.completed.push(index)
      input.onProgress?.(progress)
    }

    return {
      saved: progress.completed.length,
      created,
      updated,
      renamed: Object.keys(progress.resolvedPaths).length,
      skipped: progress.skipped.length,
      replaced,
    }
  }

  return {
    createNote: (sectionId: number, path: string, content = '') =>
      run('Could not create Markdown note', async () => {
        const title = path.split('/').pop()?.replace(/\.md$/i, '') || 'Untitled'
        const note = await api.createTask({
          title,
          notes: content || null,
          source_path: path,
          kind: 'note',
          create_only: true,
          section_id: sectionId,
          priority: 'normal',
          status: 'pending',
          type: 'task',
        })
        return note.id
      }),
    createVault: (name: string) =>
      run('Could not create Markdown folder', async () => {
        const section = await api.createSection({
          name: api.uniqueNotebookName(name, sections),
          color: notebookColors[sections.length % notebookColors.length],
          is_vault: true,
          description: 'Imported from Obsidian with 0 Markdown notes.',
        })
        return section.id
      }),
    importNotes: (input: ObsidianImport) =>
      run('Could not import Obsidian notes', async () => {
        const progress = input.progress ?? { completed: [] }
        const policy = input.conflictPolicy ?? progress.conflictPolicy
        const preCollisions = detectImportCollisions(input.notes, [], progress.completed, progress.skipped ?? [])
        if (preCollisions.length > 0 && !policy) {
          progress.unresolved = [...new Set(preCollisions.flatMap((c) => c.indices))]
          input.onProgress?.(progress)
          throw new ImportConflictError(preCollisions)
        }
        if (!progress.sectionId) {
          const name = api.uniqueNotebookName(input.sectionName, sections)
          const section = await api.createSection({
            name,
            color: notebookColors[sections.length % notebookColors.length],
            is_vault: true,
            description: `Imported from Obsidian with ${input.notes.length} Markdown notes.`,
            requestKey: progress.requestKey,
          })
          progress.sectionId = section.id
          progress.sectionName = section.name ?? name
          input.onProgress?.(progress)
        }
        const summary = await saveNotes(progress.sectionId, input, progress)
        return formatSaveMessage('Imported', 'into', progress.sectionName ?? input.sectionName, summary)
      }),
    importNotesIntoSection: (sectionId: number, input: ObsidianImport) =>
      run('Could not add notes to this folder', async () => {
        const sectionName = sections.find((s) => s.id === sectionId)?.name ?? input.sectionName
        const summary = await saveNotes(sectionId, input)
        return formatSaveMessage('Saved', 'in', sectionName, summary)
      }),
    renameVault: (sectionId: number, name: string) =>
      run('Could not rename Markdown folder', () => api.updateSection(sectionId, { name }).then(() => undefined)),
  }
}
