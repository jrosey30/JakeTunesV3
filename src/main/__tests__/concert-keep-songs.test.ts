// A concert that keeps every song in the library too (2026-12-13; Jake, on Justice's GTA VI score and
// Alice in Chains Unplugged: "make alice in chains unplugged a live concert as well as individual
// songs in library", "i want all 51 songs in my library still though").
import { test, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { songsNotKept, withEverySongKept, showsToKeepWhole } from '../../common/concert-keep-songs.ts'

const entry = { mergedTrackId: 900, cues: [{ trackId: 1 }, { trackId: 2 }, { trackId: 3 }], promotedTrackIds: [2] }

test('every song of the show is kept, once each, and nothing else on the entry changes', () => {
  const next = withEverySongKept(entry)
  assert.deepEqual(next.promotedTrackIds, [2, 1, 3])
  assert.equal(next.mergedTrackId, 900)
  assert.deepEqual(entry.promotedTrackIds, [2], 'the old entry is not changed')
})

test('how many are still hidden; a show with all of them kept is left as it is', () => {
  assert.equal(songsNotKept(entry), 2)
  const all = withEverySongKept(entry)
  assert.equal(songsNotKept(all), 0)
  assert.equal(withEverySongKept(all), all)
})

// Jake (2026-12-13): "i think we release the live concert tracks into the library as well as keep
// the full set mode. but full set mode still needs to work. retire crowd noise".
describe('every show keeps its songs (2026-12-13)', () => {
  const read = (p: string): string => readFileSync(join(import.meta.dirname, '../..', p), 'utf8')
  it('picks out every show with a song still hidden, and leaves the rest alone', () => {
    const sets = {
      a: { mergedTrackId: 9, cues: [{ trackId: 1 }, { trackId: 2 }], promotedTrackIds: [2] },
      b: { mergedTrackId: 8, cues: [{ trackId: 3 }], promotedTrackIds: [3] },
      c: { mergedTrackId: 7, cues: [{ trackId: 4 }, { trackId: 5 }] },
    }
    const out = showsToKeepWhole(sets)
    assert.deepEqual(out.map(([k]) => k), ['a', 'c'])
    assert.deepEqual(out.find(([k]) => k === 'a')![1].promotedTrackIds, [2, 1])
    assert.deepEqual(out.find(([k]) => k === 'c')![1].promotedTrackIds, [4, 5])
    assert.equal(out.find(([k]) => k === 'a')![1].mergedTrackId, 9, 'the full set is untouched')
    assert.deepEqual(showsToKeepWhole({ b: sets.b }), [])
  })
  it('the app keeps every show whole at load, and a new show starts whole', () => {
    const live = read('renderer/liveSets.ts')
    assert.match(live, /showsToKeepWhole\(res\.sets\)/)
    assert.match(live, /export async function registerLiveSet\(albumKey: string, entry: LiveSetEntry\): Promise<void> \{\n  const whole = withEverySongKept\(entry\)/)
  })
  it('the crowd is retired: no page loads or offers it', () => {
    for (const p of ['renderer/views/AlbumDetailView.tsx', 'renderer/views/ConcertDetailView.tsx']) {
      assert.doesNotMatch(read(p), /concertCrowd|Crowd on|extractConcertCrowd/, p)
    }
  })
  it('the album page says Play Full Set', () => {
    assert.doesNotMatch(read('renderer/views/AlbumDetailView.tsx'), /Play Live Album/)
  })
})
