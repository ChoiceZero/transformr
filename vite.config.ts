import { defineConfig } from 'vite'
import { licenses } from './licenses/plugin.ts'

// LibreOffice needs SharedArrayBuffer, which browsers only allow on isolated pages.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

const { main, worker } = licenses()

export default defineConfig({
  plugins: [main],
  base: './',
  worker: { format: 'es', plugins: worker },
  build: {
    target: 'esnext',
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        // Tesseract finds language files by name, so theirs stay unhashed.
        assetFileNames: (asset) =>
          asset.names[0]?.includes('traineddata') ? 'assets/ocr/[name][extname]' : 'assets/[name]-[hash][extname]',
      },
    },
  },
  server: { headers },
  // Workers do not inherit the policy in index.html. This keeps them from reaching other servers too. The font engine needs eval.
  preview: { headers: { ...headers, 'Content-Security-Policy': "default-src 'self' blob: data: 'unsafe-inline' 'unsafe-eval'" } },
  // Pre-bundling breaks the `new URL('./x.wasm', import.meta.url)` lookups in these.
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', 'mupdf', '7z-wasm', '@imagemagick/magick-wasm'] },
})
