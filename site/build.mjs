// Writes the one-page website. Links come from package.json, which About in the app reads too.
//   node site/build.mjs dist/about
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const out = process.argv[2] ?? 'dist/about'
const { author, funding, repository, license } = JSON.parse(await readFile('package.json', 'utf8'))
const link = (href, text) => `<a href="${href}">${text}</a>`

const html = (await readFile('site/index.html', 'utf8')).replace(/\{(\w+)\}/g, (all, key) =>
  ({
    repository,
    license,
    author: link(author.url, author.name),
    funding: funding.map(({ type, url }) => link(url, type)).join(' · '),
  })[key] ?? all)

await mkdir(out, { recursive: true })
await writeFile(join(out, 'index.html'), html)
await copyFile('public/icon.svg', join(out, 'icon.svg'))
await copyFile('public/icon-512.png', join(out, 'icon-512.png'))
await copyFile('docs/home-dark.png', join(out, 'screenshot.png'))
