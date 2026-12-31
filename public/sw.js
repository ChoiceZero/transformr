// Keeps the app working offline, and isolates the page on hosts that cannot set headers.
// Engines are cached the first time a conversion needs them.
// shortcut: files an update replaced stay cached until the browser evicts them. Prune them if engines start changing often.
const CACHE = 'transformr'
const SHELL = new URL('./', location.href).href

addEventListener('install', (event) => {
  skipWaiting()
  // The first page loaded before this worker existed, so fetch it again for offline use.
  event.waitUntil(fetch(SHELL).then(saveShell).catch(() => {}))
})
addEventListener('activate', (event) => event.waitUntil(clients.claim()))

addEventListener('fetch', (event) => {
  const { request } = event
  // The host may have other apps next to this one. Their pages and data are not ours to change or store.
  if (request.method !== 'GET' || !request.url.startsWith(SHELL)) return
  const path = request.url.slice(SHELL.length).split(/[?#]/)[0]
  if (request.mode === 'navigate') {
    if (path === '' || path === 'index.html') event.respondWith(page(event))
  } else if (/^(assets\/.+|icon[^/]*|manifest\.webmanifest|licenses\.json)$/.test(path)) event.respondWith(file(request))
})

async function page(event) {
  const response = await fetch(event.request).catch((error) => error)
  // A host that is down, or over its traffic limit, answers with an error page of its own.
  if (response instanceof Error || response.status >= 400) {
    const cached = await (await caches.open(CACHE)).match(SHELL)
    if (cached) return cached
    if (response instanceof Error) throw response
  }
  // A full disk must not break the page itself.
  event.waitUntil(saveShell(response.clone()).catch(() => {}))
  return isolate(response)
}

/** Stores the page after the files it loads, so the cached page always works, even if an update is cut short. */
async function saveShell(response) {
  if (response.status !== 200 || !response.headers.get('Content-Type')?.includes('text/html')) return
  const html = await response.clone().text()
  const urls = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((match) => new URL(match[1], SHELL).href)
  await Promise.all(urls.map(async (url) => {
    if (!(await file(new Request(url), true)).ok) throw new Error(`Missing ${url}`)
  }))
  await (await caches.open(CACHE)).put(SHELL, isolate(response))
}

async function file(request, mustStore = false) {
  const cache = await caches.open(CACHE)
  // Built files carry a hash of their content in the name, so a cached copy is always current. OCR languages do not.
  const immutable = /\/assets\/(?!ocr\/)/.test(request.url)
  const cached = await cache.match(request)
  if (immutable && cached) return cached
  try {
    const response = isolate(await fetch(request))
    if (response.status >= 400 && cached) return cached
    if (response.status === 200) {
      const stored = cache.put(request, response.clone())
      if (mustStore) await stored
      // A full disk must not break the conversion itself.
      else stored.catch(() => {})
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
  // Workers do not inherit the policy in index.html. This keeps them from reaching other servers too. The font engine needs eval.
  // Added to the host's own policy, if it has one: browsers then apply both.
  headers.append('Content-Security-Policy', "default-src 'self' blob: data: 'unsafe-inline' 'unsafe-eval'")
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
