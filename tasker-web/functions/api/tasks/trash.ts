import type { AppContext } from '../../_shared/db';
import { json } from '../../_shared/http';
import { sectionFields, taskColumns, taskJoin } from '../../_shared/planner';

export async function onRequestGet(context: AppContext) {
  const { results } = await context.env.DB.prepare(
    `SELECT ${taskColumns(true)}, ${sectionFields}${taskJoin}
     WHERE tasks.deleted = 1
     ORDER BY tasks.updated_at DESC, tasks.id DESC
     LIMIT 100`,
  ).all();

  return json(results);
}
