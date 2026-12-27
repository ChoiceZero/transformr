import '@fontsource-variable/inter/index.css'
import './style.css'
import {
  Archive, ArrowUp, BookOpen, Check, ChevronDown, Download, FileText, Image, Info, LayoutGrid, Menu, Music, Plus,
  Presentation, Search, SlidersHorizontal, Square, Table, Type, Video, X, PenTool, CircleAlert,
  type IconNode,
} from 'lucide'
import { render } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { repository } from '../package.json'
import { About } from './about'
import { cancel, convert, zip } from './convert'
import { baseName, canRead, canWrite, CATEGORIES, categoryOf, extension, targets } from './formats'
import { Icon } from './icons'
import { UNREACHABLE } from './load'
import { fieldsFor, keepValid, OptionsPanel } from './options'
import type { Doc, Options } from './types'

type Item = {
  id: number
  file: File
  from: string
  to: string
  options: Options
  status: 'ready' | 'queued' | 'working' | 'done' | 'failed'
  message?: string
  ratio?: number
  results?: { name: string; url: string; size: number; docs: Doc[] }
}

const ICONS: Record<string, IconNode> = {
  Image, Video, Audio: Music, Document: FileText, Spreadsheet: Table, Presentation, Ebook: BookOpen, Vector: PenTool,
  Archive, Font: Type,
}
const TITLES: Record<string, string> = {
  Image: 'images', Video: 'video', Audio: 'audio', Document: 'documents', Spreadsheet: 'spreadsheets',
  Presentation: 'presentations', Ebook: 'ebooks', Vector: 'vector art', Archive: 'archives', Font: 'fonts',
}

const size = (bytes: number) =>
  bytes < 1e3 ? `${bytes} B` : bytes < 1e6 ? `${(bytes / 1e3).toFixed(0)} KB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(2)} GB`

const remembered = (from: string) => {
  const to = localStorage.getItem(`to:${categoryOf(from)}`)
  return to && to !== from && targets(from).includes(to) ? to : ''
}

let nextId = 1

function App() {
  const [items, setItems] = useState<Item[]>([])
  const [category, setCategory] = useState('')
  const [picking, setPicking] = useState<number | 'all' | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [menu, setMenu] = useState(false)
  const [about, setAbout] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const busy = items.some((i) => i.status === 'working' || i.status === 'queued')

  const update = (id: number, change: Partial<Item>) =>
    setItems((all) => all.map((i) => (i.id === id ? { ...i, ...change } : i)))

  const add = (files: Iterable<File>) => {
    const added = [...files].map((file): Item => {
      const from = extension(file.name)
      const known = canRead(from)
      return {
        id: nextId++, file, from, to: known ? remembered(from) : '', options: {},
        status: known ? 'ready' : 'failed',
        message: known ? undefined : from ? `${from.toUpperCase()} files are not supported` : 'This file has no extension, so its format is unknown',
      }
    })
    setItems((all) => [...all, ...added])
  }

  const forget = (item: Item) => item.results && URL.revokeObjectURL(item.results.url)
  const remove = (item: Item) => {
    if (item.status === 'working') cancel()
    forget(item)
    setItems((all) => all.filter((i) => i.id !== item.id))
  }

  const choose = (to: string) => {
    const change = (i: Item): Item => {
      if ((picking !== 'all' && picking !== i.id) || !targets(i.from).includes(to)) return i
      localStorage.setItem(`to:${categoryOf(i.from)}`, to)
      forget(i)
      return { ...i, to, options: keepValid(i.from, to, i.options), status: 'ready', results: undefined, message: undefined }
    }
    setItems((all) => all.map(change))
    setPicking(null)
  }

  // One conversion at a time: the engines are already heavy on memory.
  const next = items.some((i) => i.status === 'working') ? undefined : items.find((i) => i.status === 'queued')
  useEffect(() => {
    if (!next) return
    const { id, file, from, to, options } = next
    update(id, { status: 'working', message: 'Starting', ratio: undefined })
    // An engine that is still loading after Stop must not write on the row.
    const report = (message: string, ratio?: number) =>
      setItems((all) => all.map((i) => (i.id === id && i.status === 'working' ? { ...i, message, ratio } : i)))
    convert(file, from, to, options, report)
      .then(({ docs, data }) => {
        const name = docs.length > 1 ? `${baseName(file.name)}-${to}.zip` : docs[0].name
        update(id, {
          status: 'done',
          results: { name, url: URL.createObjectURL(data), size: data.size, docs },
          message: docs.length > 1 ? `${docs.length} files in a ZIP` : undefined,
        })
      })
      .catch((e: Error) =>
        update(id, e.name === 'AbortError' ? { status: 'ready', message: undefined } : { status: 'failed', message: e.message }),
      )
  }, [next?.id])

  useEffect(() => {
    // Leaving mid-conversion loses the work.
    if (!busy) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [busy])

  useEffect(() => {
    let depth = 0
    const over = (e: DragEvent) => e.preventDefault()
    const enter = () => setDragging(++depth > 0)
    const leave = () => setDragging(--depth > 0)
    const drop = (e: DragEvent) => {
      e.preventDefault()
      depth = 0
      setDragging(false)
      add(e.dataTransfer?.files ?? [])
    }
    const paste = (e: ClipboardEvent) => add(e.clipboardData?.files ?? [])
    const events = { dragover: over, dragenter: enter, dragleave: leave, drop, paste } as unknown as Record<string, EventListener>
    for (const [name, handler] of Object.entries(events)) addEventListener(name, handler)
    return () => {
      for (const [name, handler] of Object.entries(events)) removeEventListener(name, handler)
    }
  }, [])

  const usable = items.filter((i) => canRead(i.from))
  const pending = usable.filter((i) => i.to && (i.status === 'ready' || i.status === 'failed'))
  const done = items.filter((i) => i.results)
  const working = items.find((i) => i.status === 'working')
  const common = useMemo(
    () => usable.map((i) => targets(i.from)).reduce<string[] | null>((a, b) => (a ? a.filter((f) => b.includes(f)) : b), null) ?? [],
    [usable.map((i) => i.from).join()],
  )
  const single = usable.length && usable.every((i) => i.to === usable[0].to) ? usable[0].to : ''
  const picked = items.find((i) => i.id === picking)

  const start = () =>
    setItems((all) => all.map((i) => (pending.some((p) => p.id === i.id) ? { ...i, status: 'queued', message: 'Waiting' } : i)))
  const stop = () => {
    setItems((all) => all.map((i) => (i.status === 'queued' ? { ...i, status: 'ready', message: undefined } : i)))
    cancel()
  }
  const downloadAll = async () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(await zip(done.flatMap((i) => i.results!.docs)))
    link.download = 'transformr.zip'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  }

  return (
    <div class="shell">
      <aside class={menu ? 'sidebar open' : 'sidebar'}>
        <div class="brand"><img src="./icon.svg" alt="" width="20" height="20" />Transformr</div>
        <nav aria-label="Formats">
          <button class="row" aria-current={!category || undefined} onClick={() => (setCategory(''), setMenu(false))}>
            <Icon node={LayoutGrid} />All formats
          </button>
          {Object.keys(CATEGORIES).map((name) => (
            <button class="row" key={name} aria-current={category === name || undefined}
              onClick={() => (setCategory(name), setMenu(false))}>
              <Icon node={ICONS[name]} />{name}
            </button>
          ))}
        </nav>
        <button class="row about" onClick={() => (setAbout(true), setMenu(false))}><Icon node={Info} />About</button>
        <p class="note">Conversions run on this device. Your files are never uploaded.</p>
      </aside>
      {menu && <button class="scrim" aria-label="Close menu" onClick={() => setMenu(false)} />}

      <main>
        <header>
          <button class="ghost icon menu" aria-label="Open menu" onClick={() => setMenu(true)}><Icon node={Menu} /></button>
          <span>{items.length ? `${items.length} ${items.length === 1 ? 'file' : 'files'}` : 'New conversion'}</span>
          <span class="spacer" />
          {done.length > 1 && <button class="outline" onClick={downloadAll}><Icon node={Download} />Download all</button>}
          {items.length > 0 && !busy && (
            <button class="ghost" onClick={() => (items.forEach(forget), setItems([]))}>Clear</button>
          )}
        </header>

        <div class="scroll">
          <div class="column">
            {!items.length && <h1>{category ? `Convert ${TITLES[category]}` : 'Convert files without uploading them'}</h1>}
            <section class={dragging ? 'composer dragging' : 'composer'} aria-label="Files to convert">
              {items.length ? (
                <ul>
                  {items.map((item) => (
                    <Row key={item.id} item={item} open={open === item.id}
                      onPick={() => setPicking(item.id)}
                      onToggle={() => setOpen(open === item.id ? null : item.id)}
                      onRemove={() => remove(item)}
                      onRetry={() => update(item.id, { status: 'queued', message: 'Waiting' })}
                      onOptions={(options) => {
                        forget(item)
                        update(item.id, { options, status: 'ready', results: undefined, message: undefined })
                      }}
                      similar={items.filter((i) => i.id !== item.id && i.from === item.from && i.to === item.to && !busy).length}
                      onShare={() => setItems((all) => all.map((i) => {
                        if (i.id === item.id || i.from !== item.from || i.to !== item.to) return i
                        forget(i)
                        return { ...i, options: item.options, status: 'ready', results: undefined, message: undefined }
                      }))}
                    />
                  ))}
                </ul>
              ) : (
                <button class="drop" onClick={() => input.current!.click()}>
                  {dragging ? 'Release to add these files' : 'Drop files here, paste them, or click to browse'}
                </button>
              )}
              <div class="toolbar">
                <input ref={input} type="file" multiple hidden aria-label="Choose files"
                  onChange={(e) => (add(e.currentTarget.files ?? []), (e.currentTarget.value = ''))} />
                <button class="ghost" onClick={() => input.current!.click()}><Icon node={Plus} />Add files</button>
                {usable.length > 1 && (
                  <button class="ghost" disabled={busy || !common.length} onClick={() => setPicking('all')}
                    title={common.length ? undefined : 'These files have no output format in common'}>
                    {single ? <>All to <span class="format-name">{single}</span></> : 'Convert all to'}<Icon node={ChevronDown} />
                  </button>
                )}
                <span class="spacer" />
                {busy
                  ? <button class="send stop" aria-label="Stop" onClick={stop}><Icon node={Square} /></button>
                  : <button class="send" aria-label="Convert" disabled={!pending.length} onClick={start}><Icon node={ArrowUp} /></button>}
              </div>
            </section>
            <p class="sr" role="status">
              {working ? `Converting ${working.file.name}` : done.length ? `${done.length} of ${items.length} converted` : ''}
            </p>
            {(!items.length || category) && <Formats category={category} />}
          </div>
        </div>
      </main>

      {about && <About onClose={() => setAbout(false)} />}
      {picking !== null && (
        <Picker formats={picked ? targets(picked.from) : common} current={picked ? picked.to : single}
          title={picked ? `Convert ${picked.file.name} to` : 'Convert all files to'} onChoose={choose} onClose={() => setPicking(null)} />
      )}
    </div>
  )
}

function Row({ item, open, similar, onPick, onToggle, onRemove, onRetry, onOptions, onShare }: {
  item: Item; open: boolean; similar: number
  onPick(): void; onToggle(): void; onRemove(): void; onRetry(): void; onOptions(options: Options): void; onShare(): void
}) {
  const active = item.status === 'working' || item.status === 'queued'
  const adjustable = item.to && fieldsFor(item.from, item.to, item.options).length > 0
  const changed = Object.values(item.options).some(Boolean)
  return (
    <li class={item.status}>
      <div class="file">
        <span class="badge">{item.from || '?'}</span>
        <div class="name">
          <span title={item.file.name}>{item.file.name}</span>
          <small>
            {item.status === 'done' && <><Icon node={Check} size={12} />{size(item.file.size)} to {size(item.results!.size)}{item.message && `, ${item.message}`}</>}
            {item.status === 'failed' && <><Icon node={CircleAlert} size={12} />{item.message}</>}
            {active && item.message}
            {item.status === 'ready' && size(item.file.size)}
          </small>
        </div>
        {item.results && (
          <a class="primary" href={item.results.url} download={item.results.name}><Icon node={Download} />Download</a>
        )}
        {canRead(item.from) && (
          <button class={item.to ? 'outline format-name' : 'outline'} disabled={active} onClick={onPick} aria-label={item.to ? `Output format: ${item.to}` : undefined}>
            {item.to || 'Choose format'}<Icon node={ChevronDown} />
          </button>
        )}
        {adjustable ? (
          <button class={changed ? 'ghost icon changed' : 'ghost icon'} disabled={active} aria-expanded={open} aria-label="Options" title="Options" onClick={onToggle}>
            <Icon node={SlidersHorizontal} />
          </button>
        ) : <span class="icon" />}
        <button class="ghost icon" aria-label={`Remove ${item.file.name}`} title="Remove" onClick={onRemove}><Icon node={X} /></button>
      </div>
      {item.status === 'failed' && item.message?.endsWith(UNREACHABLE) && (
        <p class="fallback">
          <button class="outline" onClick={onRetry}>Try again</button>
          <span>
            Or convert without this site: <a href={`${repository}/releases`} target="_blank" rel="noreferrer">get the desktop app</a>{' '}
            or <a href={`${repository}#host-it`} target="_blank" rel="noreferrer">host your own copy</a>.
          </span>
        </p>
      )}
      {item.status === 'working' && (
        <progress aria-label={`Converting ${item.file.name}`} value={item.ratio} max={1} />
      )}
      {open && adjustable && !active && (
        <>
          <OptionsPanel id={item.id} from={item.from} to={item.to} options={item.options} onChange={onOptions} />
          {similar > 0 && changed && (
            <button class="outline share" onClick={onShare}>
              Use for {similar} other {item.from.toUpperCase()} {similar === 1 ? 'file' : 'files'}
            </button>
          )}
        </>
      )}
    </li>
  )
}

function Picker({ formats, current, title, onChoose, onClose }: {
  formats: string[]; current: string; title: string; onChoose(to: string): void; onClose(): void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  useEffect(() => dialog.current!.showModal(), [])
  const search = query.trim().toLowerCase().replace(/^\./, '')
  // A format such as GIF belongs to two groups: list it once, in the first.
  const seen = new Set<string>()
  const groups = Object.entries({ ...CATEGORIES, Other: formats.filter((f) => !categoryOf(f)) })
    .map(([name, all]) => [name, all.filter((f) => formats.includes(f) && f.includes(search) && !seen.has(f) && seen.add(f))] as const)
    .filter(([, matches]) => matches.length)
  const first = groups.flatMap(([, matches]) => matches).find((f) => f === search) ?? groups[0]?.[1][0]
  return (
    <dialog ref={dialog} aria-label={title} onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()}>
      <form onSubmit={(e) => (e.preventDefault(), first && onChoose(first))}>
        <Icon node={Search} />
        <input autofocus placeholder="Search formats" aria-label="Search formats" value={query} autocomplete="off"
          onInput={(e) => setQuery(e.currentTarget.value)} />
      </form>
      <div class="groups">
        {groups.map(([name, matches]) => (
          <section key={name}>
            <h2>{name}</h2>
            <div class="grid">
              {matches.map((f) => (
                <button key={f} class={search && f === first ? 'format hit' : 'format'} aria-pressed={f === current} onClick={() => onChoose(f)}>{f}</button>
              ))}
            </div>
          </section>
        ))}
        {!groups.length && <p class="empty">This file cannot become “{query}”.</p>}
      </div>
    </dialog>
  )
}

function Formats({ category }: { category: string }) {
  const shown = category ? [category] : Object.keys(CATEGORIES)
  return (
    <div class="formats">
      {shown.map((name) => {
        const all = CATEGORIES[name].filter((f) => canRead(f) || canWrite(f))
        const lists: [string, string[]][] = [
          ['Read and write', all.filter((f) => canRead(f) && canWrite(f))],
          ['Read only', all.filter((f) => canRead(f) && !canWrite(f))],
          ['Write only', all.filter((f) => !canRead(f))],
        ]
        return (
          <section key={name}>
            <h2><Icon node={ICONS[name]} />{name}</h2>
            {category
              ? lists.filter(([, list]) => list.length).map(([label, list]) => (
                <div class="list" key={label}><h3>{label}</h3><p>{list.map((f) => <code key={f}>{f}</code>)}</p></div>
              ))
              : <p class="summary">{all.slice(0, 10).join(', ')}{all.length > 10 && ` and ${all.length - 10} more`}</p>}
          </section>
        )
      })}
    </div>
  )
}

const start = () => render(<App />, document.getElementById('app')!)

if (import.meta.env.PROD && location.protocol.startsWith('http') && 'serviceWorker' in navigator) {
  const ready = navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready)
  // On hosts that cannot set headers, the service worker isolates and protects the page from the second load on.
  // Reload before showing anything, so no conversion starts without that.
  if (crossOriginIsolated || sessionStorage.isolated) start()
  else ready.then(() => {
    sessionStorage.isolated = '1'
    location.reload()
  }).catch(start)
} else start()
