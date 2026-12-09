import type { AppContext } from '../../_shared/db';
import { error, json, readJson } from '../../_shared/http';
import { changeTask, insertTask, readTask } from '../../_shared/taskWrites';
import { isPriority, isStatus, optionalDate, optionalInteger } from '../../_shared/validation';

type BulkAction =
  | 'complete'
  | 'reopen'
  | 'delete'
  | 'reschedule'
  | 'clear_date'
  | 'move_section'
  | 'set_priority'
  | 'set_status'
  | 'duplicate';

type BulkRequest = {
  ids?: unknown;
  action?: unknown;
  date?: unknown;
  section_id?: unknown;
  priority?: unknown;
  status?: unknown;
};

const allowedActions = new Set<BulkAction>([
  'complete',
  'reopen',
  'delete',
  'reschedule',
  'clear_date',
  'move_section',
  'set_priority',
  'set_status',
  'duplicate',
]);

export async function onRequestPost(context: AppContext) {
  const body = await readJson<BulkRequest>(context.request);
  if (!Array.isArray(body.ids) || body.ids.length === 0) {
    return error('Select at least one task');
  }
  if (body.ids.length > 200) {
    return error('Bulk operations are limited to 200 tasks at a time');
  }
  const ids = [...new Set(body.ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length === 0) {
    return error('No valid task IDs provided');
  }

  const action = typeof body.action === 'string' ? (body.action as BulkAction) : null;
  if (!action || !allowedActions.has(action)) {
    return error('Unsupported bulk action');
  }

  let patch: Record<string, unknown> = {};
  if (action === 'complete') {
    patch = { status: 'done' };
  } else if (action === 'reopen') {
    patch = { status: 'pending' };
  } else if (action === 'reschedule') {
    const date = optionalDate(body.date);
    if (!date) return error('Valid date (YYYY-MM-DD) is required to reschedule');
    patch = { date };
  } else if (action === 'clear_date') {
    patch = { date: null, start_time: null, end_time: null, day_period: null };
  } else if (action === 'move_section') {
    const sectionId = optionalInteger(body.section_id);
    if (sectionId === undefined || (sectionId !== null && sectionId <= 0)) {
      return error('Valid section_id (or null for Inbox) is required');
    }
    patch = { section_id: sectionId };
  } else if (action === 'set_priority') {
    if (!isPriority(body.priority)) return error('Valid priority is required');
    patch = { priority: body.priority };
  } else if (action === 'set_status') {
    if (!isStatus(body.status)) return error('Valid status is required');
    patch = { status: body.status };
  }

  const undoTokens: string[] = [];
  const createdIds: number[] = [];
  const affectedIds: number[] = [];
  const errors: Array<{ id: number; error: string }> = [];

  const changeHeaders = new Headers(context.request.headers);
  changeHeaders.delete('If-Match');
  const changeContext: AppContext = {
    ...context,
    request: new Request(context.request.url, {
      method: context.request.method,
      headers: changeHeaders,
    }),
  };

  for (const id of ids) {
    let response: Response;
    if (action === 'duplicate') {
      const existing = await readTask(context.env.DB, id);
      if (!existing) {
        errors.push({ id, error: 'Task not found' });
        continue;
      }
      const cleanReq = new Request(context.request.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(context.request.headers.get('X-Tasker-Time-Zone')
            ? { 'X-Tasker-Time-Zone': context.request.headers.get('X-Tasker-Time-Zone')! }
            : {}),
        },
      });
      response = await insertTask(
        { ...context, request: cleanReq },
        {
          title: `${existing.title} (copy)`,
          notes: existing.notes,
          section_id: existing.section_id,
          date: existing.date,
          start_time: existing.start_time,
          end_time: existing.end_time,
          duration_minutes: existing.duration_minutes,
          priority: existing.priority,
          status: 'pending',
          type: existing.type,
          is_all_day: existing.is_all_day,
          day_period: existing.day_period,
          recurrence_type: existing.recurrence_type,
          recurrence_interval: existing.recurrence_interval,
          recurrence_days: existing.recurrence_days,
          recurrence_until: existing.recurrence_until,
          kind: existing.kind === 'note' || existing.kind === 'review' ? 'task' : existing.kind,
          linked_note_id: existing.linked_note_id,
          sort_order: existing.sort_order,
        },
      );
    } else if (action === 'delete') {
      response = await changeTask(changeContext, id, {}, 'delete');
    } else if (action === 'clear_date') {
      const existing = await readTask(context.env.DB, id);
      if (!existing) {
        errors.push({ id, error: 'Task not found' });
        continue;
      }
      const nextPatch = {
        ...patch,
        ...(existing.type === 'time_block' ? { type: 'task' } : {}),
        ...(existing.status === 'postponed' ? { status: 'pending' } : {}),
      };
      response = await changeTask(changeContext, id, nextPatch, 'patch');
    } else {
      response = await changeTask(changeContext, id, patch, 'patch');
    }

    const payload = (await response.json()) as { data?: { id?: number; undoToken?: string }; error?: string };
    if (response.ok) {
      affectedIds.push(id);
      if (payload.data?.undoToken) undoTokens.push(payload.data.undoToken);
      if (payload.data?.id) createdIds.push(payload.data.id);
    } else {
      errors.push({ id, error: payload.error ?? 'Failed to update task' });
    }
  }

  if (affectedIds.length === 0 && errors.length > 0) {
    return error(errors[0].error, errors[0].error === 'Task not found' ? 404 : 400);
  }

  return json({
    ok: errors.length === 0,
    count: affectedIds.length,
    ids: affectedIds,
    createdIds,
    undoTokens,
    errors,
  });
}
