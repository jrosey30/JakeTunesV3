// What Jake already has of a record in the Record Store (Brief 273). Made-up names.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { countOwned, isOwned, sameCredit, songKey, type OwnedRow, type OwnedWant } from '../../common/store-owned.ts'

const song = (artist: string, title: string): OwnedWant => ({ id: 's', type: 'song', artist, title })
const album = (artist: string, title: string): OwnedWant => ({ id: 'a', type: 'album', artist, title })
const have = (rows: OwnedRow[], w: OwnedWant): number => countOwned(rows, [w]).get(w.id) ?? 0

test('a guest or a remaster in the title is the same song; another recording is not', () => {
  for (const t of ['Tune (feat. Guest)', 'Tune feat. Guest', 'Tune [ft. Guest & Other]', 'Tune (with Guest)', 'Tune (2011 Remaster)', 'Tune - Remastered 2009', 'TUNE']) {
    assert.equal(songKey(t), songKey('Tune'), t)
    assert.equal(have([{ artist: 'Band', title: t }], song('Band', 'Tune')), 1, t)
  }
  for (const t of ['Tune (Live)', 'Tune (Remix)', 'Tune (Part 2)', 'Tune - Live', 'Tunes']) assert.equal(have([{ artist: 'Band', title: t }], song('Band', 'Tune')), 0, t)
})

test('any one of the credited artists counts, and no stranger', () => {
  assert.equal(have([{ artist: 'Band feat. Guest', title: 'Tune' }], song('Band', 'Tune')), 1)
  assert.equal(have([{ artist: 'Band', title: 'Tune' }], song('Band & Guest', 'Tune')), 1)
  assert.equal(have([{ artist: 'Other', albumArtist: 'The Band', title: 'Tune' }], song('Band', 'Tune')), 1)
  assert.equal(have([{ artist: 'Band Tribute', title: 'Tune' }], song('Band', 'Tune')), 0)
  assert.equal(sameCredit('Hall & Oates', 'hall and oates'), true)
  assert.equal(sameCredit('X', 'X'), true)
  assert.equal(sameCredit('', ''), false)
})

test('an album counts its different songs, on any edition, never a live one', () => {
  const rows = ['One', 'Two', 'Two', 'Three'].map((title, i) => ({ artist: 'Band', album: i ? 'Record (Deluxe Edition)' : 'Record', title }))
  assert.equal(have([...rows, { artist: 'Band', album: 'Record (Live)', title: 'Four' }, { artist: 'Else', album: 'Record', title: 'Five' }], album('Band', 'Record')), 3)
})

test('half an album is owned; with no count, four songs', () => {
  assert.equal(isOwned('album', 4, 12), false)
  assert.equal(isOwned('album', 6, 12), true)
  assert.equal(isOwned('album', 2, 3), true)
  assert.equal(isOwned('album', 0, 0), false)
  assert.equal(isOwned('album', 3), false)
  assert.equal(isOwned('album', 4), true)
  assert.equal(isOwned('song', 1), true)
  assert.equal(isOwned('song', 0), false)
})

test('the bins are the same file on homemini too', () => {
  const sha = createHash('sha256').update(readFileSync(new URL('../../common/record-shop-bins.ts', import.meta.url))).digest('hex')
  assert.equal(sha, '3ec1d3e5f5c142c040b763d898079d34c20052f19e9e9b3931e47aba8ec65c1e', 'copy it to JakeTunesMobile backend/src/v3/common/record-shop-bins.ts and move both pins')
})

test('homemini and the Macs read the same file', () => {
  const sha = createHash('sha256').update(readFileSync(new URL('../../common/store-owned.ts', import.meta.url))).digest('hex')
  assert.equal(sha, '2ae05cd8f9bf2d19cd89498aebed828e0bc93c73722b7593c48ac7377b3ee767', 'copy it to JakeTunesMobile backend/src/v3/common/store-owned.ts and move both pins')
})
