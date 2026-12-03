// Rig build of the REAL renderer (src/renderer of this repo, unmodified)
// into tools/renderer-rig/.out/. Mirrors what electron-vite 2.3.0 does for the
// renderer in a production build (node_modules/electron-vite/dist/chunks/
// lib-BmEkZIgk.mjs:486-520): base './', target chrome124 (Electron 30),
// modulePreload polyfill off, minify off, plugin-react. The app's own
// electron.vite.config.ts adds no alias and no define for the renderer.
//
//   JT_HARNESS_PROFILING=1  → react-dom is the profiling build (dist-prof/)
//
// Nothing is written inside the worktree: outDir, cacheDir and envDir are here.
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const WORKTREE = process.env.JT_WORKTREE || join(here, '..', '..')   // the repo this rig lives in
const require = createRequire(join(WORKTREE, 'package.json'))
const reactPlugin = require('@vitejs/plugin-react')
const react = reactPlugin.default ?? reactPlugin
const profiling = process.env.JT_HARNESS_PROFILING === '1'

export default {
  mode: 'production',
  root: join(WORKTREE, 'src/renderer'),
  base: './',
  cacheDir: join(here, '.out', '.vite-cache'),
  envDir: join(here, 'fixtures', 'empty-env'),
  envPrefix: ['RENDERER_VITE_', 'VITE_'],
  publicDir: false,
  logLevel: 'info',
  plugins: [react()],
  resolve: {
    alias: profiling
      ? [{ find: /^react-dom$/, replacement: join(WORKTREE, 'node_modules/react-dom/profiling.js') }]
      : [],
  },
  build: {
    outDir: join(here, '.out', profiling ? 'dist-prof' : 'dist'),
    emptyOutDir: true,
    target: 'chrome124',
    modulePreload: { polyfill: false },
    reportCompressedSize: false,
    minify: false,
    rollupOptions: { input: join(WORKTREE, 'src/renderer/index.html') },
  },
}
