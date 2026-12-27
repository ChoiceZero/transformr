import { t } from './i18n'
import { PRIVACY } from './privacy-text'
import { Sheet } from './sheet'

export function Privacy({ onClose }: { onClose(): void }) {
  return (
    <Sheet title={t('Privacy')} onClose={onClose}>
      <p>{t('This is a summary of what the app does with data. It is not legal advice.')}</p>
      {PRIVACY.map(([heading, text]) => (
        <section key={heading}>
          <h3>{t(heading)}</h3>
          <p>{t(text)}</p>
        </section>
      ))}
    </Sheet>
  )
}
