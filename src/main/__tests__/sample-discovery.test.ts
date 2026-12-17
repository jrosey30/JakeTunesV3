import assert from 'node:assert/strict'
import test from 'node:test'
import type { SampleCredit } from '../../common/sample-credit.ts'
import type { Track } from '../../renderer/types.ts'
import { discoverSamples, filterSamples, studyFor } from '../../renderer/samples/discovery.ts'
import { recordingKey } from '../../renderer/samples/identity.ts'

const track = (id: number, artist: string, title: string, playCount = 0) =>
  ({ id, artist, title, playCount, path: 'music/' + id }) as Track
const find = (tracks: Track[], credits: SampleCredit[] = []) =>
  discoverSamples(tracks, credits, new AbortController().signal)
const credit = {
  artist: 'Test Actor', title: 'This One', originalArtist: 'Source Band', originalTitle: 'Earlier Tune',
  recordingId: '130c9304-19d2-40da-881f-a2bdbb4f5f79', originalId: '13bce9af-a97e-49f3-973c-30c15d9bcd10',
}
const song = track(10, 'Test Actor', 'This One')
const original = track(11, 'Source Band', 'Earlier Tune')

test('one forward credit works beyond the starter catalog, including an original outside the library', async () => {
  assert.deepEqual(await find([original], [credit]), [])
  const found = await find([song], [credit, credit, { ...credit, originalArtist: song.artist, originalTitle: song.title }])
  assert.equal(found.length, 1)
  assert.equal(found[0].song, song)
  assert.equal(found[0].originals.length, 1)
  assert.equal(found[0].originals[0].title, original.title)
  assert.deepEqual(found[0].originals[0].owned, [])
  assert.equal(found[0].originals[0].evidence, 'https://musicbrainz.org/recording/' + credit.recordingId)
  assert.equal(filterSamples(found, 'In library', '').length, 0)
  assert.equal(filterSamples(found, 'New to me', 'earlier').length, 1)
})

test('listening history ranks familiar songs, missing originals come first, and search stays within its filter', async () => {
  const other = { ...credit, originalTitle: 'Strange Days' }
  const mostPlayed = { ...song, id: 12, playCount: 50, path: 'music/12' }
  const found = await find([song, original, track(14, 'Daft Punk', 'Face to Face', 6), mostPlayed], [credit, other])
  assert.equal(found.length, 2)
  assert.equal(found[0].song, mostPlayed)
  const titles = (mode: Parameters<typeof filterSamples>[1], q: string) =>
    filterSamples(found, mode, q).flatMap(r => r.originals.map(o => o.title))
  assert.deepEqual(titles('All', 'Test Actor'), ['Strange Days', 'Earlier Tune'])
  assert.deepEqual(titles('New to me', 'Test Actor'), ['Strange Days'])
  assert.deepEqual(titles('In library', 'Source Band'), ['Earlier Tune'])
  assert.deepEqual(titles('New to me', 'Earlier Tune'), [])
  assert.deepEqual(titles('All', 'Evil Woman'), ['Evil Woman'])
  assert.equal(found[0].originals.length, 2)
})

test('two levels of discovery come from independently owned records, with overlapping sources deduplicated', async () => {
  const stronger = track(1, 'Kanye West', 'Stronger')
  const source = track(2, 'Daft Punk', 'Harder, Better, Faster, Stronger')
  const rows = await find([stronger, source])
  const known = filterSamples(rows, 'In library', '')
  assert.equal(known.length, 1)
  assert.equal(known[0].originals.length, 1)
  assert.equal(studyFor(known[0]).records[1].track, source)
  const unknown = filterSamples(rows, 'New to me', '')
  assert.equal(unknown.length, 1)
  assert.equal(unknown[0].song, source)
  assert.equal(unknown[0].originals[0].artist, 'Edwin Birdsong')
})

test('missing audio is excluded and duplicate versions require an explicit cue choice', async () => {
  assert.deepEqual(await find([{ ...song, audioMissing: true }], [credit]), [])
  const found = await find([song, { ...original, path: '' }, { ...original, audioMissing: true }, original,
    { ...original, id: 99, path: 'music/99', playCount: 10 }], [credit])
  assert.deepEqual(found[0].originals[0].owned.map(t => t.id), [99, 11])
  assert.equal(studyFor(found[0]).records[1].track, null)
})

test('credits handle guest, remaster and accent variants without using a live cut, cover or remix', () => {
  const key = recordingKey('Test Actor', 'Héro')
  assert.equal(recordingKey('Test Actor feat. Someone', 'Hero (2022 Remaster)'), key)
  assert.equal(recordingKey('Test Actor', 'Hero (feat. Someone)'), key)
  for (const title of ['Hero (Live)', 'Hero (Dub Remix)', 'Hero Pt. 2']) assert.notEqual(recordingKey('Test Actor', title), key)
  assert.notEqual(recordingKey('Another Artist', 'Hero'), key)
})

test('guest credits preserve a following edition and keep the studio original discoverable', async () => {
  const key = (title: string) => recordingKey(original.artist, title)
  assert.equal(key('Earlier Tune ft. Jay-Z'), key('Earlier Tune'))
  for (const suffix of [' (Live)', ' [Radio Edit]', ' - Dub Remix', ' – Part 2', ' — Acoustic']) {
    const version = key('Earlier Tune' + suffix)
    assert.notEqual(version, key('Earlier Tune'))
    assert.equal(key('Earlier Tune feat. Someone' + suffix), version)
    assert.equal(key('Earlier Tune (featuring Someone)' + suffix), version)
  }
  const rows = await find([song, { ...original, title: 'Earlier Tune feat. Someone - Remix' }], [credit])
  assert.equal(filterSamples(rows, 'New to me', '').length, 1)
  assert.equal(filterSamples(rows, 'In library', '').length, 0)
})

test('the guide merges alternate credit spellings with the three originals and never adds a fourth for the same record', async () => {
  const [row] = await find([track(1, 'Ye', 'POWER'), track(2, 'King Crimson', '21st Century Schizoid Man (Including Mirrors)')])
  assert.equal(row.originals.length, 3)
  assert.equal(filterSamples([row], 'New to me', '').at(0)?.originals.length, 2)
  assert.equal(studyFor(row).records[3].track?.id, 2)
})

test('Runaway lists The Basement before Expo 83 with or without a Pusha T credit', async () => {
  const basement = track(2, 'Pete Rock & C.L. Smooth', 'The Basement')
  const expo = track(3, 'The Backyard Heavies', 'Expo 83')
  for (const title of ['Runaway', 'Runaway (feat. Pusha T)']) {
    const runaway = track(1, 'Kanye West', title)
    const [row] = await find([runaway, basement, expo])
    assert.equal(row.song, runaway)
    assert.deepEqual(row.originals.map(o => [o.artist, o.title, o.owned[0]]), [
      [basement.artist, basement.title, basement], [expo.artist, expo.title, expo],
    ])
    assert.equal(row.originals[0].evidence, 'https://www.xxlmag.com/who-did-kanye-west-sample-on-runaway-beat-jacker/')
    assert.match(row.originals[1].evidence, /^https:\/\/musicbrainz\.org\/recording\//)
  }
})

test('leaving the page cancels a match without publishing partial results', async () => {
  const control = new AbortController()
  const work = discoverSamples(Array(2000).fill(song), [credit], control.signal)
  control.abort()
  await assert.rejects(work, { name: 'AbortError' })
})

test('a comparison opened on a fourth original keeps that recording in the three available lanes', async () => {
  const credits = Array.from({ length: 4 }, (_, i) => ({ ...credit, originalTitle: 'Record ' + i }))
  const originals = credits.map((c, i) => track(30 + i, c.originalArtist, c.originalTitle))
  const [row] = await find([song, ...originals], credits)
  const study = studyFor(row, row.originals[3].key)
  assert.equal(study.records[1].track, originals[3])
  assert.equal(study.records.length, 4)
  assert.equal(row.originals[0].owned[0], originals[0])
})

test('matched library recordings carry their actual cue times to the loop editor', async () => {
  const [row] = await find([song, original], [credit])
  const cue = { songStart: 57.5, sourceStart: 18.25, seconds: 4, speed: 1.25 }
  const study = studyFor(row, row.originals[0].key, cue)
  assert.deepEqual(study.records.slice(0, 2).map(r => [r.start, r.seconds]), [[57.5, 4], [18.25, 5]])
})
