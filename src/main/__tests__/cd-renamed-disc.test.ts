/** A disc macOS renames after the CD page has read it (2026-12-22: 12 of 12 songs skipped). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { discIdOf, findCdTrack, msOfCdFile } from '../cd-tracks.ts'
import { afterRename, discStep, fieldsAfterReread, type CdRead } from '../../renderer/utils/cdReread.ts'

const SIZES: Record<string, number> = {
  '1 First Song.aiff': 17_284_848, '2 Second Song.aiff': 21_156_240, '10 Tenth Song.aiff': 24_999_408, '.TOC.plist': 4108,
}
const disc = (volume: string | undefined, sizes = SIZES) => ({
  volume: async () => volume,
  list: async () => Object.keys(sizes),
  size: async (p: string) => {
    const s = p.startsWith(`${volume}/`) ? sizes[p.slice(volume!.length + 1)] : undefined
    if (s === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    return s
  },
})
const old = (number: number, bytes: number) => ({ number, duration: Math.round(bytes / 176.4), filePath: `/Volumes/Audio CD/${number} Audio Track.aiff` })

test('a renamed disc: each song is found by its number under the new name', async () => {
  const d = disc('/Volumes/New Name')
  assert.equal(await findCdTrack(old(1, 17_284_848), d), '/Volumes/New Name/1 First Song.aiff')
  assert.equal(await findCdTrack(old(2, 21_156_240), d), '/Volumes/New Name/2 Second Song.aiff')
  // Sorted as numbers: "10 …" is the third here, not the second.
  assert.equal(await findCdTrack(old(3, 24_999_408), d), '/Volumes/New Name/10 Tenth Song.aiff')
})

test('a song still where it was is read there', async () => {
  const t = { number: 1, duration: 97_973, filePath: '/Volumes/New Name/1 First Song.aiff' }
  assert.equal(await findCdTrack(t, disc('/Volumes/New Name')), t.filePath)
  // A length nobody could read refuses nothing.
  assert.equal(await findCdTrack({ ...old(1, 0) }, disc('/Volumes/New Name')), '/Volumes/New Name/1 First Song.aiff')
})

test('another disc, or none, is never read as this one', async () => {
  assert.equal(await findCdTrack(old(1, 40_000_000), disc('/Volumes/New Name')), null)
  assert.equal(await findCdTrack(old(9, 17_284_848), disc('/Volumes/New Name')), null)
  assert.equal(await findCdTrack(old(1, 17_284_848), disc(undefined)), null)
  // The next disc is called Audio CD as well, with a song at the very same path.
  const next = disc('/Volumes/Audio CD', { '1 Audio Track.aiff': 40_000_000 })
  assert.equal(await findCdTrack(old(1, 17_284_848), next), null)
})

test('the page takes the new names and keeps what he typed', () => {
  const was = { artist: '', album: 'Audio CD', year: '', genre: '' }
  const now = { artist: 'Band', album: 'New Name', year: '1995', genre: 'Punk' }
  assert.deepEqual(fieldsAfterReread(was, now, { ...was, genre: 'Ska' }), { ...now, genre: 'Ska' })
  assert.deepEqual(fieldsAfterReread(now, was, now), { ...now, album: 'Audio CD' })
})

const read = (over: Partial<CdRead>): CdRead => ({
  volumeName: 'Audio CD', volumePath: '/Volumes/Audio CD', discId: '10-20', matched: false, artist: '', album: 'Audio CD', year: '', genre: '',
  tracks: [{ number: 1, title: '1 Audio Track', duration: 98_000, filePath: '/Volumes/Audio CD/1 Audio Track.aiff' }], ...over,
})

test('one disc keeps its id under a new name; another disc under the same name is another', async () => {
  const id = await discIdOf('/Volumes/New Name', disc('/Volumes/New Name'))
  const before = { '1 Audio Track.aiff': 17_284_848, '2 Audio Track.aiff': 21_156_240, '10 Audio Track.aiff': 24_999_408 }
  assert.equal(id, await discIdOf('/Volumes/Audio CD', disc('/Volumes/Audio CD', before)))
  assert.equal(discStep(read({}), { hasCd: true, volumePath: '/Volumes/Audio CD', discId: '10-20' }), 'keep')
  assert.equal(discStep(read({}), { hasCd: true, volumePath: '/Volumes/New Name', discId: '10-20' }), 'renamed')
  assert.equal(discStep(read({}), { hasCd: true, volumePath: '/Volumes/Audio CD', discId: '10-30' }), 'other')
  assert.equal(discStep(read({}), { hasCd: false }), 'keep')
  assert.equal(discStep(read({}), { hasCd: true, volumePath: '/Volumes/New Name' }), 'keep')
  assert.equal(msOfCdFile(17_284_848), 97_987)
})

test('an album found the first time outlives a lookup that failed the second', () => {
  const song = { number: 1, title: 'One', duration: 98_000, filePath: '/Volumes/New Name/1 One (Mac).aiff' }
  const was = read({ matched: true, artist: 'Band', album: 'Real', tracks: [{ ...song, filePath: '/Volumes/Audio CD/1 Audio Track.aiff' }] })
  const now = read({ volumeName: 'New Name', volumePath: '/Volumes/New Name', album: 'New Name', tracks: [{ ...song, title: 'One (Mac)' }] })
  const kept = afterRename(was, now)
  assert.deepEqual([kept.album, kept.volumePath, kept.tracks[0]!.title, kept.tracks[0]!.filePath], ['Real', '/Volumes/New Name', 'One', song.filePath])
  assert.equal(afterRename(read({}), now), now)
})

test('the page never looks at the drive during a rip, and never clears one', () => {
  const src = readFileSync(new URL('../../renderer/views/CDImportView.tsx', import.meta.url), 'utf-8')
  assert.match(src, /status === 'importing' \|\| status === 'loading'\) return/)
  assert.equal(src.match(/\bclearCdImportCache\(\)/g)?.length, 3)   // its own line, another disc, Eject
})

test('the rip looks for each song before it reads it', () => {
  const src = readFileSync(new URL('../ipc/cd-ipc.ts', import.meta.url), 'utf-8')
  assert.match(src, /findCdTrack\(cdTrack/)
  assert.doesNotMatch(src, /stageCdTrackLocally\(cdTrack\.filePath/)
})
