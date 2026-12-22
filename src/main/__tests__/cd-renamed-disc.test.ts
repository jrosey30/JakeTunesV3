/** A disc macOS renames after the CD page has read it (2026-12-22: 12 of 12 songs skipped). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { findCdTrack } from '../cd-tracks.ts'
import { fieldsAfterReread, sameDisc } from '../../renderer/utils/cdReread.ts'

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
  const t = { number: 2, duration: 1, filePath: '/Volumes/New Name/1 First Song.aiff' }
  assert.equal(await findCdTrack(t, disc('/Volumes/New Name')), t.filePath)
})

test('another disc, or none, is never read as this one', async () => {
  assert.equal(await findCdTrack(old(1, 40_000_000), disc('/Volumes/New Name')), null)
  assert.equal(await findCdTrack(old(9, 17_284_848), disc('/Volumes/New Name')), null)
  assert.equal(await findCdTrack(old(1, 17_284_848), disc(undefined)), null)
})

test('the page takes the new names and keeps what he typed', () => {
  const was = { artist: '', album: 'Audio CD', year: '', genre: '' }
  const now = { artist: 'Band', album: 'New Name', year: '1995', genre: 'Punk' }
  assert.deepEqual(fieldsAfterReread(was, now, { ...was, genre: 'Ska' }), { ...now, genre: 'Ska' })
  assert.deepEqual(fieldsAfterReread(now, was, now), { ...now, album: 'Audio CD' })
  assert.equal(sameDisc([{ duration: 98000 }], [{ duration: 98013 }]), true)
  assert.equal(sameDisc([{ duration: 98000 }], [{ duration: 120000 }]), false)
})

test('the rip looks for each song before it reads it', () => {
  const src = readFileSync(new URL('../ipc/cd-ipc.ts', import.meta.url), 'utf-8')
  assert.match(src, /findCdTrack\(cdTrack/)
  assert.doesNotMatch(src, /stageCdTrackLocally\(cdTrack\.filePath/)
})
