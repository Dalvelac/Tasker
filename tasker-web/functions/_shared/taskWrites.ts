import type { AppContext, D1Database, D1Value } from './db';
import { error, json } from './http';
import { requestDay } from './planner';
import { claimLegacyNotePath } from './notePaths';
import { getNextRecurringDate } from './recurrence';
import {
  addCalendarDays,
  clockMinutes,
  effectiveTaskDurationMinutes,
  MINUTES_PER_DAY,
} from '../../shared/schedule';
import {
  editableFields,
  snapshotSql,
  taskValues,
  valueFields,
  valuesOf,
  type Input,
  type TaskRow,
  type TaskValues,
} from './taskModel';

type SlotConflictRow = {
  id: number;
  title: string;
  date: string;
  start_time: string | null;
  end_time: string | null;
  duration_minutes: number | null;
  is_all_day: number;
};

const otherStartMinSql =
  '(CAST(substr(other.start_time, 1, 2) AS INTEGER) * 60 + CAST(substr(other.start_time, 4, 2) AS INTEGER))';
const otherEndRawMinSql =
  '(CAST(substr(other.end_time, 1, 2) AS INTEGER) * 60 + CAST(substr(other.end_time, 4, 2) AS INTEGER))';
const otherDurationMinSql = `(CASE
  WHEN other.end_time IS NOT NULL AND ${otherEndRawMinSql} > ${otherStartMinSql}
  THEN (${otherEndRawMinSql} - ${otherStartMinSql})
  WHEN other.duration_minutes IS NOT NULL AND other.duration_minutes > 0
  THEN other.duration_minutes
  ELSE 30
END)`;
const otherRelStartMinSql = `(CAST(ROUND(julianday(other.date) - julianday(?)) AS INTEGER) * ${MINUTES_PER_DAY} + ${otherStartMinSql})`;
const otherRelEndMinSql = `(${otherRelStartMinSql} + ${otherDurationMinSql})`;

// Matches shared/schedule.ts taskIntervalOnDay(): detects half-open [start, end) overlap
// across calendar-day boundaries (including overnight and multi-day durations) using:
//   Branch 1: tight idx_tasks_date range [prevDate, maxEndDate] for same-day, all-day, and 1-day overnight tasks
//   Branch 2: active-only idx_tasks_status scan for multi-day tasks (>1440m) starting before prevDate
const slotConflictSubquery = `
  SELECT other.id, other.title, other.date, other.start_time, other.end_time, other.duration_minutes, other.is_all_day
  FROM tasks other
  WHERE other.id != ?
    AND other.deleted = 0
    AND other.kind != 'note'
    AND other.status NOT IN ('done', 'cancelled')
    AND other.date >= ?
    AND other.date <= ?
    AND (
      (other.is_all_day = 1 AND other.date >= ?)
      OR (
        other.is_all_day = 0
        AND other.start_time IS NOT NULL
        AND ${otherRelStartMinSql} < ?
        AND ${otherRelEndMinSql} > ?
      )
    )
  UNION ALL
  SELECT other.id, other.title, other.date, other.start_time, other.end_time, other.duration_minutes, other.is_all_day
  FROM tasks other
  WHERE other.id != ?
    AND other.deleted = 0
    AND other.kind != 'note'
    AND other.status IN ('pending', 'in_progress', 'postponed')
    AND other.is_all_day = 0
    AND other.date < ?
    AND other.start_time IS NOT NULL
    AND other.end_time IS NULL
    AND other.duration_minutes > ${MINUTES_PER_DAY}
    AND ${otherRelStartMinSql} < ?
    AND ${otherRelEndMinSql} > ?
`;

function buildSlotConflictArgs(id: number, date: string, startMin: number, endMin: number): D1Value[] {
  const prevDate = addCalendarDays(date, -1);
  const maxEndDate = addCalendarDays(date, Math.floor((endMin - 1) / MINUTES_PER_DAY));
  return [
    // Branch 1: date window [prevDate, maxEndDate]
    id,
    prevDate,
    maxEndDate,
    date,
    date,
    endMin,
    date,
    startMin,
    // Branch 2: multi-day active tasks starting before prevDate
    id,
    prevDate,
    date,
    endMin,
    date,
    startMin,
  ];
}

async function findSlotConflicts(db: D1Database, args: D1Value[]) {
  const { results } = await db
    .prepare(
      `SELECT id, title, date, start_time, end_time, duration_minutes, is_all_day
       FROM (${slotConflictSubquery})
       ORDER BY is_all_day DESC, date ASC, start_time ASC, id ASC
       LIMIT 5`,
    )
    .bind(...args)
    .all<SlotConflictRow>();
  return results;
}

function slotConflictResponse(slotLabel: string, conflicts: SlotConflictRow[]) {
  const names = conflicts
    .slice(0, 2)
    .map((row) => row.title)
    .join(', ');
  const more = conflicts.length > 2 ? ` (+${conflicts.length - 2} more)` : '';
  return Response.json(
    {
      error: `That time slot (${slotLabel}) is no longer available${names ? ` — conflicts with ${names}${more}` : ''}. Review the refreshed suggestions.`,
      code: 'SLOT_CONFLICT',
      conflicts,
    },
    { status: 409 },
  );
}

function writeFailure(cause: unknown): Response {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (message.includes('UNIQUE constraint'))
    return error('Another record already uses this path or identifier', 409);
  if (message.includes('FOREIGN KEY constraint'))
    return error('The linked section, note or task no longer exists', 409);
  throw cause;
}

export function readTask(db: D1Database, id: number) {
  return db.prepare('SELECT * FROM tasks WHERE id=? AND deleted=0').bind(id).first<TaskRow>();
}

function checkReturnDate(request: Request, row: TaskValues, old?: TaskRow) {
  if (row.status !== 'postponed' || (old?.status === row.status && old.date === row.date)) return;
  const day = requestDay(request);
  if (!day) return error('Invalid time zone');
  if (!row.date || row.date <= day.today) return error('Choose a future return date');
}

async function validateReferences(db: D1Database, row: TaskValues, old?: TaskRow) {
  if (
    row.linked_note_id &&
    row.linked_note_id !== old?.linked_note_id &&
    !(await db
      .prepare("SELECT id FROM tasks WHERE id=? AND kind='note' AND deleted=0")
      .bind(row.linked_note_id)
      .first())
  ) {
    return error('The linked note is unavailable', 409);
  }
  if (row.source_path_key && row.section_id) await claimLegacyNotePath(db, row.section_id, row.source_path_key);
}

export async function insertTask(context: AppContext, input: Input) {
  const db = context.env.DB;
  const key = context.request.headers.get('Idempotency-Key');
  const replay = async () =>
    key
      ? db.prepare('SELECT id, create_key FROM tasks WHERE create_key=?').bind(key).first<{ id: number }>()
      : null;
  const prior = await replay();
  if (prior) return json({ id: prior.id, undoToken: key });
  let row: TaskValues;
  try {
    row = taskValues(input);
  } catch (cause) {
    return error((cause as Error).message);
  }
  const invalid = checkReturnDate(context.request, row) ?? (await validateReferences(db, row));
  if (invalid) return invalid;
  const token = key || crypto.randomUUID();
  const columns = [...valueFields, 'completed_at', 'create_key', 'change_token'];
  const insert = `INSERT INTO tasks (${columns.join(',')}) VALUES (${valueFields.map(() => '?').join(',')},
    CASE WHEN ?='done' THEN CURRENT_TIMESTAMP END,?,?)`;
  const isImport = !!row.source_path_key && row.kind === 'note' && input.create_only !== true;
  const before = db
    .prepare(
      `INSERT INTO task_changes(token,task_id,before_json)
    SELECT ?,id,${snapshotSql} FROM tasks WHERE section_id=? AND source_path_key=? AND kind='note' AND deleted=0`,
    )
    .bind(token, row.section_id, row.source_path_key);
  const upsert = isImport
    ? ` ON CONFLICT(section_id,source_path_key) WHERE section_id IS NOT NULL AND source_path_key IS NOT NULL
    DO UPDATE SET title=excluded.title, notes=excluded.notes, source_path=excluded.source_path,
    revision=tasks.revision+1, change_token=excluded.change_token, updated_at=CURRENT_TIMESTAMP WHERE tasks.kind='note' AND tasks.deleted=0`
    : '';
  try {
    const changes = await db.batch<{ id: number }>([
      ...(isImport ? [before] : []),
      db.prepare(insert + upsert + ' RETURNING id').bind(...valuesOf(row), row.status, key, token),
      db
        .prepare('INSERT OR IGNORE INTO task_changes(token,task_id) SELECT ?,id FROM tasks WHERE change_token=?')
        .bind(token, token),
    ]);
    const result = changes[isImport ? 1 : 0].results[0];
    if (!result) return error('This path belongs to an entry awaiting classification', 409);
    return json({ id: result.id, undoToken: token }, { status: 201 });
  } catch (cause) {
    const record = await replay();
    if (record) return json({ id: record.id, undoToken: key });
    const message = cause instanceof Error ? cause.message : String(cause);
    if (input.create_only === true && row.section_id && row.source_path_key && message.includes('UNIQUE constraint')) {
      const existing = await db
        .prepare(
          `SELECT id, title, source_path, revision, kind FROM tasks
           WHERE deleted = 0 AND section_id = ? AND source_path_key = ?
           ORDER BY id ASC LIMIT 1`,
        )
        .bind(row.section_id, row.source_path_key)
        .first<{ id: number; title: string; source_path: string | null; revision: number; kind: string }>();
      if (existing) {
        return Response.json(
          {
            error: `Another record already uses this path (${existing.source_path ?? row.source_path ?? ''})`,
            code: 'PATH_CONFLICT',
            conflict: existing,
          },
          { status: 409 },
        );
      }
    }
    return writeFailure(cause);
  }
}

export async function changeTask(
  context: AppContext,
  id: number,
  input: Input,
  mode: 'patch' | 'toggle' | 'delete' = 'patch',
  receipt?: { token: string; created: string },
) {
  const db = context.env.DB;
  const old = await readTask(db, id);
  if (!old) return error('Task not found', 404);
  if (receipt && (old.kind !== 'task' || old.created_at !== receipt.created))
    return error('Task identity changed. Review before retrying.', 409);
  const expected = context.request.headers.get('If-Match');
  if (expected !== null && expected !== String(old.revision))
    return error('This item changed. Reopen it to review the latest version.', 409);
  if (mode === 'toggle') input = { status: old.status === 'done' ? 'pending' : 'done' };
  if ('requireAvailable' in input && typeof input.requireAvailable !== 'boolean')
    return error('Invalid availability guard');
  const requireAvailable = mode === 'patch' && input.requireAvailable === true;
  if (mode === 'patch' && !editableFields.some((field) => field in input))
    return error('No task fields to update');
  let next: TaskValues = old;
  let slotConflict: { label: string; args: D1Value[] } | null = null;
  if (mode !== 'delete') {
    try {
      // Once the return day arrives, ordinary rescheduling should behave like any other pending task.
      if (old.status === 'postponed' && old.date && 'date' in input && !('status' in input)) {
        const day = requestDay(context.request);
        if (!day) return error('Invalid time zone');
        if (old.date <= day.today) input = { ...input, status: 'pending' };
      }
      next = taskValues(input, old);
    } catch (cause) {
      return error((cause as Error).message);
    }
    if (requireAvailable) {
      const hasDuration = next.duration_minutes !== null && next.duration_minutes > 0;
      if (next.kind === 'note' || next.is_all_day || !next.date || !next.start_time || (!next.end_time && !hasDuration))
        return error('Suggested slots require a date, start time and end time or duration');
      if (next.status === 'done' || next.status === 'cancelled')
        return error('Completed or cancelled tasks cannot reserve a suggested slot', 409);
      const startMin = clockMinutes(next.start_time);
      const durationMin = effectiveTaskDurationMinutes(next);
      const endMin = startMin + durationMin;
      slotConflict = {
        label: next.end_time
          ? `${next.date} ${next.start_time}–${next.end_time}`
          : `${next.date} ${next.start_time} (${durationMin}m)`,
        args: buildSlotConflictArgs(id, next.date, startMin, endMin),
      };
    }
    if (valueFields.every((key) => next[key] === old[key])) {
      if (slotConflict) {
        const existingConflicts = await findSlotConflicts(db, slotConflict.args);
        if (existingConflicts.length > 0) return slotConflictResponse(slotConflict.label, existingConflicts);
      }
      return json({ ok: true });
    }
    const invalid = checkReturnDate(context.request, next, old) ?? (await validateReferences(db, next, old));
    if (invalid) return invalid;
  }
  const token = receipt?.token ?? crypto.randomUUID();
  const guard =
    'WHERE id=? AND revision=? AND deleted=0' +
    (receipt ? " AND created_at=? AND kind='task'" : '') +
    (slotConflict ? ` AND NOT EXISTS (${slotConflictSubquery})` : '');
  const current: D1Value[] = [
    ...(receipt ? [id, old.revision, receipt.created] : [id, old.revision]),
    ...(slotConflict ? slotConflict.args : []),
  ];
  const journal = db
    .prepare(`INSERT INTO task_changes(token,task_id,before_json) SELECT ?,id,${snapshotSql} FROM tasks ${guard}`)
    .bind(token, ...current);
  const stamp = 'revision=revision+1,change_token=?,updated_at=CURRENT_TIMESTAMP';
  const update =
    mode === 'delete'
      ? db
          .prepare(`UPDATE tasks SET deleted=1,source_path_key=NULL,${stamp} ${guard} RETURNING id`)
          .bind(token, ...current)
      : db
          .prepare(
            `UPDATE tasks SET ${valueFields.map((key) => key + '=?').join(',')},
      completed_at=CASE WHEN ?=status THEN completed_at WHEN ?='done' THEN COALESCE(completed_at,CURRENT_TIMESTAMP) END,${stamp} ${guard} RETURNING id`,
          )
          .bind(...valuesOf(next), next.status, next.status, token, ...current);
  const statements = [journal, update];
  const nextDate =
    mode !== 'delete' && next.kind !== 'note' && old.status !== 'done' && next.status === 'done'
      ? getNextRecurringDate(next)
      : null;
  if (nextDate && (!next.recurrence_until || nextDate <= next.recurrence_until)) {
    const root = old.parent_task_id ?? id;
    const child: TaskValues = {
      ...next,
      kind: 'task',
      date: nextDate,
      due_date: nextDate,
      status: 'pending',
      source_path: null,
      source_path_key: null,
    };
    statements.push(
      db
        .prepare(
          `INSERT INTO tasks (${valueFields.join(',')},parent_task_id,spawned_by,recurrence_rule,change_token)
      SELECT ${valueFields.map(() => '?').join(',')},?,?,?,? WHERE EXISTS (SELECT 1 FROM tasks WHERE id=? AND change_token=?)
      AND NOT EXISTS (SELECT 1 FROM tasks WHERE deleted=0 AND (spawned_by=? OR (parent_task_id=? AND date=?)))`,
        )
        .bind(...valuesOf(child), root, id, old.recurrence_rule, token, id, token, id, root, nextDate),
    );
    statements.push(
      db
        .prepare(
          'UPDATE task_changes SET child_id=(SELECT id FROM tasks WHERE spawned_by=? AND change_token=?) WHERE token=?',
        )
        .bind(id, token, token),
    );
  }
  try {
    const batch = await db.batch(statements);
    if (!batch[1].results.length) {
      if (slotConflict) {
        const conflicts = await findSlotConflicts(db, slotConflict.args);
        if (conflicts.length > 0) return slotConflictResponse(slotConflict.label, conflicts);
      }
      if (
        expected === null &&
        mode === 'patch' &&
        Object.keys(input).length === 1 &&
        input.status === 'done' &&
        (await readTask(db, id))?.status === 'done'
      )
        return json({ ok: true });
      return error('This item changed while you were editing it. Reopen it and try again.', 409);
    }
    return json({ ok: true, undoToken: token });
  } catch (cause) {
    return writeFailure(cause);
  }
}
