// Which engine converts what, and how to chain engines when none does it alone.
// Plain data and string logic only: the unit tests run this file in Node.
import { MODELS } from './model.ts'

export type Engine =
  | 'ffmpeg' | 'kindle' | 'magick' | 'mupdf' | 'office' | 'pandoc' | 'sevenzip' | 'fonts' | 'ocr' | 'trace' | 'svg' | 'dxf'
  | 'relief' | 'mesh'
export type Step = { engine: Engine; from: string; to: string }

const w = (s: string) => s.trim().split(/\s+/)

export const CATEGORIES: Record<string, string[]> = {
  Image: w(`png jpg webp avif heic heif gif bmp tiff ico svg jxl psd psb tga jp2 exr hdr dds cur qoi apng
    pcx ppm pgm pbm pnm pam pfm xbm xpm xwd xcf wbmp sgi ras sun rgb rgba yuv uyvy viff vips dcm fts mng
    otb pal palm picon pict pct pcd pgx rgf rla rle hrz ipl jps jfif mtv six sixel g3 g4 fax sfw tim tm2 mac map
    x3f 3fr arw cr2 cr3 crw dcr dng erf iiq k25 kdc mef mrw nef nrw orf pef raf rw2 sr2 srf srw`),
  Video: w(`mp4 mov mkv webm avi gif wmv flv m4v mpg mpeg ts mts m2ts m2v 3gp 3g2 ogv vob asf f4v mxf mjpeg divx
    xvid swf rm rmvb wtv dv av1 hevc h264 avchd cavs mod tod aaf`),
  Audio: w(`mp3 wav m4a flac ogg opus aac aiff wma m4r oga ac3 mp2 au snd caf voc w64 wv tta dts ra sln
    amr ape dss gsm shn spx tak vqf xa 8svx sph nist avr ircam hcom paf vox`),
  Document: w(`pdf docx doc odt rtf txt html md docm dot dotx dotm ott sxw stw wps wri fodt
    tex rst adoc org textile mediawiki dbk ipynb typ opml man jira muse`),
  Spreadsheet: w('xlsx xls ods csv tsv xlsm xlsb xltx xlt sxc fods ots dbf dif slk wk1 123 wb2 wks'),
  Presentation: w('pptx ppt odp pps ppsx ppsm pot potx potm pptm sxi otp fodp'),
  Ebook: w('epub mobi fb2 azw3 azw prc cbz'),
  Vector: w('svg eps ps ai dxf emf wmf cgm odg sxd fodg svm met'),
  Archive: w('zip 7z rar tar tgz tbz2 txz tar.z tar.7z tar.lzma tar.zst gz bz2 xz lzma zst z jar cab iso lha lzh arj cpio deb rpm wim xar dmg'),
  Font: w('ttf otf woff woff2 eot'),
  '3D model': MODELS,
}

const ALIASES: Record<string, string> = {
  jpeg: 'jpg', jpe: 'jpg', jif: 'jpg', jfi: 'jpg', tif: 'tiff', htm: 'html', xhtml: 'html', markdown: 'md', text: 'txt',
  log: 'txt', aif: 'aiff', aifc: 'aiff', j2k: 'jp2', fits: 'fts', bz: 'bz2', tbz: 'tbz2', wave: 'wav', latex: 'tex',
  asciidoc: 'adoc', docbook: 'dbk', 'tar.gz': 'tgz', 'tar.bz2': 'tbz2', 'tar.bz': 'tbz2', 'tar.xz': 'txz', taz: 'tar.z',
  qt: 'mov', mjpg: 'mjpeg', dicom: 'dcm', '265': 'hevc', '264': 'h264', wiki: 'mediawiki', typst: 'typ',
}

const RAW = '3fr arw cr2 cr3 crw dcr dng erf iiq k25 kdc mef mrw nef nrw orf pef raf rw2 sr2 srf srw x3f'
const RASTER_BOTH = `png jpg webp avif gif bmp tiff ico jxl psd psb tga jp2 exr hdr dds cur qoi
  pcx ppm pgm pbm pnm pam pfm xbm xpm wbmp sgi ras sun viff vips fts mng otb palm picon pict pct pcd pgx hrz
  jps jfif mtv six sixel wpg g3 g4 fax pal`
const MARKUP = 'md tex rst adoc org textile mediawiki dbk ipynb typ opml man jira muse'
const OFFICE_TEXT = 'docx doc odt rtf docm dot dotx dotm ott sxw stw wps wri fodt'
const SHEETS = 'xlsx xls ods csv tsv xlsm xlsb xltx xlt sxc fods ots dbf dif slk wk1 123 wb2 wks'
const SLIDES = 'pptx ppt odp pps ppsx ppsm pot potx potm pptm sxi otp fodp'
const DRAWINGS = 'svg dxf emf wmf cgm odg sxd fodg svm met'
const VIDEO_OUT = `mp4 mov mkv webm avi gif wmv flv m4v mpg mpeg ts mts m2ts m2v 3gp 3g2 ogv vob asf f4v mxf mjpeg
  divx xvid swf rm wtv h264`
const AUDIO_OUT = 'mp3 wav m4a flac ogg opus aac aiff wma m4r oga ac3 mp2 au snd caf voc w64 wv tta dts ra sln ircam'

// First match wins, so better engines for a pair come first.
const EDGES: [Engine, string[], string[]][] = (
  [
    ['ffmpeg', CATEGORIES.Video.join(' '), VIDEO_OUT],
    ['ffmpeg', CATEGORIES.Video.filter((f) => f !== 'gif').join(' '), AUDIO_OUT],
    ['ffmpeg', 'gif', 'apng'],
    ['ffmpeg', CATEGORIES.Audio.join(' '), AUDIO_OUT],
    ['svg', 'svg', 'png'],
    ['trace', 'png jpg webp bmp gif avif', 'svg'],
    ['dxf', 'svg', 'dxf'],
    ['relief', 'png jpg webp bmp gif avif', MODELS.join(' ')],
    ['mesh', MODELS.join(' '), MODELS.join(' ')],
    ['magick', `${RASTER_BOTH} dcm xwd xcf rla rle rgf ipl heic heif apng sfw tim tm2 mac map ${RAW}`,
      `${RASTER_BOTH} pdf eps ps pal rgb rgba yuv uyvy xv`],
    ['ocr', 'png jpg webp bmp', 'txt'],
    ['pandoc', `docx odt epub fb2 html txt pptx xlsx csv tsv rtf ${MARKUP}`, `html txt epub fb2 ${MARKUP}`],
    ['pandoc', `epub fb2 html ${MARKUP}`, 'docx odt rtf pptx'],
    ['kindle', 'azw3 azw mobi prc', 'html'],
    ['mupdf', 'pdf ai cbz epub fb2 mobi prc', 'pdf png jpg svg txt html'],
    ['office', `${OFFICE_TEXT} txt html`, 'pdf docx doc odt rtf txt'],
    ['office', SHEETS, 'pdf xlsx xls ods csv html'],
    ['office', SLIDES, 'pdf pptx ppt odp'],
    ['office', DRAWINGS, 'pdf'],
    ['sevenzip', CATEGORIES.Archive.join(' '), 'zip 7z tar tgz tbz2 txz tar.7z jar wim'],
    ['fonts', CATEGORIES.Font.join(' '), CATEGORIES.Font.join(' ')],
  ] as [Engine, string, string][]
).map(([engine, from, to]) => [engine, w(from), w(to)])

// Formats a conversion may pass through, best first. Rasters never go through `pdf`: that would
// yield empty text instead of running OCR.
const HUBS = w('docx xlsx pptx html pdf svg png')
const isRaster = (f: string) => EDGES.some(([e, from]) => e === 'magick' && from.includes(f))

export function extension(name: string): string {
  const parts = name.toLowerCase().split('.')
  const double = parts.slice(-2).join('.')
  const ext = parts.length > 2 && double.startsWith('tar.') ? double : parts.length > 1 ? parts.at(-1)! : ''
  return ALIASES[ext] ?? ext
}

export const baseName = (name: string) =>
  name.replace(/(\.tar)?\.[^.]+$/i, '') || name

function direct(from: string, to: string): Step | undefined {
  const edge = EDGES.find(([, i, o]) => i.includes(from) && o.includes(to))
  return edge && { engine: edge[0], from, to }
}

/** Whether the user can ask for text recognition: scanned PDFs, and pictures that become searchable PDFs. */
export const canOcr = (from: string, to: string) =>
  from === 'pdf' ? !!route('txt', to) || to === 'txt' : to === 'pdf' && isRaster(from)

/** Shortest chain of engine steps, or null. `ocr` reads text from the pixels of the pages. */
export function route(from: string, to: string, ocr = false): Step[] | null {
  if (ocr && canOcr(from, to)) {
    const scan = from === 'png' ? [] : [direct(from, 'png')!]
    if (to === 'pdf') return [...scan, { engine: 'ocr', from: 'png', to }]
    return [...scan, { engine: 'ocr', from: 'png', to: 'txt' }, ...(to === 'txt' ? [] : route('txt', to)!)]
  }
  const raster = isRaster(from) || from === 'svg'
  const model = MODELS.includes(to)
  // Only pictures and other models become models: a document would first have to be a picture of itself.
  if (model && !raster && !MODELS.includes(from)) return null
  const hubs = model ? ['png'] : !raster ? HUBS : to === 'dxf' ? ['png', 'svg'] : ['png', 'txt', 'docx']
  let paths: Step[][] = [[]]
  const seen = new Set([from])
  for (let depth = 0; depth < 4; depth++) {
    const next: Step[][] = []
    for (const path of paths) {
      const at = path.at(-1)?.to ?? from
      const last = direct(at, to)
      if (last) return [...path, last]
      for (const hub of hubs) {
        const step = !seen.has(hub) && direct(at, hub)
        if (step) next.push([...path, step]), seen.add(hub)
      }
    }
    paths = next
  }
  return null
}

const ALL = [...new Set(EDGES.flatMap(([, , to]) => to))]
const cache = new Map<string, string[]>()

/** Every format `from` can become. */
export function targets(from: string): string[] {
  if (!cache.has(from)) cache.set(from, ALL.filter((to) => route(from, to)))
  return cache.get(from)!
}

export const canRead = (ext: string) => EDGES.some(([, from]) => from.includes(ext))
export const canWrite = (ext: string) => ALL.includes(ext)
export const categoryOf = (ext: string) => Object.keys(CATEGORIES).find((c) => CATEGORIES[c].includes(ext))
