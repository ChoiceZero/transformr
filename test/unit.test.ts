import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ffmpegArgs } from '../src/ffmpeg-args.ts'
import { canRead, canWrite, CATEGORIES, extension, route, targets } from '../src/formats.ts'
import { preferredLocale } from '../src/i18n.ts'
import { pageList } from '../src/pages.ts'
import { PRIVACY } from '../src/privacy-text.ts'
import { STRINGS } from '../src/strings.ts'
import { fetchBlob, UNREACHABLE } from '../src/load.ts'
import { decode, parseCsv } from '../src/text.ts'
import { compareVersions, newer } from '../src/update.ts'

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

test('translations keep their placeholders', () => {
  const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join()
  for (const [english, rows] of Object.entries(STRINGS))
    for (const row of rows) assert.equal(holes(row), holes(english), english)
})

test('every string the interface asks for is translated', () => {
  const src = new URL('../src/', import.meta.url)
  const code = readdirSync(src).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(new URL(f, src), 'utf8')).join('\n')
  for (const [, , text] of code.matchAll(/\bt\((['"])((?:(?!\1).)+)\1/g)) assert.ok(STRINGS[text], text)
  for (const name of Object.keys(CATEGORIES)) assert.ok(STRINGS[name], name)
})

test('the language follows the saved choice, then the system', () => {
  assert.equal(preferredLocale(null, ['pt-BR', 'en']), 'pt')
  assert.equal(preferredLocale('de', ['fr']), 'de')
  assert.equal(preferredLocale(null, ['ja']), 'en')
})

test('PRIVACY.md and the privacy page say the same', () => {
  const md = readFileSync(new URL('../PRIVACY.md', import.meta.url), 'utf8')
  for (const [heading, text] of PRIVACY) assert.ok(md.includes(heading) && md.includes(text), heading)
})

test('the page policy allows the theme script', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const script = html.match(/<script>(.*?)<\/script>/s)![1]
  assert.ok(html.includes(`'sha256-${createHash('sha256').update(script).digest('base64')}'`))
})

test('updates are offered in order, prereleases only to prerelease builds', () => {
  assert.equal(compareVersions('v0.0.10', '0.0.9'), 1)
  assert.equal(compareVersions('0.1.0-beta.2', '0.1.0'), -1)
  const releases = ['v0.1.0', 'v0.2.0-beta.1'].map((tag_name) => ({ tag_name, html_url: '', draft: false, prerelease: tag_name.includes('-') }))
  assert.equal(newer('0.0.1', releases)?.tag_name, 'v0.1.0')
  assert.equal(newer('0.1.0-beta.1', releases)?.tag_name, 'v0.2.0-beta.1')
  assert.equal(newer('0.1.0', releases), undefined)
})
