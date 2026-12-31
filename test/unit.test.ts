import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ffmpegArgs } from '../src/ffmpeg-args.ts'
import { canRead, canWrite, CATEGORIES, extension, route, targets } from '../src/formats.ts'
import { preferredLocale } from '../src/i18n.ts'
import { MODELS, readModel, writeModel, type Part } from '../src/model.ts'
import { pageList } from '../src/pages.ts'
import { PRIVACY } from '../src/privacy-text.ts'
import { depthMap, relief } from '../src/relief.ts'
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
  assert.equal(parseCsv(`a,b\n"${'long ""text"" '.repeat(1e6)}",1`)[1][0].length, 12e6, 'huge cells')
})

test('text encodings', async () => {
  const text = 'a,b\n1,é'
  const little = Buffer.from(`\ufeff${text}`, 'utf16le')
  assert.equal(await decode(new Blob([little])), text)
  assert.equal(await decode(new Blob([Buffer.from(little).swap16()])), text)
  assert.equal(await decode(new Blob([text])), text)
  assert.equal(await decode(new Blob([Buffer.from(text, 'latin1')])), text)
  const cyrillic = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2])
  assert.match(await decode(new Blob(['<meta charset="windows-1251">', cyrillic])), /Привет$/)
  assert.match(await decode(new Blob(['<?xml version="1.0" encoding="windows-1251"?>', cyrillic])), /Привет$/)
  assert.match(await decode(new Blob(['<meta charset="made-up">', Buffer.from('é', 'latin1')])), /é$/)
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

/** Every edge of a closed surface is walked once in each direction. */
function closed({ name, triangles }: Part) {
  const edges = new Set<string>()
  for (let t = 0; t < triangles.length; t++) {
    const edge = `${triangles[t]},${triangles[t - (t % 3) + ((t + 1) % 3)]}`
    assert.ok(!edges.has(edge), `${name} walks an edge twice`)
    edges.add(edge)
  }
  for (const edge of edges) assert.ok(edges.has(edge.split(',').reverse().join()), `${name} is open`)
}

test('every kind of model made from a picture is closed', () => {
  // Noise, with holes, is the hardest picture to outline.
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const [width, height] = [23, 17]
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const v = [0, 128, 255][Math.floor(random() * 3)]
    data.set([v, v, v, random() < 0.1 ? 0 : 255], i * 4)
  }
  for (const options of [
    {}, { base: '2', baseType: 'outline', baseMargin: '3', loop: true }, { edges: 'fillet' }, { keepColors: true },
    { shapeType: 'heightmap', smoothing: '2' }, { shapeType: 'heightmap', base: '0', removeBackground: true },
    { shapeType: 'lithophane', shape: 'arc' }, { shapeType: 'lithophane', shape: 'cylinder' },
    { shapeType: 'lithophane', shape: 'sphere', colorLayers: true }, { shapeType: 'cutter', invert: true },
  ] as const)
    for (const part of relief({ width, height, data }, options)) closed(part)
})

test('a model keeps the size asked for, in the chosen unit', () => {
  const data = new Uint8ClampedArray(20 * 10 * 4).fill(255)
  const [part] = relief({ width: 20, height: 10, data }, { units: 'in', modelWidth: '2', depth: '0.5' })
  const max = [0, 1, 2].map((k) => Math.max(...part.positions.filter((_, i) => i % 3 === k)))
  assert.deepEqual(max.map((v) => +v.toFixed(3)), [50.8, 25.4, 12.7])
})

test('depth maps', () => {
  assert.equal(depthMap('0:0, 50%:80, 255:100')!(0.25), 0.4)
  assert.throws(() => depthMap('nonsense'), /depth map/)
})

test('every 3D format reads back what it writes', () => {
  const data = new Uint8ClampedArray(8 * 8 * 4).fill(255)
  const parts = relief({ width: 8, height: 8, data }, { keepColors: true })
  const triangles = (all: Part[]) => all.reduce((n, p) => n + p.triangles.length, 0)
  for (const format of MODELS)
    for (const options of [{}, { stlFormat: 'ascii' }, { stlFormat: 'color' }, { normals: 'vertex' }, { normals: 'face' }]) {
      const back = readModel(format, writeModel(format, parts, options))
      assert.equal(triangles(back), triangles(parts), format)
      assert.ok(Math.abs(Math.max(...back[0].positions) - 100) < 0.01, `${format} keeps the size`)
      if (format !== 'stl' || options.stlFormat === 'color') assert.deepEqual(back[0].colors?.slice(0, 3), [255, 255, 255], format)
    }
  assert.throws(() => readModel('obj', Buffer.from('v 0 0 0\nf 1 2 3\n')), /could not be read/)
  assert.throws(() => readModel('stl', Buffer.from('nothing')), /could not be read/)
})

test('colors from 0 to 1 and from 0 to 255 both read right', () => {
  const orange = [255, 128, 0]
  const vertices = ['0 0 0', '1 0 0', '0 1 0']
  const read = (format: string, ...lines: string[]) => readModel(format, Buffer.from(lines.join('\n')))[0]
  const ply = (type: string, color: string) => read('ply', 'ply', 'format ascii 1.0', 'element vertex 3',
    ...['x', 'y', 'z'].map((k) => `property float ${k}`), ...['red', 'green', 'blue'].map((k) => `property ${type} ${k}`),
    'element face 1', 'property list uchar int vertex_indices', 'end_header', ...vertices.map((v) => `${v} ${color}`), '3 0 1 2')
  for (const color of ['1 0.5 0', '255 128 0']) {
    assert.deepEqual(read('off', 'COFF', '3 1 0', ...vertices.map((v) => `${v} ${color}`), '3 0 1 2').colors!.slice(0, 3), orange)
    assert.deepEqual(read('obj', ...vertices.map((v) => `v ${v} ${color}`), 'f 1 2 3').colors!.slice(0, 3), orange)
  }
  assert.deepEqual(ply('float', '1 0.5 0').colors!.slice(0, 3), orange)
  assert.deepEqual(ply('uchar', '1 1 0').colors!.slice(0, 3), [1, 1, 0])
  // Colors for some vertices only cannot be told apart, so none are used.
  assert.equal(read('off', 'COFF', '3 1 0', '0 0 0 255 0 0', '1 0 0', '0 1 0', '3 0 1 2').colors, undefined)
})

test('GLB files from other programs keep their size and their outside', () => {
  const glb = writeModel('glb', [{ name: 'tetrahedron', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], triangles: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3] }])
  const start = 20 + new DataView(glb.buffer).getUint32(12, true)
  type Json = { nodes: object[]; accessors: object[]; bufferViews: object[]; meshes: { primitives: object[] }[] }
  const read = (change: (json: Json) => void, binary = Buffer.from(glb.subarray(start))) => {
    const json: Json = JSON.parse(Buffer.from(glb.subarray(20, start)).toString())
    change(json)
    const header = Buffer.from(JSON.stringify(json))
    const file = Buffer.concat([glb.subarray(0, 20), header, binary])
    file.writeUInt32LE(header.length, 12)
    return readModel('glb', file)
  }
  const volume = ({ positions: p, triangles }: Part) => {
    let sum = 0
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => p.slice(triangles[t + k] * 3, triangles[t + k] * 3 + 3))
      sum += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
    }
    return sum
  }
  assert.ok(volume(read(() => {})[0]) > 0)
  assert.ok(volume(read((json) => (json.nodes[0] = { mesh: 0, scale: [-1, 1, 1] }))[0]) > 0, 'a mirrored body is not inside out')

  // Whole numbers are sizes as they are, unless the file says they are fractions of the largest one.
  const whole = Buffer.from(glb.subarray(start))
  ;[0, 0, 0, 3, 0, 0, 0, 3, 0, 0, 0, 3].forEach((v, i) => whole.writeUInt16LE(v, 8 + i * 2))
  const largest = (normalized: boolean) =>
    Math.max(...read((json) => Object.assign(json.accessors[0], { componentType: 5123, normalized }), whole)[0].positions)
  assert.equal(largest(false), 3000)
  assert.ok(Math.abs(largest(true) - 3000 / 65535) < 1e-9)

  assert.throws(() => read((json) => Object.assign(json.bufferViews[0], { buffer: 1 })), /could not be read/)
  const strip = read((json) => Object.assign(json.meshes[0].primitives[0], { mode: 5, indices: undefined }))[0]
  assert.deepEqual(strip.triangles, [0, 1, 2, 2, 1, 3])
  const fan = read((json) => Object.assign(json.meshes[0].primitives[0], { mode: 6, indices: undefined }))[0]
  assert.deepEqual(fan.triangles, [0, 1, 2, 0, 2, 3])
})

test('the offline copy also covers a host that answers with errors', async () => {
  const shell = 'https://host/app/'
  const stored = new Map([[shell, 'cached page'], [`${shell}icon.svg`, 'cached icon']].map(([url, body]) => [url, new Response(body)]))
  const cache = { match: async (key: Request | string) => stored.get(typeof key === 'string' ? key : key.url), put: async () => {} }
  const listeners: Record<string, (event: object) => void> = {}
  const code = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
  new Function('location', 'addEventListener', 'caches', 'fetch', code)(
    { href: `${shell}sw.js` }, (name: string, handler: (event: object) => void) => (listeners[name] = handler),
    { open: async () => cache }, async () => new Response('host error', { status: 503 }))
  const answer = async (request: object) => {
    let response: Promise<Response> | undefined
    listeners.fetch({ request, respondWith: (r: Promise<Response>) => (response = r), waitUntil: () => {} })
    return (await response!).text()
  }
  assert.equal(await answer({ method: 'GET', mode: 'navigate', url: shell }), 'cached page')
  assert.equal(await answer({ method: 'GET', mode: 'no-cors', url: `${shell}icon.svg` }), 'cached icon')
  assert.equal(await answer({ method: 'GET', mode: 'no-cors', url: `${shell}icon-192.png` }), 'host error')
})

test('pictures and models become models, documents and videos do not', () => {
  assert.equal(engines('png', 'stl'), 'relief:stl')
  assert.equal(engines('svg', '3mf'), 'svg:png relief:3mf')
  assert.equal(engines('heic', 'glb'), 'magick:png relief:glb')
  assert.equal(engines('stl', 'obj'), 'mesh:obj')
  assert.equal(engines('docx', 'stl'), undefined)
  assert.equal(engines('mp4', 'stl'), undefined)
  assert.equal(engines('stl', 'pdf'), undefined)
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
