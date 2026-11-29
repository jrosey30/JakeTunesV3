/**
 * A save that finds library.json changed under it keeps its edits (main/library-save-merge.ts, 2026-11-29).
 *
 * Before: save-library refused ('external-write-conflict', 45 times in a week on
 * homemini's app), the renderer reloaded the disk copy, and the reload put the
 * edited fields back: the edit was lost without a word. Now the save is merged
 * onto the fresh copy, three ways, and written through the usual guards.
 *
 *   • a field changed here lands on their row; their other changes stay
 *   • both changed one field: this Mac's edit (the newest act) wins
 *   • a song added here is added; one deleted here is deleted
 *   • a song the other writer added or deleted stays that way, edited here or not
 *   • the playlists are this Mac's only if it changed them
 *   • anything unsafe (no base, a row with no id, duplicate ids, a file that won't parse) = null: refused as before
 *   • the wiring in index.ts: the base is stamped at every load and after the rename, the merge runs only on a conflict
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mergeSaveOverExternal, parseLibraryDoc } from '../library-save-merge.ts'

const t = (id: number, extra: Record<string, unknown> = {}) => ({ id, title: `Song ${id}`, artist: 'A', playCount: 0, ...extra })
const doc = (tracks: unknown[], playlists: unknown[] = []) => ({ tracks, playlists })

describe('mergeSaveOverExternal', () => {
  it('a field changed here lands on their row; their own changes stay', () => {
    const base = doc([t(1), t(2)])
    const mine = doc([t(1, { rating: 80 }), t(2)])
    const theirs = doc([t(1, { genre: 'Punk' }), t(2, { playCount: 5 })])
    const m = mergeSaveOverExternal(base, mine, theirs)!
    assert.deepEqual(m.tracks, [t(1, { genre: 'Punk', rating: 80 }), t(2, { playCount: 5 })])
    assert.equal(m.reapplied, 1)
  })

  it('both changed one field: this Mac\'s edit wins; a field removed here is removed', () => {
    const base = doc([t(1, { title: 'Old', comment: 'x' })])
    const mine = doc([{ id: 1, title: 'Mine', artist: 'A', playCount: 0 }])
    const theirs = doc([t(1, { title: 'Theirs', comment: 'x', bpm: 120 })])
    assert.deepEqual(mergeSaveOverExternal(base, mine, theirs)!.tracks, [{ id: 1, title: 'Mine', artist: 'A', playCount: 0, bpm: 120 }])
  })

  it('a song added here is added; one deleted here is deleted', () => {
    const base = doc([t(1), t(2)])
    const mine = doc([t(1), t(3)])
    const theirs = doc([t(1), t(2, { playCount: 9 })])
    const m = mergeSaveOverExternal(base, mine, theirs)!
    assert.deepEqual(m.tracks.map((r) => (r as { id: number }).id), [1, 3])
    assert.equal(m.added, 1)
    assert.equal(m.removed, 1)
  })

  it('the other writer\'s adds and deletes stand, even for a song edited here', () => {
    const base = doc([t(1), t(2)])
    const mine = doc([t(1), t(2, { rating: 100 })])
    const theirs = doc([t(1), t(4)])
    const m = mergeSaveOverExternal(base, mine, theirs)!
    assert.deepEqual(m.tracks.map((r) => (r as { id: number }).id), [1, 4])
    assert.equal(m.goneElsewhere, 1)
  })

  it('nothing changed here: theirs exactly', () => {
    const base = doc([t(1), t(2)], [{ id: 'p' }])
    const theirs = doc([t(2, { playCount: 3 }), t(1)], [{ id: 'q' }])
    const m = mergeSaveOverExternal(base, doc([t(1), t(2)], [{ id: 'p' }]), theirs)!
    assert.deepEqual(m, { ...theirs, reapplied: 0, added: 0, removed: 0, goneElsewhere: 0, playlistsMine: false })
  })

  it('the playlists are this Mac\'s only if it changed them', () => {
    const base = doc([t(1)], [{ id: 'p', name: 'Old' }])
    const theirs = doc([t(1)], [{ id: 'p', name: 'Theirs' }])
    assert.deepEqual(mergeSaveOverExternal(base, doc([t(1)], [{ id: 'p', name: 'Mine' }]), theirs)!.playlists, [{ id: 'p', name: 'Mine' }])
    assert.deepEqual(mergeSaveOverExternal(base, doc([t(1)], [{ id: 'p', name: 'Old' }]), theirs)!.playlists, [{ id: 'p', name: 'Theirs' }])
  })

  it('anything unsafe is null, so the save is refused as before', () => {
    const ok = doc([t(1)])
    assert.equal(mergeSaveOverExternal(null, ok, ok), null, 'no base')
    assert.equal(mergeSaveOverExternal(ok, ok, null), null, 'theirs unreadable')
    assert.equal(mergeSaveOverExternal(ok, doc([{ title: 'no id' }]), ok), null, 'a row with no id')
    assert.equal(mergeSaveOverExternal(ok, ok, doc([t(1), t(1)])), null, 'duplicate ids')
    assert.equal(parseLibraryDoc('{"tracks": ['), null)
    assert.equal(parseLibraryDoc('{"nope": 1}'), null)
    assert.equal(parseLibraryDoc(null), null)
    assert.deepEqual(parseLibraryDoc(JSON.stringify({ tracks: [t(1)] })), { tracks: [t(1)], playlists: [] })
  })

  it('a library the size of Jake\'s merges quickly', () => {
    const rows = Array.from({ length: 12_000 }, (_, i) => t(i + 1, { album: `Album ${i % 900}`, year: 1990 + (i % 30), path: `F${i % 50}/x${i}.m4a` }))
    const mine = rows.map((r, i) => (i % 1000 === 0 ? { ...r, rating: 60 } : r))
    const theirs = rows.map((r, i) => (i % 777 === 0 ? { ...r, playCount: 4 } : r))
    const t0 = performance.now()
    const m = mergeSaveOverExternal(doc(rows), doc(mine), doc(theirs))!
    assert.ok(performance.now() - t0 < 1_500)
    assert.equal(m.reapplied, 12)
    assert.equal(m.tracks.length, 12_000)
  })
})

describe('save-library wiring (index.ts)', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.ts'), 'utf-8')

  it('the base is what was last read or written', () => {
    assert.equal(src.match(/lastAgreedLibraryJson = raw/g)?.length, 2, 'both load-tracks reads')
    assert.match(src, /await renameFS\(tmp, LIBRARY_PATH\)\n\s*lastAgreedLibraryJson = payload/, 'after the rename, never before the write lands')
  })

  it('merges only on a conflict, refuses when it can\'t, and tells the renderer to reload a merged save', () => {
    assert.match(src, /const merged = driftFromLoad > 2000 && driftFromSelfWrite > 2000\s*\n\s*\? mergeSaveOverExternal\(parseLibraryDoc\(lastAgreedLibraryJson\)/)
    assert.match(src, /\} else if \(merged === null\) \{\s*\n\s*console\.warn\(`\[save-library\] EXTERNAL-WRITE CONFLICT/)
    assert.match(src, /if \(mergedOverExternal\) sendToRenderer\('library-external-change'\)/)
  })
})
