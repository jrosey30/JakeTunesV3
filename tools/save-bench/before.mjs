// BEFORE (Project Fluidity Step 3): one save-library exactly as index.ts did it until 2026-12-02 —
// the library arrives as objects over IPC (deserialized on main), then saveLibraryImpl + the NAS
// mirror ran on the main thread. A step-for-step replay of that code (git: src/main/index.ts at
// cf70cdbc, saveLibraryImpl + mirrorLibraryToNas) over the real helper modules (.out/js, build.mjs).
// Electron-only calls are stubs (no IPC, no renderer, no sync script); NAS = a scratch folder.
//
//   ELECTRON_RUN_AS_NODE=1 <electron> tools/save-bench/before.mjs <library.json> [runs=6]
import { readFile, writeFile, stat, rename, unlink, open, mkdir, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { loadavg, tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import v8 from 'node:v8'
import { measure, report, timed, r1, stop } from './harness.mjs'
import { JsonFileCache } from './.out/js/state-cache.mjs'
import { hashPayload, verifyLandedFile, stagePayloadAndRename } from './.out/js/save-verify.mjs'
import { fsyncFile, fsyncParentDir } from './.out/js/fs-durability.mjs'
import { computeDeletedPaths } from './.out/js/library-deletions.mjs'
import { shouldRefuseSave, mayUnlinkDeletions } from './.out/js/save-guards.mjs'
import { refreshLibraryDigest } from './.out/js/library-digest.mjs'
import { createLibrarySaveBase } from './.out/js/library-save-base.mjs'
import { createPhoneImportGuard } from './.out/js/phone-import-guard.mjs'

const SRC = process.argv[2]
const RUNS = Number(process.argv[3] || 6)
const DIR = join(tmpdir(), `jt-save-bench-before-${process.pid}`)
const NAS = join(DIR, 'fake-nas')
await mkdir(NAS, { recursive: true })
const LIBRARY_PATH = join(DIR, 'library.json')
void dirname; void fileURLToPath

// the app's module state, stubbed where it is Electron's
const libraryCache = new JsonFileCache(() => LIBRARY_PATH, () => ({ tracks: [], playlists: [] }), 'library')
let lastSelfWriteMtimeMs = 0
const librarySaveBase = createLibrarySaveBase()
const phoneImportGuard = createPhoneImportGuard({ dir: DIR, baseUrl: 'http://127.0.0.1:9', libraryTracks: async () => (await libraryCache.get()).tracks, fetchImpl: async () => { throw new Error('offline') }, warn: () => {}, log: () => {} })
const pending = []

async function atomicPublishToNas(destPath, stage, opts) {
  const tmp = `${destPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  try {
    await stage(tmp)
    if (opts?.verifyJson) { const raw = await readFile(tmp, 'utf-8'); timed('mirror: JSON.parse(staged copy) [verifyJson]', () => JSON.parse(raw)) }
    await rename(tmp, destPath)
  } catch (err) { try { await unlink(tmp) } catch { /* never created */ } throw err }
}
async function mirrorLibraryToNas(library) {
  const nasPath = join(NAS, 'library.json')
  const json = timed('mirror: JSON.stringify(library,null,2) [2nd]', () => JSON.stringify(library, null, 2))
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await atomicPublishToNas(nasPath, async (tmp) => {
        const fh = await open(tmp, 'w')
        try { await timed('mirror: fh.writeFile(json) sync part [utf8 encode]', () => fh.writeFile(json)); try { await fh.sync() } catch { /* best-effort */ } } finally { await fh.close() }
      }, { verifyJson: true })
      return
    } catch (err) { if (attempt === 2) console.warn('[mirror] failed', err?.message) }
  }
}

async function saveLibraryImpl(tracks, playlists, force, adoption) {
  let prevTracks = []
  try {
    const prevRaw = await readFile(LIBRARY_PATH, 'utf-8')
    const prevLib = timed('JSON.parse(prev library.json) [shrink guard + deleted paths]', () => JSON.parse(prevRaw))
    prevTracks = Array.isArray(prevLib.tracks) ? prevLib.tracks : []
  } catch { /* first save */ }
  const refusal = shouldRefuseSave(prevTracks.length, tracks.length, force)
  if (refusal) return { ok: false, ...refusal }
  const deletedPaths = timed('computeDeletedPaths(prev,next)', () => computeDeletedPaths(prevTracks, tracks))
  const library = { tracks, playlists: playlists || [] }
  timed('refreshLibraryDigest(tracks)', () => refreshLibraryDigest(tracks))
  libraryCache.prime(library)
  const tmp = LIBRARY_PATH + '.partial.json'
  const payload = timed('JSON.stringify(library,null,2)', () => JSON.stringify(library, null, 2))
  const expectedHash = timed('hashPayload(payload) [sha256 of string]', () => hashPayload(payload))
  await timed('writeFile(tmp,payload) sync part [utf8 encode]', () => writeFile(tmp, payload))
  await fsyncFile(tmp)
  lastSelfWriteMtimeMs = Date.now()
  await rename(tmp, LIBRARY_PATH)
  await fsyncParentDir(LIBRARY_PATH)
  try { lastSelfWriteMtimeMs = Math.round((await stat(LIBRARY_PATH)).mtimeMs) } catch { /* non-fatal */ }
  const verify = await verifyLandedFile(LIBRARY_PATH, expectedHash)
  if (!verify.ok) await stagePayloadAndRename(tmp, LIBRARY_PATH, payload)
  const savedSeq = librarySaveBase.noteSelfWrite(lastSelfWriteMtimeMs)
  pending.push(mirrorLibraryToNas(library))
  pending.push(phoneImportGuard.afterSave(prevTracks, tracks, { adoption, force }))
  if (deletedPaths.length > 0) mayUnlinkDeletions(deletedPaths.length, force, { adoption: adoption === true })
  return { ok: true, verifyOk: verify.ok, seq: savedSeq }
}

const la0 = loadavg()[0]
const src = JSON.parse(await readFile(SRC, 'utf-8'))
await writeFile(LIBRARY_PATH, JSON.stringify({ tracks: src.tracks, playlists: src.playlists || [] }, null, 2))
const wire = v8.serialize({ tracks: src.tracks, playlists: src.playlists || [] })   // what crossed IPC (structured clone)
const meta = { lib: SRC.split('/').pop(), tracks: src.tracks.length, fileBytes: (await stat(LIBRARY_PATH)).size, wireBytes: wire.length, node: process.versions.node, electron: process.versions.electron ?? null, loadavg1: r1(la0) }
console.log(JSON.stringify(meta))
const rows = []
for (let i = 0; i < RUNS; i++) {
  rows.push(await measure('BEFORE: save-library (objects over IPC; everything on main) + NAS mirror', async () => {
    pending.length = 0
    const args = timed('v8.deserialize(args) [IPC receive]', () => v8.deserialize(wire))
    const t = args.tracks[i % args.tracks.length]; t.playCount = (Number(t.playCount) || 0) + 1 + i   // one play counted
    const result = await saveLibraryImpl(args.tracks, args.playlists, undefined, false)
    if (!result.ok || !result.verifyOk) throw new Error('save failed: ' + JSON.stringify(result))
    return { result, background: Promise.all(pending.splice(0)) }
  }))
}
report(rows, { ...meta, side: 'before' })
stop()
await rm(DIR, { recursive: true, force: true })
