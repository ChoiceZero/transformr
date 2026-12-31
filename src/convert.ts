// Runs a chain of engine steps. Everything happens in this browser: no file ever leaves the machine.
import ffmpegCore from '@ffmpeg/core?url'
import ffmpegWasm from '@ffmpeg/core/wasm?url'
import officeWorker from '../node_modules/@matbee/libreoffice-converter/dist/browser.worker.global.js?url'
import officeData from '../node_modules/@matbee/libreoffice-converter/wasm/soffice.data?url'
import officeJs from '../node_modules/@matbee/libreoffice-converter/wasm/soffice.js?url'
import officeWasm from '../node_modules/@matbee/libreoffice-converter/wasm/soffice.wasm?url'
import officePthread from '../node_modules/@matbee/libreoffice-converter/wasm/soffice.worker.js?url'
import ocrCore from '../node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'
import ocrWorker from '../node_modules/tesseract.js/dist/worker.min.js?url'
import type { FFmpeg } from '@ffmpeg/ffmpeg'
import type Tesseract from 'tesseract.js'
import { ffmpegArgs } from './ffmpeg-args'
import { baseName, route, type Engine, type Step } from './formats'
import { locale, t } from './i18n'
import { fetchBlob, loadError, type Progress } from './load'
import { decode, parseCsv, tableHtml } from './text'
import type { Doc, Options, WorkerReply } from './types'

// The build for GitHub Pages ships LibreOffice compressed: that host limits monthly traffic and does not compress every file type.
const packed = import.meta.env.MODE === 'pages' ? '.gz' : ''
const absolute = (url: string) => new URL(url, location.href).href
const rename = (doc: Doc, to: string, data: BlobPart): Doc => ({ name: `${baseName(doc.name)}.${to}`, data: new Blob([data]) })

let running: { reject: (e: Error) => void; stop: () => void } | undefined

/** Stops the current conversion by killing its engine. The next one starts a fresh engine. */
export function cancel() {
  running?.stop()
  running?.reject(new DOMException('Cancelled', 'AbortError'))
}

/** Lets `cancel` settle this work at once, whatever its engine is doing. */
const cancellable = <T,>(work: Promise<T>, stop: () => void) =>
  new Promise<T>((resolve, reject) => {
    running = { reject, stop }
    // Some engines fail with plain text. The page expects errors.
    work.then(resolve, (e) => reject(e instanceof Error ? e : new Error(String(e))))
  }).finally(() => (running = undefined))

/** Converts a file. `data` is the download: the result itself, or a ZIP when there are several. */
export async function convert(file: File, from: string, to: string, options: Options, progress: Progress): Promise<{ docs: Doc[]; data: Blob }> {
  const steps = route(from, to, options.ocr)
  if (!steps) throw new Error(t('{from} cannot become {to}', { from: from.toUpperCase(), to: to.toUpperCase() }))
  let docs: Doc[] = [{ name: file.name, data: file }]
  for (const [i, step] of steps.entries()) {
    const report: Progress = (message, ratio) =>
      progress(message, ratio === undefined ? undefined : (i + Math.min(1, Math.max(0, ratio))) / steps.length)
    // The page range belongs to the source file, not to what later steps produce from it.
    const stepOptions = i ? { ...options, pages: undefined, password: undefined } : options
    docs = await cancellable(runStep(step, docs, stepOptions, report), () => stop(step.engine))
    if (!docs.length || docs.some((d) => !d.data.size)) throw new Error(t('The converter produced an empty file'))
  }
  return { docs, data: docs.length > 1 ? await cancellable(zip(docs), () => {}) : docs[0].data }
}

async function runStep(step: Step, docs: Doc[], options: Options, progress: Progress): Promise<Doc[]> {
  if (step.engine === 'ocr') return ocr(docs, step.to, options, progress)
  const run = LOCAL[step.engine]
  if (!run) return background(step, docs, options, progress)
  const out: Doc[] = []
  for (const doc of docs) out.push(await run(doc, step, options, progress))
  return out
}

function stop(engine: Engine) {
  if (engine === 'ffmpeg') ffmpeg?.then((f) => f.terminate(), () => {}), (ffmpeg = undefined)
  else if (engine === 'office') office?.worker.terminate(), (office = undefined)
  else if (engine === 'ocr') stopOcr()
  else worker?.terminate(), (worker = undefined)
}

// Image, PDF, markup, archive, font and tracing engines share one worker.
let worker: Worker | undefined
let jobId = 0
function background(step: { engine: string; from: string; to: string }, docs: Doc[], options: Options, progress: Progress) {
  return new Promise<Doc[]>((resolve, reject) => {
    worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    const id = ++jobId
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (data.id !== id) return
      if (data.type === 'progress') return progress(data.message, data.ratio)
      if (data.type === 'done') return resolve(data.docs)
      // A trapped WASM engine stays broken, so the next job gets a new worker.
      stop('magick')
      reject(new Error(data.message))
    }
    worker.onerror = (e) => {
      stop('magick')
      reject(new Error(e.message || t('The conversion engine could not start')))
    }
    worker.postMessage({ id, engine: step.engine, from: step.from, to: step.to, docs, options, locale: locale() })
  })
}

let ffmpeg: Promise<FFmpeg> | undefined
async function media(doc: Doc, { from, to }: Step, options: Options, progress: Progress): Promise<Doc> {
  ffmpeg ??= (async () => {
    const { FFmpeg } = await import('@ffmpeg/ffmpeg')
    const wasmURL = URL.createObjectURL(await fetchBlob(ffmpegWasm, 'media', progress))
    const f = new FFmpeg()
    await f.load({ coreURL: absolute(ffmpegCore), wasmURL })
    return f
  })()
  const engine = ffmpeg
  engine.catch(() => {
    if (ffmpeg === engine) ffmpeg = undefined
  })
  const f = await engine
  const log: string[] = []
  const onLog = ({ message }: { message: string }) => void log.push(message)
  const onProgress = ({ progress: ratio }: { progress: number }) => progress(t('Converting media'), ratio)
  const input = `/in/source.${from}`
  try {
    await f.createDir('/in').catch(() => {})
    // Mounting reads the file from disk as needed instead of copying it into memory.
    await f.mount('WORKERFS' as never, { blobs: [{ name: `source.${from}`, data: doc.data }] }, '/in')
    f.on('log', onLog)
    await f.ffprobe(['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', input, '-o', '/probe.txt'])
    const codecs = String(await f.readFile('/probe.txt', 'utf8').catch(() => '')).trim().split(/\s+/).filter(Boolean)
    log.length = 0
    f.on('progress', onProgress)
    progress(t('Converting media'), 0)
    const code = await f.exec(['-i', input, ...ffmpegArgs(to, options, codecs), '-y', `/out.${to}`])
    if (code) {
      if (log.some((l) => l.includes('matches no streams')))
        throw new Error(options.mute || codecs.length ? t('This file has no audio or video track to convert') : t('This file has no readable tracks'))
      throw new Error(log.findLast((l) => /error|invalid|unsupported|not /i.test(l) && !l.includes('Conversion failed')) ?? t('The media file could not be converted'))
    }
    const data = (await f.readFile(`/out.${to}`)) as Uint8Array<ArrayBuffer>
    return rename(doc, to, data)
  } finally {
    f.off('log', onLog)
    f.off('progress', onProgress)
    await f.deleteFile(`/out.${to}`).catch(() => {})
    await f.unmount('/in').catch(() => {})
    // A crash ends the engine, so the next file needs a new one.
    if (!f.loaded && ffmpeg === engine) ffmpeg = undefined
  }
}

// Talks to the LibreOffice worker directly: the package's wrapper only accepts a few of the formats the build can read.
let office: { worker: Worker; ready: Promise<void> } | undefined
let officeId = 0
function officeCall(target: Worker, type: string, message: object, progress: Progress) {
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    const id = ++officeId
    target.onmessage = ({ data }) => {
      if (data.id !== id) return
      if (data.type === 'progress') progress(type === 'init' ? t('Starting LibreOffice') : t('Converting document'), data.progress?.percent / 100)
      else if (data.type === 'error') reject(new Error(data.error))
      else resolve(data.data)
    }
    target.onerror = (e) => reject(new Error(e.message || t('LibreOffice stopped unexpectedly')))
    target.postMessage({ type, id, ...message })
  })
}
function startOffice(progress: Progress): NonNullable<typeof office> {
  const start = async () => {
    const [wasm, data] = await Promise.all([
      fetchBlob(officeWasm + packed, 'LibreOffice', progress),
      fetchBlob(officeData + packed, 'LibreOffice', progress),
    ])
    const paths = {
      sofficeJs: absolute(officeJs),
      sofficeWorkerJs: absolute(officePthread),
      sofficeWasm: URL.createObjectURL(wasm),
      sofficeData: URL.createObjectURL(data),
    }
    // This LibreOffice build sometimes freezes for good, while it loads or on the first document that follows. A pause
    // seems to help, and a tiny first document shows whether it works. A frozen engine is replaced, with more time
    // on later attempts so that slow machines get there too.
    const tryOut = async () => {
      const { worker } = engine
      await officeCall(worker, 'init', paths, progress)
      await new Promise((resolve) => setTimeout(resolve, 1000))
      await officeCall(worker, 'convert',
        { inputData: new TextEncoder().encode('ready'), inputExt: 'txt', outputFormat: 'txt' }, () => {})
      return true
    }
    // Seconds per attempt. A healthy start took up to 8 on two cores, so quick retries come first.
    for (const limit of [10, 10, 20, 40, 60, 90]) {
      const works = await Promise.race([
        tryOut(),
        new Promise<false>((resolve) => setTimeout(resolve, limit * 1000, false)),
      ])
      if (works || office !== engine) return
      engine.worker.terminate()
      engine.worker = new Worker(officeWorker)
    }
    throw new Error(t('LibreOffice did not start. Try again.'))
  }
  const engine = { worker: new Worker(officeWorker), ready: Promise.resolve() }
  engine.ready = start()
  return engine
}

async function officeFile(doc: Doc, { from, to }: Step, options: Options, progress: Progress): Promise<Doc> {
  if (!crossOriginIsolated)
    throw new Error(isSecureContext
      ? t('LibreOffice needs an isolated page. Reload once. If that does not help, the server must send the headers listed in the README.')
      : t('LibreOffice only runs over HTTPS or on localhost.'))
  office ??= startOffice(progress)
  const engine = office
  try {
    await engine.ready
    // This build opens CSV files as empty sheets, but reads HTML tables, numbers included, as Excel does.
    const csv = from === 'csv' || from === 'tsv'
    const inputData = csv
      ? new TextEncoder().encode(tableHtml(parseCsv(await decode(doc.data)), false))
      : new Uint8Array(await doc.data.arrayBuffer())
    const result = await officeCall(engine.worker, 'convert', {
      inputData,
      inputExt: csv ? 'xls' : from,
      outputFormat: to,
      password: options.password,
      // Comma, double quote, UTF-8, from row 1, plain numbers. LibreOffice writes the first sheet only.
      filterOptions: to === 'csv' ? '44,34,76,1,,0,false,true,false' : undefined,
    }, progress)
    return rename(doc, to, result)
  } catch (e) {
    // After Stop, the next conversion may already have an engine of its own. Leave that one alone.
    engine.worker.terminate()
    if (office === engine) office = undefined
    throw e
  }
}

export const LANGUAGES = { eng: 'English', spa: 'Spanish', fra: 'French', deu: 'German', ita: 'Italian', por: 'Portuguese' }
const languageData = import.meta.glob<string>('../node_modules/@tesseract.js-data/*/4.0.0_best_int/*.gz', {
  query: '?url', import: 'default', eager: true,
})
let stopOcr = () => {}
async function ocr(docs: Doc[], to: string, options: Options, progress: Progress): Promise<Doc[]> {
  let cancelled = false
  let reader: Tesseract.Worker | undefined
  stopOcr = () => ((cancelled = true), void reader?.terminate())
  const { default: Tesseract } = await import('tesseract.js')
  const code = options.language || 'eng'
  const url = Object.entries(languageData).find(([path]) => path.includes(`/${code}/`))![1]
  progress(t('Loading text recognition'))
  let page = 0
  reader = await Tesseract.createWorker(code, 1, {
    langPath: absolute(url).replace(/\/[^/]*$/, ''),
    workerPath: absolute(ocrWorker),
    corePath: absolute(ocrCore),
    workerBlobURL: false,
    cacheMethod: 'none',
    // Without this it also throws where nothing can catch it.
    errorHandler: () => {},
    logger: (m) => m.status === 'recognizing text' &&
      progress(t('Reading page {page} of {count}', { page: page + 1, count: docs.length }), (page + m.progress) / docs.length),
  }).catch((e) => { throw loadError('text recognition', String(e)) })
  try {
    // Stopped while loading: go no further, or the merge below would get in the way of the next conversion.
    if (cancelled) throw new DOMException('Cancelled', 'AbortError')
    const texts: string[] = []
    const pdfs: Doc[] = []
    for (; page < docs.length; page++) {
      const { data } = await reader.recognize(docs[page].data, {}, { text: true, pdf: to === 'pdf' })
      if (to === 'pdf') pdfs.push(rename(docs[page], to, new Uint8Array(data.pdf!)))
      else texts.push(data.text)
    }
    const name = docs[0].name.replace(docs.length > 1 ? /-\d+(?=\.png$)/ : /$^/, '')
    if (to === 'pdf') {
      // From here on the work is in the shared worker, so that is what Stop has to end.
      stopOcr = () => stop('magick')
      // Not awaited: a stopped merge never settles, and the reader below has to end either way.
      return background({ engine: 'merge', from: 'pdf', to }, pdfs, {}, progress)
        .then(([merged]) => [rename({ ...merged, name }, to, merged.data)])
    }
    if (!texts.join('').trim()) throw new Error(t('No text was found in this image'))
    return [rename({ name, data: docs[0].data }, to, texts.join('\n\n'))]
  } finally {
    await reader.terminate()
  }
}

async function renderSvg(doc: Doc, _step: Step, options: Options, progress: Progress): Promise<Doc> {
  progress(t('Rendering SVG'))
  const image = new Image()
  image.src = URL.createObjectURL(new Blob([doc.data], { type: 'image/svg+xml' }))
  try {
    await image.decode().catch(() => { throw new Error(t('This SVG could not be read')) })
    const [width, height] = [image.naturalWidth || 512, image.naturalHeight || 512]
    // Vectors scale cleanly, so render at the requested size instead of enlarging pixels later.
    const [wantedWidth, wantedHeight] = [Number(options.width) || 0, Number(options.height) || 0]
    const scale = wantedWidth / width || wantedHeight / height || Math.max(1, 1024 / Math.max(width, height))
    const size = [wantedWidth || width * scale, wantedHeight || height * scale]
    const fit = Math.min(1, 8192 / Math.max(...size))
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(size[0] * fit)), Math.max(1, Math.round(size[1] * fit)))
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    return rename(doc, 'png', await canvas.convertToBlob())
  } finally {
    URL.revokeObjectURL(image.src)
  }
}

async function svgToDxf(doc: Doc, _step: Step, _options: Options, progress: Progress): Promise<Doc> {
  progress(t('Writing outlines'))
  const { svgToDxf } = await import('./dxf')
  return rename(doc, 'dxf', svgToDxf(await doc.data.text()))
}

async function kindleToHtml(doc: Doc, { from, to }: Step, _options: Options, progress: Progress): Promise<Doc> {
  progress(t('Reading book'))
  const [{ MOBI }, { unzlibSync }] = await Promise.all([import('foliate-js/mobi.js'), import('fflate')])
  const book = await new MOBI({ unzlib: unzlibSync }).open(new File([doc.data], `book.${from}`)).catch(() => {
    throw new Error(t('This book could not be read. It may be damaged or copy-protected.'))
  })
  const parts: string[] = []
  for (const [i, section] of book.sections.entries()) {
    progress(t('Reading book'), i / book.sections.length)
    const url = await section.load()
    const page = new DOMParser().parseFromString(await (await fetch(url)).text(), 'text/html')
    page.querySelectorAll('script,style,link,meta').forEach((el) => el.remove())
    for (const img of page.querySelectorAll('img')) img.src = await dataUrl(img.src)
    parts.push(page.body.innerHTML)
  }
  const page = document.implementation.createHTMLDocument(book.metadata?.title || baseName(doc.name))
  page.body.innerHTML = parts.join('\n')
  // Kindles never run what a book contains, so a browser that opens the result must not either.
  const head = `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">`
  return rename(doc, to, `<!doctype html>\n${page.documentElement.outerHTML.replace('<head>', head)}`)
}

async function dataUrl(url: string): Promise<string> {
  if (!url.startsWith('blob:')) return ''
  const blob = await (await fetch(url)).blob()
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.readAsDataURL(blob)
  })
}

const LOCAL: Partial<Record<Engine, (doc: Doc, step: Step, options: Options, progress: Progress) => Promise<Doc>>> = {
  ffmpeg: media, kindle: kindleToHtml, office: officeFile, svg: renderSvg, dxf: svgToDxf,
}

/** Bundles several results into one download. */
export async function zip(docs: Doc[]): Promise<Blob> {
  const { zipSync } = await import('fflate')
  const taken = new Set<string>()
  const entries: Record<string, Uint8Array> = {}
  for (const doc of docs) {
    let name = doc.name
    for (let n = 2; taken.has(name); n++) name = doc.name.replace(/(\.[^.]+)?$/, ` (${n})$1`)
    taken.add(name)
    entries[name] = new Uint8Array(await doc.data.arrayBuffer())
  }
  // Results are mostly compressed already, so store them as they are.
  return new Blob([zipSync(entries, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
}
