import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import pkg from './package.json'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The app's version, stamped at build time from the one place it is declared.
  // `src/lib/app-version.ts` is the only reader; `package.json` is the only
  // source, so the settings window's version line, the desktop bundle and the
  // installer all carry the same number.
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
})
