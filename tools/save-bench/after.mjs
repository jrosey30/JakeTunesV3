// AFTER (Project Fluidity Step 3): one save-library as it is now — the renderer sends
// library.json's exact bytes, main forwards them to the library save worker (a real
// worker_threads thread running .out/js/library-save-worker.mjs), and library-save.ts keeps the
// decisions on main. The REAL modules (build.mjs); Electron-only hooks are stubs; NAS = a scratch
// folder. Also measured: the first read of the parsed-library cache after a save (it now re-reads
// the file lazily), and the older objects path (the renderer's fallback).
//
//   ELECTRON_RUN_AS_NODE=1 <electron> tools/save-bench/after.mjs <library.json> [runs=6]
import { readFile, writeFile, stat, mkdir, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { loadavg, tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import v8 from 'node:v8'
import { measure, report, timed, r1, stop } from './harness.mjs'
import { JsonFileCache } from './.out/js/state-cache.mjs'
import { createLibrarySaver } from './.out/js/library-save.mjs'
import { createThreadSaveWorker } from './.out/js/library-save-worker-client.mjs'
import { createLibrarySaveBase } from './.out/js/library-save-base.mjs'
import { libraryFileText } from './.out/js/library-file.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const SRC = process.argv[2]
const RUNS = Number(process.argv[3] || 6)
const DIR = join(tmpdir(), `jt-save-bench-after-${process.pid}`)
const NAS = join(DIR, 'fake-nas')
await mkdir(NAS, { recursive: true })
const LIBRARY_PATH = join(DIR, 'library.json')

const libraryCache = new JsonFileCache(() => LIBRARY_PATH, () => ({ tracks: [], playlists: [] }), 'library')
const saveBase = createLibrarySaveBase()
let lastSelf = 0
const worker = createThreadSaveWorker(() => new Worker(join(here, '.out', 'js', 'library-save-worker.mjs'), { name: 'library-save' }))
const saver = createLibrarySaver({
  libraryPath: LIBRARY_PATH,
  worker,
  isSaveLocked: () => null,
  saveBase,
  mtimes: { lastLoaded: () => 0, lastSelfWrite: () => lastSelf, setLastSelfWrite: (ms) => { lastSelf = ms } },
  diskMtime: async () => { try { return Math.round((await stat(LIBRARY_PATH)).mtimeMs) } catch { return null } },
  invalidateCache: () => libraryCache.invalidate(),
  externalChange: () => libraryCache.invalidate(),
  setDigest: () => undefined,
  afterSave: async () => undefined,          // the tombstone file write is a few hundred bytes, async
  mirrorTarget: async () => join(NAS, 'library.json'),
  nasStillAvailable: async () => true,
  claimSnapshot: () => null,
  clearImportedFingerprints: () => undefined,
  commitDeletions: async () => 0,
  triggerSync: () => undefined,
  ipcError: (err) => String(err),
  log: () => undefined, warn: (m) => console.warn(m), error: (m) => console.error(m),
})

const la0 = loadavg()[0]
const src = JSON.parse(await readFile(SRC, 'utf-8'))
const tracks = src.tracks
const playlists = src.playlists || []
await writeFile(LIBRARY_PATH, libraryFileText(tracks, playlists))
const meta = { lib: SRC.split('/').pop(), tracks: tracks.length, fileBytes: (await stat(LIBRARY_PATH)).size, node: process.versions.node, electron: process.versions.electron ?? null, loadavg1: r1(la0) }
console.log(JSON.stringify(meta))

// warm the worker thread (the app starts it on the first save; that cost is reported separately)
const tStart = performance.now()
await worker.call('release', { saveId: 0 })
const workerStartMs = performance.now() - tStart

const rows = []
for (let i = 0; i < RUNS; i++) {
  // What the renderer's packing worker hands over: the file's bytes (one play counted).
  const t = tracks[i % tracks.length]; t.playCount = (Number(t.playCount) || 0) + 1 + i
  const wire = v8.serialize(new TextEncoder().encode(libraryFileText(tracks, playlists)))
  rows.push(await measure('AFTER: save-library-bytes (bytes over IPC; the work in the save worker) + NAS copy', async () => {
    const bytes = timed('v8.deserialize(bytes) [IPC receive]', () => v8.deserialize(wire))
    const result = await saver.saveBytes(bytes)
    if (!result.ok) throw new Error('save failed: ' + JSON.stringify(result))
    return { result, background: saver.mirrorSettled() }
  }))
}
const after = report(rows, { ...meta, side: 'after', workerStartMs: r1(workerStartMs) })

// The parsed-library cache, read for the first time after a save (lazily; any reader may be first).
const cold = []
for (let i = 0; i < Math.min(RUNS, 4); i++) {
  cold.push(await measure('AFTER: the first libraryCache.get() after a save (1 parse, on main)', async () => {
    libraryCache.invalidate()
    await libraryCache.get()
    return { result: { ok: true } }
  }))
}
report(cold, { ...meta, side: 'after-cold-cache' })

// The older path: the renderer could not pack, the library came as objects (packed on main).
const objs = []
const objWire = v8.serialize({ tracks, playlists })
for (let i = 0; i < Math.min(RUNS, 3); i++) {
  objs.push(await measure('AFTER (fallback): save-library objects, packed on main, the rest in the worker', async () => {
    const args = timed('v8.deserialize(args) [IPC receive]', () => v8.deserialize(objWire))
    const result = await saver.saveObjects(args.tracks, args.playlists)
    if (!result.ok) throw new Error('save failed: ' + JSON.stringify(result))
    return { result, background: saver.mirrorSettled() }
  }))
}
report(objs, { ...meta, side: 'after-fallback' })

void after
await worker.close()
stop()
await rm(DIR, { recursive: true, force: true })
