import type { AppContext } from '../../_shared/db';
import { json } from '../../_shared/http';

export async function onRequestGet(context: AppContext) {
  const [sections, tasks, tags, taskTags, identities] = await context.env.DB.batch([
    context.env.DB.prepare('SELECT * FROM sections ORDER BY id ASC'),
    context.env.DB.prepare('SELECT * FROM tasks ORDER BY id ASC'),
    context.env.DB.prepare('SELECT * FROM tags ORDER BY id ASC'),
    context.env.DB.prepare('SELECT * FROM task_tags ORDER BY task_id ASC, tag_id ASC'),
    context.env.DB.prepare("SELECT * FROM import_identities WHERE entity_type='task' ORDER BY fingerprint"),
  ]);

  return json({
    format: 'tasker-backup-v1',
    exportedAt: new Date().toISOString(),
    tables: {
      sections: sections.results,
      tasks: tasks.results,
      tags: tags.results,
      task_tags: taskTags.results,
      import_identities: identities.results,
    },
  });
}
