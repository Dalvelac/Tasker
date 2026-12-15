import type { D1Database } from './db';
import { notePathKey } from '../../shared/notePathKey';

export { notePathKey };

// Early migrations left keys NULL. Pre-NFC releases also saved decomposed keys.
// Match both representations, then claim the oldest unclaimed record without
// changing paths, revisions or content. Existing canonical owners take priority.
export async function claimLegacyNotePath(db: D1Database, sectionId: number, key: string) {
  const decomposed = key.normalize('NFD');
  const { results } = await db.prepare(
    `SELECT id, source_path, source_path_key FROM tasks
     WHERE deleted = 0 AND kind IN ('note','review') AND section_id = ? AND source_path IS NOT NULL
       AND (source_path_key IS NULL OR source_path_key = ?)
     ORDER BY id ASC`,
  ).bind(sectionId, decomposed === key ? null : decomposed)
   .all<{ id: number; source_path: string; source_path_key: string | null }>();
  const existing = results.find((note) => notePathKey(note.source_path) === key);
  if (!existing) return;

  // Guard both path and original key to avoid reclaiming a renamed/moved note.
  await db.prepare(
    `UPDATE tasks SET source_path_key = ?
     WHERE deleted = 0 AND id = ? AND section_id = ? AND source_path = ? AND source_path_key IS ?
       AND NOT EXISTS (SELECT 1 FROM tasks WHERE section_id = ? AND source_path_key = ?)`,
  ).bind(key, existing.id, sectionId, existing.source_path, existing.source_path_key, sectionId, key).run();
}
