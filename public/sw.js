// Keeps the app working offline, and isolates the page on hosts that cannot set headers.
// Engines are cached the first time a conversion needs them.
// shortcut: files an update replaced stay cached until the browser evicts them. Prune them if engines start changing often.
const CACHE = 'transformr'

addEventListener('install', () => skipWaiting())
addEventListener('activate', (event) => event.waitUntil(clients.claim()))

addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return
  event.respondWith(respond(request))
})

async function respond(request) {
  const cache = await caches.open(CACHE)
  // Built files carry a hash of their content in the name, so a cached copy is always current.
  const immutable = request.url.includes('/assets/')
  const cached = await cache.match(request)
  if (immutable && cached) return cached
  try {
    const response = isolate(await fetch(request))
    if (response.status === 200) {
      const copy = response.clone()
      // A full disk must not break the conversion itself.
      cache.put(request, copy).catch(() => {})
    }
    return response
  } catch (error) {
    if (cached) return cached
    throw error
  }
}

function isolate(response) {
  if (!response.status) return response
  const headers = new Headers(response.headers)
  headers.set('Cross-Origin-Opener-Policy', 'same-origin')
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp')
  headers.set('Cross-Origin-Resource-Policy', 'same-origin')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
