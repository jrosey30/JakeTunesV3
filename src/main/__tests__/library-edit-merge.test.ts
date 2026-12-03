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
 *   • a reload of the disk copy merges with the list on screen: an unsaved edit stays (B)
 *   • a refused save's edits go back on the list on screen, never on a second read (A)
 *   • a merge that can't run says why (C); remove-dead-tracks' write is numbered (D)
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

  it('remove-dead-tracks\' own write makes every older list stale (no dead songs brought back)', () => {
    const b = createMainBase()
    const before = b.noteLoad(1_000_000)
    b.noteMainWrite(1_000_700)
    assert.equal(b.isStale(before), true)
    const after = b.noteLoad(1_000_700)
    assert.equal(b.isStale(after), false, 'the read of that write is current')
  })
})

/** A renderer: a base, a list on screen, and main. */
function rig(disk: T[]) {
  const main = createMainBase()
  const rb = createRendererBase<T>()
  const refused: string[] = []
  rb.adoptNextState(main.noteLoad(1_000_000))
  rb.noteState(disk)
  return { main, rb, refused, onRefuse: (why: string) => { refused.push(why) } }
}

describe('a reload of the disk copy keeps this Mac\'s unsaved edits (B)', () => {
  it('an edit made just before the reload stays, the other writer\'s changes come in, and the edit is still an edit', () => {
    const r = rig([t(1), t(2), t(3)])
    const disk1 = r.rb.forSave().base!
    // Jake rates song 1; its save hasn't gone out yet.
    const screen = [{ ...disk1[0], rating: 80 }, disk1[1], disk1[2]]
    // The vault pull rewrites library.json: song 2 re-tagged, song 3 gone, song 4 new.
    const disk2 = [t(1), t(2, { genre: 'Punk' }), t(4)]
    const kept = r.rb.reloadOnto(screen, disk2, r.main.noteLoad(1_060_000), undefined, r.onRefuse)!
    assert.equal(kept.changed, true)
    assert.deepEqual(kept.tracks, [t(1, { rating: 80 }), t(2, { genre: 'Punk' }), t(4)])
    // The new base is disk as shown: the rating is still an edit, so a refusal after this keeps it.
    const save = { ...r.rb.forSave(), tracks: kept.tracks }
    assert.equal(r.main.isStale(save.baseSeq), false)
    const again = mergeLibraryEdits(save.base, save.tracks, [t(1, { playCount: 5 }), t(2, { genre: 'Punk' }), t(4)])!
    assert.deepEqual(again.tracks[0], t(1, { rating: 80, playCount: 5 }))
  })

  it('unchanged rows keep their objects; nothing new = nothing to dispatch', () => {
    const r = rig([t(1), t(2)])
    const screen = r.rb.forSave().base!
    const kept = r.rb.reloadOnto(screen, [t(1), t(2)], 2)!
    assert.equal(kept.changed, false)
    assert.equal(kept.tracks[0], screen[0])
  })

  it('renderer-shaped rows: a coerced field is not an edit, so disk\'s value comes in', () => {
    const r = rig([t(1, { skipCount: '2', comment: '' })])                // on screen after an earlier partial reload
    const screen = r.rb.forSave().base!
    const kept = r.rb.reloadOnto(screen, [t(1, { skipCount: 3, starredAt: 1_800_000_000_000 })], 2)!
    assert.deepEqual(kept.tracks, [t(1, { skipCount: 3, starredAt: 1_800_000_000_000 })])
  })

  it('the playing song\'s row stays as shown, and its own edits still count', () => {
    const r = rig([t(1), t(2)])
    const base = r.rb.forSave().base!
    const playing = { ...base[1], playCount: 1 }
    const kept = r.rb.reloadOnto([base[0], playing], [t(1), t(2, { rating: 20 })], 2, 2)!
    assert.equal(kept.tracks[1], playing)
    const m = mergeLibraryEdits(r.rb.forSave().base, kept.tracks, [t(1), t(2, { rating: 20 })])!
    assert.deepEqual(m.tracks[1], t(2, { rating: 20, playCount: 1 }), 'its play is still an edit against the old base')
  })

  it('a merge that can\'t run says why (C) and the reload falls back', () => {
    const r = rig([t(1)])
    const kept = r.rb.reloadOnto([t(1), t(5, { path: 'mine.m4a' })], [t(1), t(5, { path: 'theirs.m4a' })], 2, undefined, r.onRefuse)
    assert.equal(kept, null)
    assert.deepEqual(r.refused, ['id-added-both-sides'])
    const none = createRendererBase<T>()
    const why: string[] = []
    assert.equal(none.reloadOnto([t(1)], [t(1)], 1, undefined, (w) => why.push(w)), null)
    assert.deepEqual(why, ['no-base'])
  })
})

describe('a refused save keeps its edits on the list on screen (A)', () => {
  it('after a merging reload: nothing to put back, and edits made since are not wiped', () => {
    const r = rig([t(1), t(2)])
    const base = r.rb.forSave().base!
    const save = { ...r.rb.forSave(), tracks: [{ ...base[0], rating: 80 }, base[1]] }
    // The reload that the refusal set off merges; then Jake plays song 2.
    const kept = r.rb.reloadOnto(save.tracks, [t(1, { genre: 'Punk' }), t(2)], r.main.noteLoad(1_060_000))!
    const screen = [kept.tracks[0], { ...kept.tracks[1], playCount: 1 }]
    assert.equal(r.rb.afterRefusal(save, screen), null, 'the screen already has the rating')
    assert.equal(r.rb.stillOn(save.baseSeq), false, 'a new base: the list is saved again on it')
    void screen
  })

  it('after a reload that had to put disk\'s values on screen: the save\'s edits go back on the list on screen', () => {
    const r = rig([t(1), t(2)])
    const base = r.rb.forSave().base!
    const save = { ...r.rb.forSave(), tracks: [{ ...base[0], rating: 80 }, base[1]] }
    r.rb.reloadFellBack()
    // On screen now: disk's values (rating gone), plus a play Jake made since.
    const screen = [t(1, { genre: 'Punk' }), t(2, { playCount: 1 })]
    const back = r.rb.afterRefusal(save, screen)!
    assert.deepEqual(back, [t(1, { genre: 'Punk', rating: 80 }), t(2, { playCount: 1 })], 'the rating is back and the play is kept')
    assert.equal(r.rb.afterRefusal(save, back), null, 'once')
  })

  it('a stale save after a merged reload is refused by main, never written whole', () => {
    const r = rig([t(1), t(2)])
    const base = r.rb.forSave().base!
    const queued = { ...r.rb.forSave(), tracks: [{ ...base[0], rating: 80 }, base[1]] }   // built on read 1
    const seq2 = r.main.noteLoad(1_060_000)                                                // song 3 arrived
    r.rb.reloadOnto(queued.tracks, [t(1), t(2), t(3)], seq2)
    assert.equal(r.main.isStale(queued.baseSeq), true)
    assert.equal(r.main.isStale(r.rb.forSave().baseSeq), false)
  })

  it('a rescued import kept on screen but not on disk stays an add', () => {
    const rb = createRendererBase<T>()
    rb.adoptNextState(4, [9])
    rb.noteState([t(1), t(9)])
    const kept = rb.reloadOnto([t(1), t(9)], [t(1, { playCount: 2 })], 5)!
    assert.deepEqual(ids(kept.tracks), [1, 9])
  })
})

describe('a refusal that arrives before the reload\'s render (review of #527 head 3ab14ae7)', () => {
  it('fallback reload, then the refusal: queued, then merged onto the RENDERED disk list, which keeps the other writer\'s song', () => {
    const r = rig([t(1), t(2)])
    const base = r.rb.forSave().base!
    const save = { ...r.rb.forSave(), tracks: [{ ...base[0], rating: 80 }, base[1]] }
    // The reload's merge falls back: disk's list (song 3 is new) is dispatched as is, not yet rendered.
    const disk = [t(1, { genre: 'Punk' }), t(2), t(3)]
    r.rb.reloadFellBack()
    r.rb.adoptNextState(r.main.noteLoad(1_060_000))
    assert.equal(r.rb.renderPending(), true)
    // keepEditsAfterConflict: the refs still hold the pre-reload list, so it only queues.
    r.rb.queueRefused(save)
    // The render: the tracks effect notes the state, then takes the refusal on it.
    r.rb.noteState(disk)
    assert.equal(r.rb.renderPending(), false)
    const back = r.rb.takeQueued(disk)!
    assert.deepEqual(back, [t(1, { genre: 'Punk', rating: 80 }), t(2), t(3)], 'song 3 kept, the rating back')
    // That list saves on the new base: not stale, and only the rating reads as an edit.
    assert.equal(r.main.isStale(r.rb.forSave().baseSeq), false)
    const m = mergeLibraryEdits(r.rb.forSave().base, back, [t(1, { genre: 'Punk' }), t(2), t(3), t(4)])!
    assert.deepEqual(ids(m.tracks), [1, 2, 3, 4])
    assert.equal(m.reapplied, 1)
    assert.equal(r.rb.takeQueued(back), null, 'once')
  })

  it('a merging reload that changed nothing pending: a refusal is handled at once', () => {
    const r = rig([t(1)])
    r.rb.reloadOnto(r.rb.forSave().base!, [t(1)], 2)
    assert.equal(r.rb.renderPending(), false)
  })
})

describe('a song deleted here (not yet saved) across two outside reloads', () => {
  it('stays deleted: the base keeps every disk row', () => {
    const r = rig([t(1), t(2), t(3)])
    const base = r.rb.forSave().base!
    const screen = [base[0], base[2]]                                    // Jake deleted song 2
    const k1 = r.rb.reloadOnto(screen, [t(1), t(2), t(3), t(4)], r.main.noteLoad(1_060_000))!
    assert.deepEqual(ids(k1.tracks), [1, 3, 4])
    assert.ok(r.rb.forSave().base!.some((x) => x.id === 2), 'song 2 is still in the base')
    const k2 = r.rb.reloadOnto(k1.tracks, [t(1), t(2), t(3), t(4), t(5)], r.main.noteLoad(1_120_000))!
    assert.deepEqual(ids(k2.tracks), [1, 3, 4, 5], 'not brought back by the second reload')
    const m = mergeLibraryEdits(r.rb.forSave().base, k2.tracks, [t(1), t(2), t(3), t(4), t(5)])!
    assert.deepEqual(ids(m.tracks), [1, 3, 4, 5])
    assert.equal(m.removed, 1)
  })
})

describe('wiring', () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const index = readFileSync(join(here, '..', 'index.ts'), 'utf-8')
  const app = readFileSync(join(here, '..', '..', 'renderer', 'App.tsx'), 'utf-8')

  it('main numbers every read and save and refuses a stale one before writing', () => {
    assert.equal(index.match(/loadSeq = librarySaveBase\.noteLoad\(lastLoadedLibraryMtimeMs\)/g)?.length, 2, 'both load-tracks reads')
    // Project Fluidity Step 3: the save is library-save.ts, wired with this base.
    const saver = readFileSync(join(here, '..', 'library-save.ts'), 'utf-8')
    assert.match(index, /saveBase: librarySaveBase,/)
    assert.match(saver, /if \(!force && d\.saveBase\.isStale\(o\.baseSeq\)\) \{/)
    assert.match(saver, /const savedSeq = d\.saveBase\.noteSelfWrite\(d\.mtimes\.lastSelfWrite\(\)\)/)
    assert.match(index, /librarySaveBase\.noteMainWrite\(lastSelfWriteMtimeMs\)\n\s*return true/, 'remove-dead-tracks numbers its write')
    assert.ok(saver.indexOf('d.saveBase.isStale(o.baseSeq)') < saver.indexOf("const tmp = d.libraryPath + '.partial.json'"), 'refused before anything is staged')
  })

  it('the renderer sends each save\'s base, merges a refused one, and adopts every load', () => {
    assert.match(app, /saveLibrary\(tracks, playlists, undefined, adoption, built\.baseSeq\)/)
    assert.match(app, /else if \(r\.error === 'external-write-conflict'\) void keepEditsAfterConflict\(\{ \.\.\.built, tracks \}\)/)
    assert.match(app, /saveBase\.noteState\(libState\.tracks\)\n[^\n]*\n\s*const back = saveBase\.takeQueued\(libState\.tracks, noteMergeRefused\)/, 'a queued refusal is handled on the rendered state')
    assert.match(app, /if \(saveBase\.renderPending\(\)\) \{ saveBase\.queueRefused\(save\); return \}/, 'never merged through a ref the render hasn\'t caught up with')
    assert.equal(app.match(/saveBase\.adoptNextState\(/g)?.length, 3, 'launch, the external-change reload, orphan clean-up')
    assert.match(app, /saveBase\.reloading\(window\.electronAPI\.loadTracks\(\)/)
  })
})
