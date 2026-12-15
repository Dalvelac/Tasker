import { addDays, toDateKey } from '../../lib/dates.ts'

export type Calendar = { id: string; summary: string; primary?: boolean }
type Stamp = { date?: string; dateTime?: string }
type GoogleEvent = {
  id: string; iCalUID?: string; originalStartTime?: Stamp; summary?: string; status?: string
  transparency?: string; start?: Stamp; end?: Stamp; attendees?: { self?: boolean; responseStatus?: string }[]
}
export type Commitment = { id: string; title: string; start: string; end: string; allDay: boolean; busy: boolean }
export type Feed = { range: string; cursor?: string; events: Map<string, Commitment> }
export type GoogleRead = <T>(path: string, query: URLSearchParams) =>
  Promise<{ items?: T[]; nextPageToken?: string; nextSyncToken?: string }>

export class ExpiredCursor extends Error {}

export function reader(token: string, signal: AbortSignal): GoogleRead {
  return async (path, query) => {
    const response = await fetch('https://www.googleapis.com/calendar/v3/' + path + '?' + query, {
      signal, headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', credentials: 'omit',
      redirect: 'error', referrerPolicy: 'no-referrer',
    })
    if (response.status === 410) throw new ExpiredCursor()
    if (!response.ok) throw new Error(response.status === 401 ? 'Authorization expired. Reconnect Google Calendar.' :
      'Google Calendar could not refresh. Check access and retry.')
    return response.json()
  }
}

export async function calendars(read: GoogleRead) {
  const result: Calendar[] = []
  const query = new URLSearchParams({ minAccessRole: 'reader', fields: 'items(id,summary,primary),nextPageToken' })
  for (;;) {
    const page = await read<Calendar>('users/me/calendarList', query)
    result.push(...(page.items ?? []))
    if (!page.nextPageToken) return result
    query.set('pageToken', page.nextPageToken)
  }
}

function normalize(event: GoogleEvent): Commitment | null {
  if (event.status === 'cancelled' || event.attendees?.some(a => a.self && a.responseStatus === 'declined')) return null
  const allDay = !!event.start?.date
  const start = event.start?.date ?? event.start?.dateTime
  const end = event.end?.date ?? event.end?.dateTime
  if (!start || !end || !(Date.parse(end) > Date.parse(start))) return null
  const instance = event.originalStartTime ?? event.start
  const stamp = instance?.date ?? Date.parse(instance?.dateTime ?? start)
  return {
    id: JSON.stringify([event.iCalUID ?? event.id, stamp]), title: event.summary || 'Busy',
    start, end, allDay, busy: event.transparency !== 'transparent',
  }
}

export async function syncCalendar(read: GoogleRead, id: string, from: string, to: string, old?: Feed): Promise<Feed> {
  const range = from + '/' + to
  const incremental = old?.range === range && old.cursor
  const events = new Map(incremental ? old.events : [])
  const query = new URLSearchParams({
    singleEvents: 'true', showDeleted: 'true', maxResults: '1000',
    fields: 'nextPageToken,nextSyncToken,items(id,iCalUID,originalStartTime,summary,status,transparency,start,end,attendees(self,responseStatus))',
  })
  if (incremental) query.set('syncToken', incremental)
  else {
    query.set('timeMin', new Date(from + 'T00:00:00').toISOString())
    query.set('timeMax', new Date(addDays(to, 1) + 'T00:00:00').toISOString())
  }
  try {
    for (;;) {
      const page = await read<GoogleEvent>('calendars/' + encodeURIComponent(id) + '/events', query)
      for (const raw of page.items ?? []) {
        const event = normalize(raw)
        if (event && firstDay(event) <= to && lastDay(event) >= from) events.set(raw.id, event)
        else events.delete(raw.id)
      }
      if (!page.nextPageToken) return { range, cursor: page.nextSyncToken, events }
      query.set('pageToken', page.nextPageToken)
    }
  } catch (e) {
    if (incremental && e instanceof ExpiredCursor) return syncCalendar(read, id, from, to)
    throw e
  }
}

export const firstDay = (e: Commitment) => e.allDay ? e.start : toDateKey(new Date(e.start))
export const lastDay = (e: Commitment) => e.allDay ? addDays(e.end, -1) : toDateKey(new Date(Date.parse(e.end) - 1))
export function forDay(events: Commitment[], date: string) {
  return events.filter(e => firstDay(e) <= date && lastDay(e) >= date)
}
export function eventTime(e: Commitment, day: string) {
  const time = (value: string) => new Date(value).toTimeString().slice(0, 5)
  return e.allDay ? 'All day' : (firstDay(e) < day ? '00:00' : time(e.start)) + '–' +
    (lastDay(e) > day || time(e.end) === '00:00' ? '24:00' : time(e.end))
}
