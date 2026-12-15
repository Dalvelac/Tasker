import { useEffect, useMemo, useRef, useState } from 'react'
import { calendars, reader, syncCalendar, type Calendar, type Feed } from './google'

const scope = ['calendar.calendarlist.readonly', 'calendar.events.readonly']
  .map(name => 'https://www.googleapis.com/auth/' + name).join(' ')
type OAuth = { initTokenClient(options: {
  client_id: string; scope: string; include_granted_scopes: boolean
  callback: (reply: { access_token?: string; expires_in: number }) => void
  error_callback: () => void
}): { requestAccessToken: () => void } }

function identity() {
  return (window as Window & { google?: { accounts: { oauth2: OAuth } } }).google?.accounts.oauth2
}

export function useCalendar() {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || document.querySelector<HTMLMetaElement>('meta[name="tasker-google-client-id"]')?.content
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [choices, setChoices] = useState<Calendar[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [feeds, setFeeds] = useState(new Map<string, Feed>())
  const [synced, setSynced] = useState('')
  const access = useRef<string | null>(null)
  const request = useRef<AbortController | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const [connected, setConnected] = useState(false)

  useEffect(() => () => {
    request.current?.abort()
    clearTimeout(timer.current)
    access.current = null
  }, [])

  function disconnect(message = '') {
    request.current?.abort()
    clearTimeout(timer.current)
    access.current = null
    setConnected(false)
    setChoices([])
    setSelected([])
    setFeeds(new Map())
    setError(message)
    setSynced('')
    setBusy(false)
  }

  function enable() {
    if (identity()) { setReady(true); return }
    setBusy(true)
    setError('')
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.onload = () => { setBusy(false); setReady(!!identity()); if (!identity()) setError('Google sign-in unavailable.') }
    script.onerror = () => { setBusy(false); setError('Google sign-in unavailable. Retry when online.'); script.remove() }
    document.head.appendChild(script)
  }

  function connect() {
    const auth = identity()
    if (!auth || !clientId) return
    disconnect()
    setBusy(true)
    const controller = new AbortController()
    request.current = controller
    const fail = () => { if (!controller.signal.aborted) disconnect('Could not connect. Check consent and popup permissions.') }
    try {
      auth.initTokenClient({ client_id: clientId, scope, include_granted_scopes: false, error_callback: fail,
        callback: async reply => {
          if (controller.signal.aborted) return
          if (!reply.access_token || !(reply.expires_in > 0)) { fail(); return }
          access.current = reply.access_token
          timer.current = window.setTimeout(() => disconnect('Access expired. Reconnect to refresh.'), reply.expires_in * 1000)
          try {
            const items = await calendars(reader(reply.access_token, controller.signal))
            if (controller.signal.aborted) return
            setChoices(items)
            setSelected(items.filter(c => c.primary).map(c => c.id))
            setConnected(true)
            setBusy(false)
          } catch { fail() }
        },
      }).requestAccessToken()
    } catch { fail() }
  }

  async function sync(from: string, to: string) {
    if (!access.current || !selected.length || busy) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    const read = reader(access.current, controller.signal)
    try {
      const next = new Map<string, Feed>()
      for (const id of selected) next.set(id, await syncCalendar(read, id, from, to, feeds.get(id)))
      if (controller.signal.aborted) return
      setFeeds(next)
      setSynced(new Date().toLocaleTimeString())
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Refresh failed.')
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }

  function choose(id: string) {
    const next = selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id]
    setSelected(next)
    setFeeds(new Map([...feeds].filter(([key]) => next.includes(key))))
    setSynced('')
  }

  const events = useMemo(() => [...new Map([...feeds.values()].flatMap(feed =>
    [...feed.events.values()].map(e => [e.id, e] as const))).values()].sort((a,b) => Date.parse(a.start) - Date.parse(b.start)), [feeds])
  return { enabled: !!clientId, ready, connected, busy, error, choices, selected, sync, choose, connect,
    enable, disconnect, events, synced, range: feeds.values().next().value?.range }
}
export type CalendarConnection = ReturnType<typeof useCalendar>
