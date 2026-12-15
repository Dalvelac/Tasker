import type { AppContext, D1PreparedStatement } from '../_shared/db'
import { error, json, readJson } from '../_shared/http'
import { notePathKey } from '../_shared/notePaths'
import { snapshotSql, taskValues, valueFields, valuesOf } from '../_shared/taskModel'

// A reviewed import fits in one transaction. Never silently split a larger request.
export async function onRequestPost({ env: { DB: db }, request }: AppContext) {
  const { sectionId, changes } = await readJson<Record<string, unknown>>(request)
  if (typeof sectionId !== 'number' || !Number.isSafeInteger(sectionId) || sectionId < 1 ||
      !Array.isArray(changes) || !changes.length || changes.length > 20) return error('Select 1–20 files in an existing folder.')
  const { results } = await db.prepare(
    "SELECT id,source_path FROM tasks WHERE section_id=? AND kind IN ('note','review') AND deleted=0 AND source_path IS NOT NULL",
  ).bind(sectionId).all<{id: number; source_path: string}>()
  const occupied = new Map(results.map(row => [notePathKey(row.source_path), row.id]))
  const statements: D1PreparedStatement[] = []
  const keys = new Set<string>()
  const tokens: string[] = []
  let size = 0
  for (const change of changes) {
    if (!change || typeof change !== 'object') return error('Invalid Markdown change.')
    const { path, content, title, id, revision } = change
    if (typeof path !== 'string' || !path.trim() || path.trim() !== path || path.length > 1024 ||
        path.split(/[\\/]/).some(part => !part || part === '..' || part === '.') || !/\.md$/i.test(path) ||
        typeof content !== 'string' || typeof title !== 'string' || !title.trim()) return error('Invalid Markdown path or content.')
    size += new TextEncoder().encode(content + title + path).length
    if (size > 1_000_000) return error('Review up to 1 MB per import.', 413)
    const key = notePathKey(path)
    if (keys.has(key)) return error('Two changes address the same path.', 409)
    keys.add(key)
    const token = crypto.randomUUID()
    tokens.push(token)
    if (id === undefined) {
      if (occupied.has(key)) return error('A new collision appeared. Review the files again.', 409)
      const row = taskValues({ kind: 'note', section_id: sectionId, title, notes: content, source_path: path })
      statements.push(
        db.prepare('INSERT INTO tasks (' + valueFields.join(',') + ',change_token) SELECT ' +
          valueFields.map(() => '?').join(',') + ',? WHERE EXISTS(SELECT 1 FROM sections WHERE id=?)')
          .bind(...valuesOf(row),token,sectionId),
        db.prepare('INSERT INTO task_changes(token,task_id) VALUES(?,(SELECT id FROM tasks WHERE change_token=?))').bind(token,token),
      )
    } else {
      if (!Number.isSafeInteger(id) || !Number.isSafeInteger(revision) || revision < 0 || occupied.get(key) !== id)
        return error('Note moved or missing. Review again.', 409)
      // A stale row makes the required task_id NULL, rolling back the whole D1 batch.
      statements.push(
        db.prepare(`INSERT INTO task_changes(token,task_id,before_json) VALUES(?,
          (SELECT id FROM tasks WHERE id=? AND section_id=? AND kind='note' AND deleted=0 AND revision=? AND source_path=?),
          (SELECT ${snapshotSql} FROM tasks WHERE id=?))`).bind(token,id,sectionId,revision,path,id),
        db.prepare('UPDATE tasks SET title=?,notes=?,revision=revision+1,change_token=?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
          .bind(title.trim(),content,token,id),
      )
    }
  }
  try {
    await db.batch(statements)
    return json({ undoTokens: tokens })
  } catch (e) {
    if (/constraint/i.test(String(e))) return error('The folder changed. Nothing was imported. Review again.', 409)
    throw e
  }
}
