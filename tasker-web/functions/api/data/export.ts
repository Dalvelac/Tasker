import type { AppContext } from '../../_shared/db';
import { json } from '../../_shared/http';

export async function onRequestGet(context: AppContext) {
  const [sections, tasks, tags, taskTags] = await context.env.DB.batch([
    context.env.DB.prepare('SELECT * FROM sections ORDER BY id ASC'),
    context.env.DB.prepare('SELECT * FROM tasks ORDER BY id ASC'),
    context.env.DB.prepare('SELECT * FROM tags ORDER BY id ASC'),
    context.env.DB.prepare('SELECT * FROM task_tags ORDER BY task_id ASC, tag_id ASC'),
  ]);

  return json({
    format: 'tasker-backup-v1',
    exportedAt: new Date().toISOString(),
    tables: {
      sections: sections.results,
      tasks: tasks.results,
      tags: tags.results,
      task_tags: taskTags.results,
    },
  });
}
