/** Follows the system unless the user picked light or dark. index.html applies the same choice before the first paint. */
export type Theme = '' | 'light' | 'dark'

export function applyTheme(theme: Theme) {
  if (theme) localStorage.setItem('theme', theme)
  else localStorage.removeItem('theme')
  document.documentElement.style.colorScheme = theme
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]'))
    meta.content = theme ? (theme === 'dark' ? '#000000' : '#fafafa') : meta.media.includes('dark') ? '#000000' : '#fafafa'
}
