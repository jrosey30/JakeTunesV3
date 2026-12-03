/**
 * Project Fluidity Step 3 (2026-12-02): library.json's one writer, its heavy work off the main
 * thread (library-save.ts + library-save-ops.ts + the worker). These run the REAL save — the
 * same steps, files, renames and fsyncs — in temp folders: in-process, and through a real
 * worker_threads thread. Nothing touches the app's library.
 *
 * What a save must still guarantee (Jake, 2026-12-02): listening history, ratings, metadata,
 * playlists and edits kept; atomic writes, verify + heal, backups and the NAS copy kept; an older
 * save never overwrites a newer one; a crash loses at most what was not yet saved, never the file.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises'
import { Worker } from 'node:worker_threads'
import { tempDir } from './temp-dirs.ts'
import { createLibrarySaver, type LibrarySaverDeps, type LibrarySaveResult } from '../library-save.ts'
import { createInProcessSaveWorker, createThreadSaveWorker, createSaveWorker, type SaveWorker } from '../library-save-worker-client.ts'
import { libraryFileText } from '../../common/library-file.ts'
import { decideStagedRecovery, snapshotLibraryFile } from '../staged-recovery.ts'
import { JsonFileCache } from '../state-cache.ts'

type Track = { id: number; title: string; artist: string; album: string; path: string; playCount: number; rating: number; audioFingerprint: string; duration: number }
const track = (i: number, over: Partial<Track> = {}): Track => ({
  id: i, title: `Song ${i}`, artist: `Band ${i % 7}`, album: `Album ${i % 11}`, path: `:iPod_Control:Music:F00:t${i}.m4a`,
  playCount: i % 13, rating: (i % 6) * 20, audioFingerprint: `fp${i}`, duration: 180000 + i, ...over,
})
const lib = (n: number, over: (t: Track) => Track = (t) => t) => Array.from({ length: n }, (_, i) => over(track(i + 1)))
const playlists = [{ id: 'pl-1', name: 'Road', trackIds: [1, 2, 3] }]
const bytesOf = (tracks: unknown[], pls: unknown[] = playlists): Uint8Array => new TextEncoder().encode(libraryFileText(tracks, pls))

/** A save world in a temp folder: library.json, a NAS folder, a backups folder, and every hook recorded. */
async function world(opts: { worker?: SaveWorker; tracks?: Track[]; nas?: 'ok' | 'away' | 'broken'; wrap?: (w: SaveWorker) => SaveWorker } = {}) {
  const dir = await tempDir('library-save-')
  const libraryPath = join(dir, 'library.json')
  const nasDir = join(dir, 'nas')
  await mkdir(nasDir, { recursive: true })
  const start = opts.tracks ?? lib(200)
  await writeFile(libraryPath, libraryFileText(start, playlists))
  const ev = {
    afterSave: [] as Array<{ maxId: number; tombstones: number }>, digest: [] as string[], invalidated: 0, external: 0,
    deletions: [] as string[][], syncs: 0, warn: [] as string[], errors: [] as string[], snapshots: 0,
  }
  let lastSelf = 0
  let lastLoaded = 0
  let locked: string | null = null
  let staleBase = false
  let nasStill = true
  const base = opts.worker ?? createInProcessSaveWorker()
  const worker = opts.wrap ? opts.wrap(base) : base
  const deps: LibrarySaverDeps = {
    libraryPath,
    worker,
    isSaveLocked: () => locked,
    saveBase: { isStale: () => staleBase, noteSelfWrite: () => ++seq },
    mtimes: { lastLoaded: () => lastLoaded, lastSelfWrite: () => lastSelf, setLastSelfWrite: (ms) => { lastSelf = ms } },
    diskMtime: async () => { try { return Math.round((await stat(libraryPath)).mtimeMs) } catch { return null } },
    invalidateCache: () => { ev.invalidated++ },
    externalChange: () => { ev.external++ },
    setDigest: (d) => { ev.digest.push(d) },
    afterSave: async (r) => { ev.afterSave.push({ maxId: r.maxId, tombstones: r.tombstones.length }) },
    mirrorTarget: async () => (opts.nas === 'away' ? null : opts.nas === 'broken' ? join(dir, 'no-such-share', 'library.json') : join(nasDir, 'library.json')),
    nasStillAvailable: async () => nasStill,
    claimSnapshot: () => null,
    clearImportedFingerprints: () => undefined,
    commitDeletions: async (paths) => { ev.deletions.push(paths); return 0 },
    triggerSync: () => { ev.syncs++ },
    ipcError: (err) => `io-failed: ${err instanceof Error ? err.message : String(err)}`,
    log: () => undefined,
    warn: (m) => { ev.warn.push(m) },
    error: (m) => { ev.errors.push(m) },
  }
  let seq = 0
  const saver = createLibrarySaver(deps)
  return {
    dir, libraryPath, nasDir, saver, ev, worker,
    read: async () => JSON.parse(await readFile(libraryPath, 'utf-8')) as { tracks: Track[]; playlists: unknown[] },
    raw: () => readFile(libraryPath, 'utf-8'),
    set: { locked: (r: string | null) => { locked = r }, stale: (s: boolean) => { staleBase = s }, lastLoaded: (ms: number) => { lastLoaded = ms }, nasStill: (b: boolean) => { nasStill = b } },
  }
}

const ok = (r: LibrarySaveResult): void => assert.equal(r.ok, true, JSON.stringify(r))

describe('library save: the file is what it always was', () => {
  test('byte for byte the old format, no staged file left, the hash verified, the digest and bookkeeping after the write', async () => {
    const w = await world()
    const next = lib(200, (t) => (t.id === 5 ? { ...t, rating: 100, playCount: 99 } : t))
    ok(await w.saver.saveBytes(bytesOf(next)))
    assert.equal(await w.raw(), JSON.stringify({ tracks: next, playlists }, null, 2))
    assert.ok(!(await readdir(w.dir)).some((f) => f.endsWith('.partial.json')))
    assert.equal(w.ev.errors.length, 0, 'verify passed')
    assert.equal(w.ev.digest.length, 1)
    assert.deepEqual(w.ev.afterSave, [{ maxId: 200, tombstones: 0 }])
    assert.equal(w.ev.invalidated, 1, 'the parsed-library cache re-reads the new file')
    assert.equal(w.ev.syncs, 1)
  })

  test('a save that arrives as objects writes the very same bytes', async () => {
    const a = await world()
    const b = await world()
    const next = lib(150)
    ok(await a.saver.saveBytes(bytesOf(next)))
    ok(await b.saver.saveObjects(next, playlists))
    assert.equal(await a.raw(), await b.raw())
  })

  test('deletions: the deleted paths go to the unlink step, the deleted songs become tombstones', async () => {
    const w = await world()
    const next = lib(200).filter((t) => t.id !== 7 && t.id !== 8)
    ok(await w.saver.saveBytes(bytesOf(next)))
    assert.deepEqual(w.ev.deletions, [[':iPod_Control:Music:F00:t7.m4a', ':iPod_Control:Music:F00:t8.m4a']])
    assert.deepEqual(w.ev.afterSave, [{ maxId: 200, tombstones: 2 }], 'the highest id seen stays spent')
  })
})

describe('library save: an older save never overwrites a newer one', () => {
  test('25 rapid edits, none awaited: every one lands, in order, and the file holds the last', async () => {
    const order: number[] = []
    const w = await world({
      wrap: (inner) => ({ ...inner, kind: inner.kind, close: inner.close, call: (op, args, t) => { if (op === 'rename') order.push(order.length); return inner.call(op, args, t) } }),
    })
    const runs: Promise<LibrarySaveResult>[] = []
    for (let k = 1; k <= 25; k++) runs.push(w.saver.saveBytes(bytesOf(lib(200, (t) => (t.id === 1 ? { ...t, playCount: k } : t)))))
    const results = await Promise.all(runs)
    results.forEach(ok)
    const seqs = results.map((r) => (r.ok ? r.seq : -1))
    assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b), 'landed in the order they were made')
    assert.equal((await w.read()).tracks[0].playCount, 25)
    assert.equal(order.length, 25)
  })

  test('bytes, objects and another writer\'s turn interleaved: the chain keeps arrival order', async () => {
    const w = await world()
    const seen: string[] = []
    const a = w.saver.saveBytes(bytesOf(lib(200, (t) => ({ ...t, title: 'A' })))).then(() => seen.push('A'))
    const b = w.saver.runExclusive(async () => { seen.push('B:' + (await w.read()).tracks[0].title); return true })
    const c = w.saver.saveObjects(lib(200, (t) => ({ ...t, title: 'C' })), playlists).then(() => seen.push('C'))
    await Promise.all([a, b, c])
    assert.deepEqual(seen, ['A', 'B:A', 'C'])
    assert.equal((await w.read()).tracks[0].title, 'C')
  })

  test('quit waits for every save already queued (settled)', async () => {
    const w = await world()
    for (let k = 1; k <= 5; k++) void w.saver.saveBytes(bytesOf(lib(200, (t) => (t.id === 2 ? { ...t, rating: k * 20 } : t))))
    await w.saver.settled()
    assert.equal((await w.read()).tracks[1].rating, 100)
  })
})

describe('library save: the refusals are unchanged', () => {
  test('a catastrophic shrink is refused and the file is untouched', async () => {
    const w = await world()
    const before = await w.raw()
    const r = await w.saver.saveBytes(bytesOf(lib(20)))
    assert.equal(r.ok, false)
    assert.equal(await w.raw(), before)
    assert.equal(w.ev.external, 1, 'the renderer is told to reload')
  })

  test('saves locked, a stale base, another writer newer on disk: refused before anything is read', async () => {
    const w = await world()
    const before = await w.raw()
    w.set.locked('local-fallback')
    assert.equal((await w.saver.saveBytes(bytesOf(lib(200)))).error, 'state-save-locked')
    w.set.locked(null)
    w.set.stale(true)
    assert.equal((await w.saver.saveBytes(bytesOf(lib(200)))).error, 'external-write-conflict')
    w.set.stale(false)
    w.set.lastLoaded(1)   // loaded long ago; never wrote: the file on disk is another writer's
    const r = await w.saver.saveBytes(bytesOf(lib(200)))
    assert.equal(r.error, 'external-write-conflict')
    assert.equal(await w.raw(), before)
  })

  test('bytes that are not a library are refused and nothing is staged', async () => {
    const w = await world()
    const before = await w.raw()
    assert.equal((await w.saver.saveBytes(new TextEncoder().encode('{"tracks": [1, 2'))).error, 'bad-payload')
    assert.equal((await w.saver.saveBytes(new TextEncoder().encode('{"songs": []}'))).error, 'bad-payload')
    assert.equal((await w.saver.saveBytes(new Uint8Array([0xff, 0xfe, 0xfd]))).error, 'bad-payload')
    assert.equal(await w.raw(), before)
    assert.ok(!(await readdir(w.dir)).some((f) => f.endsWith('.partial.json')))
  })
})

describe('library save: interrupted writes and crash recovery', () => {
  test('killed while staging (a torn partial): library.json is whole, recovery discards the partial, the next save lands', async () => {
    let killNext = true
    const w = await world({
      wrap: (inner) => ({
        ...inner, kind: inner.kind, close: inner.close,
        call: async (op, args, t) => {
          if (op === 'stage' && killNext) {
            killNext = false
            await writeFile((args as { tmp: string }).tmp, '{"tracks": [{"id": 1, "ti')   // the process died mid-write
            throw new Error('killed')
          }
          return inner.call(op, args, t)
        },
      }),
    })
    const before = await w.raw()
    const r = await w.saver.saveBytes(bytesOf(lib(200, (t) => ({ ...t, playCount: 1 }))))
    assert.equal(r.ok, false)
    assert.equal(await w.raw(), before, 'the live file is never touched before the rename')
    const decision = decideStagedRecovery(await snapshotLibraryFile(w.libraryPath + '.partial.json'), await snapshotLibraryFile(w.libraryPath))
    assert.equal(decision.action, 'discard')
    ok(await w.saver.saveBytes(bytesOf(lib(200, (t) => ({ ...t, playCount: 2 })))))
    assert.equal((await w.read()).tracks[0].playCount, 2)
  })

  test('killed after staging, before the rename: the complete partial is promoted at the next launch (as before)', async () => {
    const w = await world({
      wrap: (inner) => ({ ...inner, kind: inner.kind, close: inner.close, call: (op, args, t) => (op === 'rename' ? Promise.reject(new Error('killed')) : inner.call(op, args, t)) }),
    })
    await new Promise((r) => setTimeout(r, 20))   // the staged file is newer than the live one
    const r = await w.saver.saveBytes(bytesOf(lib(200, (t) => ({ ...t, rating: 80 }))))
    assert.equal(r.ok, false)
    const decision = decideStagedRecovery(await snapshotLibraryFile(w.libraryPath + '.partial.json'), await snapshotLibraryFile(w.libraryPath))
    assert.equal(decision.action, 'promote')
    const staged = JSON.parse(await readFile(w.libraryPath + '.partial.json', 'utf-8')) as { tracks: Track[] }
    assert.equal(staged.tracks[0].rating, 80, 'the edit is in the file recovery promotes')
  })

  test('a landed file that does not match is healed by a staged rename (Brief 166)', async () => {
    let lieOnce = true
    const w = await world({
      wrap: (inner) => ({ ...inner, kind: inner.kind, close: inner.close, call: async (op, args, t) => {
        if (op === 'verify' && lieOnce) { lieOnce = false; return { ok: false, actualHash: 'deadbeef' } as never }
        return inner.call(op, args, t)
      } }),
    })
    const next = lib(200, (t) => ({ ...t, album: 'Healed' }))
    ok(await w.saver.saveBytes(bytesOf(next)))
    assert.match(w.ev.errors.join('\n'), /self-healing via staged rename/)
    assert.equal(await w.raw(), libraryFileText(next, playlists))
  })
})

describe('library save: the NAS copy', () => {
  test('NAS away: the save lands, nothing is written there', async () => {
    const w = await world({ nas: 'away' })
    ok(await w.saver.saveBytes(bytesOf(lib(200))))
    await w.saver.mirrorSettled()
    assert.deepEqual(await readdir(w.nasDir), [])
  })

  test('NAS failing: the save lands, two tries, one warning, the local file is the truth', async () => {
    const w = await world({ nas: 'broken' })
    ok(await w.saver.saveBytes(bytesOf(lib(200, (t) => ({ ...t, playCount: 3 })))))
    await w.saver.mirrorSettled()
    assert.equal(w.ev.warn.filter((m) => m.includes('[mirror]')).length, 1)
    assert.equal((await w.read()).tracks[0].playCount, 3)
  })

  test('the NAS gone between tries: no second try', async () => {
    const w = await world({ nas: 'broken' })
    w.set.nasStill(false)
    ok(await w.saver.saveBytes(bytesOf(lib(200))))
    await w.saver.mirrorSettled()
    assert.equal(w.ev.warn.filter((m) => m.includes('[mirror]')).length, 0, 'gave up quietly after the first try')
  })

  test('latest wins: copies run one at a time, an older one never lands after a newer one, the NAS ends on the last save', async () => {
    let gate: () => void = () => undefined
    const mirrored: number[] = []
    const w = await world({
      wrap: (inner) => ({ ...inner, kind: inner.kind, close: inner.close, call: async (op, args, t) => {
        if (op === 'mirror') {
          if (mirrored.length === 0) await new Promise<void>((r) => { gate = r })   // the first copy is slow (SMB)
          mirrored.push((args as { saveId: number }).saveId)
        }
        return inner.call(op, args, t)
      } }),
    })
    for (let k = 1; k <= 4; k++) ok(await w.saver.saveBytes(bytesOf(lib(200, (t) => (t.id === 1 ? { ...t, playCount: 100 + k } : t)))))
    gate()
    await w.saver.mirrorSettled()
    assert.deepEqual(mirrored, [...mirrored].sort((a, b) => a - b))
    assert.ok(mirrored.length <= 2, `saves 2 and 3 were never copied: a newer one was waiting (${mirrored})`)
    const nas = JSON.parse(await readFile(join(w.nasDir, 'library.json'), 'utf-8')) as { tracks: Track[] }
    assert.equal(nas.tracks[0].playCount, 104)
  })
})

describe('library save: through a real worker thread', () => {
  const thread = (): SaveWorker => createThreadSaveWorker(() => new Worker(new URL('../library-save-worker.ts', import.meta.url), { execArgv: ['--experimental-strip-types', '--no-warnings'] }))

  test('a save runs in the thread; the bytes move there (not copied); the file is right', async () => {
    const worker = thread()
    try {
      const w = await world({ worker })
      const bytes = bytesOf(lib(300, (t) => ({ ...t, playCount: 7 })))
      ok(await w.saver.saveBytes(bytes))
      assert.equal(bytes.byteLength, 0, 'transferred: this thread no longer holds them')
      assert.equal((await w.read()).tracks[299].playCount, 7)
      await w.saver.mirrorSettled()
      const nas = JSON.parse(await readFile(join(w.nasDir, 'library.json'), 'utf-8')) as { tracks: Track[] }
      assert.equal(nas.tracks.length, 300)
    } finally {
      await worker.close()
    }
  })

  test('the thread dies mid-save: that save fails safely, the next one starts a new thread and lands', async () => {
    let real: Worker | null = null
    let killed = false
    const worker = createThreadSaveWorker(() => (real = new Worker(new URL('../library-save-worker.ts', import.meta.url), { execArgv: ['--experimental-strip-types', '--no-warnings'] })))
    try {
      const w = await world({
        worker,
        wrap: (inner) => ({ ...inner, kind: inner.kind, close: inner.close, call: (op, args, t) => {
          const p = inner.call(op, args, t)
          if (op === 'stage' && real && !killed) { killed = true; void real.terminate() }   // the thread is killed while it writes (once)
          return p
        } }),
      })
      const before = await w.raw()
      const r = await w.saver.saveBytes(bytesOf(lib(200, (t) => ({ ...t, rating: 60 }))))
      if (!r.ok) assert.equal(await w.raw(), before, 'no rename happened: the live file is the old one, whole')
      ok(await w.saver.saveBytes(bytesOf(lib(200, (t) => ({ ...t, rating: 40 })))))
      assert.equal((await w.read()).tracks[0].rating, 40)
    } finally {
      await worker.close()
    }
  })
})

describe('library save: a worker thread that cannot start never stops a save', () => {
  test('the thread fails to start: saves run on the main thread, correct', async () => {
    const logs: string[] = []
    const worker = createSaveWorker(() => new Worker(new URL('../no-such-worker.ts', import.meta.url), { execArgv: ['--experimental-strip-types', '--no-warnings'] }), (m) => logs.push(m))
    try {
      const w = await world({ worker })
      ok(await w.saver.saveBytes(bytesOf(lib(200, (t) => ({ ...t, playCount: 5 })))))
      assert.equal((await w.read()).tracks[0].playCount, 5)
      assert.equal(worker.kind, 'in-process')
      assert.match(logs.join('\n'), /did not start/)
    } finally {
      await worker.close()
    }
  })

  test('a thread that starts is used', async () => {
    const worker = createSaveWorker(() => new Worker(new URL('../library-save-worker.ts', import.meta.url), { execArgv: ['--experimental-strip-types', '--no-warnings'] }))
    try {
      const w = await world({ worker })
      ok(await w.saver.saveBytes(bytesOf(lib(200))))
      assert.equal(worker.kind, 'thread')
    } finally {
      await worker.close()
    }
  })
})

describe('library save: an idle worker thread is let go', () => {
  test('after the idle time the thread exits quietly; the next save starts a new one and lands', async () => {
    const started: Worker[] = []
    const logs: string[] = []
    const worker = createThreadSaveWorker(() => { const w = new Worker(new URL('../library-save-worker.ts', import.meta.url), { execArgv: ['--experimental-strip-types', '--no-warnings'] }); started.push(w); return w }, (m) => logs.push(m), undefined, 150)
    try {
      const w = await world({ worker })
      ok(await w.saver.saveBytes(bytesOf(lib(200, (t) => ({ ...t, playCount: 1 })))))
      await w.saver.mirrorSettled()
      await new Promise((r) => setTimeout(r, 600))
      assert.equal(started.length, 1)
      assert.equal(started[0].threadId, -1, 'the idle thread exited')
      assert.equal(logs.length, 0, 'letting an idle thread go is not an error')
      ok(await w.saver.saveBytes(bytesOf(lib(200, (t) => ({ ...t, playCount: 2 })))))
      assert.equal(started.length, 2)
      assert.equal((await w.read()).tracks[0].playCount, 2)
    } finally {
      await worker.close()
    }
  })
})

describe('the parsed-library cache never keeps a read the save overtook', () => {
  test('invalidate() during a read: the caller gets what it read, the cache does not keep it', async () => {
    const dir = await tempDir('cache-gen-')
    const path = join(dir, 'lib.json')
    await writeFile(path, JSON.stringify({ v: 'old' }))
    const cache = new JsonFileCache<{ v: string }>(() => path, () => ({ v: 'none' }), 'test')
    const inflight = cache.get()
    await writeFile(path, JSON.stringify({ v: 'new' }))
    cache.invalidate()
    await inflight
    assert.equal((await cache.get()).v, 'new')
  })

  test('a read that fails while being overtaken does not lock writes or keep a fallback', async () => {
    const dir = await tempDir('cache-gen-')
    const path = join(dir, 'lib.json')
    await writeFile(path, '{ not json')
    const cache = new JsonFileCache<{ v: string }>(() => path, () => ({ v: 'none' }), 'test')
    const inflight = cache.get()
    cache.invalidate()
    await inflight
    await writeFile(path, JSON.stringify({ v: 'good' }))
    assert.equal((await cache.getStrict()).v, 'good')
  })
})

