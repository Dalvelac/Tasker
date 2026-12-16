import { useRef, useState, type DragEvent } from 'react'
import {
  detectImportCollisions,
  parseObsidianImport,
  resumablePolicy,
  type ExistingImportNote,
  type ImportCollision,
  type ImportConflictPolicy,
  type ImportProgress,
  type ObsidianImport,
} from '../features/import/obsidian'
import { ImportConflictError } from '../features/notebooks/actionCore'
import { plural } from '../lib/format'

type ObsidianDropzoneProps = {
  title?: string
  description?: string
  buttonLabel?: string
  destinationKey?: string
  compact?: boolean
  onReview?: (files: File[]) => void
  existingNotes?: ExistingImportNote[]
  onImport: (input: ObsidianImport) => Promise<string | void>
}

type PendingConflict = {
  files: File[]
  parsed: ObsidianImport
  key: string
  progress: ImportProgress
  collisions: ImportCollision[]
}

export function ObsidianDropzone({
  title = 'Obsidian notes',
  description = 'Drop one ZIP or several .md files. A new section will be created automatically.',
  buttonLabel = 'Choose files',
  compact = false,
  destinationKey = 'new',
  existingNotes = [],
  onReview,
  onImport,
}: ObsidianDropzoneProps) {
  const preview = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [isImporting, setIsImporting] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null)

  const checkpoints = useRef(new Map<string, ImportProgress>())
  const [retryFiles, setRetryFiles] = useState<File[]>([])

  function persistProgress(key: string, next: ImportProgress) {
    checkpoints.current.set(key, next)
    try {
      sessionStorage.setItem(key, JSON.stringify(next))
    } catch {
      /* The current import can continue. */
    }
  }

  function clearCheckpoint(key: string) {
    checkpoints.current.delete(key)
    try {
      sessionStorage.removeItem(key)
    } catch {
      /* No persistent checkpoint. */
    }
  }

  async function executeImport(
    files: File[],
    parsed: ObsidianImport,
    key: string,
    progress: ImportProgress,
    policy?: ImportConflictPolicy,
  ) {
    setIsImporting(true)
    setPendingConflict(null)
    if (policy) {
      progress.conflictPolicy = resumablePolicy(policy)
      progress.unresolved = []
      parsed.conflictPolicy = policy
      parsed.reviewedCollisions = policy === 'replace' ? pendingConflict?.collisions : undefined
    }

    try {
      parsed.progress = progress
      parsed.onProgress = (next) => {
        persistProgress(key, next)
        const skippedCount = next.skipped?.length ?? 0
        const doneCount = next.completed.length + skippedCount
        setMessage(
          `${next.completed.length} of ${plural(parsed.notes.length, 'file')} saved${skippedCount ? ` (${skippedCount} skipped)` : ''} in ${next.sectionName ?? title}${doneCount < parsed.notes.length ? '…' : '.'}`,
        )
      }
      parsed.onProgress(progress)
      setRetryFiles(files)

      let nextMessage
      try {
        nextMessage = await onImport(parsed)
      } catch (cause) {
        if (cause instanceof ImportConflictError) {
          persistProgress(key, progress)
          setPendingConflict({
            files,
            parsed,
            key,
            progress,
            collisions: cause.collisions,
          })
          setMessage(cause.message)
          return
        }
        const doneSet = new Set([...progress.completed, ...(progress.skipped ?? [])])
        const pending = parsed.notes
          .filter((_, index) => !doneSet.has(index))
          .map((note) => note.path)
        throw new Error(
          `${cause instanceof Error ? cause.message : 'Import interrupted'}. ${progress.completed.length} of ${parsed.notes.length} saved. Remaining: ${pending.join(', ')}`,
          { cause },
        )
      }

      clearCheckpoint(key)
      setRetryFiles([])
      setMessage(nextMessage ?? `Imported ${plural(parsed.notes.length, 'note')} into "${parsed.sectionName}".`)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not import these notes.')
    } finally {
      setIsImporting(false)
      setIsDragging(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function importFiles(files: File[]) {
    if (files.length === 0 || isImporting) return

    setIsImporting(true)
    setMessage(null)
    setPendingConflict(null)

    try {
      const parsed = await parseObsidianImport(files)
      const bytes = new TextEncoder().encode(JSON.stringify([parsed.sectionName, parsed.notes]))
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join('')
      const key = 'tasker.import.' + destinationKey + '.' + digest
      let progress: ImportProgress = checkpoints.current.get(key) ?? {
        completed: [],
        skipped: [],
        resolvedPaths: {},
        requestKey: crypto.randomUUID(),
      }
      try {
        progress = JSON.parse(sessionStorage.getItem(key) || 'null') ?? progress
      } catch {
        /* Use in-memory progress. */
      }

      progress.conflictPolicy = resumablePolicy(progress.conflictPolicy)
      // References learned from an earlier 409 may belong to a renamed or
      // removed note. Rebuild them from this vault or a new server response.
      delete progress.knownExisting
      const collisions = detectImportCollisions(
        parsed.notes,
        existingNotes,
        progress.completed,
        progress.skipped ?? [],
      )
      if (collisions.length > 0 && !progress.conflictPolicy) {
        progress.unresolved = [...new Set(collisions.flatMap((c) => c.indices))]
        persistProgress(key, progress)
        const summary = collisions
          .slice(0, 3)
          .map((c) => (c.kind === 'batch' ? c.paths.join(' / ') : `${c.paths[0]} (exists)`))
          .join('; ')
        setPendingConflict({ files, parsed, key, progress, collisions })
        setMessage(
          `Detected ${plural(collisions.length, 'filename collision')} (${summary}). Choose Keep both, Skip conflicts, or Replace.`,
        )
        setIsImporting(false)
        setIsDragging(false)
        if (inputRef.current) inputRef.current.value = ''
        return
      }

      await executeImport(files, parsed, key, progress, progress.conflictPolicy)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not import these notes.')
      setIsImporting(false)
      setIsDragging(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setIsDragging(true)
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragging(false)
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    void importFiles([...event.dataTransfer.files])
  }

  return (
    <div
      className={`obsidian-dropzone ${compact ? 'obsidian-dropzone--compact' : ''} ${isDragging ? 'is-dragging' : ''}`}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <input
        ref={inputRef}
        aria-label={buttonLabel}
        accept=".zip,.md,text/markdown,text/x-markdown"
        className="visually-hidden"
        multiple
        onChange={event => {
          const files = Array.from(event.target.files ?? [])
          if (preview.current && onReview && files.length) {
            event.target.value = ''
            onReview(files)
          } else void importFiles(files)
          preview.current = false
        }}
        type="file"
      />
      <div>
        <h3 className="card-title">{title}</h3>
        <p className="view-description">{description}</p>
      </div>
      {onReview && <button className="button" type="button" disabled={isImporting || !!pendingConflict}
        onClick={() => { preview.current = true; inputRef.current?.click() }}>Review files</button>}
      <button className="button" disabled={isImporting} onClick={() => { preview.current = false; inputRef.current?.click() }} type="button">
        {isImporting ? 'Importing...' : buttonLabel}
      </button>
      {pendingConflict && !isImporting && (
        <div className="inline-actions" role="group" aria-label="Resolve import filename collisions">
          <button
            className="button button--primary"
            type="button"
            onClick={() =>
              void executeImport(
                pendingConflict.files,
                pendingConflict.parsed,
                pendingConflict.key,
                pendingConflict.progress,
                'keep-both',
              )
            }
          >
            Keep both
          </button>
          <button
            className="button"
            type="button"
            onClick={() =>
              void executeImport(
                pendingConflict.files,
                pendingConflict.parsed,
                pendingConflict.key,
                pendingConflict.progress,
                'skip',
              )
            }
          >
            Skip conflicts
          </button>
          <button
            className="button"
            type="button"
            onClick={() =>
              void executeImport(
                pendingConflict.files,
                pendingConflict.parsed,
                pendingConflict.key,
                pendingConflict.progress,
                'replace',
              )
            }
          >
            Replace
          </button>
          <button
            className="button button--ghost"
            type="button"
            onClick={() => {
              clearCheckpoint(pendingConflict.key)
              setPendingConflict(null)
              setRetryFiles([])
              setMessage('Import cancelled.')
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {retryFiles.length > 0 && !isImporting && !pendingConflict && (
        <button className="button" onClick={() => void importFiles(retryFiles)}>
          Retry remaining files
        </button>
      )}
      {message && (
        <p role="status" className="obsidian-dropzone__message">
          {message}
        </p>
      )}
    </div>
  )
}
