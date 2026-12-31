// Converts real files through the real interface, with every engine, and checks what comes out.
//   node test/e2e.mjs                     the build in dist/, in Chrome
//   URL=http://localhost:8080 node …      a running server
//   APP=release/linux-unpacked/transformr node …   the packaged desktop app
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { chromium } from 'playwright-core'

const { URL: url, APP: executablePath } = process.env
let close
const pages = []
const outside = []
const site = (address) => new URL(address).protocol + new URL(address).host
const monitor = (page, home) => {
  // Longer than the app itself keeps trying to start LibreOffice.
  page.setDefaultTimeout(300_000)
  page.on('pageerror', (e) => console.error('page error:', e.message))
  page.on('request', (r) => /^(blob|data):/.test(r.url()) || site(r.url()) === site(home) || outside.push(r.url()))
}

/** Repeats an attempt until it gives a value, for up to a minute. */
async function until(attempt) {
  for (const end = Date.now() + 60_000; ; await new Promise((resolve) => setTimeout(resolve, 200))) {
    const value = await attempt().catch(() => undefined)
    if (value) return value
    if (Date.now() > end) throw new Error('The app did not open its window')
  }
}

if (executablePath) {
  // Playwright's own Electron launcher now and then hangs while the app is already up, so attach once its page has loaded.
  const profile = await mkdtemp(join(tmpdir(), 'transformr-'))
  const app = spawn(executablePath, ['--remote-debugging-port=0', `--user-data-dir=${profile}`,
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { stdio: 'ignore' })
  // Whatever goes wrong below, the app must not stay open.
  process.on('exit', () => app.kill('SIGKILL'))
  const endpoint = await until(async () => {
    const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')
    const address = `http://127.0.0.1:${port}`
    const targets = await (await fetch(`${address}/json`)).json()
    return targets.some((target) => target.title === 'Transformr') && address
  })
  const browser = await chromium.connectOverCDP(endpoint)
  const [page] = browser.contexts()[0].pages()
  monitor(page, 'app://transformr')
  // The window opened before anyone was watching, so watch it start again.
  await page.reload()
  pages.push(page)
  close = async () => {
    const exited = once(app, 'exit')
    await browser.close()
    // During a conversion the app would ask first, and nobody is there to answer.
    app.kill('SIGKILL')
    await exited
    // Windows can hold on to files a moment longer. A leftover temporary folder is no reason to fail.
    await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
  }
} else {
  let target = url
  let server
  if (!target) {
    const { preview } = await import('vite')
    server = await preview({ preview: { port: 0 } })
    target = server.resolvedUrls.local[0]
  }
  const browser = await chromium.launch({ channel: 'chrome' })
  const open = async () => {
    const page = await browser.newPage({ locale: 'en-US' })
    monitor(page, target)
    await page.goto(target)
    return page
  }
  pages.push(...await Promise.all([open(), open(), open()]))
  close = async () => (await browser.close(), server?.httpServer.close())
}

/** The page's policy does not cover its workers, and those hold the files. Theirs has to stop them as well. */
async function checkWorkers(page) {
  // LibreOffice's own threads sleep until it wakes them, so they cannot answer.
  const workers = page.workers().filter((worker) => !worker.url().includes('soffice'))
  const checked = new Set()
  for (const worker of workers) {
    const blocked = await Promise.race([
      worker.evaluate(() => new Promise((resolve) => {
        addEventListener('securitypolicyviolation', () => resolve(true))
        fetch('https://example.invalid/').catch(() => setTimeout(resolve, 1000, false))
      })).catch((error) => {
        if (page.workers().includes(worker)) throw error
      }),
      new Promise((resolve) => setTimeout(resolve, 10_000)),
    ])
    // The app replaces a LibreOffice that froze. The old one can stay listed and never answer, but its successor does.
    if (blocked === undefined) continue
    assert.ok(blocked, `${worker.url()} may not reach other servers`)
    checked.add(worker.url())
  }
  assert.ok(checked.size, 'at least one engine was checked')
  for (const worker of page.workers().filter((worker) => workers.includes(worker)))
    assert.ok(checked.has(worker.url()), `${worker.url()} was checked`)
}

/** Adds a file, picks a format, converts, and returns the result's bytes. */
async function convertIn(page, name, data, to, options = {}) {
  const started = Date.now()
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: '', buffer: Buffer.from(data) })
  const row = page.locator('li').last()
  await row.locator('.file .outline').click()
  await page.getByPlaceholder('Search formats').fill(to)
  await page.keyboard.press('Enter')
  if (Object.keys(options).length) await row.getByRole('button', { name: 'Options' }).click()
  for (const [label, value] of Object.entries(options)) {
    const field = row.getByLabel(label, { exact: true })
    if (value === true) await field.check()
    else if ((await field.evaluate((el) => el.tagName)) === 'SELECT') await field.selectOption(value)
    else await field.fill(value)
  }
  await page.getByRole('button', { name: 'Convert', exact: true }).click()
  await row.locator('a.primary, .name small:has-text(" ")').first().waitFor()
  await page.waitForFunction(() => !document.querySelector('li.working, li.queued'))
  if ((await row.getAttribute('class')) !== 'done') throw new Error(`${name} to ${to}: ${await row.locator('small').textContent()}`)
  // Read the blob in the page: the same bytes a click on Download saves.
  const base64 = await row.locator('a.primary').evaluate(async (a) => {
    const bytes = new Uint8Array(await (await fetch(a.href)).arrayBuffer())
    return bytes.toBase64()
  })
  await page.getByRole('button', { name: 'Clear' }).click()
  const out = Buffer.from(base64, 'base64')
  console.log(`ok  ${name} to ${to}, ${out.length} bytes, ${Date.now() - started} ms`)
  return out
}
const starts = (data, magic, what) => assert.equal(data.subarray(0, magic.length).toString('latin1'), magic, what)

function tone() {
  const samples = 16000
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF'), wav.writeUInt32LE(36 + samples * 2, 4), wav.write('WAVEfmt ', 8), wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20), wav.writeUInt16LE(1, 22), wav.writeUInt32LE(16000, 24), wav.writeUInt32LE(32000, 28)
  wav.writeUInt16LE(2, 32), wav.writeUInt16LE(16, 34), wav.write('data', 36), wav.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.sin(i / 6) * 12000, 44 + i * 2)
  return wav
}

const flows = {
  async documents(convert) {
    // Markdown to Word, to PDF, to a picture, and back to text by reading the picture.
    const docx = await convert('note.md', '# Quarterly report\n\nThe harbour was quiet on Monday morning.\n', 'docx')
    starts(docx, 'PK')
    const pdf = await convert('note.docx', docx, 'pdf')
    starts(pdf, '%PDF')
    assert.match((await convert('note.pdf', pdf, 'txt')).toString(), /harbour was quiet/)
    assert.match((await convert('note.pdf', pdf, 'html')).toString(), /<h\d>.*Quarterly report/)
    const png = await convert('note.pdf', pdf, 'png', { Resolution: '300' })
    starts(png, '\x89PNG')
    assert.match((await convert('note.png', png, 'txt')).toString(), /harbour was quiet/)
    const searchable = await convert('scan.pdf', pdf, 'pdf', { 'Read text from images': true })
    assert.match((await convert('scan.pdf', searchable, 'txt')).toString(), /harbour was quiet/)
    starts(await convert('note.docx', docx, 'epub'), 'PK')
  },
  async spreadsheets(convert) {
    const csv = 'Item,Price\nTea,3\n"Coffee, black",4.5\n'
    const xls = await convert('prices.csv', csv, 'xls')
    starts(xls, '\xd0\xcf\x11\xe0')
    assert.match((await convert('prices.csv', 'Item;Price\nTea;3\n', 'md')).toString(), /Tea\s+3/)
    assert.equal((await convert('prices.xls', xls, 'csv')).toString().trim(), csv.trim())
  },
  async images(convert, page) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 40"><rect width="40" height="40" fill="#36c"/><circle cx="60" cy="20" r="15"/></svg>'
    assert.match((await convert('logo.svg', svg, 'dxf')).toString(), /POLYLINE[\s\S]*EOF/)
    const strokes = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 40"><defs><path id="a" d="M0 0L24 0m0 .1 24 0"/></defs><use href="#a" x="5"/><use href="#a" y="10"/></svg>'
    const dxf = (await convert('strokes.svg', strokes, 'dxf')).toString()
    assert.equal(dxf.match(/POLYLINE/g).length, 4, 'two strokes, used twice')
    assert.match(dxf, /VERTEX\n8\n0\n10\n53\.0000\n20\n39\.9000/, 'the first copy ends at 53, 0.1')
    // Web page elements in a drawing must not act on the app: this one would open another page.
    const hostile = svg.replace('<rect', '<meta xmlns="http://www.w3.org/1999/xhtml" http-equiv="refresh" content="0;url=about:blank"/><rect')
    assert.match((await convert('hostile.svg', hostile, 'dxf')).toString(), /POLYLINE/)
    await page.waitForTimeout(500)
    assert.notEqual(page.url(), 'about:blank')
    const square = await convert('logo.svg', svg, 'png', { Width: '200', Height: '200' })
    assert.deepEqual([square.readUInt32BE(16), square.readUInt32BE(20)], [200, 200], 'requested size')
    const png = await convert('logo.svg', svg, 'png', { Width: '200' })
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [200, 100], 'requested width')
    assert.equal((await convert('logo.png', png, 'webp')).toString('latin1', 8, 12), 'WEBP')
    starts(await convert('logo.png', png, 'jpg', { Rotate: '90', Grayscale: true }), '\xff\xd8\xff')
    assert.match((await convert('logo.png', png, 'svg')).toString(), /<path/)
    const gif = await convert('logo.png', png, 'gif')
    starts(gif, 'GIF8')
    const mp4 = await convert('logo.gif', gif, 'mp4')
    assert.equal(mp4.toString('latin1', 4, 8), 'ftyp')
    starts(await convert('logo.mp4', mp4, 'webm', { Rotate: '180' }), '\x1aE\xdf\xa3')
  },
  async audio(convert) {
    const flac = await convert('tone.wav', tone(), 'flac')
    starts(flac, 'fLaC')
    starts(await convert('tone.flac', flac, 'mp3', { Bitrate: '64' }), 'ID3')
  },
  async archives(convert, page) {
    const book = await convert('book.txt', 'A short story.', 'epub')
    const seven = await convert('book.zip', book, '7z')
    starts(seven, '7z\xbc\xaf')
    const tgz = await convert('book.7z', seven, 'tgz')
    starts(tgz, '\x1f\x8b')
    // Zeros after the end, as tapes and some servers leave them, do no harm.
    starts(await convert('book.tgz', Buffer.concat([tgz, Buffer.alloc(512)]), 'zip'), 'PK')
    // The checksum at the end no longer matches, though the archive inside still opens.
    tgz[tgz.length - 6] ^= 1
    await assert.rejects(convert('damaged.tgz', tgz, 'zip'), /damaged\.tgz to zip: CRC Failed/)
    await page.getByRole('button', { name: 'Clear' }).click()
    starts(await convert('result.7z', seven, 'zip'), 'PK')
    const nested = zipSync({ 'payload.tar': await convert('book.7z', seven, 'tar') })
    const tar = (await convert('nested.zip', nested, 'tar')).toString('latin1')
    assert.equal(tar.slice(257, 262), 'ustar')
    assert.match(tar, /payload\.tar/)
  },
  async models(convert, page) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><circle cx="40" cy="40" r="30"/></svg>'
    const png = await convert('disc.svg', svg.replace('<circle', '<rect width="80" height="80" fill="#fff"/><circle'), 'png')
    const stl = await convert('disc.png', png, 'stl', { 'Model width': '40', Depth: '5', Invert: true })
    assert.equal(stl.length, 84 + stl.readUInt32LE(80) * 50, 'binary STL')
    assert.match((await convert('disc.png', png, 'stl', { 'Model type': 'lithophane', Shape: 'cylinder', 'STL format': 'ascii' })).toString('latin1', 0, 20), /^solid/)
    starts(await convert('disc.png', png, '3mf', { 'Model type': 'lithophane', 'Color layers (CMY)': true }), 'PK')
    starts(await convert('disc.png', png, 'ply', { 'Model type': 'cutter' }), 'ply')
    const glb = await convert('disc.png', png, 'glb', { 'Model type': 'heightmap', 'Keep colors': true })
    starts(glb, 'glTF')
    starts(await convert('disc.tiff', await convert('disc.png', png, 'tiff'), 'off'), 'COFF'.slice(1))
    assert.match((await convert('disc.glb', glb, 'obj')).toString('latin1', 0, 200), /^# Transformr\no model\nv /)
    starts(await convert('disc.stl', stl, '3mf'), 'PK')
    // The preview opens for a model that is added as it is, and draws it.
    await page.locator('input[type=file]').setInputFiles({ name: 'disc.stl', mimeType: '', buffer: stl })
    await page.getByRole('button', { name: 'Preview disc.stl' }).click()
    await page.locator('dialog [role=status]', { hasText: 'triangles' }).waitFor()
    await page.getByRole('button', { name: 'Close' }).click()
    await page.getByRole('button', { name: 'Clear' }).click()
  },
  async fonts(convert) {
    const woff2 = await readFile('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')
    const ttf = await convert('inter.woff2', woff2, 'ttf')
    assert.equal(ttf.readUInt32BE(0), 0x10000)
    starts(await convert('inter.ttf', ttf, 'woff'), 'wOFF')
    starts(await convert('inter.ttf', ttf, 'otf'), 'OTTO')
  },
  async about(_, page) {
    await page.getByRole('button', { name: 'About' }).click()
    for (const [name, text] of [
      ['Transformr', 'GNU GENERAL PUBLIC LICENSE'], ['@ffmpeg/core', 'x264'], ['@imagemagick/magick-wasm', 'libheif'],
      ['@matbee/libreoffice-converter', 'Mozilla Public License'], ['mupdf', 'AFFERO'], ['pandoc-wasm', 'jgm/pandoc'],
      ['7z-wasm', 'unRAR'], ['tesseract.js-core', 'Leptonica'],
    ]) {
      const entry = page.locator('details', { has: page.locator('summary', { hasText: name }) }).first()
      await entry.locator('summary').click()
      assert.ok((await entry.locator('pre').textContent()).includes(text), `${name} shows its licence`)
    }
    await page.getByRole('button', { name: 'Close' }).click()
  },
  async changes(convert, page) {
    const row = page.locator('li').last()
    const choose = async (to) => {
      await row.locator('.file .outline').click()
      await page.getByPlaceholder('Search formats').fill(to)
      await page.keyboard.press('Enter')
    }
    // Settings the new format does not have are dropped, and the others stay.
    await page.locator('input[type=file]').setInputFiles({ name: 'clip.gif', mimeType: '', buffer: Buffer.from('GIF89a') })
    await choose('mp4')
    await row.getByRole('button', { name: 'Options' }).click()
    await row.getByLabel('Codec').selectOption('mpeg4')
    await row.getByLabel('Quality').selectOption('high')
    await choose('webm')
    assert.equal(await row.getByLabel('Codec').inputValue(), '')
    assert.equal(await row.getByLabel('Quality').inputValue(), 'high')
    await page.getByRole('button', { name: 'Clear' }).click()

    // Stopping while text recognition loads leaves nothing behind that blocks the next file.
    const png = await convert('page.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><text y="60" font-size="50">Harbour</text></svg>', 'png')
    await page.locator('input[type=file]').setInputFiles({ name: 'page.png', mimeType: '', buffer: png })
    await choose('txt')
    // Clicked from inside the page: loading can be over before a click from out here arrives.
    const stopped = page.evaluate(() => new Promise((resolve, reject) => {
      setTimeout(reject, 300_000, new Error('Text recognition never started loading'))
      new MutationObserver((_, observer) => {
        if (!document.querySelector('li.working')?.textContent.includes('Loading text recognition')) return
        observer.disconnect()
        document.querySelector('button.stop').click()
        resolve()
      }).observe(document.body, { subtree: true, childList: true, characterData: true })
    }))
    await page.getByRole('button', { name: 'Convert', exact: true }).click()
    await stopped
    await page.locator('li.ready').waitFor({ timeout: 2000 })
    await page.getByRole('button', { name: 'Clear' }).click()
    assert.match((await convert('page.png', png, 'txt')).toString(), /Harbour/)
  },
  async mistakes(convert, page) {
    await assert.rejects(convert('broken.docx', 'PK\x03\x04 cut off', 'odt'), /broken\.docx to odt/)
    await page.getByRole('button', { name: 'Clear' }).click()
    await assert.rejects(convert('broken.png', 'not a picture', 'jpg'), /broken\.png to jpg/)
    await page.getByRole('button', { name: 'Clear' }).click()
    // Engines recover after a failure.
    starts(await convert('fine.txt', 'Still working', 'pdf'), '%PDF')
  },
}

try {
  const { documents, spreadsheets, mistakes, ...rest } = flows
  // LibreOffice needs a lot of memory, so everything that uses it shares one page.
  const lanes = [[documents, spreadsheets, mistakes], [rest.images, rest.changes], [rest.about, rest.audio, rest.archives, rest.fonts, rest.models]]
  const queues = pages.length === 1 ? [lanes.flat()] : lanes
  await Promise.all(queues.map(async (queue, i) => {
    for (const flow of queue) await flow((...args) => convertIn(pages[i], ...args), pages[i])
  }))
  await Promise.all(pages.map(checkWorkers))
  assert.deepEqual(outside, [], 'nothing was requested from another server')
  console.log('All conversions passed, with no request to another server.')
} finally {
  await close()
}
process.exit(0)
