import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

const here = import.meta.dirname
// Git on Windows checks files out with CRLF.
const read = (...path: string[]) => readFileSync(join(...path), 'utf8').replaceAll('\r\n', '\n').trim()

// Where package.json is silent or names only the licence of the wrapper.
const ACTUAL: Record<string, string> = {
  '7z-wasm': 'LGPL-2.1-or-later, unRAR restriction',
  'fonteditor-core': 'MIT',
  '@tesseract.js-data': 'Apache-2.0',
}

/**
 * Writes licenses.json: every package that ends up in the build, with its full licence texts. Vite's own licence list
 * misses the packages that only workers use, which is most engines.
 *
 * The engines are compiled from other projects, whose licences their packages leave out. Those are in this folder, for
 * one exact version, so updating an engine stops the build until its file is checked and updated too.
 */
export function licenses(): { main: Plugin; worker: () => Plugin[] } {
  const packages = new Map<string, string>()
  const collect: Plugin = {
    name: 'collect-licenses',
    moduleParsed({ id }) {
      const [, folder, name] = id.replaceAll('\\', '/').match(/^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//) ?? []
      if (folder) packages.set(folder.replace(/^\0/, ''), name)
    },
  }
  const describe = ([folder, name]: [string, string]) => {
    const { version, license } = JSON.parse(read(folder, 'package.json'))
    const scope = name.split('/')[0]
    const texts = [folder, join(folder, 'dist')].filter(existsSync).flatMap((path) =>
      readdirSync(path, { withFileTypes: true })
        .filter((file) => file.isFile() && /licen[cs]e|notice|copying/i.test(file.name))
        .map((file) => read(path, file.name)))
    const own = [name, scope].find((key) => existsSync(join(here, `${key}.txt`)))
    if (own) {
      const text = read(here, `${own}.txt`)
      if (!text.startsWith(`${own} ${version}\n`)) throw new Error(`licenses/${own}.txt is not for version ${version}. Update its texts and source links.`)
      texts.push(text)
    }
    if (!texts.length) throw new Error(`${name} has no licence text. Add licenses/${name}.txt.`)
    return {
      name, version, license: ACTUAL[name] ?? ACTUAL[scope] ?? license,
      url: `https://www.npmjs.com/package/${name}/v/${version}`, text: texts.join('\n\n'),
    }
  }
  return {
    worker: () => [collect],
    main: {
      ...collect,
      generateBundle() {
        const list = [...packages].map(describe).sort((a, b) => a.name.localeCompare(b.name))
        list.push({ name: 'T3 Code', version: '', license: 'MIT', url: 'https://github.com/pingdotgg/t3code', text: read(here, 'T3 Code.txt') })
        list.unshift({ name: 'Transformr', version: '', license: 'GPL-3.0-or-later', url: '', text: read(here, '../LICENSE') })
        this.emitFile({ type: 'asset', fileName: 'licenses.json', source: JSON.stringify(list) })
      },
    },
  }
}
