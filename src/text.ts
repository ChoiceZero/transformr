export const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Text files carry no encoding: most are UTF-8, and old Windows ones are not. */
export async function decode(data: Blob) {
  const raw = await data.arrayBuffer()
  const [a, b] = new Uint8Array(raw)
  // Windows programs save "Unicode" text as UTF-16, marked by its first two bytes.
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(raw)
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(raw)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw)
  } catch {
    // Web pages and books can say what they are.
    const declared = new TextDecoder('latin1').decode(raw.slice(0, 1024)).match(/(?:charset|encoding)\s*=\s*["']?([\w-]+)/i)?.[1]
    try {
      return new TextDecoder(declared ?? 'windows-1252').decode(raw)
    } catch {
      return new TextDecoder('windows-1252').decode(raw)
    }
  }
}

/** Reads CSV or TSV. The separator is whichever of , ; or tab the first line uses most. */
export function parseCsv(text: string): string[][] {
  // Separators inside quoted cells do not count.
  const [line] = text.replace(/(?<![^,;\t\r\n])"[^"]*(?:""[^"]*)*"/g, '').split(/[\r\n]/, 1)
  const separator = [',', ';', '\t'].sort((a, b) => line.split(b).length - line.split(a).length)[0]
  const rows: string[][] = [[]]
  // Each match is one cell, quoted or not, and what ends it. Quoted text is matched in runs: letter by letter, a cell of
  // some megabytes overflows the stack.
  const cell = new RegExp(`(?:"([^"]*(?:""[^"]*)*)"|([^${separator}\\r\\n]*))(${separator}|\\r?\\n|\\r|$)`, 'y')
  for (let match; cell.lastIndex <= text.length && (match = cell.exec(text)); ) {
    rows.at(-1)!.push(match[1]?.replaceAll('""', '"') ?? match[2])
    if (!match[3]) break
    if (match[3] !== separator) rows.push([])
  }
  // The line break that ends the file does not start another row.
  if (!text || '\r\n'.includes(text.at(-1)!)) rows.pop()
  return rows
}

export function tableHtml(rows: string[][], header: boolean): string {
  const row = (cells: string[], tag: string) => `<tr>${cells.map((c) => `<${tag}>${escape(c)}</${tag}>`).join('')}</tr>`
  const [first = [], ...rest] = rows
  return `<meta charset="utf-8"><table>${header ? `<thead>${row(first, 'th')}</thead>` : row(first, 'td')}<tbody>${rest.map((r) => row(r, 'td')).join('\n')}</tbody></table>`
}
