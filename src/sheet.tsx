import { X } from 'lucide'
import type { ComponentChildren } from 'preact'
import { useEffect, useRef } from 'preact/hooks'
import { t } from './i18n'
import { Icon } from './icons'

/** A dialog with a title, such as Help. `heading` replaces the plain title. */
export function Sheet({ title, heading, onClose, children }: {
  title: string; heading?: ComponentChildren; onClose(): void; children: ComponentChildren
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current!.showModal(), [])
  return (
    <dialog ref={dialog} aria-label={title} onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()}>
      <header>
        {heading ?? <h2>{title}</h2>}
        <span class="spacer" />
        <button class="ghost icon" aria-label={t('Close')} onClick={onClose}><Icon node={X} /></button>
      </header>
      <div class="groups">{children}</div>
    </dialog>
  )
}
