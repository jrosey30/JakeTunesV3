/**
 * A library save refused for another writer's changes keeps its edits, and a
 * stale save can't write over the other writer (2026-11-29).
 *
 *   common/library-edit-merge.ts   the three-way merge, in the renderer's own rows
 *   renderer/librarySaveBase.ts    the list each save was built on
 *   main/library-save-base.ts      which read each save was built on; a stale one is refused
 *
 *   • a field changed here lands on their row; their changes stay; this Mac wins a field both changed
 *   • adds and deletes from here apply; the other writer's stand
 *   • renderer-shaped rows (numbers as strings, '' for a removed field, a now-playing row
 *     left stale by a partial reload, arrays never updated) are not read as edits
 *   • one id added on both sides for two songs: refused, unless it is the same file
 *   • a second, stale save after the merge is refused by main and merged again, never written whole
 *   • the wiring in index.ts and App.tsx
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mergeLibraryEdits } from '../../common/library-edit-merge.ts'
import { createLibrarySaveBase as createRendererBase } from '../../renderer/librarySaveBase.ts'
import { createLibrarySaveBase as createMainBase } from '../library-save-base.ts'

type T = Record<string, unknown> & { id: number }
const t = (id: number, extra: Record<string, unknown> = {}): T => ({ id, title: `Song ${id}`, artist: 'A', path: `F01/s${id}.m4a`, playCount: 0, ...extra })
const ids = (rows: readonly T[]) => rows.map((r) => r.id)

describe('mergeLibraryEdits', () => {
  it('a field changed here lands on their row; their changes stay', () => {
    const base = [t(1), t(2)]
    const mine = [{ ...base[0], rating: 80 }, base[1]]
    const theirs = [t(1, { genre: 'Punk' }), t(2, { playCount: 5 })]
    const m = mergeLibraryEdits(base, mine, theirs)!
    assert.deepEqual(m.tracks, [t(1, { genre: 'Punk', rating: 80 }), t(2, { playCount: 5 })])
    assert.equal(m.reapplied, 1)
    assert.equal(m.tracks[1], theirs[1], 'an untouched row is their object')
  })

  it('both changed one field: this Mac wins; a field removed here is removed', () => {
    const base = [t(1, { title: 'Old', comment: 'x' })]
    const { comment: _c, ...noComment } = base[0]
    const mine = [{ ...noComment, title: 'Mine' } as T]
    const theirs = [t(1, { title: 'Theirs', comment: 'x', bpm: 120 })]
    assert.deepEqual(mergeLibraryEdits(base, mine, theirs)!.tracks, [{ ...t(1, { title: 'Mine', bpm: 120 }) }])
  })

  it('adds and deletes from here apply; the other writer\'s stand, even for a song edited here', () => {
    const base = [t(1), t(2), t(3)]
    const mine = [base[0], { ...base[2], rating: 100 }, t(9)]          // deleted 2, edited 3, added 9
    const theirs = [t(1), t(2, { playCount: 4 }), t(4)]                 // deleted 3, added 4
    const m = mergeLibraryEdits(base, mine, theirs)!
    assert.deepEqual(ids(m.tracks), [1, 4, 9])
    assert.deepEqual([m.added, m.removed, m.goneElsewhere], [1, 1, 1])
  })

  it('renderer-shaped rows after a partial reload are not edits', () => {
    // The disk had skipCount 2, starredAt 1700000000000, no comment, artists [x]. A reload
    // coerced and blanked them, skipped the now-playing row, never touched the array.
    const disk = [t(1, { skipCount: 2, starredAt: 1_700_000_000_000, artists: ['x'] }), t(2, { rating: 40 })]
    const rendererBase = [
      t(1, { skipCount: '2', starredAt: '1700000000000', comment: '', artists: ['old'] }),
      t(2, { rating: 20 }),                                              // the now-playing row, left stale
    ]
    const mine = [rendererBase[0], { ...rendererBase[1], playCount: 1 }]  // one real edit: a play
    const theirs = [t(1, { skipCount: 3, starredAt: 1_800_000_000_000, artists: ['y'] }), t(2, { rating: 60 })]
    const m = mergeLibraryEdits(rendererBase, mine, theirs)!
    assert.deepEqual(m.tracks[0], theirs[0], 'the re-star and the new skip stand')
    assert.deepEqual(m.tracks[1], t(2, { rating: 60, playCount: 1 }), 'only the play is put on; their rating stands')
    void disk
  })

  it('one id added on both sides for two songs: refused; the same file: theirs', () => {
    const base = [t(1)]
    assert.equal(mergeLibraryEdits(base, [base[0], t(5, { title: 'Mine' })], [t(1), t(5, { title: 'Theirs', path: 'F02/other.m4a' })]), null)
    const same = mergeLibraryEdits(base, [base[0], t(5)], [t(1), t(5, { playCount: 1 })])!
    assert.deepEqual(same.tracks, [t(1), t(5, { playCount: 1 })])
  })

  it('anything else unsafe is null', () => {
    const ok = [t(1)]
    assert.equal(mergeLibraryEdits(null, ok, ok), null)
    assert.equal(mergeLibraryEdits(ok, ok, null), null)
    assert.equal(mergeLibraryEdits(ok, [{ title: 'no id' } as unknown as T], ok), null)
    assert.equal(mergeLibraryEdits(ok, ok, [t(1), t(1)]), null)
  })

  it('a library the size of Jake\'s merges quickly', () => {
    const rows = Array.from({ length: 12_000 }, (_, i) => t(i + 1, { album: `Album ${i % 900}`, year: 1990 + (i % 30) }))
    const mine = rows.map((r, i) => (i % 1000 === 0 ? { ...r, rating: 60 } : r))
    const theirs = rows.map((r, i) => (i % 777 === 0 ? { ...r, playCount: 4 } : { ...r }))
    const t0 = performance.now()
    const m = mergeLibraryEdits(rows, mine, theirs)!
    assert.ok(performance.now() - t0 < 1_500)
    assert.equal(m.reapplied, 12)
  })
})

describe('main: which read a save was built on', () => {
  it('a save built before a read that brought in another writer\'s changes is stale; ours never make it stale', () => {
    const b = createMainBase()
    const first = b.noteLoad(1_000_000)
    assert.equal(b.isStale(first), false)
    const saved = b.noteSelfWrite(1_000_500)
    assert.equal(b.noteLoad(1_000_500) > saved, true)
    assert.equal(b.isStale(first), false, 'a read of our own write is not another writer')
    const ext = b.noteLoad(1_060_000)                                      // the vault pull wrote it
    assert.equal(b.isStale(first), true)
    assert.equal(b.isStale(saved), true)
    assert.equal(b.isStale(ext), false)
    assert.equal(b.isStale(undefined), false, 'an older caller with no number: mtime check only')
  })
})

describe('a stale save after a merged save is never written whole', () => {
  it('the walk: edit → refused → merged → a queued stale save is refused → merged again', () => {
    const main = createMainBase()
    const rb = createRendererBase<T>()
    // Launch: the renderer loads read 1.
    const disk1 = [t(1), t(2)]
    rb.adoptNextState(main.noteLoad(1_000_000))
    rb.noteState(disk1)
    // Jake rates song 1; save A is built on read 1. Song 2 gets a play too: save B, same base.
    const a = { ...rb.forSave(), tracks: [{ ...disk1[0], rating: 80 }, disk1[1]] }
    const bSave = { ...rb.forSave(), tracks: [{ ...disk1[0], rating: 80 }, { ...disk1[1], playCount: 1 }] }
    // The vault pull writes library.json (song 3 added, song 1 re-tagged); the watcher's reload reads it.
    const disk2 = [t(1, { genre: 'Punk' }), t(2), t(3)]
    const seq2 = main.noteLoad(1_060_000)
    // A reaches main built on read 1: stale, refused. The renderer merges onto read 2.
    assert.equal(main.isStale(a.baseSeq), true)
    const mA = rb.mergeRefused(a, disk2, seq2)!
    assert.deepEqual(mA.tracks, [t(1, { genre: 'Punk', rating: 80 }), t(2), t(3)])
    // B, queued before the merge with the pre-merge list, reaches main: refused too, not written whole.
    assert.equal(main.isStale(bSave.baseSeq), true)
    const mB = rb.mergeRefused(bSave, disk2, seq2)!
    assert.deepEqual(mB.tracks, [t(1, { genre: 'Punk', rating: 80 }), t(2, { playCount: 1 }), t(3)], 'song 3 kept, both edits on')
    // The merged list is saved on read 2: not stale; it lands.
    const c = rb.forSave()
    assert.equal(main.isStale(c.baseSeq), false)
    rb.landed(mB.tracks, main.noteSelfWrite(1_060_900))
    assert.equal(main.isStale(rb.forSave().baseSeq), false)
  })

  it('a rescued import kept on screen but not on disk stays an add', () => {
    const rb = createRendererBase<T>()
    rb.adoptNextState(4, [9])
    rb.noteState([t(1), t(9)])
    const m = rb.mergeRefused({ ...rb.forSave(), tracks: [t(1), t(9)] }, [t(1, { playCount: 2 })], 5)!
    assert.deepEqual(ids(m.tracks), [1, 9])
  })

  it('nothing edited: nothing to dispatch, the base is left alone', () => {
    const rb = createRendererBase<T>()
    rb.adoptNextState(1)
    const base = [t(1)]
    rb.noteState(base)
    assert.equal(rb.mergeRefused({ ...rb.forSave(), tracks: base }, [t(1, { playCount: 3 })], 2), null)
    assert.equal(rb.forSave().base, base)
  })
})

describe('wiring', () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const index = readFileSync(join(here, '..', 'index.ts'), 'utf-8')
  const app = readFileSync(join(here, '..', '..', 'renderer', 'App.tsx'), 'utf-8')

  it('main numbers every read and save and refuses a stale one before writing', () => {
    assert.equal(index.match(/loadSeq = librarySaveBase\.noteLoad\(lastLoadedLibraryMtimeMs\)/g)?.length, 2, 'both load-tracks reads')
    assert.match(index, /if \(!force && librarySaveBase\.isStale\(baseSeq\)\) \{/)
    assert.match(index, /const savedSeq = librarySaveBase\.noteSelfWrite\(lastSelfWriteMtimeMs\)/)
    assert.ok(index.indexOf('librarySaveBase.isStale(baseSeq)') < index.indexOf("const tmp = LIBRARY_PATH + '.partial.json'"))
  })

  it('the renderer sends each save\'s base, merges a refused one, and adopts every load', () => {
    assert.match(app, /saveLibrary\(tracks, playlists, undefined, adoption, built\.baseSeq\)/)
    assert.match(app, /else if \(r\.error === 'external-write-conflict'\) void keepEditsAfterConflict\(\{ \.\.\.built, tracks \}\)/)
    assert.match(app, /saveBase\.noteState\(libState\.tracks\)\n\s*if \(!libraryLoaded\.current\)/)
    assert.equal(app.match(/saveBase\.adoptNextState\(/g)?.length, 3, 'launch, the external-change reload, orphan clean-up')
    assert.match(app, /saveBase\.reloading\(window\.electronAPI\.loadTracks\(\)/)
  })
})
