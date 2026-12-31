/**
 * What he chooses, used (Brief 278): homemini's nudge on the suggestion strip, and the exemplar rule
 * that waits. Songs are made up.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTasteIntent, parseTasteIntent, TASTE_INTENT_FRESH_MS, TASTE_INTENT_KEEP_MS } from '../taste-intent.ts'
import { pickChosenExemplars, pickTasteExemplars } from '../discovery-brain.ts'
import { suggestFromVibeHits, INTENT_NUDGE, type SuggestDiag, type SuggestibleTrack } from '../../renderer/utils/playlistSuggest.ts'

const NOW = Date.parse('2030-01-01T12:00:00Z')
const NONE = { ok: true, usable: false }

describe('homemini\'s answer', () => {
  test('good: the nudges. Off, old or odd in any part: not usable', () => {
    const good = { usable: true, w: 0.15, tracks: { 5: 1, 6: -0.4, 7: 0 } }
    assert.deepEqual(parseTasteIntent(good, NOW), { ok: true, usable: true, adj: { 5: 1, 6: -0.4, 7: 0 } })
    assert.deepEqual(parseTasteIntent({ usable: true, tracks: { 0: 0.2, 5: 1 } }, NOW), { ok: true, usable: true, adj: { 0: 0.2, 5: 1 } })
    assert.equal(parseTasteIntent({ ...good, builtAt: new Date(NOW - 3600_000).toISOString() }, NOW).usable, true)
    for (const bad of [
      null, 'x', [], {}, { usable: false }, { ...good, usable: 'yes' }, { usable: true }, { usable: true, tracks: [] }, { usable: true, tracks: {} },
      { usable: true, tracks: { 5: 1.2 } }, { usable: true, tracks: { 5: 1, 6: '0.4' } }, { usable: true, tracks: { 5: null } }, { usable: true, tracks: { 'x': 0.1 } },
      { ...good, builtAt: new Date(NOW - TASTE_INTENT_FRESH_MS - 1).toISOString() }, { ...good, builtAt: 'soon' }, { ...good, builtAt: 7 },
    ]) assert.deepEqual(parseTasteIntent(bad, NOW), NONE, JSON.stringify(bad))
  })

  test('asked once per ten minutes, by one question at a time; a silent homemini ends what was kept', async () => {
    let now = NOW
    const asked: string[] = []
    let answer: () => Promise<Response> = async () => new Response(JSON.stringify({ usable: true, tracks: { 5: 1 } }))
    const get = createTasteIntent({ hubBase: () => 'http://hub.test', now: () => now, fetchImpl: ((u: string) => { asked.push(u); return answer() }) as unknown as typeof fetch })
    const [a, b] = await Promise.all([get(), get()])
    assert.deepEqual([a, b, asked], [{ ok: true, usable: true, adj: { 5: 1 } }, a, ['http://hub.test/api/taste-intent']])
    now += TASTE_INTENT_KEEP_MS - 1
    assert.equal((await get()).usable, true)
    assert.equal(asked.length, 1)
    now += 1
    answer = async () => { throw new Error('no answer') }
    assert.deepEqual(await get(), NONE)
    await get()
    assert.equal(asked.length, 2, 'no is kept too')
    now += TASTE_INTENT_KEEP_MS
    for (const r of [new Response('{', { status: 200 }), new Response('{}', { status: 404 })]) { answer = async () => r; assert.deepEqual(await get(), NONE); now += TASTE_INTENT_KEEP_MS }
  })

  test('no address for homemini: no question', async () => {
    const get = createTasteIntent({ hubBase: () => null, fetchImpl: (() => { throw new Error('asked') }) as unknown as typeof fetch })
    assert.deepEqual(await get(), NONE)
  })
})

describe('the strip', () => {
  const playlist: SuggestibleTrack[] = Array.from({ length: 6 }, (_, i) => ({ id: 3000 + i, title: `p${i}`, artist: `pl${i}`, subgenrePath: 'Rock › Indie' }))
  const lib: SuggestibleTrack[] = [
    { id: 1, title: 'a', artist: 'A', subgenrePath: 'Rock › Indie', playCount: 8, rating: 5 },
    { id: 2, title: 'b', artist: 'B', subgenrePath: 'Rock › Indie', playCount: 7, rating: 5 },
    { id: 3, title: 'c', artist: 'C', subgenrePath: 'Jazz › Bebop' },
  ]
  const hits = [{ trackId: 1, score: 0.7, cluster: 0 }, { trackId: 2, score: 0.7, cluster: 0 }, { trackId: 3, score: 0.3, cluster: 0 }]
  const run = (adj?: Map<number, number>, quiz?: Map<number, number>): { ids: number[]; diag: Map<number, SuggestDiag> } => {
    const diag = new Map<number, SuggestDiag>()
    return { ids: suggestFromVibeHits(playlist, lib, hits, 3, 0, [6], {}, diag, new Set(), undefined, quiz, 3, adj).map((t) => t.id), diag }
  }
  test('no nudges, or none for these songs: the very same strip and the same reasons', () => {
    assert.equal(run().ids[0], 1)
    assert.deepEqual(run(new Map()), run())
    assert.deepEqual(run(new Map([[99, 1]])), run())
    assert.deepEqual(run(new Map([[1, 0], [2, 0]])), run())
  })
  test('a nudge scales the taste term by at most 15%, whichever signal spoke', () => {
    const plain = run().diag, up = run(new Map([[2, 1], [1, -1]]))
    assert.equal(up.ids[0], 2)
    assert.equal(up.diag.get(2)!.ta, plain.get(2)!.ta * (1 + INTENT_NUDGE))
    assert.equal(up.diag.get(1)!.ta, plain.get(1)!.ta * (1 - INTENT_NUDGE))
    assert.equal(INTENT_NUDGE, 0.15)
    assert.equal(run(new Map([[2, 0.5]]), new Map([[2, 0.4]])).diag.get(2)!.ta, 0.4 * 1.075)
    assert.deepEqual({ ...up.diag.get(2)!, ta: 0 }, { ...plain.get(2)!, ta: 0 }, 'nothing else moves')
  })
})

describe('the songs that stand for his taste', () => {
  const tracks = [{ id: 1, playCount: 5 }, { id: 2, playCount: 6 }, { id: 3, playCount: 90 }, { id: 4, rating: 4 }, { id: 5, rating: 3, playCount: 5 }, { id: 6, playCount: 41 }]
  test('today: four stars or six plays, however they came', () => {
    assert.deepEqual(pickTasteExemplars(tracks), [3, 4, 6, 2])
    assert.deepEqual(pickTasteExemplars(tracks, 2), [3, 4])
  })
  test('waiting: plays that happened by themselves do not make a song one of them', () => {
    const chosen = new Map([[3, 0], [2, 6], [1, 8]])
    assert.deepEqual(pickChosenExemplars(tracks, chosen), [4, 6, 1, 2])
    assert.deepEqual(pickChosenExemplars(tracks, new Map()), pickTasteExemplars(tracks), 'nothing known: today\'s answer')
    assert.deepEqual(pickChosenExemplars([{ id: 9, rating: 5, playCount: 50 }], new Map([[9, 0]])), [9], 'a star is his own word')
  })
  test('and nothing uses it', () => {
    const src = (p: string): string => readFileSync(join(import.meta.dirname, '..', p), 'utf8')
    assert.match(src('discovery-brain.ts'), /const exemplarIds = pickTasteExemplars\(libraryTracks\)/)
    assert.match(src('workout-sync-ipc.ts'), /exemplarIds: pickTasteExemplars\(tracks\)/)
    for (const f of ['discovery-brain.ts', 'workout-sync-ipc.ts', 'index.ts']) assert.doesNotMatch(src(f).replace(/export function pickChosenExemplars/, ''), /pickChosenExemplars\(/, f)
  })
})
