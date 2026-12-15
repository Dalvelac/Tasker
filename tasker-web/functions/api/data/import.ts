import type { AppContext, D1PreparedStatement, D1Value } from '../../_shared/db';
import { error, json, readJson } from '../../_shared/http';
import { notePathKey } from '../../_shared/notePaths';
import {
  isPriority,
  isStatus,
  isTaskType,
  optionalDate,
  optionalDayPeriod,
  optionalRecurrenceDays,
  optionalRecurrenceType,
  optionalTime,
} from '../../_shared/validation';

type BackupMode = 'merge' | 'replace';

type BackupPayload = {
  format?: unknown;
  mode?: unknown;
  dryRun?: unknown;
  tables?: Record<string, unknown>;
};

type TableCounts = {
  sections: number;
  tasks: number;
  tags: number;
  task_tags: number;
};

type PreviewCounts = {
  sections: number;
  tasks: number;
  notes: number;
  tags: number;
  task_tags: number;
};

export type ImportConflict = {
  table: 'sections' | 'tasks' | 'tags' | 'task_tags';
  sourceId: number | string;
  targetId?: number;
  reason: string;
  resolution: 'remapped' | 'skipped' | 'cleared_relation' | 'rejected';
};

const requiredTables = ['sections', 'tasks', 'tags', 'task_tags'] as const;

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

type ExistingSectionRow = {
  id: number;
  name: string;
  slug: string;
  create_key: string | null;
};

type ExistingTagRow = {
  id: number;
  name: string;
  color: string | null;
};

type ExistingTaskRow = {
  id: number;
  title: string;
  notes: string | null;
  source_path: string | null;
  source_path_key: string | null;
  section_id: number | null;
  date: string | null;
  due_date: string | null;
  start_time: string | null;
  end_time: string | null;
  duration_minutes: number | null;
  priority: string;
  status: string;
  type: string;
  is_all_day: number;
  day_period: string | null;
  recurrence_rule: string | null;
  recurrence_type: string | null;
  recurrence_interval: number | null;
  recurrence_days: string | null;
  recurrence_until: string | null;
  parent_task_id: number | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  kind: string;
  linked_note_id: number | null;
  spawned_by: number | null;
  anchor_day: number | null;
  revision: number;
  change_token: string | null;
  create_key: string | null;
  deleted: number;
  sort_order: number;
};

type ExistingTaskTagRow = {
  task_id: number;
  tag_id: number;
};

type ExistingImportIdentityRow = {
  entity_type: string;
  fingerprint: string;
  target_id: number;
};

type ResolvedTaskRef = {
  known: boolean;
  targetId: number | null;
  token: string | null;
};

type ResolvedTaskRelations = {
  mappedSectionId: number | null;
  parent: ResolvedTaskRef;
  linkedNote: ResolvedTaskRef;
  spawnedBy: ResolvedTaskRef;
  mappedTagIds: number[];
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isObjectArray(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every((item) => isPlainObject(item));
}

function asPositiveInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  return null;
}

function asOptionalPositiveInt(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return null;
  const parsed = asPositiveInt(value);
  return parsed ?? undefined;
}

function asOptionalInt(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  return undefined;
}

function asOptionalFlag(value: unknown, fallback = 0): number | undefined {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === 0 || value === 1) return value;
  return undefined;
}

function asOptionalNullableString(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  return undefined;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  return value;
}

function asScalar(value: unknown): D1Value {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return null;
}

function conflictResponse(message: string, conflicts: ImportConflict[], status = 409) {
  return Response.json({ error: message, conflicts }, { status });
}

type ValidatedBackup = {
  sections: Record<string, unknown>[];
  tasks: Record<string, unknown>[];
  tags: Record<string, unknown>[];
  task_tags: Record<string, unknown>[];
  sectionIds: Set<number>;
  tagIds: Set<number>;
  taskById: Map<number, Record<string, unknown>>;
  taskKindById: Map<number, string>;
  incomingPreview: PreviewCounts;
};

function validateBackupStructure(
  body: BackupPayload,
  mode: BackupMode,
): { ok: true; data: ValidatedBackup } | { ok: false; message: string; status?: number } {
  if (body.format !== 'tasker-backup-v1' || !isPlainObject(body.tables)) {
    return { ok: false, message: 'Invalid backup format. Expected tasker-backup-v1 JSON with a tables object.' };
  }

  for (const table of requiredTables) {
    if (!(table in body.tables)) {
      return {
        ok: false,
        message: `Incomplete backup archive: missing required table "${table}".`,
      };
    }
    if (!isObjectArray(body.tables[table])) {
      return {
        ok: false,
        message: `Invalid backup archive: table "${table}" must be an array of record objects.`,
      };
    }
  }

  const sections = body.tables.sections as Record<string, unknown>[];
  const tasks = body.tables.tasks as Record<string, unknown>[];
  const tags = body.tables.tags as Record<string, unknown>[];
  const taskTags = body.tables.task_tags as Record<string, unknown>[];

  if (sections.length + tasks.length + tags.length + taskTags.length > 20000) {
    return { ok: false, message: 'Backup exceeds maximum single-request import size (20,000 rows).' };
  }

  // Validate sections
  const sectionIds = new Set<number>();
  const sectionSlugs = new Set<string>();
  const sectionCreateKeys = new Set<string>();
  for (let i = 0; i < sections.length; i += 1) {
    const row = sections[i];
    const id = asPositiveInt(row.id);
    if (!id) return { ok: false, message: `sections[${i}].id must be a positive integer.` };
    if (sectionIds.has(id)) return { ok: false, message: `Duplicate section id ${id} in backup.` };
    sectionIds.add(id);

    const name = asNonEmptyString(row.name);
    if (!name) return { ok: false, message: `sections[${i}].name must be a non-empty string.` };

    const slug = asNonEmptyString(row.slug);
    if (!slug) return { ok: false, message: `sections[${i}].slug must be a non-empty string.` };
    if (sectionSlugs.has(slug)) return { ok: false, message: `Duplicate section slug "${slug}" in backup.` };
    sectionSlugs.add(slug);

    const color = asNonEmptyString(row.color);
    if (!color) return { ok: false, message: `sections[${i}].color must be a non-empty string.` };

    for (const flagCol of ['is_vault', 'pinned', 'hidden', 'archived'] as const) {
      if (asOptionalFlag(row[flagCol]) === undefined) {
        return { ok: false, message: `sections[${i}].${flagCol} must be 0, 1, or boolean.` };
      }
    }
    if (asOptionalInt(row.sort_order) === undefined) {
      return { ok: false, message: `sections[${i}].sort_order must be an integer.` };
    }
    for (const strCol of ['icon', 'description', 'create_key', 'created_at', 'updated_at'] as const) {
      if (asOptionalNullableString(row[strCol]) === undefined) {
        return { ok: false, message: `sections[${i}].${strCol} must be a string or null.` };
      }
    }
    if (typeof row.create_key === 'string') {
      if (sectionCreateKeys.has(row.create_key)) {
        return { ok: false, message: `Duplicate section create_key "${row.create_key}" in backup.` };
      }
      sectionCreateKeys.add(row.create_key);
    }
  }

  // Validate tags
  const tagIds = new Set<number>();
  const tagNames = new Set<string>();
  for (let i = 0; i < tags.length; i += 1) {
    const row = tags[i];
    const id = asPositiveInt(row.id);
    if (!id) return { ok: false, message: `tags[${i}].id must be a positive integer.` };
    if (tagIds.has(id)) return { ok: false, message: `Duplicate tag id ${id} in backup.` };
    tagIds.add(id);

    const name = asNonEmptyString(row.name);
    if (!name) return { ok: false, message: `tags[${i}].name must be a non-empty string.` };
    if (tagNames.has(name)) return { ok: false, message: `Duplicate tag name "${name}" in backup.` };
    tagNames.add(name);

    if (asOptionalNullableString(row.color) === undefined) {
      return { ok: false, message: `tags[${i}].color must be a string or null.` };
    }
  }

  // Validate tasks
  const taskById = new Map<number, Record<string, unknown>>();
  const taskKindById = new Map<number, string>();
  const taskCreateKeys = new Set<string>();
  const noteSectionPathKeys = new Set<string>();
  const activeSpawnedBy = new Set<number>();
  let noteCount = 0;
  let plannerTaskCount = 0;

  for (let i = 0; i < tasks.length; i += 1) {
    const row = tasks[i];
    const id = asPositiveInt(row.id);
    if (!id) return { ok: false, message: `tasks[${i}].id must be a positive integer.` };
    if (taskById.has(id)) return { ok: false, message: `Duplicate task id ${id} in backup.` };

    const title = asNonEmptyString(row.title);
    if (!title) return { ok: false, message: `tasks[${i}].title must be a non-empty string.` };

    const kind = row.kind === undefined || row.kind === null ? 'task' : row.kind;
    if (kind !== 'task' && kind !== 'note' && kind !== 'review') {
      return { ok: false, message: `tasks[${i}].kind must be "task", "note", or "review".` };
    }
    if (kind === 'note') noteCount += 1;
    else plannerTaskCount += 1;

    const priority = row.priority === undefined || row.priority === null ? 'normal' : row.priority;
    if (!isPriority(priority)) return { ok: false, message: `tasks[${i}].priority is invalid.` };

    const status = row.status === undefined || row.status === null ? 'pending' : row.status;
    if (!isStatus(status)) return { ok: false, message: `tasks[${i}].status is invalid.` };

    const type = row.type === undefined || row.type === null ? 'task' : row.type;
    if (!isTaskType(type)) return { ok: false, message: `tasks[${i}].type is invalid.` };

    for (const dateCol of ['date', 'due_date', 'recurrence_until'] as const) {
      if (row[dateCol] !== undefined && optionalDate(row[dateCol]) === undefined) {
        return { ok: false, message: `tasks[${i}].${dateCol} must be a valid YYYY-MM-DD date or null.` };
      }
    }
    for (const timeCol of ['start_time', 'end_time'] as const) {
      if (row[timeCol] !== undefined && optionalTime(row[timeCol]) === undefined) {
        return { ok: false, message: `tasks[${i}].${timeCol} must be a valid HH:MM time or null.` };
      }
    }
    if (row.day_period !== undefined && optionalDayPeriod(row.day_period) === undefined) {
      return { ok: false, message: `tasks[${i}].day_period is invalid.` };
    }
    if (row.recurrence_type !== undefined && optionalRecurrenceType(row.recurrence_type) === undefined) {
      return { ok: false, message: `tasks[${i}].recurrence_type is invalid.` };
    }
    if (row.recurrence_days !== undefined && optionalRecurrenceDays(row.recurrence_days) === undefined) {
      return { ok: false, message: `tasks[${i}].recurrence_days is invalid.` };
    }

    const duration = asOptionalInt(row.duration_minutes);
    if (duration === undefined || (duration !== null && duration < 0)) {
      return { ok: false, message: `tasks[${i}].duration_minutes must be a non-negative integer or null.` };
    }
    const interval = asOptionalPositiveInt(row.recurrence_interval);
    if (interval === undefined) {
      return { ok: false, message: `tasks[${i}].recurrence_interval must be a positive integer or null.` };
    }
    const anchorDay = asOptionalInt(row.anchor_day);
    if (anchorDay === undefined || (anchorDay !== null && (anchorDay < 1 || anchorDay > 31))) {
      return { ok: false, message: `tasks[${i}].anchor_day must be an integer between 1 and 31 or null.` };
    }
    const revision = asOptionalInt(row.revision);
    if (revision === undefined || (revision !== null && revision < 0)) {
      return { ok: false, message: `tasks[${i}].revision must be a non-negative integer.` };
    }
    if (asOptionalInt(row.sort_order) === undefined) {
      return { ok: false, message: `tasks[${i}].sort_order must be an integer.` };
    }

    const deleted = asOptionalFlag(row.deleted, 0);
    if (deleted === undefined) return { ok: false, message: `tasks[${i}].deleted must be 0, 1, or boolean.` };
    if (asOptionalFlag(row.is_all_day, 0) === undefined) {
      return { ok: false, message: `tasks[${i}].is_all_day must be 0, 1, or boolean.` };
    }

    for (const refCol of ['section_id', 'parent_task_id', 'linked_note_id', 'spawned_by'] as const) {
      if (asOptionalPositiveInt(row[refCol]) === undefined) {
        return { ok: false, message: `tasks[${i}].${refCol} must be a positive integer or null.` };
      }
    }
    for (const strCol of [
      'notes',
      'source_path',
      'source_path_key',
      'recurrence_rule',
      'created_at',
      'updated_at',
      'completed_at',
      'change_token',
      'create_key',
    ] as const) {
      if (asOptionalNullableString(row[strCol]) === undefined) {
        return { ok: false, message: `tasks[${i}].${strCol} must be a string or null.` };
      }
    }

    if (typeof row.create_key === 'string') {
      if (taskCreateKeys.has(row.create_key)) {
        return { ok: false, message: `Duplicate task create_key "${row.create_key}" in backup.` };
      }
      taskCreateKeys.add(row.create_key);
    }

    const sectionId = asOptionalPositiveInt(row.section_id) ?? null;
    const sourcePathKey = typeof row.source_path_key === 'string' ? row.source_path_key : null;
    if (sectionId !== null && sourcePathKey !== null) {
      const composite = `${sectionId}:${sourcePathKey}`;
      if (noteSectionPathKeys.has(composite)) {
        return {
          ok: false,
          message: `Duplicate note path key "${sourcePathKey}" in section ${sectionId} within backup.`,
        };
      }
      noteSectionPathKeys.add(composite);
    }

    const spawnedBy = asOptionalPositiveInt(row.spawned_by) ?? null;
    if (mode === 'replace' && spawnedBy !== null && deleted === 0) {
      if (activeSpawnedBy.has(spawnedBy)) {
        return {
          ok: false,
          message: `Duplicate active recurring successor for spawned_by=${spawnedBy} in backup.`,
        };
      }
      activeSpawnedBy.add(spawnedBy);
    }

    if (row.parent_task_id === id || row.linked_note_id === id || row.spawned_by === id) {
      return { ok: false, message: `Task ${id} cannot reference itself.` };
    }

    taskById.set(id, row);
    taskKindById.set(id, kind);
  }

  // Validate task_tags rows & duplicates
  const seenTaskTags = new Set<string>();
  for (let i = 0; i < taskTags.length; i += 1) {
    const row = taskTags[i];
    const taskId = asPositiveInt(row.task_id);
    const tagId = asPositiveInt(row.tag_id);
    if (!taskId || !tagId) {
      return { ok: false, message: `task_tags[${i}] requires positive integer task_id and tag_id.` };
    }
    const key = `${taskId}:${tagId}`;
    if (seenTaskTags.has(key)) {
      return { ok: false, message: `Duplicate task_tags pair (${taskId}, ${tagId}) in backup.` };
    }
    seenTaskTags.add(key);
  }

  // In replace mode, every foreign key & linked_note_id must resolve strictly inside the archive itself.
  if (mode === 'replace') {
    for (const [id, row] of taskById.entries()) {
      const sectionId = asOptionalPositiveInt(row.section_id) ?? null;
      if (sectionId !== null && !sectionIds.has(sectionId)) {
        return {
          ok: false,
          message: `Task ${id} references missing section_id ${sectionId} not found in backup sections.`,
        };
      }
      const parentId = asOptionalPositiveInt(row.parent_task_id) ?? null;
      if (parentId !== null && !taskById.has(parentId)) {
        return {
          ok: false,
          message: `Task ${id} references missing parent_task_id ${parentId} not found in backup tasks.`,
        };
      }
      const spawnedBy = asOptionalPositiveInt(row.spawned_by) ?? null;
      if (spawnedBy !== null && !taskById.has(spawnedBy)) {
        return {
          ok: false,
          message: `Task ${id} references missing spawned_by ${spawnedBy} not found in backup tasks.`,
        };
      }
      const linkedNoteId = asOptionalPositiveInt(row.linked_note_id) ?? null;
      if (linkedNoteId !== null) {
        if (!taskById.has(linkedNoteId)) {
          return {
            ok: false,
            message: `Task ${id} references missing linked_note_id ${linkedNoteId} not found in backup tasks.`,
          };
        }
        if (taskKindById.get(linkedNoteId) !== 'note') {
          return {
            ok: false,
            message: `Task ${id} linked_note_id ${linkedNoteId} must reference a note record (found kind="${taskKindById.get(linkedNoteId)}").`,
          };
        }
      }
    }

    for (const row of taskTags) {
      const taskId = row.task_id as number;
      const tagId = row.tag_id as number;
      if (!taskById.has(taskId)) {
        return { ok: false, message: `task_tags references missing task_id ${taskId}.` };
      }
      if (!tagIds.has(tagId)) {
        return { ok: false, message: `task_tags references missing tag_id ${tagId}.` };
      }
    }
  }

  return {
    ok: true,
    data: {
      sections,
      tasks,
      tags,
      task_tags: taskTags,
      sectionIds,
      tagIds,
      taskById,
      taskKindById,
      incomingPreview: {
        sections: sections.length,
        tasks: plannerTaskCount,
        notes: noteCount,
        tags: tags.length,
        task_tags: taskTags.length,
      },
    },
  };
}

function encodeUtf8(text: string): Uint8Array<ArrayBuffer> {
  if (typeof TextEncoder === 'function') {
    const encoded = new TextEncoder().encode(text);
    const out = new Uint8Array(new ArrayBuffer(encoded.byteLength));
    out.set(encoded);
    return out;
  }
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const cp = text.codePointAt(i)!;
    if (cp > 0xffff) i += 1;
    if (cp <= 0x7f) {
      bytes.push(cp);
    } else if (cp <= 0x7ff) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp <= 0xffff) {
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  const out = new Uint8Array(new ArrayBuffer(bytes.length));
  out.set(bytes);
  return out;
}

async function computeFingerprint(payload: unknown): Promise<string> {
  const bytes = encodeUtf8(JSON.stringify(payload));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function orderTasksByDependencies(
  tasks: Record<string, unknown>[],
  taskById: Map<number, Record<string, unknown>>,
): Record<string, unknown>[] {
  const inDegree = new Map<number, number>();
  const dependents = new Map<number, Set<number>>();
  const kindRank = (row: Record<string, unknown>) =>
    ((row.kind as string | undefined) ?? 'task') === 'note' ? 0 : 1;

  for (const row of tasks) {
    const id = row.id as number;
    inDegree.set(id, 0);
    dependents.set(id, new Set());
  }

  for (const row of tasks) {
    const id = row.id as number;
    const refs = new Set<number>();
    for (const col of ['parent_task_id', 'linked_note_id', 'spawned_by'] as const) {
      const refId = asOptionalPositiveInt(row[col]) ?? null;
      if (refId !== null && refId !== id && taskById.has(refId)) {
        refs.add(refId);
      }
    }
    inDegree.set(id, refs.size);
    for (const depId of refs) {
      dependents.get(depId)!.add(id);
    }
  }

  const ready: number[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) ready.push(id);
  }
  const sortReady = () => {
    ready.sort((a, b) => {
      const ra = kindRank(taskById.get(a)!);
      const rb = kindRank(taskById.get(b)!);
      return ra !== rb ? ra - rb : a - b;
    });
  };
  sortReady();

  const ordered: Record<string, unknown>[] = [];
  const emitted = new Set<number>();
  while (ready.length > 0) {
    const id = ready.shift()!;
    emitted.add(id);
    ordered.push(taskById.get(id)!);
    let added = false;
    for (const nextId of dependents.get(id) ?? []) {
      const nextDeg = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) {
        ready.push(nextId);
        added = true;
      }
    }
    if (added) sortReady();
  }

  if (ordered.length < tasks.length) {
    const remaining = tasks
      .filter((row) => !emitted.has(row.id as number))
      .sort((a, b) => Number(a.id) - Number(b.id));
    ordered.push(...remaining);
  }

  return ordered;
}

function sameNumberArray(left: number[], right: number[]): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function isSameTaskRecord(
  incoming: Record<string, unknown>,
  existing: ExistingTaskRow,
  resolved: ResolvedTaskRelations,
  existingTagIds: number[],
): boolean {
  const incomingCreateKey = typeof incoming.create_key === 'string' ? incoming.create_key : null;
  if (incomingCreateKey !== (existing.create_key ?? null)) return false;

  const incomingKind = (incoming.kind as string | undefined) ?? 'task';
  const incomingPriority = (incoming.priority as string | undefined) ?? 'normal';
  const incomingStatus = (incoming.status as string | undefined) ?? 'pending';
  const incomingType = (incoming.type as string | undefined) ?? 'task';
  const incomingDeleted = asOptionalFlag(incoming.deleted, 0) ?? 0;
  const incomingAllDay = asOptionalFlag(incoming.is_all_day, 0) ?? 0;
  const incomingSortOrder = asOptionalInt(incoming.sort_order) ?? 0;

  if (incomingKind !== existing.kind) return false;
  if (incoming.title !== existing.title) return false;
  if ((incoming.notes ?? null) !== (existing.notes ?? null)) return false;
  if ((incoming.source_path ?? null) !== (existing.source_path ?? null)) return false;
  if ('source_path_key' in incoming && (incoming.source_path_key ?? null) !== (existing.source_path_key ?? null)) {
    return false;
  }
  if (resolved.mappedSectionId !== (existing.section_id ?? null)) return false;
  if ((incoming.date ?? null) !== (existing.date ?? null)) return false;
  if ('due_date' in incoming && (incoming.due_date ?? null) !== (existing.due_date ?? null)) return false;
  if ((incoming.start_time ?? null) !== (existing.start_time ?? null)) return false;
  if ((incoming.end_time ?? null) !== (existing.end_time ?? null)) return false;
  if ((incoming.duration_minutes ?? null) !== (existing.duration_minutes ?? null)) return false;
  if (incomingPriority !== existing.priority) return false;
  if (incomingStatus !== existing.status) return false;
  if (incomingType !== existing.type) return false;
  if (incomingAllDay !== (existing.is_all_day ? 1 : 0)) return false;
  if ((incoming.day_period ?? null) !== (existing.day_period ?? null)) return false;
  if ((incoming.recurrence_rule ?? null) !== (existing.recurrence_rule ?? null)) return false;
  if ((incoming.recurrence_type ?? null) !== (existing.recurrence_type ?? null)) return false;
  if ((incoming.recurrence_interval ?? null) !== (existing.recurrence_interval ?? null)) return false;
  if ((incoming.recurrence_days ?? null) !== (existing.recurrence_days ?? null)) return false;
  if ((incoming.recurrence_until ?? null) !== (existing.recurrence_until ?? null)) return false;
  if ((incoming.anchor_day ?? null) !== (existing.anchor_day ?? null)) return false;
  if ((incoming.completed_at ?? null) !== (existing.completed_at ?? null)) return false;
  if (incomingDeleted !== (existing.deleted ? 1 : 0)) return false;
  if ('sort_order' in incoming && incomingSortOrder !== (existing.sort_order ?? 0)) return false;
  if (typeof incoming.created_at === 'string' && incoming.created_at !== existing.created_at) return false;

  // Compare mapped relationships so distinct tasks sharing scalar fields never collapse together.
  if (resolved.parent.known && resolved.parent.targetId !== (existing.parent_task_id ?? null)) return false;
  if (resolved.linkedNote.known && resolved.linkedNote.targetId !== (existing.linked_note_id ?? null)) return false;
  if (resolved.spawnedBy.known && resolved.spawnedBy.targetId !== (existing.spawned_by ?? null)) return false;
  if (!sameNumberArray(resolved.mappedTagIds, existingTagIds)) return false;

  return true;
}

async function readCurrentPreview(db: AppContext['env']['DB']): Promise<PreviewCounts> {
  const [sec, planner, notes, tags, taskTags] = await db.batch<{ count: number }>([
    db.prepare('SELECT COUNT(*) AS count FROM sections'),
    db.prepare("SELECT COUNT(*) AS count FROM tasks WHERE kind != 'note'"),
    db.prepare("SELECT COUNT(*) AS count FROM tasks WHERE kind = 'note'"),
    db.prepare('SELECT COUNT(*) AS count FROM tags'),
    db.prepare('SELECT COUNT(*) AS count FROM task_tags'),
  ]);
  return {
    sections: Number(sec.results[0]?.count ?? 0),
    tasks: Number(planner.results[0]?.count ?? 0),
    notes: Number(notes.results[0]?.count ?? 0),
    tags: Number(tags.results[0]?.count ?? 0),
    task_tags: Number(taskTags.results[0]?.count ?? 0),
  };
}

function buildRowInsert(
  db: AppContext['env']['DB'],
  table: string,
  allowed: readonly string[],
  row: Record<string, unknown>,
  overrides: Record<string, D1Value> = {},
  excludeCols?: Set<string>,
): D1PreparedStatement | null {
  const merged: Record<string, unknown> = { ...row, ...overrides };
  const cols = allowed.filter((col) => {
    if (excludeCols?.has(col)) return false;
    return col in merged && merged[col] !== undefined;
  });
  if (cols.length === 0) return null;
  const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
  return db.prepare(sql).bind(...cols.map((col) => asScalar(merged[col])));
}

export async function onRequestPost(context: AppContext) {
  const body = await readJson<BackupPayload>(context.request);
  if (body.mode !== undefined && body.mode !== 'merge' && body.mode !== 'replace') {
    return error('Invalid import mode. Expected "merge" or "replace".');
  }
  const mode: BackupMode = body.mode === 'replace' ? 'replace' : 'merge';
  const dryRun = body.dryRun === true;

  const validated = validateBackupStructure(body, mode);
  if (!validated.ok) {
    return error(validated.message, validated.status ?? 400);
  }

  const { sections, tasks, tags, task_tags: taskTags, incomingPreview } = validated.data;
  const isEmptyArchive =
    sections.length === 0 && tasks.length === 0 && tags.length === 0 && taskTags.length === 0;

  if (mode === 'replace') {
    const identities = body.tables?.import_identities ?? [];
    if (!isObjectArray(identities) || identities.length > 20000) return error('Invalid import identity list.');
    const seen = new Set<string>();
    for (const mapping of identities) {
      const key = mapping.fingerprint;
      if (mapping.entity_type !== 'task' || typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) ||
          seen.has(key) || !validated.data.taskById.has(asPositiveInt(mapping.target_id) ?? -1) ||
          (mapping.created_at !== undefined && typeof mapping.created_at !== 'string')) {
        return error('Invalid or dangling import identity.');
      }
      seen.add(key);
    }
    const currentPreview = dryRun ? await readCurrentPreview(context.env.DB) : undefined;
    const inserted: TableCounts = {
      sections: sections.length,
      tasks: tasks.length,
      tags: tags.length,
      task_tags: taskTags.length,
    };
    const skipped: TableCounts = { sections: 0, tasks: 0, tags: 0, task_tags: 0 };

    if (dryRun) {
      return json({
        ok: true,
        dryRun: true,
        mode,
        counts: inserted,
        inserted,
        skipped,
        remapped: { sections: {}, tasks: {}, tags: {} },
        conflicts: [] as ImportConflict[],
        incoming: incomingPreview,
        current: currentPreview,
        isEmptyArchive,
      });
    }

    const statements: D1PreparedStatement[] = [
      context.env.DB.prepare('UPDATE tasks SET parent_task_id = NULL, linked_note_id = NULL, spawned_by = NULL'),
      context.env.DB.prepare('DELETE FROM task_tags'),
      context.env.DB.prepare('DELETE FROM task_changes'),
      context.env.DB.prepare('DELETE FROM import_identities'),
      context.env.DB.prepare('DELETE FROM tasks'),
      context.env.DB.prepare('DELETE FROM tags'),
      context.env.DB.prepare('DELETE FROM sections'),
    ];

    for (const row of sections) {
      const stmt = buildRowInsert(context.env.DB, 'sections', sectionColumns, row);
      if (stmt) statements.push(stmt);
    }
    for (const row of tags) {
      const stmt = buildRowInsert(context.env.DB, 'tags', tagColumns, row);
      if (stmt) statements.push(stmt);
    }

    const selfRefCols = new Set(['parent_task_id', 'linked_note_id', 'spawned_by']);
    const orderedTasks = [...tasks].sort((a, b) => Number(a.id) - Number(b.id));
    for (const row of orderedTasks) {
      const stmt = buildRowInsert(context.env.DB, 'tasks', taskColumnsList, row, {}, selfRefCols);
      if (stmt) statements.push(stmt);
    }
    for (const row of orderedTasks) {
      const rowId = row.id as number;
      const refs = (['parent_task_id', 'linked_note_id', 'spawned_by'] as const).filter(
        (col) => row[col] !== undefined && row[col] !== null,
      );
      if (refs.length === 0) continue;
      statements.push(
        context.env.DB
          .prepare(`UPDATE tasks SET ${refs.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
          .bind(...refs.map((c) => asScalar(row[c])), rowId),
      );
    }

    for (const mapping of identities) {
      const stmt = buildRowInsert(context.env.DB, 'import_identities', ['entity_type', 'fingerprint', 'target_id', 'created_at'], mapping);
      if (stmt) statements.push(stmt);
    }
    for (const row of taskTags) {
      const stmt = buildRowInsert(context.env.DB, 'task_tags', taskTagColumns, row);
      if (stmt) statements.push(stmt);
    }

    try {
      await context.env.DB.batch(statements);
    } catch (cause) {
      return error(
        `Could not replace backup data: ${cause instanceof Error ? cause.message : String(cause)}`,
        409,
      );
    }

    return json({
      ok: true,
      dryRun: false,
      mode,
      counts: inserted,
      inserted,
      skipped,
      remapped: { sections: {}, tasks: {}, tags: {} },
      conflicts: [] as ImportConflict[],
    });
  }

  // Merge mode: read current destination state and compute collision-safe identity mapping.
  const [secRes, tagRes, taskRes, taskTagRes, identityRes] = await context.env.DB.batch([
    context.env.DB.prepare('SELECT id, name, slug, create_key FROM sections'),
    context.env.DB.prepare('SELECT id, name, color FROM tags'),
    context.env.DB.prepare(`SELECT ${taskColumnsList.join(', ')} FROM tasks`),
    context.env.DB.prepare('SELECT task_id, tag_id FROM task_tags'),
    context.env.DB.prepare('SELECT entity_type, fingerprint, target_id FROM import_identities'),
  ]);

  const existingSections = secRes.results as ExistingSectionRow[];
  const existingTags = tagRes.results as ExistingTagRow[];
  const existingTasks = taskRes.results as ExistingTaskRow[];
  const existingTaskTags = taskTagRes.results as ExistingTaskTagRow[];
  const existingIdentityRows = identityRes.results as ExistingImportIdentityRow[];
  const existingIdentities = new Map<string, number>();
  for (const row of existingIdentityRows) {
    existingIdentities.set(`${row.entity_type}:${row.fingerprint}`, row.target_id);
  }

  const inserted: TableCounts = { sections: 0, tasks: 0, tags: 0, task_tags: 0 };
  const skipped: TableCounts = { sections: 0, tasks: 0, tags: 0, task_tags: 0 };
  const conflicts: ImportConflict[] = [];
  const blockingConflicts: ImportConflict[] = [];
  const remapped = {
    sections: {} as Record<number, number>,
    tasks: {} as Record<number, number>,
    tags: {} as Record<number, number>,
  };

  const statements: D1PreparedStatement[] = [];

  // 1. Sections identity mapping
  const existingSectionsById = new Map<number, ExistingSectionRow>();
  const existingSectionsBySlug = new Map<string, ExistingSectionRow>();
  const existingSectionsByCreateKey = new Map<string, ExistingSectionRow>();
  const usedSectionIds = new Set<number>();
  let maxSectionId = 0;

  for (const row of existingSections) {
    existingSectionsById.set(row.id, row);
    existingSectionsBySlug.set(row.slug, row);
    if (row.create_key) existingSectionsByCreateKey.set(row.create_key, row);
    usedSectionIds.add(row.id);
    if (row.id > maxSectionId) maxSectionId = row.id;
  }
  for (const row of sections) {
    const id = row.id as number;
    if (id > maxSectionId) maxSectionId = id;
  }
  let nextSectionId = maxSectionId + 1;

  const sectionIdMap = new Map<number, number>();
  for (const row of sections) {
    const sourceId = row.id as number;
    const slug = row.slug as string;
    const createKey = typeof row.create_key === 'string' ? row.create_key : null;

    const bySlug = existingSectionsBySlug.get(slug);
    const byKey = createKey ? existingSectionsByCreateKey.get(createKey) : undefined;
    if (bySlug && byKey && bySlug.id !== byKey.id) {
      blockingConflicts.push({
        table: 'sections',
        sourceId,
        reason: `Section slug "${slug}" and create_key "${createKey}" match different existing sections.`,
        resolution: 'rejected',
      });
      continue;
    }
    if (bySlug && createKey !== null && bySlug.create_key !== null && bySlug.create_key !== createKey) {
      blockingConflicts.push({
        table: 'sections',
        sourceId,
        targetId: bySlug.id,
        reason: `Section slug "${slug}" conflicts with existing section #${bySlug.id} having a different create_key.`,
        resolution: 'rejected',
      });
      continue;
    }

    const match = byKey ?? bySlug;
    if (match) {
      sectionIdMap.set(sourceId, match.id);
      skipped.sections += 1;
      continue;
    }

    let targetId = sourceId;
    if (usedSectionIds.has(targetId)) {
      targetId = nextSectionId;
      nextSectionId += 1;
      remapped.sections[sourceId] = targetId;
    }
    usedSectionIds.add(targetId);
    sectionIdMap.set(sourceId, targetId);
    const stmt = buildRowInsert(context.env.DB, 'sections', sectionColumns, row, { id: targetId });
    if (stmt) statements.push(stmt);
    inserted.sections += 1;
  }

  // 2. Tags identity mapping
  const existingTagsById = new Map<number, ExistingTagRow>();
  const existingTagsByName = new Map<string, ExistingTagRow>();
  const usedTagIds = new Set<number>();
  let maxTagId = 0;

  for (const row of existingTags) {
    existingTagsById.set(row.id, row);
    existingTagsByName.set(row.name, row);
    usedTagIds.add(row.id);
    if (row.id > maxTagId) maxTagId = row.id;
  }
  for (const row of tags) {
    const id = row.id as number;
    if (id > maxTagId) maxTagId = id;
  }
  let nextTagId = maxTagId + 1;

  const tagIdMap = new Map<number, number>();
  for (const row of tags) {
    const sourceId = row.id as number;
    const name = row.name as string;
    const match = existingTagsByName.get(name);
    if (match) {
      tagIdMap.set(sourceId, match.id);
      skipped.tags += 1;
      continue;
    }

    let targetId = sourceId;
    if (usedTagIds.has(targetId)) {
      targetId = nextTagId;
      nextTagId += 1;
      remapped.tags[sourceId] = targetId;
    }
    usedTagIds.add(targetId);
    tagIdMap.set(sourceId, targetId);
    const stmt = buildRowInsert(context.env.DB, 'tags', tagColumns, row, { id: targetId });
    if (stmt) statements.push(stmt);
    inserted.tags += 1;
  }

  // Pre-index existing and incoming task->tag associations now that tagIdMap is complete.
  const existingTagIdsByTaskId = new Map<number, number[]>();
  for (const row of existingTaskTags) {
    const list = existingTagIdsByTaskId.get(row.task_id) ?? [];
    list.push(row.tag_id);
    existingTagIdsByTaskId.set(row.task_id, list);
  }
  for (const list of existingTagIdsByTaskId.values()) list.sort((a, b) => a - b);

  const incomingMappedTagIdsBySourceTaskId = new Map<number, number[]>();
  for (const row of taskTags) {
    const rawTaskId = row.task_id as number;
    const rawTagId = row.tag_id as number;
    const mappedTagId = tagIdMap.get(rawTagId) ?? (existingTagsById.has(rawTagId) ? rawTagId : null);
    if (mappedTagId !== null) {
      const list = incomingMappedTagIdsBySourceTaskId.get(rawTaskId) ?? [];
      list.push(mappedTagId);
      incomingMappedTagIdsBySourceTaskId.set(rawTaskId, list);
    }
  }
  for (const list of incomingMappedTagIdsBySourceTaskId.values()) list.sort((a, b) => a - b);

  // 3. Tasks & notes identity mapping (ordered topologically so notes & parent records resolve first)
  const existingTasksById = new Map<number, ExistingTaskRow>();
  const existingTasksByCreateKey = new Map<string, ExistingTaskRow>();
  const existingNotesByPath = new Map<string, ExistingTaskRow>();
  const activeSpawnedByOwners = new Map<number, number>();
  const usedTaskIds = new Set<number>();
  let maxTaskId = 0;

  for (const row of existingTasks) {
    existingTasksById.set(row.id, row);
    if (row.create_key) existingTasksByCreateKey.set(row.create_key, row);
    if (row.section_id !== null && row.source_path_key !== null) {
      existingNotesByPath.set(`${row.section_id}:${row.source_path_key}`, row);
    }
    if (row.deleted === 0 && row.spawned_by !== null) {
      activeSpawnedByOwners.set(row.spawned_by, row.id);
    }
    usedTaskIds.add(row.id);
    if (row.id > maxTaskId) maxTaskId = row.id;
  }
  for (const row of tasks) {
    const id = row.id as number;
    if (id > maxTaskId) maxTaskId = id;
  }
  let nextTaskId = maxTaskId + 1;

  const taskIdMap = new Map<number, number>();
  const targetKindById = new Map<number, string>();
  for (const row of existingTasks) {
    targetKindById.set(row.id, row.kind);
  }

  type PlannedTaskInsert = {
    sourceId: number;
    targetId: number;
    row: Record<string, unknown>;
    mappedSectionId: number | null;
    deleted: number;
    fingerprint: string;
  };
  const plannedTaskInserts: PlannedTaskInsert[] = [];
  const orderedTasks = orderTasksByDependencies(tasks, validated.data.taskById);

  const resolvePlannedRef = (rawRef: number | null): ResolvedTaskRef => {
    if (rawRef === null) return { known: true, targetId: null, token: null };
    if (taskIdMap.has(rawRef)) {
      const targetId = taskIdMap.get(rawRef)!;
      return { known: true, targetId, token: `target:${targetId}` };
    }
    if (validated.data.taskById.has(rawRef)) {
      // Only reached when incoming tasks form a reference cycle.
      return { known: false, targetId: null, token: `raw:${rawRef}` };
    }
    if (existingTasksById.has(rawRef)) {
      return { known: true, targetId: rawRef, token: `target:${rawRef}` };
    }
    return { known: true, targetId: null, token: `missing:${rawRef}` };
  };

  for (const row of orderedTasks) {
    const sourceId = row.id as number;
    const rawSectionId = asOptionalPositiveInt(row.section_id) ?? null;
    let mappedSectionId: number | null = null;
    if (rawSectionId !== null) {
      if (sectionIdMap.has(rawSectionId)) {
        mappedSectionId = sectionIdMap.get(rawSectionId)!;
      } else if (existingSectionsById.has(rawSectionId)) {
        mappedSectionId = rawSectionId;
      } else {
        blockingConflicts.push({
          table: 'tasks',
          sourceId,
          reason: `Task ${sourceId} references unknown section_id ${rawSectionId}.`,
          resolution: 'rejected',
        });
        continue;
      }
    }

    const incomingKind = (row.kind as string | undefined) ?? 'task';
    const incomingDeleted = asOptionalFlag(row.deleted, 0) ?? 0;
    const createKey = typeof row.create_key === 'string' ? row.create_key : null;
    const rawPathKey =
      typeof row.source_path_key === 'string'
        ? row.source_path_key
        : typeof row.source_path === 'string' && incomingKind !== 'task' && row.source_path_key !== null
          ? notePathKey(row.source_path)
          : null;

    const rawParent = asOptionalPositiveInt(row.parent_task_id) ?? null;
    const rawLinked = asOptionalPositiveInt(row.linked_note_id) ?? null;
    const rawSpawned = asOptionalPositiveInt(row.spawned_by) ?? null;
    const resolvedRelations: ResolvedTaskRelations = {
      mappedSectionId,
      parent: resolvePlannedRef(rawParent),
      linkedNote: resolvePlannedRef(rawLinked),
      spawnedBy: resolvePlannedRef(rawSpawned),
      mappedTagIds: incomingMappedTagIdsBySourceTaskId.get(sourceId) ?? [],
    };

    // 3a. Check idempotency key and normalized vault note path collisions
    const byKey = createKey ? existingTasksByCreateKey.get(createKey) : undefined;
    const pathKeyComposite =
      mappedSectionId !== null && rawPathKey !== null ? `${mappedSectionId}:${rawPathKey}` : null;
    const byPath = pathKeyComposite ? existingNotesByPath.get(pathKeyComposite) : undefined;

    if (byKey && byPath && byKey.id !== byPath.id) {
      blockingConflicts.push({
        table: 'tasks',
        sourceId,
        targetId: byKey.id,
        reason: `Ambiguous identity: create_key "${createKey}" matches record #${byKey.id}, while path "${String(row.source_path ?? rawPathKey)}" matches record #${byPath.id}.`,
        resolution: 'rejected',
      });
      continue;
    }

    if (byKey) {
      if (byKey.kind !== incomingKind) {
        blockingConflicts.push({
          table: 'tasks',
          sourceId,
          targetId: byKey.id,
          reason: `Task ${sourceId} create_key "${createKey}" conflicts with existing ${byKey.kind} #${byKey.id}.`,
          resolution: 'rejected',
        });
        continue;
      }
      taskIdMap.set(sourceId, byKey.id);
      skipped.tasks += 1;
      continue;
    }

    if (byPath) {
      if (createKey !== null && byPath.create_key !== null && createKey !== byPath.create_key) {
        blockingConflicts.push({
          table: 'tasks',
          sourceId,
          targetId: byPath.id,
          reason: `Note "${String(row.source_path ?? row.title)}" collides with existing note #${byPath.id} having a different create_key.`,
          resolution: 'rejected',
        });
        continue;
      }
      if (
        byPath.kind === incomingKind &&
        byPath.title === row.title &&
        (byPath.notes ?? null) === (row.notes ?? null) &&
        (byPath.deleted ? 1 : 0) === incomingDeleted
      ) {
        taskIdMap.set(sourceId, byPath.id);
        skipped.tasks += 1;
        continue;
      }
      blockingConflicts.push({
        table: 'tasks',
        sourceId,
        targetId: byPath.id,
        reason: `Note "${String(row.source_path ?? row.title)}" collides with existing note #${byPath.id} at the same path with different content.`,
        resolution: 'rejected',
      });
      continue;
    }

    // 3b. Compute deterministic provenance fingerprint (includes source_id, scalar fields, and mapped relationships)
    const fingerprint = await computeFingerprint({
      v: 1,
      source_id: sourceId,
      kind: incomingKind,
      title: row.title,
      notes: row.notes ?? null,
      source_path: row.source_path ?? null,
      source_path_key: rawPathKey,
      section_id: mappedSectionId,
      date: row.date ?? null,
      due_date: row.due_date ?? null,
      start_time: row.start_time ?? null,
      end_time: row.end_time ?? null,
      duration_minutes: row.duration_minutes ?? null,
      priority: (row.priority as string | undefined) ?? 'normal',
      status: (row.status as string | undefined) ?? 'pending',
      type: (row.type as string | undefined) ?? 'task',
      is_all_day: asOptionalFlag(row.is_all_day, 0) ?? 0,
      day_period: row.day_period ?? null,
      recurrence_rule: row.recurrence_rule ?? null,
      recurrence_type: row.recurrence_type ?? null,
      recurrence_interval: row.recurrence_interval ?? null,
      recurrence_days: row.recurrence_days ?? null,
      recurrence_until: row.recurrence_until ?? null,
      created_at: row.created_at ?? null,
      completed_at: row.completed_at ?? null,
      anchor_day: row.anchor_day ?? null,
      create_key: createKey,
      deleted: incomingDeleted,
      sort_order: asOptionalInt(row.sort_order) ?? 0,
      parent: resolvedRelations.parent.token,
      linked_note: resolvedRelations.linkedNote.token,
      spawned_by: resolvedRelations.spawnedBy.token,
      tags: resolvedRelations.mappedTagIds,
    });

    // Check stable provenance mapping from earlier imports (prevents duplicating remapped keyless tasks).
    const priorTargetId = existingIdentities.get(`task:${fingerprint}`);
    if (priorTargetId !== undefined) {
      const priorRecord = existingTasksById.get(priorTargetId);
      if (priorRecord) {
        if (priorRecord.kind !== incomingKind) {
          blockingConflicts.push({
            table: 'tasks',
            sourceId,
            targetId: priorRecord.id,
            reason: `Previously imported record #${priorRecord.id} changed kind from "${incomingKind}" to "${priorRecord.kind}".`,
            resolution: 'rejected',
          });
          continue;
        }
        taskIdMap.set(sourceId, priorRecord.id);
        skipped.tasks += 1;
        continue;
      }
    }

    // 3c. Check exact existing record match at the same numeric ID (fields, create_key, and mapped relationships)
    const byId = existingTasksById.get(sourceId);
    if (
      byId &&
      isSameTaskRecord(row, byId, resolvedRelations, existingTagIdsByTaskId.get(byId.id) ?? [])
    ) {
      taskIdMap.set(sourceId, byId.id);
      skipped.tasks += 1;
      continue;
    }

    // 3d. Otherwise insert as a new record; remap ID if numeric ID collides with an unrelated local row.
    let targetId = sourceId;
    if (usedTaskIds.has(targetId)) {
      targetId = nextTaskId;
      nextTaskId += 1;
      remapped.tasks[sourceId] = targetId;
      conflicts.push({
        table: 'tasks',
        sourceId,
        targetId,
        reason: `Incoming ${incomingKind} #${sourceId} ("${String(row.title)}") shared numeric ID with existing ${byId?.kind ?? 'record'} #${sourceId} ("${byId?.title ?? ''}"); remapped to #${targetId}.`,
        resolution: 'remapped',
      });
    }
    usedTaskIds.add(targetId);
    taskIdMap.set(sourceId, targetId);
    targetKindById.set(targetId, incomingKind);
    existingIdentities.set(`task:${fingerprint}`, targetId);

    const syntheticRow: ExistingTaskRow = {
      id: targetId,
      title: String(row.title),
      notes: (row.notes as string | null) ?? null,
      source_path: (row.source_path as string | null) ?? null,
      source_path_key: rawPathKey,
      section_id: mappedSectionId,
      date: (row.date as string | null) ?? null,
      due_date: (row.due_date as string | null) ?? null,
      start_time: (row.start_time as string | null) ?? null,
      end_time: (row.end_time as string | null) ?? null,
      duration_minutes: asOptionalInt(row.duration_minutes) ?? null,
      priority: (row.priority as string | undefined) ?? 'normal',
      status: (row.status as string | undefined) ?? 'pending',
      type: (row.type as string | undefined) ?? 'task',
      is_all_day: asOptionalFlag(row.is_all_day, 0) ?? 0,
      day_period: (row.day_period as string | null) ?? null,
      recurrence_rule: (row.recurrence_rule as string | null) ?? null,
      recurrence_type: (row.recurrence_type as string | null) ?? null,
      recurrence_interval: asOptionalPositiveInt(row.recurrence_interval) ?? null,
      recurrence_days: (row.recurrence_days as string | null) ?? null,
      recurrence_until: (row.recurrence_until as string | null) ?? null,
      parent_task_id: resolvedRelations.parent.targetId,
      created_at: String(row.created_at ?? ''),
      updated_at: String(row.updated_at ?? ''),
      completed_at: (row.completed_at as string | null) ?? null,
      kind: incomingKind,
      linked_note_id: resolvedRelations.linkedNote.targetId,
      spawned_by: resolvedRelations.spawnedBy.targetId,
      anchor_day: asOptionalInt(row.anchor_day) ?? null,
      revision: asOptionalInt(row.revision) ?? 0,
      change_token: (row.change_token as string | null) ?? null,
      create_key: createKey,
      deleted: incomingDeleted,
      sort_order: asOptionalInt(row.sort_order) ?? 0,
    };
    if (createKey) existingTasksByCreateKey.set(createKey, syntheticRow);
    if (pathKeyComposite) existingNotesByPath.set(pathKeyComposite, syntheticRow);

    plannedTaskInserts.push({
      sourceId,
      targetId,
      row,
      mappedSectionId,
      deleted: incomingDeleted,
      fingerprint,
    });
    inserted.tasks += 1;
  }

  // Pass 1 task inserts (without self-reference columns) + provenance recording
  const selfRefCols = new Set(['parent_task_id', 'linked_note_id', 'spawned_by']);
  for (const item of plannedTaskInserts) {
    const stmt = buildRowInsert(
      context.env.DB,
      'tasks',
      taskColumnsList,
      item.row,
      { id: item.targetId, section_id: item.mappedSectionId },
      selfRefCols,
    );
    if (stmt) statements.push(stmt);
    statements.push(
      context.env.DB
        .prepare(
          `INSERT OR REPLACE INTO import_identities (entity_type, fingerprint, target_id) VALUES ('task', ?, ?)`,
        )
        .bind(item.fingerprint, item.targetId),
    );
  }

  // Pass 2 resolve and validate all self-references safely through taskIdMap
  const resolveTaskRef = (refId: number): { targetId: number; kind: string } | null => {
    if (taskIdMap.has(refId)) {
      const targetId = taskIdMap.get(refId)!;
      const kind = targetKindById.get(targetId);
      return kind ? { targetId, kind } : null;
    }
    if (validated.data.taskById.has(refId)) {
      // Referenced task was part of this backup but failed identity resolution; never attach to unrelated local row.
      return null;
    }
    const existing = existingTasksById.get(refId);
    if (existing) return { targetId: existing.id, kind: existing.kind };
    return null;
  };

  for (const item of plannedTaskInserts) {
    const assignments: string[] = [];
    const bindings: D1Value[] = [];

    const rawParent = asOptionalPositiveInt(item.row.parent_task_id) ?? null;
    if (rawParent !== null) {
      const resolved = resolveTaskRef(rawParent);
      if (!resolved) {
        blockingConflicts.push({
          table: 'tasks',
          sourceId: item.sourceId,
          targetId: item.targetId,
          reason: `Task #${item.sourceId} references missing parent_task_id #${rawParent}.`,
          resolution: 'rejected',
        });
      } else if (resolved.targetId === item.targetId) {
        blockingConflicts.push({
          table: 'tasks',
          sourceId: item.sourceId,
          targetId: item.targetId,
          reason: `Task #${item.sourceId} parent_task_id resolves to itself.`,
          resolution: 'rejected',
        });
      } else {
        assignments.push('parent_task_id = ?');
        bindings.push(resolved.targetId);
      }
    }

    const rawLinked = asOptionalPositiveInt(item.row.linked_note_id) ?? null;
    if (rawLinked !== null) {
      const resolved = resolveTaskRef(rawLinked);
      if (!resolved) {
        blockingConflicts.push({
          table: 'tasks',
          sourceId: item.sourceId,
          targetId: item.targetId,
          reason: `Task #${item.sourceId} references missing linked_note_id #${rawLinked}.`,
          resolution: 'rejected',
        });
      } else if (resolved.kind !== 'note') {
        blockingConflicts.push({
          table: 'tasks',
          sourceId: item.sourceId,
          targetId: item.targetId,
          reason: `Task #${item.sourceId} linked_note_id #${rawLinked} resolved to non-note record #${resolved.targetId} (kind="${resolved.kind}").`,
          resolution: 'rejected',
        });
      } else {
        assignments.push('linked_note_id = ?');
        bindings.push(resolved.targetId);
      }
    }

    const rawSpawned = asOptionalPositiveInt(item.row.spawned_by) ?? null;
    if (rawSpawned !== null) {
      const resolved = resolveTaskRef(rawSpawned);
      if (!resolved) {
        blockingConflicts.push({
          table: 'tasks',
          sourceId: item.sourceId,
          targetId: item.targetId,
          reason: `Task #${item.sourceId} references missing spawned_by #${rawSpawned}.`,
          resolution: 'rejected',
        });
      } else if (item.deleted === 0 && activeSpawnedByOwners.has(resolved.targetId)) {
        conflicts.push({
          table: 'tasks',
          sourceId: item.sourceId,
          targetId: item.targetId,
          reason: `Cleared spawned_by=#${resolved.targetId} on task #${item.targetId} because active successor #${activeSpawnedByOwners.get(resolved.targetId)} already exists.`,
          resolution: 'cleared_relation',
        });
      } else {
        if (item.deleted === 0) activeSpawnedByOwners.set(resolved.targetId, item.targetId);
        assignments.push('spawned_by = ?');
        bindings.push(resolved.targetId);
      }
    }

    if (assignments.length > 0) {
      bindings.push(item.targetId);
      statements.push(
        context.env.DB.prepare(`UPDATE tasks SET ${assignments.join(', ')} WHERE id = ?`).bind(...bindings),
      );
    }
  }

  // 4. task_tags mapping
  const existingTaskTagSet = new Set(existingTaskTags.map((row) => `${row.task_id}:${row.tag_id}`));
  for (const row of taskTags) {
    const rawTaskId = row.task_id as number;
    const rawTagId = row.tag_id as number;
    const mappedTaskId = taskIdMap.has(rawTaskId)
      ? taskIdMap.get(rawTaskId)!
      : validated.data.taskById.has(rawTaskId)
        ? null
        : existingTasksById.has(rawTaskId)
          ? rawTaskId
          : null;
    const mappedTagId = tagIdMap.has(rawTagId)
      ? tagIdMap.get(rawTagId)!
      : validated.data.tagIds.has(rawTagId)
        ? null
        : existingTagsById.has(rawTagId)
          ? rawTagId
          : null;

    if (!mappedTaskId || !mappedTagId) {
      blockingConflicts.push({
        table: 'task_tags',
        sourceId: `${rawTaskId}:${rawTagId}`,
        reason: `task_tags (${rawTaskId}, ${rawTagId}) references a missing task or tag.`,
        resolution: 'rejected',
      });
      continue;
    }

    const pairKey = `${mappedTaskId}:${mappedTagId}`;
    if (existingTaskTagSet.has(pairKey)) {
      skipped.task_tags += 1;
      continue;
    }
    existingTaskTagSet.add(pairKey);
    statements.push(
      context.env.DB.prepare('INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?)').bind(mappedTaskId, mappedTagId),
    );
    inserted.task_tags += 1;
  }

  if (blockingConflicts.length > 0) {
    return conflictResponse(
      `Merge rejected with ${blockingConflicts.length} conflict(s): ${blockingConflicts[0].reason}`,
      [...blockingConflicts, ...conflicts],
      409,
    );
  }

  const currentPreview = dryRun ? await readCurrentPreview(context.env.DB) : undefined;
  if (dryRun) {
    return json({
      ok: true,
      dryRun: true,
      mode,
      counts: inserted,
      inserted,
      skipped,
      remapped,
      conflicts,
      incoming: incomingPreview,
      current: currentPreview,
      isEmptyArchive,
    });
  }

  if (statements.length > 0) {
    try {
      await context.env.DB.batch(statements);
    } catch (cause) {
      return error(
        `Could not merge backup data: ${cause instanceof Error ? cause.message : String(cause)}`,
        409,
      );
    }
  }

  return json({
    ok: true,
    dryRun: false,
    mode,
    counts: inserted,
    inserted,
    skipped,
    remapped,
    conflicts,
  });
}
