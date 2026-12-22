/** Which album is in the drive (2026-12-22: a punk CD came up as a Jim Reeves best-of). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { releaseForDisc } from '../cd-lookup.ts'

const album = (id: string, songs: Array<[string, number | null]>) => ({ id, media: [{ tracks: [...songs, ...(songs.length === 3 ? MORE.map((ms, i): [string, number | null] => [songs[0]![1] ? `Other ${i}` : `Song ${i + 3}`, songs[0]![1] ? ms : null]) : [])].map(([title, length]) => ({ title, length })) }] })
const MORE = [101_000, 133_000, 87_000, 142_000, 95_000, 111_000]
const disc = [98_000, 120_000, 110_000, ...MORE].map((duration, i) => ({ title: `${i + 1} Audio Track`, duration }))
const named = disc.map((d, i) => ({ ...d, title: ['1 One Way', '2 Two Dogs', "3 Three O'Clock"][i] ?? `${i + 1} Song ${i}` }))
const stranger = album('stranger', [['Old Love', 135_000], ['Older Love', 102_000], ['Oldest Love', 128_000]])
const right = album('right', [['One Way', 97_000], ['Two Dogs', 120_000], ['Three O’Clock', 110_500]])

test('the album whose songs are as long as the disc’s, wherever it is on the list', () => {
  assert.equal(releaseForDisc([stranger, right], disc)?.release.id, 'right')
  assert.deepEqual(releaseForDisc([stranger, right], named)?.tracks.slice(0, 3).map((t) => t.title), ['One Way', 'Two Dogs', 'Three O’Clock'])
})

test('no album is better than a stranger’s', () => {
  assert.equal(releaseForDisc([stranger], disc), null)
  assert.equal(releaseForDisc([stranger], named), null)
  assert.equal(releaseForDisc([], disc), null)
  assert.equal(releaseForDisc([album('short', [['One Way', 98_000]])], disc), null)
})

test('names on the disc decide between two of the same length, and stand in for lengths nobody wrote down', () => {
  const twin = album('twin', [['Uno', 98_000], ['Dos', 120_000], ['Tres', 110_000]])
  assert.equal(releaseForDisc([twin, right], named)?.release.id, 'right')
  assert.equal(releaseForDisc([album('no lengths', [['One Way', null], ['Two Dogs', null], ['Else', null]])], named)?.release.id, 'no lengths')
  assert.equal(releaseForDisc([album('no lengths', [['One Way', null], ['Two Dogs', null], ['Else', null]])], disc), null)
})

test('a short disc finds a stranger of its length every time, so length alone names nothing', () => {
  const single = [{ title: '1 Audio Track', duration: 200_000 }, { title: '2 Audio Track', duration: 180_000 }]
  const theirs = album('theirs', [['Hit', 200_100], ['B-Side', 180_100]])
  assert.equal(releaseForDisc([theirs], single), null)
  const mine = single.map((d, i) => ({ ...d, title: ['1 Hit', '2 Flip'][i]! }))
  assert.equal(releaseForDisc([theirs], mine)?.release.id, 'theirs')
  assert.equal(releaseForDisc([theirs], single.map((d, i) => ({ ...d, title: `${i + 1} Mine ${i}` }))), null)
})

test('the second disc of a set is looked at too', () => {
  const set = { id: 'set', media: [stranger.media[0]!, right.media[0]!] }
  assert.equal(releaseForDisc([set], disc)?.tracks[0]!.title, 'One Way')
})

test('the CD page asks this, never the first on the list, and asks again when MusicBrainz is busy', () => {
  const src = readFileSync(new URL('../ipc/cd-ipc.ts', import.meta.url), 'utf-8')
  assert.match(src, /releaseForDisc\(releases, tracks\)/)
  assert.doesNotMatch(src, /releases\[0\]/)
  assert.match(src, /res\.status !== 503/)
})
