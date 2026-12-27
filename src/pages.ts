import { t } from './i18n.ts'

/** Turns "1-3, 7" into zero-based page indexes. Empty means every page. */
export function pageList(range: string | undefined, count: number): number[] {
  if (!range?.trim()) return Array.from({ length: count }, (_, i) => i)
  const pages = range.split(',').flatMap((part) => {
    const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+)?)?$/)
    if (!match) throw new Error(t('“{range}” is not a page range. Try 1-3, 7.', { range }))
    const first = Number(match[1])
    const last = match[2] ? Number(match[2]) : part.includes('-') ? count : first
    return Array.from({ length: Math.max(0, Math.min(last, count) - first + 1) }, (_, i) => first + i - 1)
  })
  const valid = pages.filter((p) => p >= 0)
  if (!valid.length) throw new Error(t('This file has {count} pages, so “{range}” selects none.', { count, range: range! }))
  return valid
}
