export type Progress = (message: string, ratio?: number) => void

const pending = new Map<string, Promise<Blob>>()
// A conversion that joins a running download takes over its progress reports.
const listeners = new Map<string, Progress>()
// Shared by files that load side by side, so the count never jumps back.
let bytes = 0
let active = 0

/** Downloads an engine file once per page, reporting megabytes as they arrive. */
export function fetchBlob(url: string, label: string, progress: Progress): Promise<Blob> {
  listeners.set(url, progress)
  let blob = pending.get(url)
  if (!blob) {
    if (!active) bytes = 0
    active++
    blob = download(url, label).finally(() => active--)
    blob.catch(() => pending.delete(url))
    pending.set(url, blob)
  }
  return blob
}

async function download(url: string, label: string) {
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`Could not load the ${label} engine (HTTP ${res.status})`)
  let last = 0
  const counted = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.length
        if (Date.now() - last > 100) {
          last = Date.now()
          listeners.get(url)!(`Loading ${label} engine, ${(bytes / 1e6).toFixed(0)} MB`)
        }
        controller.enqueue(chunk)
      },
    }),
  )
  const type = url.split('?')[0].endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'
  return new Response(counted, { headers: { 'Content-Type': type } }).blob()
}
