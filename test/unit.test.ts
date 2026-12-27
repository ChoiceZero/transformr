import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ffmpegArgs } from '../src/ffmpeg-args.ts'
import { canRead, canWrite, CATEGORIES, extension, route, targets } from '../src/formats.ts'
import { pageList } from '../src/pages.ts'
import { fetchBlob, UNREACHABLE } from '../src/load.ts'
import { decode, parseCsv } from '../src/text.ts'

const engines = (from: string, to: string, ocr = false) => route(from, to, ocr)?.map((s) => `${s.engine}:${s.to}`).join(' ')

test('extensions are normalised', () => {
  assert.equal(extension('Photo.JPEG'), 'jpg')
  assert.equal(extension('backup.tar.gz'), 'tgz')
  assert.equal(extension('v1.2.tar.7z'), 'tar.7z')
  assert.equal(extension('README'), '')
})

test('routes use the best engine and chain when they must', () => {
  assert.equal(engines('mp4', 'mp3'), 'ffmpeg:mp3')
  assert.equal(engines('docx', 'pdf'), 'office:pdf')
  assert.equal(engines('docx', 'jpg'), 'office:pdf mupdf:jpg')
  assert.equal(engines('pdf', 'docx'), 'mupdf:html pandoc:docx')
  assert.equal(engines('mp3', 'pdf'), undefined)
  assert.equal(engines('gif', 'mp3'), undefined)
})

test('pictures turn into text by reading them, never through an empty PDF', () => {
  assert.equal(engines('png', 'docx'), 'ocr:txt office:docx')
  assert.equal(engines('tiff', 'html'), 'magick:png ocr:txt pandoc:html')
  assert.equal(engines('pdf', 'txt', true), 'mupdf:png ocr:txt')
  assert.equal(engines('heic', 'pdf', true), 'magick:png ocr:pdf')
})

test('every listed format does something, and every route is connected', () => {
  for (const format of Object.values(CATEGORIES).flat()) {
    assert.ok(canRead(format) || canWrite(format), `${format} is listed but unused`)
    for (const to of targets(format)) {
      const steps = route(format, to)!
      assert.equal(steps[0].from, format)
      assert.equal(steps.at(-1)!.to, to)
      steps.slice(1).forEach((s, i) => assert.equal(s.from, steps[i].to))
    }
  }
})

test('page ranges', () => {
  assert.deepEqual(pageList('', 3), [0, 1, 2])
  assert.deepEqual(pageList('1-2, 4', 5), [0, 1, 3])
  assert.deepEqual(pageList('3-', 4), [2, 3])
  assert.throws(() => pageList('9', 3), /selects none/)
  assert.throws(() => pageList('a', 3), /not a page range/)
})

test('media arguments', () => {
  assert.ok(ffmpegArgs('mp4', {}, ['h264', 'aac']).includes('copy'), 'compatible streams are copied')
  assert.ok(!ffmpegArgs('mp4', { rotate: '90' }, ['h264', 'aac']).includes('copy'), 'edits need encoding')
  assert.ok(!ffmpegArgs('mp4', {}, ['vp9', 'opus']).includes('copy'))
  assert.ok(ffmpegArgs('mp4', { mute: true }).includes('-an'))
  assert.match(ffmpegArgs('mp4', { rotate: '90', resolution: '720' }).join(' '), /transpose=1,scale=-2:720/)
  assert.deepEqual(ffmpegArgs('mp3', { bitrate: '128' }).slice(-2), ['-b:a', '128k'])
})

test('CSV', () => {
  assert.deepEqual(parseCsv('a,b\n"x, ""y""",2\r\n'), [['a', 'b'], ['x, "y"', '2']])
  assert.deepEqual(parseCsv('a;b\n1,5;"two\nlines"'), [['a', 'b'], ['1,5', 'two\nlines']])
  assert.deepEqual(parseCsv('a,\n,b\n'), [['a', ''], ['', 'b']])
  assert.deepEqual(parseCsv(''), [])
  assert.deepEqual(parseCsv('"Last, First, Middle";Age\n"Doe, Jane, Q";42'), [['Last, First, Middle', 'Age'], ['Doe, Jane, Q', '42']])
  assert.deepEqual(parseCsv('5" pipe;x\n6" pipe;y'), [['5" pipe', 'x'], ['6" pipe', 'y']])
  assert.deepEqual(parseCsv('a,b\n,'), [['a', 'b'], ['', '']])
  assert.deepEqual(parseCsv('a,b\n,\n'), [['a', 'b'], ['', '']])
})

test('text encodings', async () => {
  const text = 'a,b\n1,é'
  const little = Buffer.from(`\ufeff${text}`, 'utf16le')
  assert.equal(await decode(new Blob([little])), text)
  assert.equal(await decode(new Blob([Buffer.from(little).swap16()])), text)
  assert.equal(await decode(new Blob([text])), text)
  assert.equal(await decode(new Blob([Buffer.from(text, 'latin1')])), text)
})

test('a failed engine download says the site may be out of reach', async () => {
  const real = globalThis.fetch
  globalThis.fetch = async () => new Response('', { status: 429 })
  try {
    await assert.rejects(fetchBlob('engine.wasm', 'image', () => {}), (e: Error) =>
      e.message.includes('HTTP 429') && e.message.endsWith(UNREACHABLE))
  } finally {
    globalThis.fetch = real
  }
})
