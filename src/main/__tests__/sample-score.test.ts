import assert from 'node:assert/strict'
import test from 'node:test'
import { cueProblem, listeningCue, score, startStudy } from '../../renderer/samples/score.ts'
import type { Track } from '../../renderer/types.ts'

const song = (id: number, artist: string, title: string) => ({ id, artist, title, path: '/test/' + id }) as Track
const power = song(1, 'Kanye West', 'POWER')
const chant = song(2, 'Continent No. 6', 'Afromerica')
const drums = song(3, 'Cold Grits', "It's Your Thing")
const voice = song(4, 'King Crimson', '21st Century Schizoid Man (Including Mirrors)')
const library = [chant, drums, voice]
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' vs ' + b)

test('full-record listening guides preserve independent offsets and native speed in one direction', () => {
  const harder = song(5, 'Daft Punk', 'Harder, Better, Faster, Stronger')
  const cases = [
    [song(6, 'Daft Punk', 'Digital Love'), song(7, 'George Duke', 'I Love You More'), 8, 0, 8],
    [harder, song(8, 'Edwin Birdsong', 'Cola Bottle Baby'), 0, 5, 8],
    [song(9, 'Kanye West', 'Stronger'), harder, 0, 20, 10],
    [song(10, 'Daft Punk', 'One More Time'), song(11, 'Eddie Johns', 'More Spell On You'), 0, 18, 10],
    [song(12, 'Kanye West', 'I Wonder'), song(13, 'Labi Siffre', 'My Song'), 24, 23, 10],
    [song(14, 'Kanye West', 'Runaway'), song(15, 'Pete Rock & C.L. Smooth', 'The Basement'), 36, 0, 10],
  ] as const
  for (const [track, source, songStart, sourceStart, seconds] of cases) {
    assert.deepEqual(listeningCue(track, source), { songStart, sourceStart, seconds, speed: 1 })
    assert.equal(listeningCue(source, track), undefined)
    assert.equal(listeningCue({ ...track, artist: 'Other artist' }, source), undefined)
    assert.equal(listeningCue(track, { ...source, artist: 'Cover artist' }), undefined)
    assert.equal(listeningCue({ ...track, title: track.title + ' (Live)' }, source), undefined)
    assert.equal(listeningCue(track, { ...source, title: source.title + ' (Remix)' }), undefined)
  }
  assert.equal(listeningCue(cases[0][0], cases[1][1]), undefined)
  assert.equal(listeningCue(power, chant), undefined)
})

test('Runaway with the guest credit uses the vocal guide only for The Basement', () => {
  const runaway = song(1, 'Kanye West', 'Runaway (feat. Pusha T)')
  assert.deepEqual(listeningCue(runaway, song(2, 'Pete Rock & C.L. Smooth', 'The Basement')),
    { songStart: 36, sourceStart: 0, seconds: 10, speed: 1 })
  assert.equal(listeningCue(runaway, song(3, 'The Backyard Heavies', 'Expo 83')), undefined)
})

test('the guide selects unique playable recordings and leaves ambiguous or live editions out', () => {
  const other = startStudy({ ...power, title: 'POWER (Live)' }, library)
  assert.equal(other.power, false)
  assert.ok(other.records.slice(1).every(c => !c.track))
  const matched = startStudy({ ...power, artist: 'Ye' }, [
    chant, { ...chant, id: 5, path: '/test/5' }, { ...voice, audioMissing: true },
    { ...drums, title: "It's Your Thing (Live)" }, { ...voice, path: '' },
  ])
  assert.ok(matched.power)
  assert.ok(matched.records.slice(1).every(c => !c.track))
})

test('POWER fits the chant to 77 BPM, sequences the break and leaves the last bar to the voice', () => {
  const study = startStudy({ ...power, bpm: 154 }, library)
  assert.equal(study.bpm, 77)
  assert.deepEqual(study.records.map(c => [c.track?.id, c.start]), [[1, 0], [2, 11], [3, 0], [4, 52]])
  const chapters = score(study, new Set([0, 1, 2, 3]))
  const bar = 240 / 77
  const chantLoop = chapters.find(c => c.lanes[0].source === 1 && c.lanes[0].cuts.length === 8)!
  assert.equal(chantLoop.lanes[0].cuts.map(c => c.label).join(''), 'ABABABCD')
  for (const cut of chantLoop.lanes[0].cuts) {
    near(cut.duration, bar / 2)
    near(cut.length / cut.duration, 1.19)
  }
  const finale = chapters.at(-1)!
  near(finale.duration, bar * 3)
  assert.deepEqual(finale.lanes.map(l => l.source), [1, 2, 'sub', 'chords', 3])
  for (const lane of finale.lanes.slice(0, -1)) {
    assert.ok(lane.cuts.every(c => c.at + c.duration <= bar * 2 + 1e-7))
  }
  const hits = finale.lanes[1].cuts
  for (const hit of hits) near(hit.at * 16 / bar, Math.round(hit.at * 16 / bar))
  assert.deepEqual(finale.lanes[2].cuts.map(c => c.at), hits.filter(c => c.label === 'Kick').map(c => c.at))
  const calls = finale.lanes.at(-1)!.cuts
  assert.equal(calls.slice(0, 3).map(c => c.label).join(''), 'ABA')
  const last = calls.at(-1)!
  assert.ok(last.preservePitch)
  near(study.records[3].start + last.from, 59)
  near(last.length, 3.39)
  near(last.at, bar * 2)
  near(last.duration, bar)
})

test('all sixteen subsets of available POWER recordings stay within their source and chapter', () => {
  const study = startStudy(power, library)
  for (let mask = 0; mask < 16; mask++) {
    const ready = new Set([0, 1, 2, 3].filter(i => mask & (1 << i)))
    const chapters = score(study, ready)
    assert.equal(chapters.length > 0, ready.size > 0)
    const used = new Set<number>()
    for (const ch of chapters) for (const lane of ch.lanes) {
      assert.ok(lane.cuts.length > 0)
      for (const c of lane.cuts) {
        assert.ok(c.at >= 0 && c.duration > 0 && c.at + c.duration <= ch.duration + 1e-7)
        if (typeof lane.source === 'number') {
          used.add(lane.source)
          assert.ok(c.from >= 0 && c.length > 0 && c.from + c.length <= study.records[lane.source].seconds + 1e-7)
        } else assert.ok(ready.has(2))
      }
    }
    assert.deepEqual(used, ready)
  }
})

test('custom cues bound tempo, clip length, available audio and eight-step patterns', () => {
  const tempo = (bpm?: number) => startStudy({ ...chant, bpm }, []).bpm
  assert.deepEqual([tempo(), tempo(0), tempo(30), tempo(95.7), tempo(230)], [96, 96, 50, 96, 200])
  const cue = { ...startStudy(chant, []).records[1], track: drums, start: 2, seconds: 16 }
  assert.equal(cueProblem(cue, 18), null)
  assert.equal(cueProblem({ ...cue, seconds: 0.5, pattern: 'A-------' }, 0), null)
  assert.ok(cueProblem(cue, 17.99))
  for (const seconds of [NaN, Infinity, 0.49, 16.01]) assert.ok(cueProblem({ ...cue, seconds }, 0))
  for (const start of [NaN, Infinity, -0.01]) assert.ok(cueProblem({ ...cue, start }, 0))
  for (const pattern of ['', 'A', '--------', 'ABCDABCE', 'ABCDABCDA']) assert.ok(cueProblem({ ...cue, pattern }, 0))
})

test('custom audition separates original clips from the edited loop and combines only multiple layers', () => {
  const study = startStudy({ ...chant, bpm: 120 }, [])
  Object.assign(study.records[1], { track: drums, start: 12, seconds: 8, pattern: 'D--B---A' })
  Object.assign(study.records[2], { track: voice, start: 3, seconds: 4 })
  const one = score(study, new Set([0, 1]))
  assert.deepEqual(one.filter(ch => ch.kind === 'record').map(ch => ch.title), [chant.title, drums.title])
  const loops = one.filter(ch => ch.kind !== 'record')
  assert.equal(loops.length, 1)
  assert.equal(loops[0].duration, 8)
  assert.deepEqual(loops[0].lanes[0].cuts.map(c => [c.at, c.from, c.length, c.duration]),
    [[0, 6, 2, 1], [3, 2, 2, 1], [7, 0, 2, 1]])
  const combined = score(study, new Set([0, 1, 2])).at(-1)!
  assert.equal(combined.title, 'Combined loop')
  assert.deepEqual(combined.lanes.map(l => l.source), [1, 2])
})
