import '@fontsource-variable/inter/index.css'
import './style.css'
import {
  Archive, ArrowUp, BookOpen, Check, ChevronDown, Download, FileText, Image, Info, LayoutGrid, Menu, Music, Plus,
  Presentation, Search, SlidersHorizontal, Square, Table, Type, Video, X, PenTool, CircleAlert, CircleQuestionMark, Box, Eye,
  type IconNode,
} from 'lucide'
import { render } from 'preact'
import { useEffect, useErrorBoundary, useMemo, useRef, useState } from 'preact/hooks'
import { repository, version } from '../package.json'
import { About, DESKTOP, latestRelease } from './about'
import { cancel, convert, zip } from './convert'
import { baseName, canRead, canWrite, CATEGORIES, categoryOf, extension, targets } from './formats'
import { Help } from './help'
import { LOCALES, locale, preferredLocale, setLocale, t } from './i18n'
import { Icon } from './icons'
import { unreachable } from './load'
import { MODELS } from './model'
import { fieldsFor, keepValid, OptionsPanel } from './options'
import { Privacy } from './privacy'
import { applyTheme, type Theme } from './theme'
import type { Doc, Options } from './types'
import { Viewer, type Model } from './viewer'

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
  Archive, Font: Type, '3D model': Box,
}
const TITLES: Record<string, string> = {
  Image: 'Convert images', Video: 'Convert video', Audio: 'Convert audio', Document: 'Convert documents',
  Spreadsheet: 'Convert spreadsheets', Presentation: 'Convert presentations', Ebook: 'Convert ebooks',
  Vector: 'Convert vector art', Archive: 'Convert archives', Font: 'Convert fonts', '3D model': 'Convert 3D models',
}

setLocale(preferredLocale(localStorage.getItem('language'), navigator.languages))
document.documentElement.lang = locale()
applyTheme((localStorage.getItem('theme') ?? '') as Theme)

/** A prefilled report the user reads and sends. No file names or error texts: issues are public. */
const bugReport = (about = '') => `${repository}/issues/new?${new URLSearchParams({
  labels: 'bug',
  body: `**What happened?**\n\n\n**What did you expect?**\n\n\n---\nVersion ${version}${about && `, ${about}`}\n${navigator.userAgent}`,
})}`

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
  const [viewing, setViewing] = useState<Model>()
  const [dragging, setDragging] = useState(false)
  const [menu, setMenu] = useState(false)
  const [page, setPage] = useState<'about' | 'help' | 'privacy' | ''>('')
  const [language, setLanguage] = useState(locale())
  const [theme, setTheme] = useState((localStorage.getItem('theme') ?? '') as Theme)
  const [online, setOnline] = useState(navigator.onLine)
  const [release, setRelease] = useState<{ tag_name: string; html_url: string }>()
  const [zipFailed, setZipFailed] = useState(false)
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
        message: known ? undefined : from ? t('{type} files are not supported', { type: from.toUpperCase() }) : t('This file has no extension, so its format is unknown'),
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
    update(id, { status: 'working', message: t('Starting'), ratio: undefined })
    // An engine that is still loading after Stop must not write on the row.
    const report = (message: string, ratio?: number) =>
      setItems((all) => all.map((i) => (i.id === id && i.status === 'working' ? { ...i, message, ratio } : i)))
    convert(file, from, to, options, report)
      .then(({ docs, data }) => {
        const name = docs.length > 1 ? `${baseName(file.name)}-${to}.zip` : docs[0].name
        update(id, {
          status: 'done',
          results: { name, url: URL.createObjectURL(data), size: data.size, docs },
          message: docs.length > 1 ? t('{n} files in a ZIP', { n: docs.length }) : undefined,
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
    const change = () => setOnline(navigator.onLine)
    addEventListener('online', change)
    addEventListener('offline', change)
    // Off unless the user turned it on in About.
    const checked = Number(localStorage.getItem('checked'))
    if (DESKTOP && localStorage.getItem('updates') && Date.now() - checked > 86_400_000) {
      localStorage.setItem('checked', String(Date.now()))
      latestRelease().then(setRelease, () => {})
    }
  }, [])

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
  const failed = items.findLast((i) => i.status === 'failed' && i.to)
  const common = useMemo(
    () => usable.map((i) => targets(i.from)).reduce<string[] | null>((a, b) => (a ? a.filter((f) => b.includes(f)) : b), null) ?? [],
    [usable.map((i) => i.from).join()],
  )
  const single = usable.length && usable.every((i) => i.to === usable[0].to) ? usable[0].to : ''
  const picked = items.find((i) => i.id === picking)

  const start = () =>
    setItems((all) => all.map((i) => (pending.some((p) => p.id === i.id) ? { ...i, status: 'queued', message: t('Waiting') } : i)))
  const stop = () => {
    setItems((all) => all.map((i) => (i.status === 'queued' ? { ...i, status: 'ready', message: undefined } : i)))
    cancel()
  }
  const downloadAll = async () => {
    const data = await zip(done.flatMap((i) => i.results!.docs)).catch((e) => console.error(e))
    setZipFailed(!data)
    if (!data) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(data)
    link.download = 'transformr.zip'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  }

  return (
    <div class="shell">
      <aside class={menu ? 'sidebar open' : 'sidebar'}>
        <div class="brand"><img src="./icon.svg" alt="" width="20" height="20" />Transformr</div>
        <nav aria-label={t('Formats')}>
          <button class="row" aria-current={!category || undefined} onClick={() => (setCategory(''), setMenu(false))}>
            <Icon node={LayoutGrid} />{t('All formats')}
          </button>
          {Object.keys(CATEGORIES).map((name) => (
            <button class="row" key={name} aria-current={category === name || undefined}
              onClick={() => (setCategory(name), setMenu(false))}>
              <Icon node={ICONS[name]} />{t(name)}
            </button>
          ))}
        </nav>
        <div class="settings">
          <label>{t('Theme')}
            <select value={theme} onChange={(e) => {
              const next = e.currentTarget.value as Theme
              applyTheme(next)
              setTheme(next)
            }}>
              <option value="">{t('System')}</option>
              <option value="light">{t('Light')}</option>
              <option value="dark">{t('Dark')}</option>
            </select>
          </label>
          <label>{t('Language')}
            <select value={language} onChange={(e) => {
              const next = e.currentTarget.value
              localStorage.setItem('language', next)
              setLocale(next)
              document.documentElement.lang = next
              setLanguage(next)
            }}>
              {Object.entries(LOCALES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
        </div>
        <button class="row" onClick={() => (setPage('help'), setMenu(false))}><Icon node={CircleQuestionMark} />{t('Help')}</button>
        <button class="row" onClick={() => (setPage('about'), setMenu(false))}><Icon node={Info} />{t('About')}</button>
        <p class="note">{t('Conversions run on this device. Your files are never uploaded.')}</p>
      </aside>
      {menu && <button class="scrim" aria-label={t('Close menu')} onClick={() => setMenu(false)} />}

      <main>
        <header>
          <button class="ghost icon menu" aria-label={t('Open menu')} onClick={() => setMenu(true)}><Icon node={Menu} /></button>
          <span>{items.length ? (items.length === 1 ? t('1 file') : t('{n} files', { n: items.length })) : t('New conversion')}</span>
          <span class="spacer" />
          {done.length > 1 && <button class="outline" onClick={downloadAll}><Icon node={Download} />{t('Download all')}</button>}
          {items.length > 0 && !busy && (
            <button class="ghost" onClick={() => (items.forEach(forget), setItems([]))}>{t('Clear')}</button>
          )}
        </header>
        {!online && <p class="notice" role="status">{t('Offline. Engines you have used before still work.')}</p>}
        {zipFailed && done.length > 1 && <p class="notice" role="alert">{t('These results do not fit in one ZIP. Download them one by one.')}</p>}
        {release && (
          <p class="notice" role="status">
            <a href={release.html_url} target="_blank" rel="noreferrer">{t('Version {version} is available.', { version: release.tag_name })}</a>
          </p>
        )}

        <div class="scroll">
          <div class="column">
            {!items.length && <h1>{t(category ? TITLES[category] : 'Convert files without uploading them')}</h1>}
            <section class={dragging ? 'composer dragging' : 'composer'} aria-label={t('Files to convert')}>
              {items.length ? (
                <ul>
                  {items.map((item) => (
                    <Row key={item.id} item={item} open={open === item.id}
                      onPick={() => setPicking(item.id)}
                      onView={setViewing}
                      onToggle={() => setOpen(open === item.id ? null : item.id)}
                      onRemove={() => remove(item)}
                      onRetry={() => update(item.id, { status: 'queued', message: t('Waiting') })}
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
                  {dragging ? t('Release to add these files') : t('Drop files here, paste them, or click to browse')}
                </button>
              )}
              <div class="toolbar">
                <input ref={input} type="file" multiple hidden aria-label={t('Choose files')}
                  onChange={(e) => (add(e.currentTarget.files ?? []), (e.currentTarget.value = ''))} />
                <button class="ghost" onClick={() => input.current!.click()}><Icon node={Plus} />{t('Add files')}</button>
                {usable.length > 1 && (
                  <button class="ghost" disabled={busy || !common.length} onClick={() => setPicking('all')}
                    title={common.length ? undefined : t('These files have no output format in common')}>
                    {single ? <>{t('All to')} <span class="format-name">{single}</span></> : t('Convert all to')}<Icon node={ChevronDown} />
                  </button>
                )}
                <span class="spacer" />
                {busy
                  ? <button class="send stop" aria-label={t('Stop')} onClick={stop}><Icon node={Square} /></button>
                  : <button class="send" aria-label={t('Convert')} disabled={!pending.length} onClick={start}><Icon node={ArrowUp} /></button>}
              </div>
            </section>
            <p class="sr" role="status">
              {working ? t('Converting {name}', { name: working.file.name }) : done.length ? t('{done} of {total} converted', { done: done.length, total: items.length }) : ''}
            </p>
            {(!items.length || category) && <Formats category={category} />}
          </div>
        </div>
      </main>

      {viewing && <Viewer model={viewing} onClose={() => setViewing(undefined)} />}
      {page === 'help' && <Help onClose={() => setPage('')} />}
      {page === 'privacy' && <Privacy onClose={() => setPage('')} />}
      {page === 'about' && (
        <About report={bugReport(failed && t('{from} to {to}', { from: failed.from, to: failed.to }))}
          onPrivacy={() => setPage('privacy')} onClose={() => setPage((open) => (open === 'about' ? '' : open))} />
      )}
      {picking !== null && (
        <Picker formats={picked ? targets(picked.from) : common} current={picked ? picked.to : single}
          title={picked ? t('Convert {name} to', { name: picked.file.name }) : t('Convert all files to')} onChoose={choose} onClose={() => setPicking(null)} />
      )}
    </div>
  )
}

function Row({ item, open, similar, onPick, onView, onToggle, onRemove, onRetry, onOptions, onShare }: {
  item: Item; open: boolean; similar: number
  onView(model: Model): void
  onPick(): void; onToggle(): void; onRemove(): void; onRetry(): void; onOptions(options: Options): void; onShare(): void
}) {
  const active = item.status === 'working' || item.status === 'queued'
  const adjustable = item.to && fieldsFor(item.from, item.to, item.options).length > 0
  const changed = Object.values(item.options).some(Boolean)
  // The result if there is one, or else the file itself when it already is a model.
  const model: Model | undefined = item.results && MODELS.includes(item.to)
    ? { name: item.results.name, format: item.to, data: item.results.docs[0].data }
    : MODELS.includes(item.from) ? { name: item.file.name, format: item.from, data: item.file } : undefined
  return (
    <li class={item.status}>
      <div class="file">
        <span class="badge">{item.from || '?'}</span>
        <div class="name">
          <span title={item.file.name}>{item.file.name}</span>
          <small>
            {item.status === 'done' && <><Icon node={Check} size={12} />{t('{from} to {to}', { from: size(item.file.size), to: size(item.results!.size) })}{item.message && `, ${item.message}`}</>}
            {item.status === 'failed' && <><Icon node={CircleAlert} size={12} />{item.message}</>}
            {active && item.message}
            {item.status === 'ready' && size(item.file.size)}
          </small>
        </div>
        {model && (
          <button class="ghost icon" aria-label={t('Preview {name}', { name: model.name })} title={t('Preview')} onClick={() => onView(model)}>
            <Icon node={Eye} />
          </button>
        )}
        {item.results && (
          <a class="primary" href={item.results.url} download={item.results.name}><Icon node={Download} />{t('Download')}</a>
        )}
        {canRead(item.from) && (
          <button class={item.to ? 'outline format-name' : 'outline'} disabled={active} onClick={onPick} aria-label={item.to ? t('Output format: {format}', { format: item.to }) : undefined}>
            {item.to || t('Choose format')}<Icon node={ChevronDown} />
          </button>
        )}
        {adjustable ? (
          <button class={changed ? 'ghost icon changed' : 'ghost icon'} disabled={active} aria-expanded={open} aria-label={t('Options')} title={t('Options')} onClick={onToggle}>
            <Icon node={SlidersHorizontal} />
          </button>
        ) : <span class="icon" />}
        <button class="ghost icon" aria-label={t('Remove {name}', { name: item.file.name })} title={t('Remove')} onClick={onRemove}><Icon node={X} /></button>
      </div>
      {item.status === 'failed' && unreachable(item.message) && (
        <p class="fallback">
          <button class="outline" onClick={onRetry}>{t('Try again')}</button>
          <span>
            {t('Or convert without this site:')}{' '}
            <a href={`${repository}/releases`} target="_blank" rel="noreferrer">{t('get the desktop app')}</a>{' · '}
            <a href={`${repository}#host-it`} target="_blank" rel="noreferrer">{t('host your own copy')}</a>
          </span>
        </p>
      )}
      {item.status === 'working' && (
        <progress aria-label={t('Converting {name}', { name: item.file.name })} value={item.ratio} max={1} />
      )}
      {open && adjustable && !active && (
        <>
          <OptionsPanel id={item.id} from={item.from} to={item.to} options={item.options} onChange={onOptions} />
          {similar > 0 && changed && (
            <button class="outline share" onClick={onShare}>
              {similar === 1 ? t('Use for 1 other {type} file', { type: item.from.toUpperCase() }) : t('Use for {n} other {type} files', { n: similar, type: item.from.toUpperCase() })}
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
        <input autofocus placeholder={t('Search formats')} aria-label={t('Search formats')} value={query} autocomplete="off"
          onInput={(e) => setQuery(e.currentTarget.value)} />
      </form>
      <div class="groups">
        {groups.map(([name, matches]) => (
          <section key={name}>
            <h2>{t(name)}</h2>
            <div class="grid">
              {matches.map((f) => (
                <button key={f} class={search && f === first ? 'format hit' : 'format'} aria-pressed={f === current} onClick={() => onChoose(f)}>{f}</button>
              ))}
            </div>
          </section>
        ))}
        {!groups.length && <p class="empty">{t('This file cannot become “{query}”.', { query })}</p>}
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
            <h2><Icon node={ICONS[name]} />{t(name)}</h2>
            {category
              ? lists.filter(([, list]) => list.length).map(([label, list]) => (
                <div class="list" key={label}><h3>{t(label)}</h3><p>{list.map((f) => <code key={f}>{f}</code>)}</p></div>
              ))
              : <p class="summary">{all.length > 10 ? t('{list} and {n} more', { list: all.slice(0, 10).join(', '), n: all.length - 10 }) : all.join(', ')}</p>}
          </section>
        )
      })}
    </div>
  )
}

/** The last resort: a crash shows what to do instead of a blank window. */
function Guard() {
  const [error] = useErrorBoundary((e) => console.error(e))
  if (!error) return <App />
  return (
    <main class="crash"><div role="alert">
      <h1>{t('Something went wrong')}</h1>
      <p>{t('Your files on this device are untouched. Reload the app and add them again.')}</p>
      <p class="links">
        <button class="outline" onClick={() => location.reload()}>{t('Reload')}</button>
        <a href={bugReport(error instanceof Error ? error.name : '')} target="_blank" rel="noreferrer">{t('Report a bug')}</a>
      </p>
    </div></main>
  )
}

const start = () => render(<Guard />, document.getElementById('app')!)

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
