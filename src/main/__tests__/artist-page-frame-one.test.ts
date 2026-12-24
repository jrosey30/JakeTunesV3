// The artist page's frame-1 rules (2026-11-10). Jake on the desktop artist
// page: "slow to appear, artist photos lag, look sloppy. not smooth". The page
// drew its first frame with no profile, no photo and no bio even when all
// three were on this Mac, then let each land on its own with no reserved
// space and no fade. These are the rules that replace that, each run here
// without a window: what is known is on the first frame, a slow or absent
// homemini never holds it, and what arrives later arrives without a swap.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  headerPick, holdHeader, headerSignature, pickSrc, HERO_WAIT_MS, heroLayers, shownProfileState, initialScroll, artistImageUrl,
  type HeroLayer, type HeroEvent,
} from '../../renderer/artistPageModel.ts'
import { knownArtistPhoto, sessionArtistImages, diskArtistPhotos, diskArtistNoPhoto } from '../../renderer/utils/artistPortrait.ts'
import { pageArrival } from '../../renderer/navIntent.ts'
import { createArtistProfileStore, type ProfileApi } from '../../renderer/artistProfileStore.ts'
import { viewTransitionKey } from '../../renderer/keptView.ts'
import { emptyProfileState, parseArtistProfile, type ArtistProfile, type ArtistProfileState } from '../../common/artist-profile.ts'

const renderer = (...p: string[]): string => readFileSync(join(import.meta.dirname, '..', '..', 'renderer', ...p), 'utf-8')

const HERO_URL = '/api/artist-photo/hero.jpg'
const GEESE: ArtistProfile = parseArtistProfile({
  version: 1, name: 'Geese', kind: 'group', oneLiner: 'American rock band from New York City.',
  origin: { place: 'Brooklyn, New York', since: '2016' },
  heroPhoto: 'geese',
  hero: { url: HERO_URL, source: 'commons', credit: 'X, CC BY 2.0' },
  bio: { lede: 'Geese were still in high school…', body: 'Since then…', sources: [], checkedAt: '2026-10-20T21:00:00Z' },
  facts: [{ label: 'Formed', value: '2016' }],
  members: { mode: 'current', people: [{ name: 'Cameron Winter', roles: ['Vocals'], photo: { url: '/api/artist-photo/cam.jpg', source: 'commons' } }] },
  updatedAt: '2026-10-20T21:00:00Z',
})!
const cached = (photos: Record<string, string> = { [HERO_URL]: 'ap-hero-1', '/api/artist-photo/cam.jpg': 'ap-cam-2' }): ArtistProfileState =>
  ({ name: 'Geese', profile: GEESE, source: 'cache', photos, fetchedAt: 1 })

/** A main that never answers: homemini away, the 6 s / 15 s timeouts still running. */
const hangingApi = (): { api: ProfileApi; calls: string[] } => {
  const calls: string[] = []
  const never = new Promise<undefined>(() => {})
  return { calls, api: { artistProfileGet: (n) => { calls.push(`get:${n}`); return never }, artistProfileRefresh: (n) => { calls.push(`refresh:${n}`); return never } } }
}

describe('frame 1: the cached profile is known before the page asks for anything', () => {
  it('a cached profile is in hand synchronously, with homemini not answering at all', () => {
    const { api, calls } = hangingApi()
    const store = createArtistProfileStore(() => api, () => {})
    store.seed([cached()], true)
    const first = store.peek('Geese')                       // what the first render reads — no await anywhere
    assert.equal(first.cacheRead, true)
    assert.equal(first.state.profile?.bio?.lede, GEESE.bio!.lede)
    assert.equal(first.state.profile?.members?.people.length, 1)
    assert.equal(Object.keys(first.state.photos).length, 2, 'and which of its photos are on this Mac')
    void store.open('Geese')                                // the refresh behind it hangs
    assert.deepEqual(calls, ['refresh:Geese'], 'the cache is not asked for again — it is already here')
    assert.equal(store.peek('Geese'), first, 'and nothing on the page changes while homemini is silent')
  })

  it('names are matched however the page spells them', () => {
    const store = createArtistProfileStore(() => hangingApi().api, () => {})
    store.seed([cached()], true)
    assert.equal(store.peek('  geese ').state.profile?.name, 'Geese')
  })

  it('with the whole cache seeded, "not cached" is known on the first frame too', () => {
    const { api, calls } = hangingApi()
    const store = createArtistProfileStore(() => api, () => {})
    store.seed([cached()], true)
    const e = store.peek('Talking Heads')
    assert.equal(e.cacheRead, true)
    assert.equal(e.state.source, 'none')
    void store.open('Talking Heads')
    assert.deepEqual(calls, ['refresh:Talking Heads'], 'no disk round-trip to learn there is nothing')
  })

  it('before the seed lands (or when it was cut short) the page asks main, as it always did', async () => {
    let answer: (v: { ok: boolean; state?: ArtistProfileState }) => void = () => {}
    const calls: string[] = []
    const api: ProfileApi = {
      artistProfileGet: (n) => { calls.push(`get:${n}`); return new Promise((r) => { answer = r }) },
      artistProfileRefresh: (n) => { calls.push(`refresh:${n}`); return new Promise(() => {}) },
    }
    const store = createArtistProfileStore(() => api, () => {})
    store.seed([], false)
    assert.equal(store.peek('Geese').cacheRead, false)
    void store.open('Geese')
    assert.deepEqual(calls, ['get:Geese'])
    answer({ ok: true, state: cached() })
    await new Promise((r) => setTimeout(r, 0))
    assert.equal(store.peek('Geese').state.profile?.name, 'Geese')
    assert.deepEqual(calls, ['get:Geese', 'refresh:Geese'])
  })

  it('the refresh, when it does answer, lands behind: listeners hear it, and a photo pushed by main fills in', async () => {
    let answer: (v: { ok: boolean; state?: ArtistProfileState }) => void = () => {}
    const api: ProfileApi = { artistProfileRefresh: () => new Promise((r) => { answer = r }) }
    const store = createArtistProfileStore(() => api, () => {})
    store.seed([cached({})], true)
    let heard = 0
    store.subscribe(() => { heard++ })
    const opened = store.open('Geese')
    assert.equal(store.peek('Geese').settled, false)
    answer({ ok: true, state: { ...cached({}), source: 'homemini' } })
    await opened
    assert.equal(store.peek('Geese').settled, true)
    assert.equal(store.peek('Geese').state.source, 'homemini')
    store.apply({ ...cached({ [HERO_URL]: 'ap-hero-1' }), source: 'homemini' })
    assert.equal(store.peek('Geese').state.photos[HERO_URL], 'ap-hero-1')
    assert.ok(heard >= 2)
    store.apply({ ...cached(), name: 'Somebody Else' })
    assert.equal(store.peek('Geese').state.photos[HERO_URL], 'ap-hero-1', "another artist's push never lands here")
  })

  it("an answer named for another artist is refused, whichever door it comes through", async () => {
    const other: ArtistProfileState = { ...cached(), name: 'Somebody Else' }
    const api: ProfileApi = { artistProfileGet: async () => ({ ok: true, state: other }), artistProfileRefresh: async () => ({ ok: true, state: other }) }
    const store = createArtistProfileStore(() => api, () => {})
    store.seed([], false)
    await store.open('Geese')
    assert.equal(store.peek('Geese').state.profile, null, 'neither the cache read nor the refresh put a stranger on the page')
    assert.equal(store.peek('Geese').state.name, 'Geese')
    assert.equal(store.peek('Geese').settled, true)
    store.seed([{ ...other, name: '' }, null as unknown as ArtistProfileState], true)
    assert.equal(store.peek('').state.profile, null)
  })

  it('the seed never overwrites what this session already knows', async () => {
    const live: ArtistProfileState = { ...cached(), profile: { ...GEESE, oneLiner: 'FROM HOMEMINI' }, source: 'homemini' }
    const store = createArtistProfileStore(() => ({ artistProfileRefresh: async () => ({ ok: true, state: live }) }), () => {})
    store.seed([], false)
    await store.open('Geese')                                         // the page was opened before the seed landed
    store.seed([cached()], true)                                      // …then the (older) disk copy arrives
    assert.equal(store.peek('Geese').state.profile?.oneLiner, 'FROM HOMEMINI')
    assert.equal(store.peek('Geese').state.source, 'homemini')
    assert.equal(store.peek('Geese').settled, true)
  })

  it('a refresh that fails changes nothing but "settled" (the fallback may now show)', async () => {
    const api: ProfileApi = { artistProfileRefresh: async () => { throw new Error('ETIMEDOUT') } }
    const store = createArtistProfileStore(() => api, () => {})
    store.seed([], true)
    await store.open('Talking Heads')
    const e = store.peek('Talking Heads')
    assert.equal(e.settled, true)
    assert.equal(e.state.profile, null)
  })
})

describe('the header picture is decided from what is known, once', () => {
  const base = { profile: null, photos: {}, brokenHero: null, artistPhotoFailed: false, coverSrc: 'album-art://cover.jpg' }

  it('the cached credited header photo is the picture from the first frame', () => {
    const s = cached()
    const pick = headerPick({ ...base, profile: s.profile, photos: s.photos, artistSlug: undefined })
    assert.deepEqual(pick, { kind: 'hero', src: 'artist-image://ap-hero-1.jpg', url: HERO_URL, credit: 'X, CC BY 2.0' })
    // …and the artist-photo lookup answering later does not change it: no swap.
    assert.deepEqual(headerPick({ ...base, profile: s.profile, photos: s.photos, artistSlug: 'geese' }), pick)
  })

  it('a photo on disk is the picture from the first frame, and its lookup answering changes nothing', () => {
    const first = headerPick({ ...base, artistSlug: 'geese' })
    assert.deepEqual(first, { kind: 'artist', src: 'artist-image://geese.jpg', slug: 'geese' })
    assert.deepEqual(headerPick({ ...base, artistSlug: 'geese' }), first)
  })

  // Review of PR 408: 341 of 2,348 artists have no photo on disk. Holding the
  // header blank for them until Deezer answered (8 s to give up offline,
  // forever if the lookup threw) took away the cover the page used to open on.
  it('no photo KNOWN on this Mac: the record cover is there from the first frame — never a blank header waiting on a lookup', () => {
    const cover = { kind: 'cover', src: 'album-art://cover.jpg' }
    assert.deepEqual(headerPick({ ...base, artistSlug: undefined }), cover, 'the lookup has not answered (or threw, or never will)')
    assert.deepEqual(headerPick({ ...base, artistSlug: null }), cover, 'the lookup said there is none (a fresh .miss in the boot seed says so on frame 1)')
    assert.deepEqual(headerPick({ ...base, artistSlug: undefined, artistPhotoFailed: true }), cover)
  })

  it('ink only when there is no cover either', () => {
    assert.deepEqual(headerPick({ ...base, artistSlug: null, coverSrc: null }), { kind: 'none' })
    assert.deepEqual(headerPick({ ...base, artistSlug: undefined, coverSrc: null }), { kind: 'none' })
  })

  it('a photo that turns up later takes over from the cover — as a cross-fade, in the same box', () => {
    const before = headerPick({ ...base, artistSlug: undefined })
    const after = headerPick({ ...base, artistSlug: 'geese', artistVersion: 1700000000000 })
    assert.equal(before.kind, 'cover')
    assert.deepEqual(after, { kind: 'artist', src: 'artist-image://geese.jpg?v=1700000000000', slug: 'geese' })
    let layers = heroLayers(heroLayers([], { type: 'want', src: 'album-art://cover.jpg' }), { type: 'loaded', src: 'album-art://cover.jpg', width: 600, height: 600 })
    layers = heroLayers(layers, { type: 'want', src: (after as { src: string }).src })
    assert.deepEqual(layers.map((l) => l.phase), ['in', 'loading'], 'the cover stays up while the photo decodes')
    layers = heroLayers(layers, { type: 'loaded', src: (after as { src: string }).src, width: 1000, height: 1000 })
    assert.deepEqual(layers.map((l) => l.phase), ['out', 'in'])
  })

  it('what the boot seed knows: a photo on disk, a fresh miss ("none"), or nothing', () => {
    sessionArtistImages.clear(); diskArtistPhotos.clear(); diskArtistNoPhoto.clear()
    diskArtistPhotos.set('Geese', 'geese')
    diskArtistNoPhoto.add('Opus Kink')
    assert.equal(knownArtistPhoto('Geese'), 'geese')
    assert.equal(knownArtistPhoto('Opus Kink'), null, 'looked up within the last hours: there is none')
    assert.equal(knownArtistPhoto('Never Asked'), undefined)
    sessionArtistImages.set('Opus Kink', 'opus-kink')
    assert.equal(knownArtistPhoto('Opus Kink'), 'opus-kink', "this session's answer wins over the boot seed")
    sessionArtistImages.clear(); diskArtistPhotos.clear(); diskArtistNoPhoto.clear()
    const seed = renderer('artistPageSeed.ts')
    assert.match(seed, /for \(const name of r\.none \?\? \[\]\) diskArtistNoPhoto\.add\(name\)/)
    assert.match(seed, /artistPhotoVersions\.set\(slug, v\)/)
  })

  it("a photo replaced under the same slug (Jake's new pick) has a new address, so the old picture cannot stick", () => {
    assert.notEqual(artistImageUrl('geese', 0, 1), artistImageUrl('geese', 0, 2))
    assert.equal(artistImageUrl('geese', 480, 5), 'artist-image://geese.jpg?v=5&s=480')
    assert.equal(headerPick({ ...base, artistSlug: 'geese', artistVersion: 2 }).kind, 'artist')
    assert.notDeepEqual(headerPick({ ...base, artistSlug: 'geese', artistVersion: 1 }), headerPick({ ...base, artistSlug: 'geese', artistVersion: 2 }))
    const view = renderer('views', 'ArtistDetailView.tsx')
    assert.match(view, /prev\.slug === r\.slug && \(!v \|\| prev\.v === v\) \? prev : \{ name, slug: r\.slug, failed: false, v \}/)
    assert.match(view, /artistVersion: photo\?\.v,/)
  })

  it("the slug the cached profile names stands in while the lookup hasn't answered", () => {
    const p = { ...GEESE, hero: undefined }
    assert.deepEqual(headerPick({ ...base, profile: p, artistSlug: undefined }), { kind: 'artist', src: 'artist-image://geese.jpg', slug: 'geese' })
  })

  it('heroNeedsPhoto: the cover, never the artist image, known or not', () => {
    const p = { ...GEESE, hero: undefined, heroNeedsPhoto: true }
    for (const artistSlug of ['geese', null, undefined]) assert.equal(headerPick({ ...base, profile: p, artistSlug }).kind, 'cover')
  })

  it('a credited photo still downloading: ink while it is waited for, then the artist image (2026-12-04: no swap after — holdHeader)', () => {
    assert.deepEqual(headerPick({ ...base, profile: GEESE, photos: {}, artistSlug: 'geese', heroWaitOver: false }), { kind: 'wait' })
    assert.equal(headerPick({ ...base, profile: GEESE, photos: {}, artistSlug: 'geese', heroWaitOver: true }).kind, 'artist')
    assert.equal(headerPick({ ...base, profile: GEESE, photos: {}, artistSlug: 'geese' }).kind, 'artist', 'a caller that does not wait (the tiles) is unchanged')
  })

  it('a picture that fails to draw steps down, never to a broken image', () => {
    const s = cached()
    assert.equal(headerPick({ ...base, profile: s.profile, photos: s.photos, brokenHero: HERO_URL, artistSlug: 'geese' }).kind, 'artist')
    assert.equal(headerPick({ ...base, artistSlug: 'geese', artistPhotoFailed: true }).kind, 'cover')
  })

  it('the tier a tile asks for is in the address', () => {
    assert.equal(artistImageUrl('ap-cam-2', 480), 'artist-image://ap-cam-2.jpg?s=480')
    assert.equal(artistImageUrl('geese'), 'artist-image://geese.jpg')
  })
})

describe('a later picture cross-fades in the same box', () => {
  const run = (events: HeroEvent[], from: readonly HeroLayer[] = []): Array<readonly HeroLayer[]> => {
    const states: Array<readonly HeroLayer[]> = []
    let s = from
    for (const e of events) { s = heroLayers(s, e); states.push(s) }
    return states
  }
  const visible = (s: readonly HeroLayer[]): string[] => s.filter((l) => l.phase === 'in').map((l) => l.src)
  const loaded = (src: string, instant = false): HeroEvent => ({ type: 'loaded', src, width: 1000, height: 1000, instant })

  it('the first picture is invisible until it has decoded, then shown — framed from its own size', () => {
    const [wanted, shown] = run([{ type: 'want', src: 'a' }, loaded('a')])
    assert.deepEqual(wanted, [{ src: 'a', phase: 'loading' }])
    assert.deepEqual(shown, [{ src: 'a', phase: 'in', natural: { width: 1000, height: 1000 }, instant: false }])
  })

  it('A → B: B loads above A; when it has decoded A fades out UNDER it; then A leaves', () => {
    const states = run([{ type: 'want', src: 'a' }, loaded('a'), { type: 'want', src: 'b' }, loaded('b'), { type: 'gone', src: 'a' }])
    assert.deepEqual(states[2].map((l) => `${l.src}:${l.phase}`), ['a:in', 'b:loading'], 'A stays up while B decodes: no blank between them')
    assert.deepEqual(states[3].map((l) => `${l.src}:${l.phase}`), ['a:out', 'b:in'], 'both in the box for the fade — never a hard swap')
    assert.deepEqual(states[4].map((l) => `${l.src}:${l.phase}`), ['b:in'])
  })

  it('there is never a moment with no picture between two pictures, and never two shown', () => {
    const states = run([{ type: 'want', src: 'a' }, loaded('a'), { type: 'want', src: 'b' }, { type: 'want', src: 'c' }, loaded('c'), { type: 'want', src: 'a' }, loaded('a'), { type: 'gone', src: 'c' }])
    for (const s of states.slice(1)) {
      assert.equal(visible(s).length, 1, JSON.stringify(s))
      for (const l of s) if (l.phase !== 'loading') assert.ok(l.natural, 'a picture is only ever visible with its size known (its framing never changes on screen)')
    }
    assert.deepEqual(states[3].map((l) => `${l.src}:${l.phase}`), ['a:in', 'c:loading'], 'a picture superseded before it decoded is dropped, not shown late')
  })

  it('asking again for the picture showing, or loading, changes nothing', () => {
    const s = run([{ type: 'want', src: 'a' }, loaded('a')]).at(-1)!
    assert.equal(heroLayers(s, { type: 'want', src: 'a' }), s)
    const l = heroLayers([], { type: 'want', src: 'a' })
    assert.equal(heroLayers(l, { type: 'want', src: 'a' }), l)
    assert.equal(heroLayers(s, loaded('zzz')), s, 'a load for a picture nobody wants is ignored')
  })

  it('back to the one showing while another decodes: the other is dropped', () => {
    const s = run([{ type: 'want', src: 'a' }, loaded('a'), { type: 'want', src: 'b' }, { type: 'want', src: 'a' }]).at(-1)!
    assert.deepEqual(s.map((l) => `${l.src}:${l.phase}`), ['a:in'])
  })

  it('a picture that fails leaves the one showing where it is; no picture wanted fades to ink', () => {
    const states = run([{ type: 'want', src: 'a' }, loaded('a'), { type: 'want', src: 'b' }, { type: 'failed', src: 'b' }, { type: 'want', src: null }])
    assert.deepEqual(states[3].map((l) => `${l.src}:${l.phase}`), ['a:in'])
    assert.deepEqual(states[4].map((l) => `${l.src}:${l.phase}`), ['a:out'])
  })

  it('the box is reserved: always rendered, in the page\'s ink, and the picture never changes its size', () => {
    const hero = renderer('components', 'artist', 'HeroPhoto.tsx')
    assert.match(hero, /<div className="ad-hero-photo" ref=\{boxRef\}>/, 'the box is not conditional on having a picture')
    assert.doesNotMatch(renderer('views', 'ArtistDetailView.tsx'), /\{heroSrc && \(/)
    const css = renderer('styles', 'artist-detail.css')
    assert.match(css, /\.ad-hero-photo \{[^}]*position: absolute;[^}]*width: 61%;[^}]*background: var\(--ad-ink\);/s)
    assert.match(css, /\.ad-hero-layer \{[^}]*position: absolute;[^}]*inset: 0;[^}]*opacity: 0;[^}]*transition: opacity var\(--ad-fade\)/s)
    assert.match(css, /\.ad-hero-layer\.is-in \{ opacity: 1; \}/)
  })
})

// Brief 275 (2026-12-24): the stand-in bio is gone. It was fetched from Wikipedia when homemini
// had no profile and shown after a grace, with "No biography yet." when that failed too. Jake's
// rule: no sentence written to fill space, and nothing arriving later moves the page.
describe('no stand-in bio: the page says what this Mac holds, or leaves the section out', () => {
  const view = renderer('views', 'ArtistDetailView.tsx')
  it('nothing is looked up for the page while it is open', () => {
    assert.doesNotMatch(view, /getArtistWiki|getRelatedArtists|getArtistDiscography/)
  })
  it('none of the old filler lines is left', () => {
    for (const line of ['No biography', 'Looking up', 'Finding connections', 'Loading album history', 'No related artists', 'is-reserved'])
      assert.ok(!view.includes(line), line)
  })
  it('the story is the profile\'s own words, and with no profile there is no heading either', () => {
    assert.match(view, /const story = artistStory\(profile\?\.bio\)/)
    assert.match(view, /\{story && \(\s+<section className="ad-story">\s+<h2 className="ad-sec">The story<\/h2>/)
  })
})

describe('what was painted stays painted: a newer bio waits for the next visit', () => {
  const top = { textPainted: false, scrolled: false }
  const none = emptyProfileState('Geese', 'none')
  const newer: ArtistProfileState = { ...cached(), profile: { ...GEESE, bio: { ...GEESE.bio!, lede: 'A rewritten lede.' } }, source: 'homemini' }

  it('photos of the same profile always apply (their tiles are reserved)', () => {
    const before = cached({})
    const after = { ...cached(), source: 'homemini' as const }
    assert.equal(shownProfileState(before, after, { textPainted: true, scrolled: true }), after)
  })
  it('a bio rewritten while the page is open does not replace the one being read', () => {
    const shown = cached()
    assert.equal(shownProfileState(shown, newer, top), shown)
    assert.equal(shownProfileState(shown, newer, { textPainted: true, scrolled: true }), shown)
  })
  it('a first profile arriving on an untouched page applies (nothing to yank yet)', () => {
    assert.equal(shownProfileState(none, newer, top), newer)
  })
  it('…but not once the page has been decided and drawn, or the reader has scrolled', () => {
    assert.equal(shownProfileState(none, newer, { textPainted: true, scrolled: false }), none)
    assert.equal(shownProfileState(none, newer, { textPainted: false, scrolled: true }), none)
  })
  it('a profile withdrawn (404) while its page is open stays for this visit', () => {
    const shown = cached()
    assert.equal(shownProfileState(shown, emptyProfileState('Geese', 'missing'), top), shown)
  })
  it('"none" → "missing" (still no profile) follows the newest: that is what lets the fallback show', () => {
    const missing = emptyProfileState('Geese', 'missing')
    assert.equal(shownProfileState(none, missing, { textPainted: true, scrolled: true }), missing)
  })
  it("another artist's state is never kept on the page", () => {
    const th = emptyProfileState('Talking Heads')
    assert.equal(shownProfileState(cached(), th, { textPainted: true, scrolled: true }), th)
  })
  // Brief 275: the page is decided when it opens. "Decided" is this Mac's own copy read and
  // drawn; only a launch that reopens on the page before the copy is read lets a profile in.
  it('the page is decided once this Mac\'s copy has been read and drawn', () => {
    const view = renderer('views', 'ArtistDetailView.tsx')
    assert.match(view, /textPainted: decidedRef\.current,/)
    assert.match(view, /useEffect\(\(\) => \{ if \(cacheRead\) decidedRef\.current = true \}\)/)
    assert.equal(shownProfileState(none, newer, { textPainted: false, scrolled: false }), newer)
  })
  it('the page draws through it, and Jake\'s own photo (a member\'s, or the artist\'s) shows at once', () => {
    const view = renderer('views', 'ArtistDetailView.tsx')
    assert.match(view, /const profileState = shownProfileState\(shownProfile, latestProfileState, \{/)
    assert.match(view, /const onPhotoSet = useCallback\(\(st: typeof latestProfileState\) => \{ replaceProfile\(st\); setShownProfile\(st\) \}/)
    assert.match(view, /onPhotoSet=\{onPhotoSet\}/)
    assert.match(view, /heroMemo\.delete\(heroKey\)\s+setShownHero\(null\)\s+onPhotoSet\(r\.state\)/, 'the header lets go of the picture it held')
  })
})

describe('scroll: arriving starts at the top, Back restores where you left', () => {
  it('the rule', () => {
    assert.equal(initialScroll('arrive', { top: 2400, left: 0 }), null, 'a click on an artist does not land where that artist was last left')
    assert.deepEqual(initialScroll('return', { top: 2400, left: 0 }), { top: 2400, left: 0 })
    assert.equal(initialScroll('return', undefined), null)
  })
  it('a relaunch onto an artist page reopens it where it was left, as before: only a fresh navigation starts at the top', () => {
    assert.deepEqual(initialScroll('restore', { top: 2400, left: 0 }), { top: 2400, left: 0 })
    assert.equal(pageArrival(true, false), 'restore', 'the first page shown after a launch is the page you were on')
    assert.equal(pageArrival(false, false), 'arrive')
    assert.equal(pageArrival(false, true), 'return')
    assert.equal(pageArrival(true, true), 'return')
    const main = renderer('components', 'MainContent.tsx')
    assert.match(main, /kind: pageArrival\(ref\.current === null, isHistoryArrival\(destination\)\)/)
    assert.match(main, /const arrival = useNavArrival\(activeKey, transitionKey\)/, 'the mark is read for the page by its history identity')
    assert.match(main, /data-nav=\{arrival === 'return' \? 'return' : undefined\}/, 'the entrance choreography is unchanged')
    assert.match(renderer('views', 'ArtistDetailView.tsx'), /instantFirst=\{arrival !== 'arrive'\}/)
  })
  it('the page tells the scroll memory how it was reached, and an arrival forgets the old position', () => {
    assert.match(renderer('views', 'ArtistDetailView.tsx'), /useScrollPersistence\(`artist-detail:\$\{artist\}`, scrollRef, arrival\)/)
    const hook = renderer('hooks', 'useScrollPersistence.ts')
    assert.match(hook, /const saved = arrival === undefined \? remembered : \(initialScroll\(arrival, remembered\) \?\? undefined\)/)
    assert.match(hook, /if \(arrival === 'arrive' && remembered !== undefined\) \{\s+scrollCache\.delete\(key\)/, 'so the next Back lands where you left the page this time, not last week')
    const main = renderer('components', 'MainContent.tsx')
    assert.match(main, /<NavArrivalContext\.Provider value=\{arrival\}>\{viewElement\}<\/NavArrivalContext\.Provider>/)
  })
  it('every other page keeps restoring on every mount (the option is opt-in)', () => {
    for (const f of ['HomeView.tsx', 'AlbumsView.tsx']) {
      const m = /useScrollPersistence\(([^)]*)\)/.exec(renderer('views', f))
      if (m) assert.equal(m[1].split(',').length, 2, f)
    }
  })
})

describe('artist → artist is a new page', () => {
  it('the page is keyed by its artist, so the new artist mounts fresh: its own photo, the top, the entrance', () => {
    const a = viewTransitionKey('artist-detail', { activeArtist: 'Geese' })
    const b = viewTransitionKey('artist-detail', { activeArtist: 'Cameron Winter' })
    assert.notEqual(a, b)
    assert.equal(a, 'artist:Geese')
    assert.equal(viewTransitionKey('artist-detail', { activeArtist: 'Geese' }), a, 'the same artist is the same page')
  })
  it('the other keys are what they were', () => {
    assert.equal(viewTransitionKey('playlist', { activePlaylistId: 'p1' }), 'playlist:p1')
    assert.equal(viewTransitionKey('smart-playlist', { activeSmartPlaylist: 'top-1000' }), 'smart:top-1000')
    assert.equal(viewTransitionKey('album-detail', { albumKey: 'a|||b' }), 'album:a|||b')
    assert.equal(viewTransitionKey('songs', { activeArtist: 'Geese' }), 'songs')
  })
  it('MainContent keys its pages with it', () => {
    assert.match(renderer('components', 'MainContent.tsx'), /const transitionKey = viewTransitionKey\(view, \{/)
  })
})

describe('the page stands still from its first frame', () => {
  const css = renderer('styles', 'artist-detail.css')
  it('no block rises: the page fades in whole (pageFade.ts)', () => {
    assert.doesNotMatch(css, /ad-rise|--ad-enter-total/)
    assert.doesNotMatch(renderer('views', 'ArtistDetailView.tsx'), /ad-rise/)
  })
  it('reduced motion: no drift, and pictures appear without a fade', () => {
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    // V7 cut the header photo's drift: it doesn't move at all, Reduce Motion or not.
    assert.doesNotMatch(css, /animation(-name)?:\s*ad-drift/)
    assert.match(reduced, /\.ad-hero-layer, \.ad-member-img \{ transition: none; \}/)
  })
})

describe('member tiles: a fit size, a reserved box, a fade', () => {
  const tile = renderer('components', 'artist', 'MemberTile.tsx')
  const css = renderer('styles', 'stage.css')
  it('the face is asked for at tile size, not as the 2160x2700 file', () => {
    assert.match(tile, /export const MEMBER_PHOTO_SIZE = 480/)
    assert.match(tile, /src=\{artistImageUrl\(photoSlug, MEMBER_PHOTO_SIZE\)\}/)
    assert.doesNotMatch(tile, /src=\{`artist-image:\/\/\$\{photoSlug\}\.jpg`\}/)
  })
  it('the box is a fixed square whether or not the photo is here', () => {
    assert.match(css, /\.ad-member-photo \{[^}]*aspect-ratio: 1;/s)
  })
  it('the photo fades in once decoded, and shows at once when it already was', () => {
    assert.match(css, /\.ad-member-img \{[^}]*opacity: 0;[^}]*transition: opacity var\(--ad-fade\)/)
    assert.match(css, /\.ad-member-img\.is-in \{ opacity: 1; \}/)
    assert.match(tile, /shownRef\.current = el\.complete && el\.naturalWidth > 0/)
    assert.match(tile, /onLoad=\{onImgLoad\}/)
  })
})

// Brief 275: what homemini knows beyond the profile (Top 1000 count, iPods, records not owned,
// nearest artists) and the page's colour are this Mac's own copies, read once when the page opens.
describe('extras and the page colour are read once, at open', () => {
  const view = renderer('views', 'ArtistDetailView.tsx')
  it('extras: peeked in the first render; a later sync is for the next visit', () => {
    assert.match(view, /const \[extras, setExtras\] = useState\(\(\) => artistExtrasStore\.peek\(lookupName\)\)/)
    assert.match(view, /artistExtrasStore\.whenSeeded\(\(\) => setExtras\(\(had\) => had \?\? artistExtrasStore\.peek\(lookupName\)\)\)/, 'only a launch that beat the disk read takes it late, and never over what it has')
    assert.doesNotMatch(view, /onArtistExtrasSynced|useSyncExternalStore\(artistExtrasStore/)
  })
  it('the colour: the kept one on the first frame; a measured one fades in once and is never changed again', () => {
    assert.match(view, /const \[tint, setTint\] = useState<Rgb \| null>\(\(\) => knownCoverColour\(leadHash\)\)/)
    assert.match(view, /setTint\(\(had\) => had \?\? c\)/)
    const css = renderer('styles', 'stage.css')
    assert.match(css, /@property --ad-page \{\s+syntax: '<color>';\s+inherits: true;\s+initial-value: #0B0B0A;/)
    assert.match(css, /transition: --ad-page var\(--motion-normal\) var\(--motion-ease\);/)
  })
  it('the seed hands both over once, after the library loads', () => {
    const seed = renderer('artistPageSeed.ts')
    assert.match(seed, /artistExtrasStore\.merge\(r\.extras\)/)
    assert.match(seed, /artistExtrasStore\.markSeeded\(\)/)
    assert.match(seed, /seedCoverColours\(r\.colours\)/)
  })
})

describe('WIRING: the first frame is drawn from memory', () => {
  const view = renderer('views', 'ArtistDetailView.tsx')
  it('the header photo starts from what a grid already looked up or what is on disk', () => {
    assert.match(view, /const \[photoEntry, setPhotoEntry\] = useState\(\(\) => seedPhoto\(lookupName\)\)/)
    assert.match(view, /const known = name \? knownArtistPhoto\(name\) : undefined/)
    assert.match(view, /sessionArtistImages\.set\(name, r\.slug\)/, 'and the answer is written back for the next page')
    const portrait = renderer('utils', 'artistPortrait.ts')
    assert.match(portrait, /if \(sessionArtistImages\.has\(name\)\) return sessionArtistImages\.get\(name\)\s+const onDisk = diskArtistPhotos\.get\(name\)/)
  })
  it('main hands over the cached profiles and the photos on disk once, after the library loads', () => {
    const seed = renderer('artistPageSeed.ts')
    assert.match(seed, /artistProfileStore\.seed\(r\.states, r\.complete === true\)/)
    assert.match(seed, /diskArtistPhotos\.set\(name, slug\)/)
    assert.match(renderer('components', 'MainContent.tsx'), /prewarmArtistLibraryIndex\(state\.tracks, foldName, primeArtistPage\)/)
    const main = (p: string): string => readFileSync(join(import.meta.dirname, '..', p), 'utf-8')
    assert.match(main('ipc/artist-profile-ipc.ts'), /ipc\.handle\('artist-profile:all', async \(\) => \(\{ ok: true, \.\.\.\(await client\.readAll\(\)\) \}\)/)
    assert.match(main('ipc/artist-profile-ipc.ts'), /webContents\.send\('artist-profile:updated', state\)/)
    assert.match(main('index.ts'), /ipc\.handle\('artist-photos:known'/)
    const preload = readFileSync(join(import.meta.dirname, '..', '..', 'preload', 'index.ts'), 'utf-8')
    for (const ch of ['artist-profile:all', 'artist-photos:known', 'artist-profile:updated']) assert.ok(preload.includes(`'${ch}'`), ch)
  })
  it('the hook reads the store synchronously and refreshes behind it', () => {
    const hook = renderer('artistProfile.ts')
    assert.match(hook, /useSyncExternalStore\(artistProfileStore\.subscribe, \(\) => artistProfileStore\.peek\(name\)\)/)
    assert.match(hook, /void artistProfileStore\.open\(name\)/)
  })
})

// 2026-12-04 (Desktop Artist Experience). Measured in the renderer rig (artist-pages.mjs) before
// this: every first visit to an artist with a credited photo showed the app's photo and swapped to
// the credited one 110–290 ms later; a heroNeedsPhoto artist showed the wrong line-up, then the cover.
describe('one picture per visit: the header waits for the credited photo, then holds what it showed', () => {
  const base = { profile: null, photos: {}, brokenHero: null, artistPhotoFailed: false, coverSrc: 'album-art://cover.jpg' }
  const none = { failed: new Set<string>(), needsCover: false }
  const artist = { kind: 'artist', src: 'artist-image://geese.jpg', slug: 'geese' } as const
  const credited = { kind: 'hero', src: 'artist-image://ap-hero-1.jpg', url: HERO_URL, credit: 'X, CC BY 2.0' } as const
  const cover = { kind: 'cover', src: 'album-art://cover.jpg' } as const

  it('the wait is short: main fetches the photo the moment the page opens (homemini: 40–220 ms)', () => {
    assert.ok(HERO_WAIT_MS >= 400 && HERO_WAIT_MS <= 1000, `${HERO_WAIT_MS}`)
  })

  it('the credited photo landing inside the wait is the ONLY picture: ink, then it', () => {
    const waiting = headerPick({ ...base, profile: GEESE, photos: {}, artistSlug: 'geese', heroWaitOver: false })
    assert.equal(pickSrc(waiting), null)
    const shown = holdHeader(null, waiting, none)
    assert.equal(shown.kind, 'wait')
    const landed = headerPick({ ...base, profile: GEESE, photos: { [HERO_URL]: 'ap-hero-1' }, artistSlug: 'geese', heroWaitOver: false })
    assert.deepEqual(holdHeader(null, landed, none), credited)
  })

  it('past the wait the next-best picture shows, and the credited photo landing later waits for the next visit', () => {
    const fallback = headerPick({ ...base, profile: GEESE, photos: {}, artistSlug: 'geese', heroWaitOver: true })
    assert.deepEqual(fallback, artist)
    const later = headerPick({ ...base, profile: GEESE, photos: { [HERO_URL]: 'ap-hero-1' }, artistSlug: 'geese', heroWaitOver: true })
    assert.deepEqual(later, credited)
    assert.deepEqual(holdHeader(artist, later, none), artist, 'no swap under the reader')
  })

  it('a cover that showed is kept when the artist photo turns up (it was a cover → photo swap)', () => {
    assert.deepEqual(holdHeader(cover, artist, none), cover)
  })

  it('let go only when wrong or gone: it failed to draw, or the profile says the photo is the wrong line-up', () => {
    assert.deepEqual(holdHeader(artist, cover, { failed: new Set([artist.src]), needsCover: false }), cover)
    assert.deepEqual(holdHeader(artist, cover, { failed: new Set(), needsCover: true }), cover, 'heroNeedsPhoto: the wrong line-up is corrected')
    assert.deepEqual(holdHeader(credited, artist, { failed: new Set([credited.src]), needsCover: false }), artist)
  })

  it("the same picture under a new address follows (Jake's new pick under the same slug)", () => {
    const repicked = { kind: 'artist', src: 'artist-image://geese.jpg?v=2', slug: 'geese' } as const
    assert.deepEqual(holdHeader(artist, repicked, none), repicked)
  })

  it('nothing shown yet (or only ink): the newest pick, whatever it is', () => {
    assert.deepEqual(holdHeader(null, cover, none), cover)
    assert.deepEqual(holdHeader({ kind: 'wait' }, credited, none), credited)
    assert.deepEqual(holdHeader({ kind: 'none' }, artist, none), artist)
  })

  it('WIRING: the page waits HERO_WAIT_MS, holds what HeroPhoto reports shown, and Back opens on the picture it left', () => {
    const view = renderer('views', 'ArtistDetailView.tsx')
    assert.match(view, /setTimeout\(\(\) => setHeroWaitOver\(true\), HERO_WAIT_MS\)/)
    assert.match(view, /const pick = holdHeader\(shownHero\?\.pick \?\? null, wanted, \{ failed: failedHero, needsCover: !!profile\?\.heroNeedsPhoto,/)
    assert.match(view, /arrival !== 'arrive' \? heroMemo\.get\(heroKey\) \?\? null : null/)
    assert.match(view, /onShown=\{onHeroShown\}/)
    const hero = renderer('components', 'artist', 'HeroPhoto.tsx')
    assert.match(hero, /if \(l\.phase === 'loading'\) onShown\?\.\(l\.src\)/)
  })
})

describe('the store takes the sync\'s pushes', () => {
  it('merge: many profiles, one notification; an open page keeps the text it painted (shownProfileState)', () => {
    const store = createArtistProfileStore(() => undefined, () => {})
    store.seed([], true)
    let heard = 0
    store.subscribe(() => { heard++ })
    const a = cached()
    const b: ArtistProfileState = { ...cached(), name: 'Sublime', profile: { ...GEESE, name: 'Sublime' } }
    store.merge([a, b, { ...a, name: 'Not Geese' } as ArtistProfileState])
    assert.equal(heard, 1)
    assert.equal(store.peek('geese').state.profile?.name, 'Geese')
    assert.equal(store.peek('SUBLIME').state.profile?.name, 'Sublime')
    const painted = cached()
    const rewritten: ArtistProfileState = { ...painted, profile: { ...GEESE, bio: { ...GEESE.bio!, lede: 'Rewritten.' } } }
    assert.equal(shownProfileState(painted, rewritten, { textPainted: true, scrolled: false }), painted)
  })
})

// 2026-12-04, review of #545: a manually corrected photograph supersedes the one shown before,
// on the page and on Back / Forward. A correction is the profile's header CHOICE changing
// (headerSignature) or a new file under the same slug; a profile merely arriving late is not one.
describe('a corrected photograph wins: on the page, and on Back / Forward', () => {
  const none = new Set<string>()
  const X = '/api/artist-photo/xxxx.jpg', Y = '/api/artist-photo/yyyy.jpg'
  const withHero = (url: string): ArtistProfile => ({ ...GEESE, hero: { url, source: 'jake' } })
  const heroPick = (url: string, slug: string) => ({ kind: 'hero', src: `artist-image://${slug}.jpg`, url } as const)
  const artist = { kind: 'artist', src: 'artist-image://geese.jpg', slug: 'geese' } as const

  it('another credited photo (Jake\'s or QA\'s replacement) replaces the one showing', () => {
    const shown = heroPick(X, 'ap-x')
    assert.deepEqual(holdHeader(shown, heroPick(Y, 'ap-y'), { failed: none, needsCover: false, shownSignature: headerSignature(withHero(X)), signature: headerSignature(withHero(Y)) }), heroPick(Y, 'ap-y'))
  })

  it('a header choice that changed (a credited photo added over the app photo) replaces it; while the new photo downloads the old one stays up', () => {
    const before = { ...GEESE, hero: undefined }
    const after = withHero(Y)
    const ctx = { failed: none, needsCover: false, shownSignature: headerSignature(before), signature: headerSignature(after) }
    assert.deepEqual(holdHeader(artist, heroPick(Y, 'ap-y'), ctx), heroPick(Y, 'ap-y'))
    assert.deepEqual(holdHeader(artist, { kind: 'wait' }, ctx), { kind: 'wait' }, 'the page asks for ink…')
    // …and HeroPhoto keeps the shown layer until the new picture has decoded (heroLayers: never a gap).
    let layers = heroLayers(heroLayers([], { type: 'want', src: artist.src }), { type: 'loaded', src: artist.src, width: 900, height: 900 })
    layers = heroLayers(layers, { type: 'want', src: null })
    assert.ok(layers.every((l) => l.phase !== 'loading'))
  })

  it('a new file under the same slug (Jake\'s artist-photo pick) replaces it', () => {
    const repicked = { kind: 'artist', src: 'artist-image://geese.jpg?v=9', slug: 'geese' } as const
    assert.deepEqual(holdHeader(artist, repicked, { failed: none, needsCover: false, shownSignature: headerSignature(GEESE), signature: headerSignature(GEESE) }), repicked)
  })

  it('NOT a correction: the profile arriving after the picture showed (no profile then), or the same choice\'s photo landing late', () => {
    assert.deepEqual(holdHeader(artist, heroPick(X, 'ap-x'), { failed: none, needsCover: false, shownSignature: null, signature: headerSignature(withHero(X)) }), artist)
    const sig = headerSignature(withHero(X))
    assert.deepEqual(holdHeader(artist, heroPick(X, 'ap-x'), { failed: none, needsCover: false, shownSignature: sig, signature: sig }), artist)
    assert.equal(headerSignature(null), null)
  })

  it('the text that was painted stays, but a corrected header choice comes through at once, and the result is stable', () => {
    const shown: ArtistProfileState = { name: 'Geese', profile: withHero(X), source: 'cache', photos: { [X]: 'ap-x' }, fetchedAt: 1 }
    const rewritten = { ...withHero(Y), bio: { ...GEESE.bio!, lede: 'A different lede.' } }
    const latest: ArtistProfileState = { name: 'Geese', profile: rewritten, source: 'homemini', photos: { [Y]: 'ap-y' }, fetchedAt: 2 }
    const ctx = { textPainted: true, scrolled: true }
    const next = shownProfileState(shown, latest, ctx)
    assert.equal(next.profile?.bio?.lede, GEESE.bio!.lede, 'the bio being read stays')
    assert.equal(next.profile?.hero?.url, Y, 'the corrected header photo comes through')
    assert.equal(next.photos[Y], 'ap-y')
    assert.equal(shownProfileState(next, latest, ctx), next, 'stable: no render loop')
  })

  it('WIRING: Back / Forward reopen on the remembered picture only while its profile\'s choice is unchanged', () => {
    const view = renderer('views', 'ArtistDetailView.tsx')
    assert.match(view, /const heroMemo = new Map<string, \{ pick: HeaderPick; signature: string \| null \}>\(\)/)
    assert.match(view, /shownSignature: shownHero\?\.signature, signature \}\)/)
    assert.match(view, /const shown = \{ pick, signature \}/)
  })
})

// Review of #545: a sync pushes what it changed when its whole run ends, after a page's own
// refresh (or Jake's member photo) may already have brought a newer copy. Main stamps each copy
// with when it saved it (fetchedAt); the store never lets an older copy replace a newer one.
describe('the store keeps the newest copy, whichever door an older one comes through', () => {
  const at = (t: number, lede: string): ArtistProfileState => ({ name: 'Geese', profile: { ...GEESE, bio: { ...GEESE.bio!, lede } }, source: 'homemini', photos: {}, fetchedAt: t })
  it('a late sync push (older) does not replace a page refresh or a correction (newer)', () => {
    const store = createArtistProfileStore(() => undefined, () => {})
    store.seed([], true)
    store.apply(at(200, "Jake's correction"))
    store.merge([at(100, 'what the batch was told')])
    assert.equal(store.peek('geese').state.profile?.bio?.lede, "Jake's correction")
    store.merge([at(300, 'newer still')])
    assert.equal(store.peek('geese').state.profile?.bio?.lede, 'newer still', 'a newer push is taken')
    store.apply(at(250, 'an older photo push'))
    assert.equal(store.peek('geese').state.profile?.bio?.lede, 'newer still')
  })
  it('a refresh answer older than a push that already landed is not taken either', async () => {
    let answer: (v: unknown) => void = () => {}
    const api: ProfileApi = {
      artistProfileGet: async () => ({ ok: true, state: at(100, 'cached') }),
      artistProfileRefresh: () => new Promise((r) => { answer = r }) as Promise<{ ok: boolean; state?: ArtistProfileState }>,
    }
    const store = createArtistProfileStore(() => api, () => {})
    const open = store.open('Geese')
    await new Promise((r) => setTimeout(r, 5))
    store.merge([at(300, 'pushed meanwhile')])
    answer({ ok: true, state: at(200, 'the refresh, asked earlier') })
    await open
    assert.equal(store.peek('geese').state.profile?.bio?.lede, 'pushed meanwhile')
    assert.equal(store.peek('geese').settled, true, 'the refresh still counts as settled')
  })
})
