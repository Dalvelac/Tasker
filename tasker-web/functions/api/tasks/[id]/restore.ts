import type { AppContext } from '../../../_shared/db';
import { error, json } from '../../../_shared/http';

export async function onRequestPost(context: AppContext) {
  const id = Number(context.params?.id);
  if (!Number.isInteger(id) || id <= 0) {
    return error('Invalid task id');
  }

  const row = await context.env.DB.prepare('SELECT id, deleted FROM tasks WHERE id = ?')
    .bind(id)
    .first<{ id: number; deleted: number }>();

  if (!row) return error('Task not found', 404);
  if (row.deleted === 0) return json({ ok: true, id });

  await context.env.DB.prepare(
    `UPDATE tasks
     SET deleted = 0,
         source_path_key = NULL,
         change_token = NULL,
         spawned_by = CASE
           WHEN spawned_by IS NOT NULL AND EXISTS (
             SELECT 1 FROM tasks other
             WHERE other.id != tasks.id AND other.deleted = 0 AND other.spawned_by = tasks.spawned_by
           ) THEN NULL
           ELSE spawned_by
         END,
         revision = revision + 1,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
  )
    .bind(id)
    .run();

  return json({ ok: true, id });
}
