import { X } from 'lucide'
import { useEffect, useRef, useState } from 'preact/hooks'
import { description, repository, version } from '../package.json'
import { Icon } from './icons'

type License = { name: string; version: string; license: string; url: string; text: string }

export function About({ onClose }: { onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [licenses, setLicenses] = useState<License[]>([])
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState('')
  useEffect(() => {
    dialog.current!.showModal()
    // Written by the build, so the development server has none.
    fetch('./licenses.json').then((response) => response.json()).then(setLicenses, () => setFailed(true))
  }, [])
  return (
    <dialog ref={dialog} aria-label="About Transformr" onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()}>
      <header>
        <img src="./icon.svg" alt="" width="40" height="40" />
        <div>
          <h2>Transformr</h2>
          <p>Version {version}</p>
        </div>
        <span class="spacer" />
        <button class="ghost icon" aria-label="Close" onClick={onClose}><Icon node={X} /></button>
      </header>
      <div class="groups">
        <p>{description}</p>
        <p class="license">
          Free software under the GNU General Public License, version 3 or later. You may use, change and share it. It
          comes with no warranty. <a href={repository} target="_blank" rel="noreferrer">Source code</a>
        </p>
        <section>
          <h2>Open source licenses</h2>
          {licenses.map(({ name, version, license, url, text }) => (
            <details key={name} onToggle={(e) => e.currentTarget.open && setOpen(name)} name="license">
              <summary>{name}<small>{version}</small><small>{license}</small></summary>
              {open === name && (
                <>
                  {url && <a href={url} target="_blank" rel="noreferrer">{url.replace('https://www.', '').replace('https://', '')}</a>}
                  <pre>{text}</pre>
                </>
              )}
            </details>
          ))}
          {failed && <p class="empty">Could not load the licenses. Connect to the site once and try again.</p>}
        </section>
      </div>
    </dialog>
  )
}
