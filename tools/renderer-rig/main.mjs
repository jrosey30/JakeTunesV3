// JakeTunes fluidity harness — Electron main.
//
// Boots the REAL renderer bundle (built from <worktree>/src/renderer, unmodified,
// into ./dist) in an invisible, never-focused window, against a fake
// window.electronAPI backed by fixtures (lib/backend.mjs). No JakeTunes
// main-process code is loaded: this file, lib/*, preload.cjs and page-agent.js
// are the whole process. The app name is 'jt-fluidity-harness' and userData is
// a folder beside this file, so the real app's data cannot be touched.
//
//   Electron main.mjs --library 15k --scenario scenarios/baseline.mjs [--build dist|dist-prof]
//                     [--label name] [--out dir] [--start-view home] [--art-delay ms]
//                     [--page-log] [--no-react-hook] [--max-seconds 300]
import { app, BrowserWindow, ipcMain, protocol, screen } from 'electron'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, resolve, isAbsolute } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import { createBackend } from './lib/backend.mjs'
import { createArtHandlers } from './lib/art.mjs'
import { createDriver } from './lib/driver.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const OUT = join(here, '.out')

// ── arguments ──
const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name)
  if (i < 0) return fallback
  const v = argv[i + 1]
  return v === undefined || v.startsWith('--') ? true : v
}
const LIB = String(arg('library', '15k'))
const libraryPath = /^\d+k$/.test(LIB) ? join(OUT, 'fixtures', `library-${LIB}.json`) : resolve(LIB)
const BUILD = String(arg('build', 'dist'))
const buildDir = isAbsolute(BUILD) ? BUILD : join(OUT, BUILD)
const scenarioArg = arg('scenario', null)
const scenarioPath = scenarioArg ? resolve(scenarioArg) : null
const LABEL = String(arg('label', `${scenarioPath ? scenarioPath.split('/').pop().replace(/\.mjs$/, '') : 'boot'}-${LIB}`))
const outDir = resolve(String(arg('out', join(OUT, 'results', LABEL))))
const MAX_SECONDS = Number(arg('max-seconds', 300))
const PAGE_LOG = !!arg('page-log', false)
const opts = {
  library: LIB, build: BUILD, label: LABEL,
  startView: String(arg('start-view', 'home')),
  artDelayMs: Number(arg('art-delay', 0)),
  reactHook: !arg('no-react-hook', false),
  clickHoldMs: Number(arg('click-hold', 40)),
  width: Number(arg('width', 1440)), height: Number(arg('height', 900)),
  shots: !!arg('shots', false),
}

// ── identity: never "JakeTunes" ──
app.setName('jt-renderer-rig')
app.setPath('userData', join(OUT, 'userdata'))
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('enable-precise-memory-info')
app.dock?.hide()

// Same privileges the app gives its schemes (src/main/index.ts:6266-6273).
protocol.registerSchemesAsPrivileged([
  { scheme: 'ipod-audio', privileges: { stream: true, bypassCSP: true, supportFetchAPI: true } },
  { scheme: 'album-art', privileges: { bypassCSP: true, supportFetchAPI: true } },
  { scheme: 'artist-image', privileges: { bypassCSP: true, supportFetchAPI: true } },
  { scheme: 'playlist-cover', privileges: { bypassCSP: true, supportFetchAPI: true } },
])

// Ten minutes of silent 8-bit mono WAV, with byte ranges.
function silence(req) {
  const wav = Buffer.alloc(44 + 8000 * 600, 128)
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34)
  wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.get('range') ?? '')
  const from = range ? Number(range[1]) : 0
  const to = range && range[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1
  const headers = { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-length': String(to - from + 1) }
  if (range) headers['content-range'] = `bytes ${from}-${to}/${wav.length}`
  return new Response(wav.subarray(from, to + 1), { status: range ? 206 : 200, headers })
}

const lines = []
const log = (msg) => { lines.push(msg); console.log(msg) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const watchdog = setTimeout(() => { console.error(`harness: run exceeded ${MAX_SECONDS}s — giving up`); app.exit(3) }, MAX_SECONDS * 1000)

app.whenReady().then(async () => {
  let code = 0
  let win = null
  try {
    if (!existsSync(libraryPath)) throw new Error(`no library fixture at ${libraryPath} — run: node tools/renderer-rig/make-fixture.mjs`)
    if (!existsSync(join(buildDir, 'index.html'))) throw new Error(`no renderer build at ${buildDir} — build it first (see README.md)`)
    mkdirSync(outDir, { recursive: true })

    const surface = JSON.parse(readFileSync(join(OUT, 'api-surface.json'), 'utf-8'))
    const backend = createBackend({
      surface, libraryPath, uiStatePath: resolve(String(arg('ui-state', join(here, 'fixtures', 'ui-state.json')))),
      artworkIndexPath: arg('art-index', null) ? resolve(String(arg('art-index'))) : null,
      stateDir: arg('state-dir', null) ? resolve(String(arg('state-dir'))) : null, startView: opts.startView, log,
    })
    ipcMain.on('harness:surface', (e) => { e.returnValue = backend.surfaceForPreload() })
    ipcMain.handle('harness:invoke', (_e, name, args) => backend.invoke(name, args))
    ipcMain.on('harness:send', (_e, name, args) => backend.send(name, args))

    const artStats = {}
    const art = createArtHandlers({ delayMs: opts.artDelayMs, stats: artStats })
    for (const [scheme, handler] of Object.entries(art)) protocol.handle(scheme, handler)

    // The harness's copy of the built page: one extra classic <script> (the page agent) ahead of the bundle.
    const html = readFileSync(join(buildDir, 'index.html'), 'utf-8')
    const agent = (opts.reactHook ? '' : 'window.__JT_NO_REACT_HOOK__ = true;\n') + readFileSync(join(here, 'page-agent.js'), 'utf-8')
    writeFileSync(join(buildDir, 'harness-page.js'), agent)
    writeFileSync(join(buildDir, 'index.harness.html'), html.replace('<head>', '<head>\n  <script src="./harness-page.js"></script>'))

    const display = screen.getPrimaryDisplay()
    win = new BrowserWindow({
      width: opts.width, height: opts.height,
      show: false, opacity: 0, focusable: false, skipTaskbar: true, hasShadow: false,
      enableLargerThanScreen: true, hiddenInMissionControl: true,
      titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 12, y: 12 },   // as the app: content fills the window
      backgroundColor: '#f4f0e4',
      webPreferences: {
        preload: join(here, 'preload.cjs'),
        nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
        backgroundThrottling: false, enableBlinkFeatures: 'FaceDetector',
      },
    })
    win.setIgnoreMouseEvents(true)        // Jake's pointer can never reach it (injected input still does)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.setAudioMuted(true)

    const consoleLines = []
    win.webContents.on('console-message', (_e, level, message, line, source) => {
      const src = String(source).split('/').pop()
      if (/Electron Security Warning/.test(message)) return
      if (consoleLines.length < 800) consoleLines.push({ level, message: message.slice(0, 600), at: `${src}:${line}` })
      if (level >= 2 || PAGE_LOG) console.log(`  [page:${['debug', 'log', 'warn', 'error'][level] ?? level}] ${message.slice(0, 400)}  (${src}:${line})`)
    })
    let gone = null
    win.webContents.on('render-process-gone', (_e, details) => { gone = details; console.error('renderer gone:', details) })

    win.showInactive()                    // composited at the display's rate; invisible; never focused
    const bundle = readdirSync(join(buildDir, 'assets')).find((f) => /^index-.*\.js$/.test(f))
    const meta = {
      label: LABEL, when: new Date().toISOString(), library: LIB, libraryPath, build: BUILD,
      bundle: bundle ? { file: bundle, bytes: statSync(join(buildDir, 'assets', bundle)).size } : null,
      surface: surface.generatedFrom, scenario: scenarioPath,
      electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
      display: { size: display.size, scaleFactor: display.scaleFactor, hz: Math.round(display.displayFrequency * 100) / 100 },
      window: win.getBounds(), opts,
      machine: { cpu: os.cpus()[0]?.model, cores: os.cpus().length, loadavgStart: os.loadavg().map((n) => Math.round(n * 100) / 100), heavyLockHeld: existsSync('/tmp/jt-heavy-lock') },
    }

    log(`harness: ${LABEL} — library ${LIB}, build ${BUILD}, ${meta.display.size.width}x${meta.display.size.height}@${meta.display.scaleFactor}x ${meta.display.hz}Hz, load ${meta.machine.loadavgStart.join(' ')}`)
    // A scenario may install fake backend answers BEFORE the app boots (export function setup(backend)).
    const scenarioMod = scenarioPath ? await import(pathToFileURL(scenarioPath).href) : null
    if (scenarioMod && typeof scenarioMod.setup === 'function') await scenarioMod.setup(backend)
    // A scenario that needs a song to keep playing sets backend.playSilence in setup(): every song is silence.
    if (backend.playSilence) { protocol.unhandle('ipod-audio'); protocol.handle('ipod-audio', silence) }
    const tLoad = Date.now()
    await win.loadFile(join(buildDir, 'index.harness.html'))
    const loadMs = Date.now() - tLoad
    const h = createDriver({ win, backend, outDir, log, opts })

    // ── boot: until the splash is gone and the first page is quiet ──
    const bootDeadline = Date.now() + 90_000
    while (!backend.usage.some((e) => e.name === 'launch.library-painted')) {
      if (gone) throw new Error(`renderer gone during boot: ${JSON.stringify(gone)}`)
      if (Date.now() > bootDeadline) throw new Error('boot: the app never reported launch.library-painted (see console lines above)')
      await sleep(100)
    }
    const bootSettle = await h.settle(500, 30_000, 0)
    const bootSince = await h.page(`__jtH.since(0, { commitList: true, topComponents: 25 })`)
    const launch = Object.fromEntries(backend.usage.filter((e) => e.kind === 'launch').map((e) => [e.name, e.ms]))
    const env = await h.page(`({ inner: [innerWidth, innerHeight], dpr: devicePixelRatio, visibility: document.visibilityState, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches, motion: document.documentElement.dataset.motion || null, viewTransitions: typeof document.startViewTransition === 'function', react: __jtH.react || null })`)
    const vsync = await h.page(`__jtH.measureVsync()`)
    const boot = {
      step: 'boot', loadFileMs: loadMs,
      libraryLoadedMs: launch['launch.library-loaded'] ?? null,        // the app's own mark: library in state (page clock)
      libraryPaintedMs: launch['launch.library-painted'] ?? null,      // the app's own mark: splash gone + 2 frames (splash is held ≥ 3600 ms)
      settledMs: bootSettle.settledAt, settleCapped: bootSettle.capped,
      long: bootSince.long, loaf: bootSince.loaf, frames: bootSince.frames, react: bootSince.react, dom: bootSince.dom, heapMB: bootSince.heapMB,
      library: backend.libraryStats(),
    }
    meta.env = { ...env, vsyncMs: Math.round(vsync * 100) / 100 }
    log(`  · boot: library loaded ${boot.libraryLoadedMs} ms, painted ${boot.libraryPaintedMs} ms, settled ${boot.settledMs} ms${boot.settleCapped ? ' (capped)' : ''} | long ${boot.long.n}/${boot.long.totalMs}ms max ${boot.long.maxMs} | commits ${boot.react.commits} | heap ${boot.heapMB} MB | ${JSON.stringify(boot.library)}`)
    log(`  · page: ${env.inner.join('x')} dpr ${env.dpr}, vsync ${meta.env.vsyncMs} ms, reduced-motion ${env.reducedMotion}, react ${JSON.stringify(env.react)}`)

    let scenarioError = null
    if (scenarioPath) {
      const mod = scenarioMod
      const run = mod.default ?? mod.run
      try { await run(h) } catch (e) { scenarioError = String(e && e.stack || e); console.error('scenario failed:', scenarioError); code = 1 }
    } else {
      await h.screenshot('boot')
    }
    if (gone) { code = 2 }

    await sleep(2200)                     // the usage log's last 2 s batch
    meta.machine.loadavgEnd = os.loadavg().map((n) => Math.round(n * 100) / 100)
    const result = {
      meta, boot, steps: h.steps, scenarioError: scenarioError || undefined, rendererGone: gone || undefined,
      backend: backend.summary(), art: artStats,
      saves: backend.saves,
      dxNav: backend.navRows(), usage: backend.usage, console: consoleLines, screenshots: h.shots,
    }
    writeFileSync(join(outDir, 'run.json'), JSON.stringify(result, null, 1))
    log(`harness: wrote ${join(outDir, 'run.json')}`)
    const d = Object.keys(result.backend.defaulted)
    log(`harness: ${Object.keys(result.backend.calls).length} API methods called; ${d.length} answered by a type default`)
  } catch (e) {
    console.error('harness error:', e && e.stack || e)
    code = code || 2
  }
  clearTimeout(watchdog)
  try { win?.destroy() } catch { /* already gone */ }
  app.exit(code)
})
