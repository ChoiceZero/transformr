import { defineConfig } from 'vite'

// LibreOffice needs SharedArrayBuffer, which browsers only allow on isolated pages.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineConfig({
  base: './',
  worker: { format: 'es' },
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
  preview: { headers },
  // Pre-bundling breaks the `new URL('./x.wasm', import.meta.url)` lookups in these.
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', 'mupdf', '7z-wasm', '@imagemagick/magick-wasm'] },
})
