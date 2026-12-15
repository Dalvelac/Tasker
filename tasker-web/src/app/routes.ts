import { flushSync } from 'react-dom'
import { useLayoutEffect, useState, type MouseEvent } from 'react'
import { routableViews, type ViewId } from './navigation'

export function viewUrl(view: ViewId, params: Record<string, string | number | null> = {}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== null) query.set(key, String(value))
  }
  return '#/' + view + (query.size ? '?' + query : '')
}
function readRoute(hash: string) {
  const [path, search] = hash.replace(/^#\/?/, '').split('?')
  return {
    view: (routableViews.includes(path as ViewId) ? (path as ViewId) : 'dashboard') as ViewId,
    params: new URLSearchParams(search),
  }
}

export type NavigationIntent = { proceed: () => void; cancel: () => void }
export function beforeNavigation(proceed: () => void, cancel = () => {}) {
  const event = new CustomEvent('tasker:before-navigation', { cancelable: true, detail: { proceed, cancel } })
  if (window.dispatchEvent(event)) proceed()
}
export function navigate(hash: string, replace = false) {
  if (hash !== location.hash) beforeNavigation(() => commitRoute(hash, replace))
}
export function commitRoute(hash: string, replace = false) {
  const index = history.state?.taskerIndex ?? 0
  if (replace) history.replaceState({ ...history.state, taskerIndex: index }, '', hash)
  else history.pushState({ taskerIndex: index + 1 }, '', hash)
  window.dispatchEvent(new Event('tasker:route'))
}
export function useRoute(fallback = '') {
  const [initialHash] = useState(() => location.hash || fallback)
  const [hash, setHash] = useState(initialHash)
  useLayoutEffect(() => {
    if (!location.hash && initialHash) history.replaceState(history.state, '', initialHash)
    let index = history.state?.taskerIndex ?? 0
    let currentHash = location.hash
    let observedHash = currentHash
    let observedIndex = index
    if (history.state?.taskerIndex !== index) {
      history.replaceState({ ...history.state, taskerIndex: index }, '', location.href)
    }
    function accept() {
      index = history.state.taskerIndex
      currentHash = location.hash
      observedHash = currentHash
      observedIndex = index
      // A second Back can arrive before a deferred render removes the previous editor’s navigation guard.
      flushSync(() => setHash(currentHash))
    }
    function traverse() {
      // A manually entered hash also makes a same-document history entry.
      if (history.state?.taskerIndex == null) history.replaceState({ taskerIndex: index + 1 }, '')
      const targetIndex = history.state.taskerIndex
      if (location.hash === observedHash && targetIndex === observedIndex) return
      observedHash = location.hash
      observedIndex = targetIndex
      const delta = targetIndex - index
      if (!delta && location.hash === currentHash) return
      beforeNavigation(accept, () => {
        if (delta) history.go(-delta)
      })
    }
    window.addEventListener('tasker:route', accept)
    window.addEventListener('popstate', traverse)
    window.addEventListener('hashchange', traverse)
    return () => {
      window.removeEventListener('tasker:route', accept)
      window.removeEventListener('popstate', traverse)
      window.removeEventListener('hashchange', traverse)
    }
  }, [initialHash])
  return readRoute(hash)
}
export function followLink(event: MouseEvent<HTMLAnchorElement>, hash: string) {
  if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault()
    navigate(hash)
  }
}
