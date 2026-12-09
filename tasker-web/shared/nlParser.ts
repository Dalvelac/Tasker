export type ParsedPriority = 'low' | 'normal' | 'high' | 'urgent'
export type ParsedRecurrence = 'daily' | 'weekly' | 'monthly'

export type SectionRef = {
  id: number
  name: string
  slug: string
}

export type ParsedToken = {
  kind: 'date' | 'time' | 'duration' | 'priority' | 'section' | 'recurrence'
  raw: string
  label: string
}

export type ParsedTaskInput = {
  title: string
  date: string | null
  start_time: string | null
  end_time: string | null
  duration_minutes: number | null
  priority: ParsedPriority | null
  section_id: number | null
  section_name: string | null
  recurrence_type: ParsedRecurrence | null
  recurrence_interval: number | null
  recurrence_days: string | null
  tokens: ParsedToken[]
}

const WEEKDAYS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + days))
  return date.toISOString().slice(0, 10)
}

function weekdayOfIso(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

function validDateIso(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return date.toISOString().slice(0, 10)
}

function nextWeekdayIso(todayIso: string, targetDay: number, forceNextWeek = false): string {
  const current = weekdayOfIso(todayIso)
  let diff = (targetDay - current + 7) % 7
  if (diff === 0) diff = 7
  if (forceNextWeek && diff < 7) diff += 7
  return addDaysIso(todayIso, diff)
}

function formatClock(hour: number, minute: number): string | null {
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function parseSingleClock(raw: string): string | null {
  const match = raw.match(/^(\d{1,2})(?::(\d{2}))?(am|pm)?$/i)
  if (!match) return null
  let hour = Number(match[1])
  const minute = match[2] ? Number(match[2]) : 0
  const meridiem = match[3]?.toLowerCase()
  if (!match[2] && !meridiem) return null // Do not treat bare numbers as times
  if (meridiem) {
    if (hour < 1 || hour > 12) return null
    if (meridiem === 'pm' && hour < 12) hour += 12
    if (meridiem === 'am' && hour === 12) hour = 0
  }
  return formatClock(hour, minute)
}

function clockMinutes(clock: string): number {
  const [h, m] = clock.split(':').map(Number)
  return h * 60 + m
}

function normalizeSectionKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function matchSection(query: string, sections: SectionRef[]): SectionRef | null {
  const normalized = normalizeSectionKey(query)
  if (!normalized) return null
  return (
    sections.find((s) => s.slug.toLowerCase() === normalized || normalizeSectionKey(s.name) === normalized) ??
    sections.find((s) => s.slug.toLowerCase().startsWith(normalized) || normalizeSectionKey(s.name).startsWith(normalized)) ??
    null
  )
}

/**
 * Deterministic, offline natural-language task parser.
 * Example: "Study networking tomorrow 14:00 45m #university !high every week"
 */
export function parseNaturalTaskInput(
  raw: string,
  sections: SectionRef[],
  todayIso: string,
): ParsedTaskInput {
  let working = raw.trim()
  const tokens: ParsedToken[] = []
  let date: string | null = null
  let start_time: string | null = null
  let end_time: string | null = null
  let duration_minutes: number | null = null
  let priority: ParsedPriority | null = null
  let section_id: number | null = null
  let section_name: string | null = null
  let recurrence_type: ParsedRecurrence | null = null
  let recurrence_interval: number | null = null
  let recurrence_days: string | null = null

  // Temporarily shield backslash-escaped tokens like \tomorrow or \#tag
  const escaped: string[] = []
  working = working.replace(/\\(\S+)/g, (_, literal: string) => {
    const idx = escaped.length
    escaped.push(literal)
    return `__TASKER_ESC_${idx}__`
  })

  const consume = (
    regex: RegExp,
    handler: (match: RegExpMatchArray) => boolean,
  ) => {
    const matches = [...working.matchAll(regex)]
    // Right-most match wins (users append metadata at the end)
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i]
      if (m.index === undefined) continue
      if (handler(m)) {
        working = working.slice(0, m.index) + ' ' + working.slice(m.index + m[0].length)
        break
      }
    }
  }

  // 1. Section reference: #"quoted name" or #slug
  consume(/(?:^|\s)#(?:"([^"]+)"|([A-Za-z0-9À-ÿ_-]+))(?=\s|$)/g, (m) => {
    const query = (m[1] ?? m[2] ?? '').trim()
    const matched = matchSection(query, sections)
    if (!matched) return false
    section_id = matched.id
    section_name = matched.name
    tokens.push({ kind: 'section', raw: m[0].trim(), label: `#${matched.name}` })
    return true
  })

  // 2. Priority markers: !urgent, !high, !normal, !low, p1-p4
  consume(/(?:^|\s)(!(urgent|high|normal|medium|low)|p([1-4]))(?=\s|$)/gi, (m) => {
    const bang = m[2]?.toLowerCase()
    const pNum = m[3]
    let resolved: ParsedPriority | null = null
    if (bang === 'urgent' || pNum === '1') resolved = 'urgent'
    else if (bang === 'high' || pNum === '2') resolved = 'high'
    else if (bang === 'normal' || bang === 'medium' || pNum === '3') resolved = 'normal'
    else if (bang === 'low' || pNum === '4') resolved = 'low'
    if (!resolved) return false
    priority = resolved
    tokens.push({ kind: 'priority', raw: m[0].trim(), label: `!${resolved}` })
    return true
  })

  // 3. Recurrence expressions
  consume(
    /(?:^|\s)(?:every\s+(\d+)\s+(days?|weeks?|months?)|every\s+(day|weekday|week|month)|every\s+((?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:\s*,\s*(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun))*)|(daily|weekly|monthly))(?=\s|$)/gi,
    (m) => {
      if (m[1] && m[2]) {
        const interval = Number(m[1])
        if (!Number.isInteger(interval) || interval < 1) return false
        const unit = m[2].toLowerCase()
        recurrence_type = unit.startsWith('day') ? 'daily' : unit.startsWith('week') ? 'weekly' : 'monthly'
        recurrence_interval = interval
      } else if (m[3]) {
        const unit = m[3].toLowerCase()
        if (unit === 'weekday') {
          recurrence_type = 'weekly'
          recurrence_interval = 1
          recurrence_days = '1,2,3,4,5'
        } else {
          recurrence_type = unit === 'day' ? 'daily' : unit === 'week' ? 'weekly' : 'monthly'
          recurrence_interval = 1
        }
      } else if (m[4]) {
        const days = m[4]
          .toLowerCase()
          .split(',')
          .map((d) => WEEKDAYS[d.trim()])
          .filter((d) => d !== undefined)
        if (days.length === 0) return false
        const ordered = [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d))
        recurrence_type = 'weekly'
        recurrence_interval = 1
        recurrence_days = ordered.join(',')
      } else if (m[5]) {
        recurrence_type = m[5].toLowerCase() as ParsedRecurrence
        recurrence_interval = 1
      }
      if (!recurrence_type) return false
      tokens.push({ kind: 'recurrence', raw: m[0].trim(), label: m[0].trim() })
      return true
    },
  )

  // 4. Time range: 14:00-15:30 or 2pm-3:30pm
  consume(
    /(?:^|\s)(?:at\s+)?(\d{1,2}(?::\d{2})?(?:am|pm)?)\s*-\s*(\d{1,2}(?::\d{2})?(?:am|pm)?)(?=\s|$)/gi,
    (m) => {
      const endClock = parseSingleClock(m[2])
      if (!endClock) return false
      let startRaw = m[1]
      // Handle "2-3pm" inheriting meridiem from end time
      if (/^\d{1,2}$/.test(startRaw) && /(am|pm)$/i.test(m[2])) {
        startRaw += m[2].slice(-2)
      }
      const startClock = parseSingleClock(startRaw)
      if (!startClock) return false
      const span = clockMinutes(endClock) - clockMinutes(startClock)
      if (span <= 0) return false
      start_time = startClock
      end_time = endClock
      duration_minutes = span
      tokens.push({ kind: 'time', raw: m[0].trim(), label: `${startClock}–${endClock}` })
      return true
    },
  )

  // 5. Single time: at 14:00, 14:00, 9:30am, 3pm
  if (!start_time) {
    consume(/(?:^|\s)(?:at\s+)?(\d{1,2}:\d{2}(?:am|pm)?|\d{1,2}(?:am|pm))(?=\s|$)/gi, (m) => {
      const clock = parseSingleClock(m[1])
      if (!clock) return false
      start_time = clock
      tokens.push({ kind: 'time', raw: m[0].trim(), label: clock })
      return true
    })
  }

  // 6. Duration: for 45m, ~30m, 1h30m, 90min, 2h
  if (!duration_minutes) {
    consume(
      /(?:^|\s)(?:for\s+|~)?(?:(\d+)h(?:\s*(\d+)m(?:in)?)?|(\d+)(?:m|min|mins|minutes))(?=\s|$)/gi,
      (m) => {
        let mins = 0
        if (m[1]) {
          mins = Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0)
        } else if (m[3]) {
          mins = Number(m[3])
        }
        if (!Number.isFinite(mins) || mins <= 0 || mins > 720) return false
        duration_minutes = mins
        const label = mins >= 60 ? `${Math.floor(mins / 60)}h${mins % 60 ? `${mins % 60}m` : ''}` : `${mins}m`
        tokens.push({ kind: 'duration', raw: m[0].trim(), label })
        return true
      },
    )
  }

  // 7. Dates: ISO, relative keywords, +Nd / in Nd, month+day, weekdays
  consume(/(?:^|\s)(\d{4}-\d{2}-\d{2})(?=\s|$)/g, (m) => {
    const [y, mo, d] = m[1].split('-').map(Number)
    const iso = validDateIso(y, mo, d)
    if (!iso) return false
    date = iso
    tokens.push({ kind: 'date', raw: m[1], label: iso })
    return true
  })

  if (!date) {
    consume(/(?:^|\s)(today|tod|tomorrow|tom|yesterday|next\s+week)(?=\s|$)/gi, (m) => {
      const word = m[1].toLowerCase().replace(/\s+/g, ' ')
      if (word === 'today' || word === 'tod') date = todayIso
      else if (word === 'tomorrow' || word === 'tom') date = addDaysIso(todayIso, 1)
      else if (word === 'yesterday') date = addDaysIso(todayIso, -1)
      else if (word === 'next week') date = addDaysIso(todayIso, 7)
      if (!date) return false
      tokens.push({ kind: 'date', raw: m[0].trim(), label: date })
      return true
    })
  }

  if (!date) {
    consume(/(?:^|\s)(?:in\s+(\d+)\s*(d|day|days|w|wk|week|weeks)|\+(\d+)(d|w))(?=\s|$)/gi, (m) => {
      const amount = Number(m[1] ?? m[3])
      const unit = (m[2] ?? m[4]).toLowerCase()
      if (!Number.isInteger(amount) || amount < 1 || amount > 365) return false
      const offset = unit.startsWith('w') ? amount * 7 : amount
      date = addDaysIso(todayIso, offset)
      tokens.push({ kind: 'date', raw: m[0].trim(), label: date })
      return true
    })
  }

  if (!date) {
    const monthNames = Object.keys(MONTHS).join('|')
    const monthDayRegex = new RegExp(
      `(?:^|\\s)(?:(?:on\\s+)?(\\d{1,2})\\s+(${monthNames})|(?:on\\s+)?(${monthNames})\\s+(\\d{1,2}))(?=\\s|$)`,
      'gi',
    )
    consume(monthDayRegex, (m) => {
      const dayNum = Number(m[1] ?? m[4])
      const monthName = (m[2] ?? m[3]).toLowerCase()
      const monthNum = MONTHS[monthName]
      if (!monthNum || dayNum < 1 || dayNum > 31) return false
      const currentYear = Number(todayIso.slice(0, 4))
      let candidate = validDateIso(currentYear, monthNum, dayNum)
      if (candidate && candidate < todayIso) {
        candidate = validDateIso(currentYear + 1, monthNum, dayNum)
      }
      if (!candidate) return false
      date = candidate
      tokens.push({ kind: 'date', raw: m[0].trim(), label: candidate })
      return true
    })
  }

  if (!date) {
    consume(
      /(?:^|\s)(?:(next|this|on)\s+)?(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)(?=\s|$)/gi,
      (m) => {
        const qualifier = m[1]?.toLowerCase()
        const dayKey = m[2].toLowerCase()
        // Ambiguous short English words ("sun", "sat") require a qualifier like "on sun" / "next sat"
        if (!qualifier && (dayKey === 'sun' || dayKey === 'sat')) return false
        const targetDay = WEEKDAYS[dayKey]
        if (targetDay === undefined) return false
        date = nextWeekdayIso(todayIso, targetDay, qualifier === 'next')
        tokens.push({ kind: 'date', raw: m[0].trim(), label: date })
        return true
      },
    )
  }

  // Restore escaped tokens and normalize whitespace
  const title = working
    .replace(/__TASKER_ESC_(\d+)__/g, (_, index: string) => escaped[Number(index)] ?? '')
    .replace(/\s+/g, ' ')
    .trim()

  return {
    title: title || raw.trim(),
    date,
    start_time,
    end_time,
    duration_minutes,
    priority,
    section_id,
    section_name,
    recurrence_type,
    recurrence_interval,
    recurrence_days,
    tokens,
  }
}
