// The interface language. Used by the page and by the conversion worker, which is told the language with each job.
import { STRINGS } from './strings.ts'

/** Each language by its own name, in the order of the columns in strings.ts after English. */
export const LOCALES: Record<string, string> = { en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', it: 'Italiano', pt: 'Português' }

let current = 'en'
export const locale = () => current
export const setLocale = (next: string) => void (current = next in LOCALES ? next : 'en')

/** The saved choice, or the first system language there is a translation for. */
export const preferredLocale = (saved: string | null, system: readonly string[]) =>
  [saved ?? '', ...system].map((l) => l.slice(0, 2).toLowerCase()).find((l) => l in LOCALES) ?? 'en'

const column = (language: string) => Object.keys(LOCALES).indexOf(language) - 1

/** Translates an English string and fills its {placeholders}. Text without a translation stays as it is. */
export function t(english: string, values: Record<string, string | number> = {}) {
  const text = STRINGS[english]?.[column(current)] ?? english
  return text.replace(/\{(\w+)\}/g, (all, name) => String(values[name] ?? all))
}

/** A string in every language. */
export const allOf = (english: string) => [english, ...(STRINGS[english] ?? [])]
