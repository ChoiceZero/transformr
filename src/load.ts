import { allOf, t } from './i18n.ts'

export type Progress = (message: string, ratio?: number) => void

const pending = new Map<string, Promise<Blob>>()
// A conversion that joins a running download takes over its progress reports.
const listeners = new Map<string, Progress>()
// Shared by files that load side by side, so the count never jumps back.
let bytes = 0
let active = 0

/** Ends every failed download, so the page knows to offer other ways to convert. */
export const UNREACHABLE = 'You may be offline, or this site has used up its monthly traffic.'
/** In any language: the user may have switched since the download failed. */
export const unreachable = (message = '') => allOf(UNREACHABLE).some((end) => message.endsWith(end))

export const loadError = (label: string, reason: string) =>
  new Error(`${t('Could not load the {label} engine ({reason}).', { label: t(label), reason })} ${t(UNREACHABLE)}`)

/** Downloads an engine file once per page, reporting megabytes as they arrive. */
export function fetchBlob(url: string, label: string, progress: Progress): Promise<Blob> {
  listeners.set(url, progress)
  let blob = pending.get(url)
  if (!blob) {
    if (!active) bytes = 0
    active++
    blob = download(url, label)
      .catch((e: Error) => {
        throw loadError(label, e.message)
      })
      .finally(() => active--)
    blob.catch(() => pending.delete(url))
    pending.set(url, blob)
  }
  return blob
}

async function download(url: string, label: string) {
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
  let last = 0
  const chunks: Uint8Array<ArrayBuffer>[] = []
  const body = url.endsWith('.gz') ? res.body.pipeThrough(new DecompressionStream('gzip')) : res.body
  await body.pipeTo(
    new WritableStream<Uint8Array<ArrayBuffer>>({
      write(chunk) {
        bytes += chunk.length
        if (Date.now() - last > 100) {
          last = Date.now()
          listeners.get(url)!(t('Loading {label} engine, {size} MB', { label: t(label), size: (bytes / 1e6).toFixed(0) }))
        }
        chunks.push(chunk)
      },
    }),
  )
  const type = /\.wasm(\.gz)?$/.test(url.split('?')[0]) ? 'application/wasm' : 'application/octet-stream'
  // Not Response.blob(): Chromium writes those to disk and refuses large ones with less than about 4 GB free.
  return new Blob(chunks, { type })
}
