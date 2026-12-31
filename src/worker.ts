// Engines that run synchronously, kept off the UI thread.
import sevenZipWasm from '7z-wasm/7zz.wasm?url'
import mupdfWasm from '../node_modules/mupdf/dist/mupdf-wasm.wasm?url'
import magickWasm from '@imagemagick/magick-wasm/magick.wasm?url'
import pandocWasm from 'pandoc-wasm/pandoc.wasm?url'
import woff2Wasm from '../node_modules/fonteditor-core/woff2/woff2.wasm?url'
import type { MagickFormat, IMagickImage } from '@imagemagick/magick-wasm'
import type { Document, Matrix, PDFDocument } from 'mupdf'
import { baseName } from './formats'
import { setLocale, t } from './i18n'
import { fetchBlob, type Progress } from './load'
import { readModel, writeModel } from './model'
import { pageList } from './pages'
import { decode, escape, parseCsv, tableHtml } from './text'
import type { Doc, Options, WorkerJob, WorkerReply } from './types'

type Run = (doc: Doc, from: string, to: string, options: Options, progress: Progress) => Promise<Doc[]>

const bytes = async (data: Blob) => new Uint8Array(await data.arrayBuffer())
const wasm = async (url: string, label: string, progress: Progress) =>
  bytes(await fetchBlob(url, label, progress))
const output = (doc: Doc, to: string, data: BlobPart, suffix = ''): Doc => ({
  name: `${baseName(doc.name)}${suffix}.${to}`,
  data: new Blob([data]),
})
const pageSuffix = (i: number, count: number) =>
  count > 1 ? `-${String(i + 1).padStart(String(count).length, '0')}` : ''

/** Downloads MuPDF like the other engines. Left to itself, a failed download ends in an unreadable error. */
async function loadMupdf(progress: Progress) {
  const scope = globalThis as unknown as { $libmupdf_wasm_Module?: { wasmBinary: Uint8Array } }
  scope.$libmupdf_wasm_Module ??= { wasmBinary: await wasm(mupdfWasm, 'PDF', progress) }
  return import('mupdf')
}

const MULTI_FRAME = ['gif', 'webp', 'tiff', 'pdf', 'apng', 'mng']
// Later "frames" of these are layers or thumbnails, not pages.
const FIRST_FRAME = ['psd', 'psb', 'xcf', 'heic', 'heif', 'avif']

let magickReady: Promise<unknown> | undefined
const magick: Run = async (doc, from, to, options, progress) => {
  const M = await import('@imagemagick/magick-wasm')
  magickReady ??= wasm(magickWasm, 'image', progress).then((b) => M.initializeImageMagick(b))
  await magickReady
  progress(t('Converting image'))
  const name = (ext: string) =>
    (({ heif: 'HEIC', jfif: 'JPEG', jps: 'JPEG', snd: 'AU', ps: 'PS', hdr: 'HDR' })[ext] ?? ext.toUpperCase()) as MagickFormat
  const input = await bytes(doc.data)

  const edit = (img: IMagickImage) => {
    img.autoOrient()
    if (options.rotate) img.rotate(Number(options.rotate))
    if (options.flip === 'horizontal') img.flop()
    if (options.flip === 'vertical') img.flip()
    const [width, height] = [Number(options.width) || 0, Number(options.height) || 0]
    if (width || height) {
      const size = new M.MagickGeometry(width, height)
      size.ignoreAspectRatio = !!width && !!height
      img.resize(size)
    }
    if (['ico', 'cur'].includes(to) && Math.max(img.width, img.height) > 256) img.resize(256, 256)
    if (options.grayscale) img.grayscale()
    if (options.strip) img.strip()
    if (options.imageQuality) img.quality = Number(options.imageQuality)
    if (['jpg', 'jfif', 'jps', 'bmp', 'pdf', 'eps', 'ps'].includes(to) && img.hasAlpha) {
      img.backgroundColor = M.MagickColors.White
      img.alpha(M.AlphaAction.Remove)
    }
  }

  const images = M.MagickImageCollection.create()
  try {
    images.read(input, new M.MagickReadSettings({ format: name(from) }))
    if (images.length > 1 && FIRST_FRAME.includes(from)) while (images.length > 1) images.pop()?.dispose()
    if (['ico', 'cur'].includes(from)) {
      images.sort((a, b) => b.width - a.width)
      while (images.length > 1) images.pop()?.dispose()
    }
    if (images.length > 1 && ['gif', 'apng', 'webp', 'mng'].includes(from)) images.coalesce()
    images.forEach(edit)
    if (MULTI_FRAME.includes(to) || images.length === 1)
      return [images.write(name(to), (data) => output(doc, to, data.slice()))]
    return images.map((img, i) =>
      img.write(name(to), (data) => output(doc, to, data.slice(), pageSuffix(i, images.length))),
    )
  } finally {
    images.dispose()
  }
}

const mupdf: Run = async (doc, from, to, options, progress) => {
  progress(t('Loading PDF engine'))
  const mu = await loadMupdf(progress)
  const magic = ({ ai: 'pdf', prc: 'mobi' })[from] ?? from
  const file = mu.Document.openDocument(await bytes(doc.data), `file.${magic}`)
  try {
    if (file.needsPassword() && !file.authenticatePassword(options.password ?? ''))
      throw new Error(options.password ? t('Wrong password') : t('This file needs a password. Add it under Options.'))
    const count = file.countPages()
    const pages = pageList(options.pages, count)
    if (to === 'html') return [output(doc, to, reflow(file, pages, doc.name))]
    if (to === 'txt') {
      const text = pages.map((p) => file.loadPage(p).toStructuredText('').asText())
      if (!text.join('').trim())
        throw new Error(t('This file has no text layer. Turn on “Read text from images” under Options.'))
      return [output(doc, to, text.join('\n'))]
    }
    if (to === 'pdf') {
      const buffer = new mu.Buffer()
      const writer = new mu.DocumentWriter(buffer, 'pdf', 'compress')
      for (const p of pages) {
        const page = file.loadPage(p)
        page.run(writer.beginPage(page.getBounds()), mu.Matrix.identity)
        writer.endPage()
        progress(t('Writing pages'), (p + 1) / count)
      }
      writer.close()
      return [output(doc, to, buffer.asUint8Array().slice())]
    }
    const scale = (Number(options.dpi) || 150) / 72
    return pages.map((p, i) => {
      progress(t('Rendering page {page} of {count}', { page: i + 1, count: pages.length }), i / pages.length)
      const page = file.loadPage(p)
      const suffix = pageSuffix(i, pages.length)
      if (to === 'svg') {
        const buffer = new mu.Buffer()
        const writer = new mu.DocumentWriter(buffer, 'svg', '')
        page.run(writer.beginPage(page.getBounds()), mu.Matrix.identity)
        writer.endPage()
        writer.close()
        return output(doc, to, buffer.asUint8Array().slice(), suffix)
      }
      const pixmap = page.toPixmap(mu.Matrix.scale(scale, scale) as Matrix, mu.ColorSpace.DeviceRGB, false, true)
      const data = to === 'jpg' ? pixmap.asJPEG(Number(options.imageQuality) || 90) : pixmap.asPNG()
      pixmap.destroy()
      return output(doc, to, data.slice(), suffix)
    })
  } finally {
    file.destroy()
  }
}

const base64 = (data: Uint8Array) => (data as Uint8Array & { toBase64(): string }).toBase64()

/** Rebuilds flowing paragraphs, headings and pictures, so PDF text stays editable in Word and EPUB. */
function reflow(file: Document, pages: number[], title: string) {
  type Block = { html: string; size: number; length: number }
  const blocks: Block[] = []
  const sizes = new Map<number, number>()
  for (const p of pages) {
    let block: Block
    let style = ''
    const setStyle = (next: string) => {
      if (next === style) return
      if (style) block.html += `</${style}>`
      if (next) block.html += `<${next}>`
      style = next
    }
    file.loadPage(p).toStructuredText('preserve-images,dehyphenate').walk({
      onImageBlock(_bbox, _transform, image) {
        const src = `data:image/png;base64,${base64(image.toPixmap().convertToColorSpace(RGB!, false).asPNG())}`
        blocks.push({ html: `<img src="${src}" alt="">`, size: 0, length: 0 })
      },
      beginTextBlock() {
        block = { html: '', size: 0, length: 0 }
      },
      onChar(char, _origin, font, size) {
        setStyle(font.isBold() ? 'strong' : font.isItalic() ? 'em' : '')
        block.html += escape(char)
        block.size = Math.max(block.size, Math.round(size))
        block.length++
        sizes.set(Math.round(size), (sizes.get(Math.round(size)) ?? 0) + 1)
      },
      endLine() {
        if (!/\s$/.test(block.html)) block.html += ' '
      },
      endTextBlock() {
        setStyle('')
        if (block.html.trim()) blocks.push(block)
      },
    })
  }
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 12
  const html = blocks.map(({ html, size, length }) => {
    const ratio = length < 200 ? size / body : 1
    const tag = ratio >= 1.7 ? 'h1' : ratio >= 1.35 ? 'h2' : ratio >= 1.15 ? 'h3' : 'p'
    return `<${tag}>${html.trim()}</${tag}>`
  })
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>${escape(baseName(title))}</title></head><body>\n${html.join('\n')}\n</body></html>`
}
let RGB: import('mupdf').ColorSpace | undefined

const PANDOC: Record<string, string> = {
  md: 'markdown', tex: 'latex', adoc: 'asciidoc', dbk: 'docbook', typ: 'typst', txt: 'plain',
}

let pandocReady: Promise<Awaited<ReturnType<typeof import('pandoc-wasm/core').createPandocInstance>>> | undefined
const pandoc: Run = async (doc, from, to, _options, progress) => {
  const { createPandocInstance } = await import('pandoc-wasm/core')
  pandocReady ??= wasm(pandocWasm, 'markup', progress).then((b) => createPandocInstance(b.buffer))
  const instance = await pandocReady
  progress(t('Converting document'))
  let input = doc.data
  if (from === 'txt') {
    // Pandoc has no plain text reader, and its Markdown reader would eat characters such as * and #.
    const paragraphs = (await decode(input)).replace(/\r\n?/g, '\n').split(/\n\s*\n/)
    input = new Blob([paragraphs.map((p) => `<p>${escape(p).replace(/\n/g, '<br>')}</p>`).join('\n')])
  } else if (from === 'html') input = new Blob([await decode(input)])
  // Pandoc's own CSV reader only accepts commas.
  else if (from === 'csv' || from === 'tsv') input = new Blob([tableHtml(parseCsv(await decode(input)), true)])
  else if (from === 'fb2') {
    // Pandoc expects UTF-8, and stops on cover pages: it reads them before the pictures they point to.
    const xml = await decode(input)
    input = new Blob([xml.replace(/(<\?xml[^>]*encoding=["'])[\w-]+/, '$1utf-8').replace(/<coverpage>.*?<\/coverpage>/s, '')])
  }
  const title = baseName(doc.name)
  const { files, stderr } = await instance.convert(
    {
      from: ['txt', 'csv', 'tsv'].includes(from) ? 'html' : (PANDOC[from] ?? from),
      to: PANDOC[to] ?? to,
      'input-files': ['input'],
      'output-file': `output.${to}`,
      standalone: true,
      'embed-resources': true,
      variables: { pagetitle: title },
      ...(['epub', 'fb2'].includes(to) && from !== 'epub' && { metadata: { title } }),
    },
    null,
    { input },
  )
  const result = files[`output.${to}`] as Blob | undefined
  if (!result) throw new Error(stderr.trim().split('\n')[0] || t('The document could not be read'))
  return [output(doc, to, result)]
}

const sevenzip: Run = async (doc, from, to, options, progress) => {
  progress(t('Unpacking archive'))
  const { default: load } = await import('7z-wasm')
  const wasmBinary = (await wasm(sevenZipWasm, 'archive', progress)).buffer
  const log: string[] = []
  const zip = await load({ wasmBinary, print: (s) => log.push(s), printErr: (s) => log.push(s), stdin: () => 0 })
  const { FS } = zip
  // Whether it worked. Exit code 1 is only a warning.
  const run = (...args: string[]) => {
    try {
      return (zip.callMain(args) as unknown as number) <= 1
    } catch (e) {
      log.push(`ERROR: ${e}`)
      return false
    }
  }
  const files = (dir: string) => FS.readdir(dir).filter((f) => f !== '.' && f !== '..')
  const password = `-p${options.password ?? ''}`
  const inner = `${baseName(doc.name)}${from.startsWith('t') && from !== 'tar' ? '.tar' : ''}`

  FS.mkdir('/in')
  FS.mkdir('/out')
  FS.writeFile(`/in/${from.startsWith('tar.') ? `${inner}.tar` : inner}.${from.replace('tar.', '')}`, await bytes(doc.data))
  FS.chdir('/out')
  run('x', `/in/${files('/in')[0]}`, '-y', password)
  // Compressed tarballs unpack to a single .tar, which is itself an archive.
  // In other archives a lone .tar is the user's own file.
  const [only, ...others] = files('/out')
  if (/^t(?!ar$)|^(gz|bz2|xz|lzma|zst|z)$/.test(from) && only?.endsWith('.tar') && !others.length) {
    FS.rename(`/out/${only}`, '/in/inner.tar')
    run('x', '/in/inner.tar', '-y')
    FS.unlink('/in/inner.tar')
  }
  if (!files('/out').length)
    throw new Error(
      log.some((l) => /wrong password|encrypted/i.test(l))
        ? t('This archive needs the right password. Add it under Options.')
        : t('This archive could not be read'),
    )
  // From both runs: damage to a compressed tarball may only show in the first. Padding after the end is harmless.
  const problems = log.filter((l) => /wrong password|^ERROR/i.test(l) && !/after the end of the payload/.test(l))
  if (problems.length)
    throw new Error(problems.find((l) => !/^ERRORS:/i.test(l))?.replace(/^ERROR:\s*/i, '') ?? t('This archive could not be read'))

  progress(t('Packing archive'))
  const compressor = { tgz: 'gzip', tbz2: 'bzip2', txz: 'xz', 'tar.7z': '7z' }[to]
  const type = compressor ? 'tar' : to === 'jar' ? 'zip' : to
  // 7-Zip picks the extension, so the result gets a folder of its own.
  FS.mkdir('/packed')
  log.length = 0
  let packed = run('a', `-t${type}`, '/packed/result', '.', '-y')
  if (compressor && packed) {
    const tar = `/in/${baseName(doc.name)}.tar`
    FS.rename(`/packed/${files('/packed')[0]}`, tar)
    packed = run('a', `-t${compressor}`, '/packed/result', tar, '-y')
  }
  const [result] = files('/packed')
  // A run that failed can leave part of an archive behind.
  if (!packed || !result) throw new Error(log.find((l) => /error/i.test(l)) ?? t('The archive could not be written'))
  return [output(doc, to, FS.readFile(`/packed/${result}`) as Uint8Array<ArrayBuffer>)]
}

const isCff = (font: ArrayBuffer) => new DataView(font).getUint32(0) === 0x4f54544f // "OTTO"
const fonts: Run = async (doc, from, to, _options, progress) => {
  progress(t('Converting font'))
  const fontEditor = await import('fonteditor-core')
  const { createFont, woff2 } = fontEditor
  // Exported, but missing from the package's types.
  const { woff2ttf, ttf2woff, eot2ttf, ttf2eot } = fontEditor as unknown as Record<
    string, (font: ArrayBuffer, codec?: Record<string, (data: number[]) => Uint8Array>) => ArrayBuffer>
  const { unzlibSync, zlibSync } = await import('fflate')
  if (from === 'woff2' || to === 'woff2') {
    // The package looks for its WASM file on disk unless it sees a window.
    const scope = self as unknown as { window?: unknown }
    scope.window = self
    await woff2.init(woff2Wasm)
    delete scope.window
  }
  const input = await doc.data.arrayBuffer()
  // Web fonts are wrappers: unwrap and rewrap the original tables, so kerning, hinting and ligatures survive.
  const unwrap: Record<string, () => ArrayBuffer | Uint8Array> = {
    woff2: () => woff2.decode(input),
    woff: () => {
      const sfnt = new Uint8Array(woff2ttf(input, { inflate: (data) => unzlibSync(Uint8Array.from(data)) }))
      sfnt.set(new Uint8Array(input, 4, 4))
      return sfnt
    },
    eot: () => eot2ttf(input),
  }
  let font = new Uint8Array(unwrap[from]?.() ?? input).slice().buffer
  // Only TTF to OTF, or back, has to redraw the outlines.
  if (isCff(font) && ['ttf', 'eot'].includes(to)) font = createFont(font, { type: 'otf' }).write({ type: 'ttf' }) as ArrayBuffer
  if (!isCff(font) && to === 'otf') {
    const parsed = (await import('opentype.js')).parse(font)
    try {
      font = parsed.toArrayBuffer()
    } catch {
      // Some ligature tables cannot be written back. The letters matter more.
      delete (parsed.tables as Record<string, unknown>).gsub
      font = parsed.toArrayBuffer()
    }
  }
  if (to === 'woff2') return [output(doc, to, woff2.encode(font) as BlobPart)]
  if (to === 'eot') return [output(doc, to, ttf2eot(font))]
  if (to === 'woff') {
    const woff = ttf2woff(font, { deflate: (data) => zlibSync(Uint8Array.from(data)) })
    new Uint8Array(woff).set(new Uint8Array(font, 0, 4), 4)
    return [output(doc, to, woff)]
  }
  return [output(doc, to, font)]
}

const trace: Run = async (doc, _from, to, _options, progress) => {
  progress(t('Tracing outlines'))
  const { default: tracer } = await import('imagetracerjs')
  const bitmap = await createImageBitmap(doc.data)
  // shortcut: tracing cost grows with pixels, so large pictures are traced at 1600 px. Raise it if detail is missed.
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = new OffscreenCanvas(Math.ceil(bitmap.width * scale), Math.ceil(bitmap.height * scale))
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return [output(doc, to, tracer.imagedataToSVG(pixels, { viewbox: true, numberofcolors: 16, pathomit: 8 }))]
}

/** The model code speaks English: translate what it throws. */
const translated = (e: unknown) => {
  throw new Error(t(e instanceof Error ? e.message : String(e)))
}

const picture: Run = async (doc, _from, to, options, progress) => {
  progress(t('Building the 3D model'))
  const { relief, DETAIL } = await import('./relief')
  const pixels = async (data: Blob, size?: { width: number; height: number }) => {
    const bitmap = await createImageBitmap(data).catch(() => {
      throw new Error(t('This picture could not be read'))
    })
    const scale = Math.min(1, DETAIL[options.detail ?? ''] / Math.max(bitmap.width, bitmap.height))
    const width = size?.width ?? Math.max(1, Math.round(bitmap.width * scale))
    const height = size?.height ?? Math.max(1, Math.round(bitmap.height * scale))
    const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    return ctx.getImageData(0, 0, width, height)
  }
  const image = await pixels(doc.data)
  const overlay = options.keepColors && options.overlay ? await pixels(options.overlay, image) : undefined
  try {
    return [output(doc, to, writeModel(to, relief(image, options, overlay), options))]
  } catch (e) {
    return translated(e)
  }
}

const model: Run = async (doc, from, to, options, progress) => {
  progress(t('Converting the 3D model'))
  const data = await bytes(doc.data)
  try {
    return [output(doc, to, writeModel(to, readModel(from, data), options))]
  } catch (e) {
    return translated(e)
  }
}

/** Joins the one-page PDFs that OCR produces. */
async function mergePdfs(docs: Doc[], progress: Progress): Promise<Doc[]> {
  const mu = await loadMupdf(progress)
  const merged = new mu.PDFDocument()
  for (const doc of docs) {
    const source = mu.Document.openDocument(await bytes(doc.data), 'application/pdf') as PDFDocument
    for (let p = 0; p < source.countPages(); p++) merged.graftPage(-1, source, p)
  }
  return [{ name: docs[0].name, data: new Blob([merged.saveToBuffer('compress').asUint8Array().slice()]) }]
}

const ENGINES: Record<string, Run> = { magick, mupdf, pandoc, sevenzip, fonts, trace, relief: picture, mesh: model }

self.onmessage = async ({ data: job }: MessageEvent<WorkerJob>) => {
  const reply = (message: WorkerReply) => self.postMessage(message)
  const progress: Progress = (message, ratio) => reply({ id: job.id, type: 'progress', message, ratio })
  setLocale(job.locale)
  try {
    if (job.engine === 'mupdf') RGB = (await loadMupdf(progress)).ColorSpace.DeviceRGB
    if (job.engine === 'merge') return reply({ id: job.id, type: 'done', docs: await mergePdfs(job.docs, progress) })
    const docs: Doc[] = []
    for (const doc of job.docs)
      docs.push(...(await ENGINES[job.engine](doc, job.from, job.to, job.options, progress)))
    reply({ id: job.id, type: 'done', docs })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    // ImageMagick appends its temporary file and source line.
    reply({ id: job.id, type: 'error', message: message.replace(/\s*`[^`]*' @ .*$/s, '') || t('The file could not be read') })
  }
}
