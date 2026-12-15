/* global self, caches, fetch, URL, Response */
// Cache the compiled app shell only. Never intercept API calls, OAuth or external requests.
const prefix = 'tasker-shell-v1-'
const name = prefix + new URL(self.location.href).searchParams.get('build')
self.addEventListener('install', event => event.waitUntil((async () => {
  const page = await fetch('/', { cache: 'reload', redirect: 'error' })
  if (!page.ok) throw new Error('Shell unavailable')
  const html = await page.clone().text()
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[\w.-]+\.(?:js|css))"/g)].map(m => m[1])
  if (!assets.some(path => path.endsWith('.js'))) throw new Error('Expected compiled Tasker assets')
  const cache = await caches.open(name)
  await cache.addAll([...new Set(assets), '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'])
  await cache.put('/', page)
  await self.skipWaiting()
})()))
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== name) await caches.delete(key)
  await self.clients.claim()
})()))
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  const root = event.request.mode === 'navigate' && url.pathname === '/'
  if (!root && !url.pathname.startsWith('/assets/') && !['/manifest.webmanifest','/icon-192.png','/icon-512.png'].includes(url.pathname)) return
  event.respondWith(fetch(event.request).catch(async () => {
    const cache = await caches.open(name)
    return (await cache.match(root ? '/' : url.pathname)) || Response.error()
  }))
})
