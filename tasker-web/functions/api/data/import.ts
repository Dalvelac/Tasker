import type { AppContext, D1Value } from '../../_shared/db';
import { error, json, readJson } from '../../_shared/http';

type BackupPayload = {
  format?: unknown;
  mode?: unknown;
  tables?: {
    sections?: unknown;
    tasks?: unknown;
    tags?: unknown;
    task_tags?: unknown;
  };
};

const sectionColumns = [
  'id',
  'name',
  'slug',
  'is_vault',
  'create_key',
  'color',
  'icon',
  'description',
  'sort_order',
  'pinned',
  'hidden',
  'archived',
  'created_at',
  'updated_at',
] as const;

const taskColumnsList = [
  'id',
  'title',
  'notes',
  'source_path',
  'source_path_key',
  'section_id',
  'date',
  'due_date',
  'start_time',
  'end_time',
  'duration_minutes',
  'priority',
  'status',
  'type',
  'is_all_day',
  'day_period',
  'recurrence_rule',
  'recurrence_type',
  'recurrence_interval',
  'recurrence_days',
  'recurrence_until',
  'parent_task_id',
  'created_at',
  'updated_at',
  'completed_at',
  'kind',
  'linked_note_id',
  'spawned_by',
  'anchor_day',
  'revision',
  'change_token',
  'create_key',
  'deleted',
  'sort_order',
] as const;

const tagColumns = ['id', 'name', 'color'] as const;
const taskTagColumns = ['task_id', 'tag_id'] as const;

function asScalar(value: unknown): D1Value {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return String(value);
}

function isObjectArray(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every((item) => item && typeof item === 'object' && !Array.isArray(item));
}

export async function onRequestPost(context: AppContext) {
  const body = await readJson<BackupPayload>(context.request);
  if (body.format !== 'tasker-backup-v1' || !body.tables) {
    return error('Invalid backup format. Expected tasker-backup-v1 JSON.');
  }

  const mode = body.mode === 'replace' ? 'replace' : 'merge';
  const sections = body.tables.sections ?? [];
  const tasks = body.tables.tasks ?? [];
  const tags = body.tables.tags ?? [];
  const taskTags = body.tables.task_tags ?? [];

  if (!isObjectArray(sections) || !isObjectArray(tasks) || !isObjectArray(tags) || !isObjectArray(taskTags)) {
    return error('Backup tables must be arrays of records.');
  }
  if (sections.length + tasks.length + tags.length + taskTags.length > 20000) {
    return error('Backup exceeds maximum single-request import size (20,000 rows).');
  }

  const existingTaskIds = new Set<number>();
  if (mode === 'merge') {
    const { results } = await context.env.DB.prepare('SELECT id FROM tasks').all<{ id: number }>();
    for (const row of results) {
      existingTaskIds.add(row.id);
    }
  }

  const statements = [];
  if (mode === 'replace') {
    statements.push(
      context.env.DB.prepare('DELETE FROM task_tags'),
      context.env.DB.prepare('DELETE FROM task_changes'),
      context.env.DB.prepare('DELETE FROM tasks'),
      context.env.DB.prepare('DELETE FROM tags'),
      context.env.DB.prepare('DELETE FROM sections'),
    );
  }

  const verb = mode === 'replace' ? 'INSERT OR REPLACE' : 'INSERT OR IGNORE';

  const appendInserts = (table: string, allowed: readonly string[], rows: Record<string, unknown>[]) => {
    for (const row of rows) {
      const cols = allowed.filter((col) => col in row && row[col] !== undefined);
      if (cols.length === 0) continue;
      const sql = `${verb} INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
      statements.push(context.env.DB.prepare(sql).bind(...cols.map((col) => asScalar(row[col]))));
    }
  };

  appendInserts('sections', sectionColumns, sections);
  appendInserts('tags', tagColumns, tags);

  // Two-pass task insert so self-references (parent_task_id, linked_note_id, spawned_by)
  // never trigger FOREIGN KEY errors regardless of row ID order.
  const selfRefCols = new Set(['parent_task_id', 'linked_note_id', 'spawned_by']);
  const orderedTasks = [...tasks].sort((a, b) => Number(a.id ?? 0) - Number(b.id ?? 0));
  for (const row of orderedTasks) {
    const cols = taskColumnsList.filter((col) => col in row && row[col] !== undefined && !selfRefCols.has(col));
    if (cols.length === 0) continue;
    const sql = `${verb} INTO tasks (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
    statements.push(context.env.DB.prepare(sql).bind(...cols.map((col) => asScalar(row[col]))));
  }
  for (const row of orderedTasks) {
    if (row.id === undefined || row.id === null) continue;
    const rowId = asScalar(row.id);
    const numericId = Number(rowId);
    if (mode === 'merge' && rowId !== '' && Number.isInteger(numericId) && existingTaskIds.has(numericId)) {
      continue;
    }
    const refs = (['parent_task_id', 'linked_note_id', 'spawned_by'] as const).filter(
      (col) => row[col] !== undefined && row[col] !== null,
    );
    if (refs.length === 0) continue;
    if (mode === 'merge') {
      const assignments: string[] = [];
      const bindings: D1Value[] = [];
      for (const col of refs) {
        const val = asScalar(row[col]);
        if (col === 'spawned_by') {
          assignments.push(
            `spawned_by = CASE WHEN deleted = 0 AND EXISTS (SELECT 1 FROM tasks other WHERE other.deleted = 0 AND other.spawned_by = ? AND other.id != ?) THEN NULL ELSE (SELECT id FROM tasks WHERE id = ?) END`,
          );
          bindings.push(val, rowId, val);
        } else {
          assignments.push(`${col} = (SELECT id FROM tasks WHERE id = ?)`);
          bindings.push(val);
        }
      }
      bindings.push(rowId);
      statements.push(
        context.env.DB.prepare(`UPDATE tasks SET ${assignments.join(', ')} WHERE id = ?`).bind(...bindings),
      );
    } else {
      statements.push(
        context.env.DB.prepare(`UPDATE tasks SET ${refs.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).bind(
          ...refs.map((c) => asScalar(row[c])),
          rowId,
        ),
      );
    }
  }

  appendInserts('task_tags', taskTagColumns, taskTags);

  if (statements.length > 0) {
    try {
      await context.env.DB.batch(statements);
    } catch (cause) {
      return error(
        `Could not import backup data: ${cause instanceof Error ? cause.message : String(cause)}`,
        409,
      );
    }
  }

  return json({
    ok: true,
    mode,
    counts: {
      sections: sections.length,
      tasks: tasks.length,
      tags: tags.length,
      task_tags: taskTags.length,
    },
  });
}
