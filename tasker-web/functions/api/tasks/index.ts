import type { AppContext, D1Value } from '../../_shared/db';
import { error, json, readJson } from '../../_shared/http';
import { activeSql, requestDay, sectionFields, taskColumns, taskJoin } from '../../_shared/planner';
import { insertTask } from '../../_shared/taskWrites';
import type { Input } from '../../_shared/taskModel';
import { isPriority, isStatus, optionalDate, optionalInteger } from '../../_shared/validation';
import { addCalendarDays, DEFAULT_TASK_DURATION_MINUTES, MINUTES_PER_DAY } from '../../../shared/schedule';

const DEFAULT_UNBOUNDED_PLANNER_LIMIT = 250;
const MAX_PAGE_LIMIT = 500;
const DEFAULT_RECENT_COMPLETED_LIMIT = 100;

function parseIdList(raw: string | null): number[] | null | undefined {
  if (raw === null || raw.trim() === '') return null;
  const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 200) return undefined;
  const parsed: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return undefined;
    const id = Number(part);
    if (!Number.isSafeInteger(id) || id <= 0) return undefined;
    parsed.push(id);
  }
  return [...new Set(parsed)];
}

export async function onRequestGet(context: AppContext) {
  const params = new URL(context.request.url).searchParams;
  const day = requestDay(context.request);
  if (!day) return error('Invalid time zone');
  const filters = ['tasks.deleted=0'];
  const values: D1Value[] = [];

  const ids = parseIdList(params.get('ids'));
  if (ids === undefined) return error('Invalid task ids');
  if (ids && ids.length > 0) {
    filters.push(`tasks.id IN (${ids.map(() => '?').join(',')})`);
    values.push(...ids);
  }

  const section = optionalInteger(params.get('sectionId'));
  if (section === undefined) return error('Invalid section');
  if (section !== null) {
    filters.push('tasks.section_id=?');
    values.push(section);
  }

  const includeDone = params.get('includeDone') === 'true';
  const includePostponed = params.get('includePostponed') === 'true';
  const completedSince = optionalDate(params.get('completedSince'));
  if (completedSince === undefined) return error('Invalid completedSince date');
  const completedLimitRaw = optionalInteger(params.get('completedLimit'));
  if (completedLimitRaw === undefined || (completedLimitRaw !== null && (completedLimitRaw < 1 || completedLimitRaw > MAX_PAGE_LIMIT))) {
    return error('Invalid completedLimit');
  }
  const completedLimit = completedLimitRaw ?? DEFAULT_RECENT_COMPLETED_LIMIT;

  const limitParam = optionalInteger(params.get('limit'));
  if (limitParam === undefined || (limitParam !== null && (limitParam < 1 || limitParam > MAX_PAGE_LIMIT))) {
    return error('Invalid limit');
  }
  const offsetParam = optionalInteger(params.get('offset'));
  if (offsetParam === undefined || (offsetParam !== null && offsetParam < 0)) {
    return error('Invalid offset');
  }

  const status = params.get('status');
  const priority = params.get('priority');
  const kind = params.get('kind');

  if (status) {
    if (!isStatus(status)) return error('Invalid status');
    filters.push("CASE WHEN tasks.status='postponed' AND tasks.date<=? THEN 'pending' ELSE tasks.status END=?");
    values.push(day.today, status);
  } else if (!includeDone && !(ids && ids.length > 0)) {
    const statusBranches: string[] = [];
    if (includePostponed) {
      statusBranches.push("tasks.status IN ('pending','in_progress','postponed')");
    } else {
      statusBranches.push(activeSql);
      values.push(day.today);
    }
    if (completedSince) {
      statusBranches.push(
        `tasks.id IN (SELECT id FROM tasks WHERE deleted=0 AND kind!='note' AND status='done' AND (date>=? OR substr(completed_at,1,10)>=?) ORDER BY COALESCE(completed_at, updated_at, date) DESC, id DESC LIMIT ?)`,
      );
      values.push(completedSince, completedSince, completedLimit);
    }
    filters.push(statusBranches.length === 1 ? statusBranches[0] : `(${statusBranches.join(' OR ')})`);
  }

  if (priority) {
    if (!isPriority(priority)) return error('Invalid priority');
    filters.push('tasks.priority=?');
    values.push(priority);
  }

  let hasDateBounds = false;
  const includeSpillover = params.get('includeSpillover') === 'true';
  const parsedToDate = optionalDate(params.get('to'));
  if (parsedToDate === undefined) return error('Invalid date');
  for (const [key, op] of [
    ['date', '='],
    ['from', '>='],
    ['to', '<='],
  ]) {
    const date = key === 'to' ? parsedToDate : optionalDate(params.get(key));
    if (date === undefined) return error('Invalid date');
    if (date) {
      hasDateBounds = true;
      if (key === 'from' && includeSpillover && (!parsedToDate || parsedToDate >= date)) {
        const prevFrom = addCalendarDays(date, -1);
        const startMinSql =
          'CAST(substr(tasks.start_time,1,2) AS INTEGER)*60+CAST(substr(tasks.start_time,4,2) AS INTEGER)';
        const endMinSql =
          'CAST(substr(tasks.end_time,1,2) AS INTEGER)*60+CAST(substr(tasks.end_time,4,2) AS INTEGER)';
        const effDurSql = `CASE
          WHEN tasks.end_time IS NOT NULL AND (${endMinSql}) > (${startMinSql}) THEN (${endMinSql}) - (${startMinSql})
          WHEN tasks.duration_minutes IS NOT NULL AND tasks.duration_minutes > 0 THEN tasks.duration_minutes
          ELSE ${DEFAULT_TASK_DURATION_MINUTES}
        END`;
        filters.push(
          `(tasks.date>=? OR (tasks.date<? AND tasks.start_time IS NOT NULL AND tasks.is_all_day=0 AND (` +
            `(tasks.date>=? AND (${startMinSql} + (${effDurSql})) > ${MINUTES_PER_DAY})` +
            ` OR ((${effDurSql}) > ${MINUTES_PER_DAY} AND (CAST(ROUND(julianday(tasks.date) - julianday(?)) AS INTEGER)*${MINUTES_PER_DAY} + ${startMinSql} + (${effDurSql})) > 0)` +
          `)))`,
        );
        values.push(date, date, prevFrom, date);
      } else {
        filters.push('tasks.date' + op + '?');
        values.push(date);
      }
    }
  }

  if (params.get('inbox') === 'true') filters.push('tasks.section_id IS NULL');
  if (params.get('unscheduled') === 'true') filters.push('tasks.date IS NULL');
  if (kind === 'planner') filters.push("tasks.kind!='note'");
  if (kind === 'vault') filters.push("tasks.kind!='task'");

  const search = params.get('q')?.trim();
  if (search) {
    filters.push(
      "instr(lower(tasks.title || ' ' || coalesce(tasks.notes,'') || ' ' || coalesce(tasks.source_path,'') || ' ' || coalesce(sections.name,'') || ' ' || tasks.priority || ' ' || CASE WHEN tasks.status='postponed' AND tasks.date<=? THEN 'pending' ELSE tasks.status END),lower(?)) > 0",
    );
    values.push(day.today, search);
  }

  // A row that is reopened or deleted between pages must not shift later results.
  const beforeAt = params.get('beforeAt');
  const beforeId = optionalInteger(params.get('beforeId'));
  if (beforeAt !== null || params.has('beforeId')) {
    if (!beforeAt || beforeAt.length > 64 || !beforeId || beforeId < 1 || status !== 'done' || !limitParam)
      return error('Invalid completion cursor');
    filters.push('(COALESCE(tasks.completed_at, tasks.updated_at, tasks.date), tasks.id) < (?, ?)');
    values.push(beforeAt, beforeId);
  }
  const summary = params.get('summary') === 'true';
  const columns = taskColumns(summary, !!search);
  if (summary && search) values.unshift(search);

  const isDoneHistoryPage = status === 'done' && limitParam !== null;
  const isUnboundedPlannerSummary =
    summary &&
    kind === 'planner' &&
    includeDone &&
    !hasDateBounds &&
    !search &&
    !ids &&
    limitParam === null;

  const orderBy = isDoneHistoryPage
    ? 'ORDER BY COALESCE(tasks.completed_at, tasks.updated_at, tasks.date) DESC, tasks.id DESC'
    : isUnboundedPlannerSummary
      ? `ORDER BY (tasks.status = 'done') ASC, tasks.date IS NULL, tasks.date, tasks.start_time IS NULL, tasks.start_time,
         CASE tasks.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, tasks.sort_order ASC, tasks.id DESC`
      : `ORDER BY tasks.date IS NULL,tasks.date,tasks.start_time IS NULL,tasks.start_time,
         CASE tasks.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,tasks.sort_order ASC,tasks.id DESC`;

  let effectiveLimit: number | null = limitParam;
  if (effectiveLimit === null) {
    if (search && kind !== 'vault') effectiveLimit = 40;
    else if (isUnboundedPlannerSummary) effectiveLimit = DEFAULT_UNBOUNDED_PLANNER_LIMIT;
  }

  let paginationSql = '';
  if (effectiveLimit !== null) {
    paginationSql += ' LIMIT ?';
    values.push(effectiveLimit);
    if (!beforeAt && offsetParam !== null && offsetParam > 0) {
      paginationSql += ' OFFSET ?';
      values.push(offsetParam);
    }
  }

  const sql =
    'SELECT ' +
    columns +
    ',' +
    sectionFields +
    taskJoin +
    ' WHERE ' +
    filters.join(' AND ') +
    `\n    ${orderBy}${paginationSql}`;

  const { results } = await context.env.DB.prepare(sql).bind(...values).all();
  return json(results);
}

export async function onRequestPost(context: AppContext) {
  return insertTask(context, await readJson<Input>(context.request));
}
