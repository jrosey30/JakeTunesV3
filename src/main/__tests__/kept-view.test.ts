import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { nextKeptRoot, isKeptRoot, viewTransitionKey, type KeptRoot } from '../../renderer/keptView.ts'
import { markHistoryNavigation, takeHistoryNavigation } from '../../renderer/navIntent.ts'

/** Walk a navigation path and return the kept root after each step. */
const walk = (views: string[], start: KeptRoot | null = null): Array<KeptRoot | null> => {
  const out: Array<KeptRoot | null> = []
  let kept = start
  for (const v of views) { kept = nextKeptRoot(v, kept); out.push(kept) }
  return out
}

describe('keptView — which browse page survives under a detail page', () => {
  it('a browse grid is kept while you are on it', () => {
    for (const r of ['artists', 'albums']) assert.equal(nextKeptRoot(r, null), r)
  })

  it('Home is never kept (jewel-case reverse + Cover Flow arrow ownership need it to remount)', () => {
    assert.equal(nextKeptRoot('home', null), null)
    assert.equal(nextKeptRoot('home', 'artists'), null)
    assert.deepEqual(walk(['home', 'album-detail', 'home']), [null, null, null])
  })

  it('Artists stays kept through artist → album → back → back', () => {
    assert.deepEqual(
      walk(['artists', 'artist-detail', 'album-detail', 'artist-detail', 'artists']),
      ['artists', 'artists', 'artists', 'artists', 'artists'],
    )
  })

  it('Albums stays kept under its album pages', () => {
    assert.deepEqual(walk(['albums', 'album-detail', 'albums']), ['albums', 'albums', 'albums'])
  })

  it('switching root replaces the kept page (only one is ever kept)', () => {
    assert.deepEqual(walk(['artists', 'artist-detail', 'albums']), ['artists', 'artists', 'albums'])
  })

  it('any other view drops it — the next root mounts fresh', () => {
    assert.deepEqual(walk(['artists', 'artist-detail', 'songs', 'artist-detail']), ['artists', 'artists', null, null])
    assert.equal(nextKeptRoot('musicman', 'albums'), null)
    assert.equal(nextKeptRoot('playlist', 'albums'), null)
  })

  it('a detail page reached with nothing kept keeps nothing', () => {
    assert.equal(nextKeptRoot('album-detail', null), null)
  })

  it('detail pages are never roots themselves (they read their subject from global state)', () => {
    assert.equal(isKeptRoot('artist-detail'), false)
    assert.equal(isKeptRoot('album-detail'), false)
    assert.equal(isKeptRoot('songs'), false)
  })
})

describe('navIntent — back/forward is a return, taken exactly once', () => {
  it('take() is false with no mark, true once after a mark, then false again', () => {
    takeHistoryNavigation()
    assert.equal(takeHistoryNavigation(), false)
    markHistoryNavigation()
    assert.equal(takeHistoryNavigation(), true)
    assert.equal(takeHistoryNavigation(), false)
  })

  it('an untaken mark expires instead of leaking into the next arrival', async () => {
    markHistoryNavigation()
    await new Promise((r) => setTimeout(r, 560))
    assert.equal(takeHistoryNavigation(), false)
  })
})

// Project Fluidity P0-1 (2026-12-02): a page is one page per SUBJECT. The concert, mixtape,
// iPod playlist and mix pages were one page for every subject, so an open Rename… on one iPod
// playlist survived a click on another and renamed it (tools/renderer-rig/scenarios/
// ipod-playlist-wrong-target.mjs reproduces it in the real renderer).
describe('viewTransitionKey — every page with a subject is keyed by it', () => {
  const none = {}
  it('two subjects of the same page are two pages', () => {
    for (const [view, field] of [['concert-detail', 'concertKey'], ['mixtape-detail', 'mixtapeId'], ['ipod-playlist', 'ipodPlaylistKey'], ['mix-detail', 'mixId']] as const) {
      const a = viewTransitionKey(view, { [field]: 'a' })
      const b = viewTransitionKey(view, { [field]: 'b' })
      assert.notEqual(a, b, view)
      assert.equal(a, `${view}:a`)
    }
    assert.notEqual(viewTransitionKey('playlist', { activePlaylistId: 'a' }), viewTransitionKey('playlist', { activePlaylistId: 'b' }))
    assert.notEqual(viewTransitionKey('artist-detail', { activeArtist: 'A' }), viewTransitionKey('artist-detail', { activeArtist: 'B' }))
  })
  it('a page with no subject keeps its bare name', () => {
    for (const v of ['concert-detail', 'mixtape-detail', 'ipod-playlist', 'mix-detail', 'songs', 'home']) assert.equal(viewTransitionKey(v, none), v)
  })
  it('a subject only counts on its own page (a concert opened earlier does not make two Songs pages)', () => {
    assert.equal(viewTransitionKey('songs', { concertKey: 'x', mixtapeId: 'y', ipodPlaylistKey: 'd/z', mixId: 'm' }), 'songs')
  })
  it('the usage log still names the page by its view (usageLog.ts screenOf reads up to the first ":")', () => {
    const kind = (key: string): string => key.split(':')[0]
    assert.equal(kind(viewTransitionKey('ipod-playlist', { ipodPlaylistKey: 'dev/pl-1' })), 'ipod-playlist')
    assert.equal(kind(viewTransitionKey('concert-detail', { concertKey: 'geese|||live: at the paramount' })), 'concert-detail')
  })
})
