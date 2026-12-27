import { useEffect, useState } from 'preact/hooks'
import { author, funding, homepage, repository, version } from '../package.json'
import { t } from './i18n'
import { Sheet } from './sheet'
import { newer, type Release } from './update'

type License = { name: string; version: string; license: string; url: string; text: string }

/** The desktop app answers this request with the releases on GitHub. The page itself may not contact GitHub. */
export const latestRelease = async () => {
  const response = await fetch('./releases.json')
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return newer(version, (await response.json()) as Release[])
}
export const DESKTOP = location.protocol === 'app:'

const External = ({ href, children }: { href: string; children: string }) =>
  <a href={href} target="_blank" rel="noreferrer">{children}</a>

export function About({ report, onPrivacy, onClose }: { report: string; onPrivacy(): void; onClose(): void }) {
  const [licenses, setLicenses] = useState<License[]>([])
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState('')
  useEffect(() => {
    // Written by the build, so the development server has none.
    fetch('./licenses.json').then((response) => response.json()).then(setLicenses, () => setFailed(true))
  }, [])
  // The sentence has two parts that are not plain text: the heart, and the place.
  // Other languages put their own preposition into the place.
  const [before, after] = t('Developed with {love} in {place}', { place: t('the Basque Country, Spain') }).split('{love}')
  return (
    <Sheet title={t('About Transformr')} onClose={onClose} heading={
      <>
        <img src="./icon.svg" alt="" width="40" height="40" />
        <div>
          <h2>Transformr</h2>
          <p>{t('Version {version}', { version })}</p>
        </div>
      </>
    }>
      <p>{t('Convert files on your own machine, without uploading them.')}</p>
      <p class="links">
        <External href={homepage}>{t('Website')}</External>
        <External href={repository}>{t('Source code')}</External>
        <External href={`${repository}/releases`}>{t('Changelog')}</External>
        <External href={report}>{t('Report a bug')}</External>
        <button class="link" onClick={onPrivacy}>{t('Privacy')}</button>
      </p>
      {DESKTOP && <Updates />}
      <section>
        <h2>{t('Developer')}</h2>
        <p><External href={author.url}>{author.name}</External></p>
      </section>
      <section>
        <h2>{t('Support the project')}</h2>
        <p class="links">{funding.map(({ type, url }) => <External key={url} href={url}>{type}</External>)}</p>
      </section>
      <p class="license">{t('Free software under the GNU General Public License, version 3 or later. You may use, change and share it. It comes with no warranty.')}</p>
      <section>
        <h2>{t('Open source licenses')}</h2>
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
        {failed && <p class="empty">{t('Could not load the licenses. Connect to the site once and try again.')}</p>}
      </section>
      <p class="license made">{before}<span role="img" aria-label={t('love')}>❤️</span>{after}</p>
    </Sheet>
  )
}

function Updates() {
  const [status, setStatus] = useState<Release | string>('')
  const [daily, setDaily] = useState(!!localStorage.getItem('updates'))
  const check = () => latestRelease().then(
    (release) => setStatus(release ?? t('You have the latest version.')),
    () => setStatus(t('Could not check for updates.')),
  )
  return (
    <div class="links">
      <button class="outline" onClick={check}>{t('Check for updates')}</button>
      <label class="toggle">
        <input type="checkbox" checked={daily} onChange={(e) => {
          if (e.currentTarget.checked) localStorage.setItem('updates', 'daily')
          else localStorage.removeItem('updates')
          setDaily(e.currentTarget.checked)
        }} />
        {t('Check once a day')}
      </label>
      <span role="status">
        {typeof status === 'string' ? status : <External href={status.html_url}>{t('Version {version} is available.', { version: status.tag_name })}</External>}
      </span>
    </div>
  )
}
