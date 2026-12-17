export const OFFLINE_PRIORITIES = new Set(['low', 'normal', 'high', 'urgent'])
export const MAX_OFFLINE_TITLE_LENGTH = 2000

// Canonical RFC 4122 / RFC 9562 UUID (versions 1-8, RFC variant 8/9/a/b).
// Explicitly rejects nil/max UUIDs, 36 hyphens, misplaced hyphens, non-hex chars, and wrong lengths.
const CANONICAL_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

// SHA-256 hex digest emitted by /api/offline for TASKER_OFFLINE_ID.
const WORKSPACE_HASH_PATTERN = /^[0-9a-f]{64}$/

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

// SQLite CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS") and ISO 8601 ("YYYY-MM-DDTHH:MM:SS[.fff][Z|±HH:MM]").
const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})([ T])(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))?$/

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28
    case 4:
    case 6:
    case 9:
    case 11:
      return 30
    default:
      return 31
  }
}

function isValidGregorianDate(year: number, month: number, day: number): boolean {
  if (year < 1 || year > 9999) return false
  if (month < 1 || month > 12) return false
  if (day < 1 || day > daysInMonth(year, month)) return false
  return true
}

export function isValidOfflineUuid(value: unknown): value is string {
  return typeof value === 'string' && CANONICAL_UUID_PATTERN.test(value)
}

export function isValidOfflineWorkspace(value: unknown): value is string {
  return typeof value === 'string' && WORKSPACE_HASH_PATTERN.test(value)
}

export function isValidIsoCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = ISO_DATE_PATTERN.exec(value)
  if (!match) return false
  return isValidGregorianDate(Number(match[1]), Number(match[2]), Number(match[3]))
}

/**
 * Validates SQLite/D1 and ISO 8601 timestamps without mutating or normalizing
 * the original string (exact strings are required for optimistic concurrency
 * and replay receipt hashes).
 */
export function isValidOfflineTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = TIMESTAMP_PATTERN.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[5])
  const minute = Number(match[6])
  const second = Number(match[7])
  if (!isValidGregorianDate(year, month, day)) return false
  if (hour < 0 || hour > 23) return false
  if (minute < 0 || minute > 59) return false
  if (second < 0 || second > 59) return false
  if (match[10] !== undefined) {
    const sign = match[10]
    const offsetHour = Number(match[11])
    const offsetMinute = Number(match[12])
    const maxOffsetHour = sign === '-' ? 12 : 14
    if (offsetHour < 0 || offsetHour > maxOffsetHour) return false
    if (offsetMinute < 0 || offsetMinute > 59) return false
    if (offsetHour === maxOffsetHour && offsetMinute > 0) return false
  }
  return true
}

export function isValidOfflineTaskId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

export function isValidOfflineRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function isValidOfflinePriority(value: unknown): value is string {
  return typeof value === 'string' && OFFLINE_PRIORITIES.has(value)
}

export function isValidOfflineTitle(value: unknown, maxLength?: number): value is string {
  if (typeof value !== 'string' || !value.trim()) return false
  if (maxLength !== undefined && value.length > maxLength) return false
  return true
}

export function isValidOfflineUpdated(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
