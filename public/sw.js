const CACHE_NAME = 'frontera-verde-lan-v1'
const IS_PREVIEW = self.location.hostname.endsWith('.v0.build') || self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1'
const APP_SHELL = ['/', '/manifest.webmanifest', '/icon-light-32x32.png', '/icon-dark-32x32.png', '/apple-icon.png']

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  if (IS_PREVIEW) {
    event.waitUntil(self.registration.unregister().then(() => self.clients.matchAll()).then(clients => clients.forEach(client => client.navigate(client.url))))
    return
  }
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))),
    self.clients.claim(),
  ]))
})

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/_next/') || url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.match('/')))
    return
  }
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
    if (response.ok) {
      const copy = response.clone()
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy))
    }
    return response
  }).catch(() => caches.match('/'))))
})
