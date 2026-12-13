// A concert that keeps every song in the library too (2026-12-13; Jake, on Justice's GTA VI score and
// Alice in Chains Unplugged: "make alice in chains unplugged a live concert as well as individual
// songs in library", "i want all 51 songs in my library still though").
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { songsNotKept, withEverySongKept } from '../../common/concert-keep-songs.ts'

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
