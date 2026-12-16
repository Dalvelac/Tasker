export type TaskStatus = 'pending' | 'in_progress' | 'done' | 'cancelled' | 'postponed'
export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent'
export type TaskType = 'task' | 'event' | 'time_block'
export type DayPeriod = 'morning' | 'afternoon' | 'night'
export type RecurrenceType = 'daily' | 'weekly' | 'monthly'

export type RecordKind = 'task' | 'note' | 'review'
export type Task = {
  kind: RecordKind
  revision: number
  truncated?: number
  tags?: string
  linked_note_id: number | null
  id: number
  title: string
  notes: string | null
  source_path: string | null
  section_id: number | null
  date: string | null
  due_date: string | null
  start_time: string | null
  end_time: string | null
  duration_minutes: number | null
  priority: TaskPriority
  status: TaskStatus
  type: TaskType
  is_all_day: number
  day_period: DayPeriod | null
  recurrence_rule: string | null
  recurrence_type: RecurrenceType | null
  recurrence_interval: number | null
  recurrence_days: string | null
  recurrence_until: string | null
  parent_task_id: number | null
  completed_at: string | null
  created_at: string
  updated_at: string
  sort_order?: number
  section_name: string | null
  section_slug: string | null
  section_color: string | null
  section_icon: string | null
}

export type TaskInput = {
  kind?: RecordKind
  linked_note_id?: number | null
  create_only?: boolean
  preserveDeadline?: boolean
  requireAvailable?: boolean
  expectedRevision?: number
  requestKey?: string
  title?: string
  notes?: string | null
  source_path?: string | null
  section_id?: number | null
  date?: string | null
  start_time?: string | null
  end_time?: string | null
  duration_minutes?: number | null
  priority?: TaskPriority
  status?: TaskStatus
  type?: TaskType
  is_all_day?: boolean | number
  day_period?: DayPeriod | null
  recurrence_type?: RecurrenceType | null
  recurrence_interval?: number | null
  recurrence_days?: string | null
  recurrence_until?: string | null
  sort_order?: number
}

export type TaskFilters = {
  kind?: 'planner' | 'vault'
  summary?: boolean
  q?: string
  sectionId?: number | null
  status?: TaskStatus
  priority?: TaskPriority
  date?: string
  from?: string
  to?: string
  includeSpillover?: boolean
  inbox?: boolean
  unscheduled?: boolean
  includeDone?: boolean
  includePostponed?: boolean
  completedSince?: string
  completedLimit?: number
  limit?: number
  beforeAt?: string
  beforeId?: number
  offset?: number
  ids?: string
}
