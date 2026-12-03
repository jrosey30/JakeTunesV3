/**
 * Project Fluidity P0-3 (2026-12-02): the streamed-ALAC decode cache must never play
 * one song's audio for another song.
 *
 * It was keyed by library id alone (`<id>.flac`). Ids get handed to other songs: that
 * morning With A Gnome held ids 16345+, then Heavy Metal Redux took them, and the stream
 * spool kept serving the old songs (fixed in #532). This cache had the same hole: a
 * decoded copy saved for the old song was served for the new one. It now records which
 * file it decoded (the row's fingerprint, else its size) and drops a copy that is not
 * the row's — the spool's rule (stream-spool.ts spoolIsStale), shared, not copied.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, writeFile, copyFile, readdir, utimes } from 'node:fs/promises'
import { tempDir } from './temp-dirs.ts'
import { createStreamAlacCache } from '../stream-alac-cache.ts'
import type { SpoolSource } from '../stream-spool.ts'

/** "homemini": what each id holds right now, and the row's identity the app sees. */
function world() {
  const audio = new Map<string, string>()
  const source = new Map<string, SpoolSource>()
  let fetches = 0
  return {
    put(id: number, bytes: string, src: SpoolSource) { audio.set(String(id), bytes); source.set(String(id), src) },
    get fetches() { return fetches },
    deps(dir: string) {
      return {
        dir,
        log: () => undefined,
        fetchRaw: async (id: string, dest: string) => { fetches++; await writeFile(dest, audio.get(id) ?? '') },
        transcode: async (raw: string, out: string) => { await copyFile(raw, out) },
        sourceOf: async (id: string | number) => source.get(String(id)),
      }
    },
  }
}

describe('the streamed-ALAC cache knows which song it holds', () => {
  test('an id handed to another song never plays the old song', async () => {
    const dir = await tempDir('alac-identity-')
    const w = world()
    const cache = createStreamAlacCache(w.deps(dir))
    w.put(16347, 'GNOMES — No Reply', { src: 'fp:gnomes-no-reply', addedAtMs: Date.parse('2026-12-02T14:34:10Z') })
    assert.equal(await readFile(await cache.ensure(16347), 'utf-8'), 'GNOMES — No Reply')

    // 10:19: Heavy Metal Redux takes id 16347.
    w.put(16347, 'REDUX — Dub Takes Miles', { src: 'fp:dub-takes-miles', addedAtMs: Date.parse('2026-12-02T15:19:06Z') })
    assert.equal(await cache.has(16347), false, 'the old song\'s copy does not count as this song cached')
    assert.equal(await readFile(await cache.ensure(16347), 'utf-8'), 'REDUX — Dub Takes Miles')
  })

  test('the same song is served from the cache, not decoded again', async () => {
    const dir = await tempDir('alac-identity-')
    const w = world()
    const cache = createStreamAlacCache(w.deps(dir))
    w.put(7, 'song seven', { src: 'fp:seven' })
    await cache.ensure(7)
    await cache.ensure(7)
    assert.equal(await cache.has(7), true)
    assert.equal(w.fetches, 1)
  })

  test('a copy decoded before this rule existed (no record) is kept only if it is newer than the row', async () => {
    const dir = await tempDir('alac-identity-')
    const w = world()
    const added = Date.parse('2026-12-02T15:19:06Z')
    w.put(9, 'the new song', { src: 'fp:new', addedAtMs: added })
    // An old-format copy written before the row was added: another song's.
    await writeFile(join(dir, '9.flac'), 'an older song')
    const before = new Date(added - 3_600_000)
    await utimes(join(dir, '9.flac'), before, before)
    const cache = createStreamAlacCache(w.deps(dir))
    assert.equal(await readFile(await cache.ensure(9), 'utf-8'), 'the new song')

    // An old-format copy written after the row was added: this song's; served, not decoded again.
    w.put(10, 'song ten', { src: 'fp:ten', addedAtMs: added })
    await writeFile(join(dir, '10.flac'), 'song ten (cached)')
    const fetchesBefore = w.fetches
    assert.equal(await readFile(await cache.ensure(10), 'utf-8'), 'song ten (cached)')
    assert.equal(w.fetches, fetchesBefore)
  })

  test('without a way to name the song (no sourceOf), it behaves as before', async () => {
    const dir = await tempDir('alac-identity-')
    const w = world()
    const { sourceOf: _omit, ...deps } = w.deps(dir)
    const cache = createStreamAlacCache(deps)
    w.put(3, 'three', { src: 'fp:three' })
    await cache.ensure(3)
    assert.equal(await cache.has(3), true)
    assert.ok((await readdir(dir)).includes('3.flac'))
  })
})
