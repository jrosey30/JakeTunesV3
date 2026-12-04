// "More from" past its time: shown at once AND really looked up again behind it (2026-12-04).
//
// Review of #545: refreshBehind skipped whenever a lookup for the artist was in flight, and it is
// called FROM that lookup (fetchArtistDiscography puts every call in `inFlight` before it reads the
// cache), so the lookup behind never ran: a stale list was shown at once, forever, and never
// replaced. This drives the real module end to end — the cache file on disk, the real gate, a fake
// MusicBrainz / Deezer / iTunes behind globalThis.fetch — and proves the refresh runs and rewrites
// the file, once, and that the next visit gets the new list without a second lookup.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  initArtistDiscography, fetchArtistDiscography, discoCachePath, DISCO_SCHEMA_VERSION, DISCO_CACHE_TTL_MS,
} from '../artist-discography.ts'
import { waitFor } from './wait-for.ts'

const MBID = '11111111-2222-3333-4444-555555555555'
const ARTIST = 'Refresh Test Band'
const credit = [{ name: ARTIST, artist: { id: MBID, name: ARTIST } }]
const group = { id: 'rg-new', title: 'Brand New Record', 'primary-type': 'Album', 'secondary-types': [], 'first-release-date': '2026-03-01', 'artist-credit': credit }
// The record Jake owns is in the catalogue too: that is what confirms the identity (a namesake's
// catalogue, without it, is refused and shown as none).
const owned = { id: 'rg-owned', title: 'An Owned Record', 'primary-type': 'Album', 'secondary-types': [], 'first-release-date': '2018-05-01', 'artist-credit': credit }
const TRACKS: Record<string, Array<{ title: string; position: number }>> = {
  'rg-new': [{ title: 'First Song', position: 1 }, { title: 'Second Song', position: 2 }],
  'rg-owned': [{ title: 'Owned Song', position: 1 }, { title: 'Owned Song Two', position: 2 }],
}

/** A fake internet for the lookup: every MusicBrainz, Deezer and iTunes question it asks. */
function fakeInternet(): { fetch: typeof fetch; asked: string[] } {
  const asked: string[] = []
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  const f = (async (input: string | URL) => {
    const url = String(input)
    asked.push(url)
    if (url.includes('musicbrainz.org/ws/2/release-group?artist=')) return json({ 'release-groups': [group, owned], 'release-group-count': 2 })
    if (url.includes('musicbrainz.org/ws/2/release?artist=')) return json({ releases: [{ id: 'r-new', status: 'Official', 'release-group': { id: 'rg-new' } }, { id: 'r-owned', status: 'Official', 'release-group': { id: 'rg-owned' } }], 'release-count': 2 })
    const rg = /release-group=([^&]+)/.exec(url)?.[1] ?? ''
    if (url.includes('musicbrainz.org/ws/2/release?release-group=') && url.includes('status=official')) return json({ releases: [{ id: `r-${rg}`, status: 'Official' }], 'release-count': 1 })
    if (url.includes('musicbrainz.org/ws/2/release?release-group=')) {
      return json({ releases: [{ id: `r-${rg}`, status: 'Official', date: rg === 'rg-new' ? '2026-03-01' : '2018-05-01', media: [{ tracks: TRACKS[rg] ?? [] }] }] })
    }
    const albums = [{ t: 'Brand New Record' }, { t: 'An Owned Record' }]
    if (url.includes('api.deezer.com')) return json({ data: albums.map((a) => ({ title: a.t, artist: { name: ARTIST }, nb_tracks: 2 })) })
    if (url.includes('itunes.apple.com')) return json({ results: albums.map((a) => ({ collectionName: a.t, artistName: ARTIST, trackCount: 2 })) })
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  return { fetch: f, asked }
}

describe('a "More from" list past its time is refreshed behind the page, for real', () => {
  let dir: string
  const realFetch = globalThis.fetch
  let net: ReturnType<typeof fakeInternet>
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'jt-disco-refresh-'))
    net = fakeInternet()
    globalThis.fetch = net.fetch
    initArtistDiscography({
      userDataDir: () => dir,
      appVersion: () => 'test',
      mbThrottle: async () => {},
      resolveCanonicalArtist: async (name) => ({ name, mbid: MBID, identity: 'confirmed' }),
      getLibraryGenresForArtist: async () => ['Rock'],
      getLibraryAlbumsForArtist: async () => ['An Owned Record'],
    })
  })
  after(() => { globalThis.fetch = realFetch; rmSync(dir, { recursive: true, force: true }) })

  it('the old list answers at once; the lookup runs behind it, rewrites the file, and the next visit gets the new list', async () => {
    const path = discoCachePath(ARTIST)
    mkdirSync(join(dir, 'discography-cache'), { recursive: true })
    const oldAt = Date.now() - DISCO_CACHE_TTL_MS - 24 * 3600_000
    writeFileSync(path, JSON.stringify({ artist: ARTIST, albums: [{ title: 'Old Record', year: '2019', tracks: [{ title: 'Old Song', position: 1 }] }], fetchedAt: oldAt, schemaVersion: DISCO_SCHEMA_VERSION }))

    const shown = await fetchArtistDiscography(ARTIST)
    assert.deepEqual(shown?.albums.map((a) => a.title), ['Old Record'], 'the saved list, at once')

    // The lookup behind it: MusicBrainz is asked, and the file is rewritten with a newer date.
    await waitFor(() => {
      if (!existsSync(path)) return false
      return (JSON.parse(readFileSync(path, 'utf-8')) as { fetchedAt: number }).fetchedAt > oldAt
    }, 'the file rewritten by the lookup behind the old list', 10_000)
    assert.ok(net.asked.some((u) => u.includes('musicbrainz.org/ws/2/release-group?artist=')), 'MusicBrainz was asked')
    const file = JSON.parse(readFileSync(path, 'utf-8')) as { albums: Array<{ title: string }>; unavailable?: boolean }
    assert.notEqual(file.unavailable, true)
    assert.deepEqual(file.albums.map((a) => a.title), ['Brand New Record', 'An Owned Record'])

    const askedBefore = net.asked.length
    const next = await fetchArtistDiscography(ARTIST)
    assert.deepEqual(next?.albums.map((a) => a.title), ['Brand New Record', 'An Owned Record'], 'the next visit gets the new list')
    assert.equal(net.asked.length, askedBefore, 'from the file: no second lookup')
  })

  it('visits while the lookup behind runs share it: one lookup, never a pile', async () => {
    const name = `${ARTIST} Two`
    const path = discoCachePath(name)
    const oldAt = Date.now() - DISCO_CACHE_TTL_MS - 3600_000
    writeFileSync(path, JSON.stringify({ artist: name, albums: [{ title: 'Old Record', year: '2019', tracks: [{ title: 'Old Song', position: 1 }] }], fetchedAt: oldAt, schemaVersion: DISCO_SCHEMA_VERSION }))
    const before = net.asked.filter((u) => u.includes('release-group?artist=')).length
    const answers = await Promise.all([fetchArtistDiscography(name), fetchArtistDiscography(name), fetchArtistDiscography(name)])
    for (const a of answers) assert.deepEqual(a?.albums.map((x) => x.title), ['Old Record'])
    await waitFor(() => (JSON.parse(readFileSync(path, 'utf-8')) as { fetchedAt: number }).fetchedAt > oldAt, 'rewritten', 10_000)
    assert.equal(net.asked.filter((u) => u.includes('release-group?artist=')).length - before, 1, 'one lookup behind, for three visits')
  })
})
