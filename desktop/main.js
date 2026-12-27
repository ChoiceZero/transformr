// Desktop shell: the same web build, served to a window from the app's own files.
import { app, BrowserWindow, dialog, net, protocol, shell } from 'electron'
import { join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = join(import.meta.dirname, '..', 'dist')
const origin = 'app://transformr'

// A real origin, unlike file://, so workers, WASM streaming and SharedArrayBuffer behave as on the web.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
])

function createWindow() {
  const window = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 380,
    minHeight: 480,
    title: 'Transformr',
    icon: join(root, 'icon-512.png'),
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => {
    if (!event.url.startsWith(origin)) event.preventDefault()
  })
  // The page objects to closing during a conversion. Browsers ask by themselves, Electron silently stays open.
  window.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question',
      message: 'Close Transformr?',
      detail: 'A conversion is still running and would be lost.',
      buttons: ['Keep converting', 'Close'],
      defaultId: 0,
      cancelId: 0,
    })
    if (choice === 1) event.preventDefault()
  })
  window.loadURL(`${origin}/index.html`)
}

app.whenReady().then(() => {
  protocol.handle('app', async (request) => {
    // Update checks: the page may only ask its own origin, so the shell asks GitHub for it, and only when told to.
    if (new URL(request.url).pathname === '/releases.json')
      return net.fetch('https://api.github.com/repos/ChoiceZero/transformr/releases')
        .catch(() => new Response(null, { status: 502 }))
    const path = normalize(join(root, decodeURIComponent(new URL(request.url).pathname)))
    if (!path.startsWith(root + sep)) return new Response(null, { status: 404 })
    const file = await net.fetch(pathToFileURL(path).href).catch(() => null)
    if (!file) return new Response(null, { status: 404 })
    const headers = new Headers(file.headers)
    headers.set('Cross-Origin-Opener-Policy', 'same-origin')
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp')
    // Workers do not inherit the policy in index.html. This keeps them from reaching other servers too. The font engine needs eval.
    headers.set('Content-Security-Policy', "default-src 'self' blob: data: 'unsafe-inline' 'unsafe-eval'")
    return new Response(file.body, { headers })
  })
  createWindow()
  app.on('activate', () => BrowserWindow.getAllWindows().length || createWindow())
})

app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit())
