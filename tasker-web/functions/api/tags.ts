import type { AppContext } from '../_shared/db';
import { error, json, readJson } from '../_shared/http';

export async function onRequestGet({ env }: AppContext) {
  const { results } = await env.DB.prepare('SELECT id,name,color FROM tags ORDER BY name COLLATE NOCASE,id').all();
  return json(results);
}

export async function onRequestPost({ env: { DB: db }, request }: AppContext) {
  const body = await readJson<Record<string, unknown>>(request);
  const { taskId, color = null, remove = false } = body;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const revision = request.headers.get('If-Match');
  if (typeof taskId !== 'number' || !Number.isSafeInteger(taskId) || taskId < 1) return error('Invalid task id');
  if (!name || name.length > 64 || /\p{Cc}/u.test(name)) return error('Enter a tag name of 1–64 characters');
  if (color !== null && (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color)))
    return error('Use a six-digit hex tag color');
  if (typeof remove !== 'boolean') return error('Invalid tag operation');
  if (revision === null || !/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision)))
    return error('A task revision is required in If-Match');

  // A receipt exists only for a matching revision whose membership will change.
  // Gate every write on it, including tag creation, in the same D1 transaction.
  const token = crypto.randomUUID();
  const statements = [
    db.prepare("SELECT revision FROM tasks WHERE id=? AND deleted=0 AND kind!='note'").bind(taskId),
    db.prepare(
      `INSERT INTO task_changes(token,task_id,before_json)
       SELECT ?,tasks.id,json_object('change_token',change_token,'tagName',?,'tagAction',?)
       FROM tasks WHERE tasks.id=? AND revision=? AND deleted=0 AND kind!='note'
       AND EXISTS (SELECT 1 FROM task_tags tt JOIN tags ON tags.id=tt.tag_id
                   WHERE tt.task_id=tasks.id AND tags.name=?) = ? RETURNING task_id`,
    ).bind(token, name, remove ? 'remove' : 'add', taskId, Number(revision), name, remove ? 1 : 0),
  ];
  if (remove) {
    statements.push(db.prepare(
      `DELETE FROM task_tags WHERE task_id=(SELECT task_id FROM task_changes WHERE token=?)
       AND tag_id=(SELECT id FROM tags WHERE name=?)`,
    ).bind(token, name));
  } else {
    statements.push(
      db.prepare(
        `INSERT INTO tags(name,color) SELECT ?,? WHERE EXISTS (SELECT 1 FROM task_changes WHERE token=?)
         AND NOT EXISTS (SELECT 1 FROM tags WHERE name=?)`,
      ).bind(name, color, token, name),
      db.prepare(
        `INSERT INTO task_tags(task_id,tag_id) SELECT task_changes.task_id,tags.id
         FROM task_changes JOIN tags ON tags.name=? WHERE token=?`,
      ).bind(name, token),
    );
  }
  statements.push(db.prepare(
    `UPDATE tasks SET change_token=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP
     WHERE id=(SELECT task_id FROM task_changes WHERE token=?)`,
  ).bind(token, token));
  const [current, receipt] = await db.batch<{ revision: number }>(statements);
  if (!current.results.length) return error('Task not found', 404);
  if (current.results[0].revision !== Number(revision))
    return error('This task changed. Refresh it before changing tags.', 409);
  return json(receipt.results.length ? { ok: true, undoToken: token } : { ok: true });
}
