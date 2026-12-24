// ARTIST PAGES — the whole artist-page experience, before and after (Desktop Artist Experience,
// 2026-12-04). Jake: an incorrect photograph often shows for a moment before the right one,
// and the pages are slow and flaky.
//
// The fake main here plays main's artist-page half (src/main/artist-profile-client.ts, the
// discography / related / wiki / photo handlers) with the timings measured on the MacBook and
// homemini on 2026-12-04, in one of two shapes:
//
//   RIG_ARTIST_MAIN=before   main as at b1daf0f3: only profiles of artists opened before are on
//                            this Mac (5% of artists; the MacBook had 124 of 2,348), at most 600
//                            handed to the page at boot; a profile's photos are fetched only after
//                            homemini has answered for its text; a "More from" list older than 7
//                            days waits on MusicBrainz; related lists live in main's memory only.
//   RIG_ARTIST_MAIN=after    every profile on this Mac (the bulk sync); photos start the moment a
//                            page opens; an old "More from" list is shown at once and refreshed
//                            behind; related lists kept on disk; owned related artists' header
//                            photos fetched ahead (artistProfilePrefetch).
//
//   RIG_ARTIST_NET=home      homemini on the LAN / tailnet (default)
//   RIG_ARTIST_NET=offline   switched on by the scenario for its last part: homemini and the
//                            internet unreachable (homemini asks run into main's timeouts)
//
// Every visit is recorded from the page itself: each picture that became VISIBLE in the header
// (a layer reaching .is-in), when the bio, members, related row and "More from" appeared, layout
// shifts after the first paint, and which page is on screen (Back / Forward identity).
//
// Run (one at a time, not through jt-heavy):
//   RIG_ARTIST_MAIN=before npm run rig -- --library 15k --build dist-before --scenario tools/renderer-rig/scenarios/artist-pages.mjs --label artist-before
//   RIG_ARTIST_MAIN=after  npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/artist-pages.mjs --label artist-after
// Summary: node tools/renderer-rig/scenarios/artist-pages-report.mjs <run.json> [<run.json>]

import { readFileSync } from 'node:fs'

const MODE = process.env.RIG_ARTIST_MAIN === 'after' ? 'after' : 'before'
let NET = 'home'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fnv = (text) => { let h = 2166136261; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) } return h >>> 0 }
const slugOf = (name) => String(name).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x' + fnv(String(name)).toString(36)
const key = (n) => String(n ?? '').trim().toLowerCase()
const bucket = (name, salt, mod = 100) => fnv(`${salt}:${key(name)}`) % mod

// ── the world: homemini's profiles and what is on this Mac ──
let names = []
const typeOverride = new Map()   // scenario artists get a chosen kind of header
/** 'hero' (a credited header photo), 'needs' (heroNeedsPhoto: the cover), 'plain' (the app's photo), 'none' (no profile: 404). */
function typeOf(name) {
  const o = typeOverride.get(key(name)); if (o) return o
  const b = bucket(name, 'type')
  // homemini 2026-12-04: 2,249 profiles for ~2,348 artists (96%); 1,089 credited heroes, 967 heroNeedsPhoto.
  return b < 4 ? 'none' : b < 50 ? 'hero' : b < 91 ? 'needs' : 'plain'
}
// Jake's corrections (a new credited header photo; a new artist-image file under the same slug).
const heroFix = new Map()
const artistV = new Map()
const heroUrl = (name) => heroFix.get(key(name)) ?? `/api/artist-photo/h${fnv('hero:' + key(name)).toString(16)}.jpg`
const heroSlug = (name) => `cred-${fnv('hero:' + key(name)).toString(16)}`
function profileOf(name) {
  const t = typeOf(name)
  if (t === 'none') return null
  const group = bucket(name, 'kind') < 60
  const lorem = 'They played small rooms for years before the second record found its audience; the songs got shorter and louder, and the shows got longer. '
  const p = {
    version: 1, name, kind: group ? 'group' : 'person',
    oneLiner: `${group ? 'Band' : 'Musician'} from somewhere, loud and melodic.`,
    origin: { place: 'Brooklyn, New York', since: String(1980 + bucket(name, 'y', 40)) },
    heroPhoto: slugOf(name),
    bio: { lede: `${name} make records that sound like the room they were made in.`, body: (lorem.repeat(3) + '\n\n' + lorem.repeat(2)).trim(), sources: [{ label: 'Wikipedia', url: 'https://en.wikipedia.org/' }], checkedAt: '2026-11-01' },
    facts: [{ label: 'Formed', value: 'Brooklyn, 2015' }, { label: 'Genre', value: 'Rock' }, { label: 'Label', value: 'Self-released' }, { label: 'Members', value: group ? '4' : '1' }],
    updatedAt: '2026-11-20T00:00:00.000Z',
  }
  if (t === 'hero') p.hero = { url: heroUrl(name), credit: 'Photo: someone, CC BY-SA', source: 'wikimedia' }
  if (t === 'needs') p.heroNeedsPhoto = true
  if (group) p.members = { mode: 'current', people: [0, 1, 2, 3].map((i) => ({ name: `${name.split(' ')[0]} Member ${i + 1}`, roles: ['guitar'], photo: { url: `/api/artist-photo/m${fnv(`m${i}:${key(name)}`).toString(16)}.jpg`, source: 'wikimedia' } })) }
  return p
}
const photoUrlsOf = (p) => [p?.hero?.url, ...(p?.members?.people ?? []).map((m) => m.photo?.url)].filter(Boolean)
const savedSlug = (url) => (url.includes('/h') ? 'cred-' : 'mem-') + url.split('/').pop().replace(/\.jpg$/, '').replace(/^[hm]/, '')

const mac = {
  profiles: new Set(),      // keys with a cached profile file (or a cached 404)
  photos: new Set(),        // photo urls saved in the artist-image folder
  disco: new Map(),         // key → 'fresh' | 'stale' (a file older than 7 days)
  related: new Map(),       // key → list (main's memory; kept across a relaunch only 'after')
}
const session = { askedRelated: new Set(), discoRunning: new Map() }

function stateOf(name, live) {
  const k = key(name)
  if (!mac.profiles.has(k)) return { name, profile: null, source: 'none', photos: {}, fetchedAt: null }
  const p = profileOf(name)
  if (!p) return { name, profile: null, source: 'missing', photos: {}, fetchedAt: 1 }
  const photos = {}
  for (const u of photoUrlsOf(p)) if (mac.photos.has(u)) photos[u] = savedSlug(u)
  return { name, profile: p, source: live ? 'homemini' : 'cache', photos, fetchedAt: 1 }
}

let emit = null
const live = new Set()
const photoRuns = new Map()
function startPhotos(name) {
  const k = key(name)
  if (photoRuns.has(k)) return
  const p = profileOf(name); if (!p) return
  const urls = photoUrlsOf(p).filter((u) => !mac.photos.has(u))
  if (!urls.length) return
  photoRuns.set(k, true)
  // 4 at a time, the credited header first (artist-profile-client.ts PHOTO_FETCH_CONCURRENCY).
  let i = 0, open = 0
  const next = () => {
    while (open < 4 && i < urls.length) {
      const u = urls[i++]; open++
      const ms = NET === 'offline' ? 15_000 : 60 + bucket(u, 'pms', 160)
      setTimeout(() => {
        open--
        if (NET !== 'offline') { mac.photos.add(u); emit?.('onArtistProfileUpdated', stateOf(name, live.has(k))) }
        if (i >= urls.length && open === 0) photoRuns.delete(k); else next()
      }, ms)
    }
  }
  next()
}

let CAST = null
/** The artists every run visits, each given a kind of header: fixed BEFORE the app boots, so the
 *  boot seed and every later answer agree on what each one is. */
function cast(picks) {
  const [A, B, C] = picks.topArtists.map((a) => a.name)
  const pool = picks.artistNames.filter((n) => ![A, B, C].includes(n) && bucket(n, 'visited') >= 5)
  const R = pool.slice(10, 17)
  const kinds = { [A]: 'hero', [B]: 'hero', [C]: 'needs', [R[0]]: 'hero', [R[1]]: 'needs', [R[2]]: 'plain', [R[3]]: 'hero', [R[4]]: 'none', [R[5]]: 'hero', [R[6]]: 'hero' }
  for (const [n, t] of Object.entries(kinds)) typeOverride.set(key(n), t)
  const rel = (...xs) => [...xs.map((n) => ({ name: n, relation: 'similar' })), { name: 'Somebody Not Owned', relation: 'collaborator' }]
  relatedFixed.set(key(A), rel(R[0], R[1], R[2], R[3]))
  relatedFixed.set(key(R[0]), rel(R[1], R[2], A, R[5], R[6]))
  relatedFixed.set(key(R[1]), rel(R[2], R[3], R[0], R[4]))
  relatedFixed.set(key(R[2]), rel(R[3], R[4], R[5], A))
  relatedFixed.set(key(R[3]), rel(R[4], R[5], R[0], A))
  relatedFixed.set(key(R[5]), rel(R[0], R[1], A, R[2]))
  return { A, B, C, R, kinds }
}

export function setup(backend) {
  names = backend.picks.artistNames
  CAST = cast(backend.picks)
  // One first visit whose "More from" list is on this Mac but older than 7 days (29 of the
  // MacBook's 46 were): before, it waits on MusicBrainz; after, it shows at once.
  mac.disco.set(key(CAST.C), 'stale')
  // Record covers: the synthetic library has no artwork index, so every album gets one (95%,
  // by name), or the header's cover fallback could never be seen.
  {
    const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : null }
    const lib = arg('library') || '15k'
    const path = /^\d+k$/.test(lib) ? new URL(`../.out/fixtures/library-${lib}.json`, import.meta.url) : lib
    const tracks = JSON.parse(readFileSync(path, 'utf-8')).tracks || []
    const map = {}
    for (const t of tracks) {
      if (!t.artist || !t.album || bucket(`${t.artist}|${t.album}`, 'cover') >= 95) continue
      map[`${t.artist.toLowerCase().trim()}|||${t.album.toLowerCase().trim()}`] = `c${fnv(`${t.artist}|||${t.album}`).toString(16)}`
    }
    backend.override('loadArtworkMap', () => ({ ok: true, map }))
  }
  // The Mac before the run: profiles of artists opened before (5%), their photos (credited header
  // photos: 89 of 1,089 saved on the MacBook), discographies (63% of the cached ones older than 7 days).
  for (const n of names) {
    const k = key(n)
    if (MODE === 'after' || bucket(n, 'visited') < 5) mac.profiles.add(k)
    if (bucket(n, 'visited') < 5) {
      for (const u of photoUrlsOf(profileOf(n))) mac.photos.add(u)
      mac.disco.set(k, bucket(n, 'disco') < 63 ? 'stale' : 'fresh')
    }
  }
  const delay = (ms) => sleep(ms)

  backend.override('artistProfileAll', async () => {
    await delay(MODE === 'after' ? 40 : 15)
    const states = [...mac.profiles].map((k) => stateOf(names.find((n) => key(n) === k) ?? k, false)).filter((s) => s.source !== 'none')
    if (MODE === 'before') return { ok: true, states: states.slice(0, 600), complete: states.length <= 600 }
    return { ok: true, states, complete: true }
  })
  backend.override('artistProfileGet', async (name) => { await delay(4); return { ok: true, state: stateOf(name, live.has(key(name))) } })
  backend.override('artistProfileRefresh', async (name) => {
    const k = key(name)
    if (MODE === 'after' && mac.profiles.has(k)) startPhotos(name)   // the cached profile names its photos: start now
    if (NET === 'offline') { await delay(6000); live.delete(k); return { ok: true, state: stateOf(name, false) } }
    await delay(40 + bucket(name, 'rms', 120))
    mac.profiles.add(k); live.add(k)
    startPhotos(name)
    return { ok: true, state: stateOf(name, true) }
  })
  backend.override('artistProfilePrefetch', async (list) => {
    if (MODE !== 'after' || NET === 'offline') return { ok: true, started: 0 }
    let started = 0
    for (const n of Array.isArray(list) ? list.slice(0, 8) : []) {
      const p = mac.profiles.has(key(n)) ? profileOf(n) : null
      const u = p?.hero?.url
      if (!u || mac.photos.has(u)) continue
      started++
      setTimeout(() => { mac.photos.add(u); emit?.('onArtistProfileUpdated', stateOf(n, live.has(key(n)))) }, 80 + bucket(u, 'pms', 200) + started * 40)
    }
    return { ok: true, started }
  })
  backend.override('getArtistImage', async (name) => { await delay(6); return { ok: true, slug: slugOf(name), v: artistV.get(key(name)) ?? 1 } })
  backend.override('artistPhotosKnown', async (list) => {
    await delay(10)
    const slugs = {}, versions = {}
    for (const n of Array.isArray(list) ? list : []) if (typeof n === 'string' && n) { slugs[n] = slugOf(n); versions[slugOf(n)] = artistV.get(key(n)) ?? 1 }
    return { ok: true, slugs, versions, none: [] }
  })
  backend.override('getArtistWiki', async (name) => {
    if (NET === 'offline') { await delay(60); return { ok: true, extract: null, pageUrl: null } }
    await delay(300)
    return { ok: true, extract: `${name} is a band. (Wikipedia)`, pageUrl: 'https://en.wikipedia.org/' }
  })
  const relatedOf = (name) => {
    const k = key(name)
    const fixed = relatedFixed.get(k)
    if (fixed) return fixed
    const out = []
    for (let i = 0; out.length < 4 && i < 40; i++) { const n = names[fnv(`rel${i}:${k}`) % names.length]; if (key(n) !== k && !out.some((r) => r.name === n)) out.push({ name: n, relation: 'similar' }) }
    return [...out, { name: 'Somebody Not Owned', relation: 'collaborator' }]
  }
  // Brief 275: the page's "Next to … in your library" row is homemini's nearest artists, from this
  // Mac's copy of the extras (read once at boot). One record the library does not hold, so the
  // dashed line shows too.
  backend.override('artistExtrasAll', async () => {
    await delay(20)
    const extras = {}
    for (const n of names) {
      extras[n] = {
        recordsKnown: true,
        notOwned: [{ title: `${n} Live at the Rig`, year: 2019, type: 'album' }],
        near: relatedOf(n).map((r) => r.name),
        top1000: bucket(n, 'top', 6), ipods: bucket(n, 'ipods', 3),
      }
    }
    return { ok: true, extras }
  })
  backend.override('getRelatedArtists', async (name) => {
    const k = key(name)
    const kept = mac.related.get(k)
    if (kept) { await delay(MODE === 'after' ? 3 : 1); return { ok: true, related: kept, source: 'homemini' } }
    if (NET === 'offline') { await delay(15_000); return { ok: true, related: [], source: 'local' } }
    await delay(20 + bucket(name, 'relms', 30))
    const list = relatedOf(name)
    mac.related.set(k, list)
    return { ok: true, related: list, source: 'homemini' }
  })
  backend.override('getArtistDiscography', async (name) => {
    const k = key(name)
    const albums = [{ title: `${name} Live at the Rig`, year: '2019', tracks: [{ title: 'Unowned Song', position: 1 }, { title: 'Another One', position: 2 }], mb: { primaryType: 'Album' } }]
    const has = mac.disco.get(k)
    if (has === 'fresh') { await delay(8); return { ok: true, albums } }
    if (has === 'stale' && MODE === 'after') {
      await delay(8)
      if (NET !== 'offline' && !session.discoRunning.has(k)) session.discoRunning.set(k, sleep(1500 + bucket(name, 'mb', 3500)).then(() => { mac.disco.set(k, 'fresh'); session.discoRunning.delete(k) }))
      return { ok: true, albums }
    }
    if (NET === 'offline') { await delay(80); return { ok: false, error: 'Discography unavailable' } }
    // MusicBrainz, paced 1 request a second: 1.5–5 s for a page (one run per artist at a time).
    let run = session.discoRunning.get(k)
    if (!run) { run = sleep(1500 + bucket(name, 'mb', 3500)).then(() => { mac.disco.set(k, 'fresh'); session.discoRunning.delete(k) }); session.discoRunning.set(k, run) }
    await run
    return { ok: true, albums }
  })
}
const relatedFixed = new Map()

// ── the page side: what became visible, and when ──
const OBSERVER = `(() => {
  if (window.__ap) return
  const ap = window.__ap = { ev: [] }
  const log = (kind, d) => ap.ev.push({ t: performance.now(), kind, ...d })
  const seenIn = new WeakSet(), seenHas = new Set()
  // The page on screen: during a slide two artist pages are in the DOM, so every element is
  // credited to ITS OWN page (the .artist-detail it sits in), never to whichever comes first.
  const nameOf = (root) => (root?.querySelector('h1.ad-name')?.textContent || '').trim()
  const page = () => { const all = document.querySelectorAll('.artist-detail'); return nameOf(all[all.length - 1]) }
  const check = () => {
    for (const root of document.querySelectorAll('.artist-detail')) {
      const name = nameOf(root)
      const shownNow = root.querySelectorAll('.ad-hero-layer.is-in').length
      if (ap.hadHero?.root === root && shownNow === 0 && root.querySelector('.ad-hero-photo')) { log('hero-blank', { page: name }); ap.hadHero = null }
      if (shownNow > 0) ap.hadHero = { root }
      for (const layer of root.querySelectorAll('.ad-hero-layer.is-in')) {
        if (seenIn.has(layer)) continue
        seenIn.add(layer)
        const img = layer.querySelector('img')
        log('hero-in', { page: name, src: img ? img.getAttribute('src') : null, instant: layer.classList.contains('is-instant') })
      }
      checkParts(root, name)
    }
  }
  const checkParts = (root, name) => {
    // Brief 275 (2026-12-24): the rebuilt page. It has no stand-in lines ("Looking up…",
    // "Finding connections…") and no one-liner; "related" is homemini's nearest artists and
    // "moreFrom" the dashed "N albums you don't have" line, both from this Mac's copy of the extras.
    const parts = {
      bio: '.ad-story-first',
      eyebrow: '.ad-eyebrow',
      members: '.ad-band',
      related: '.ad-near-row',
      moreFrom: '.ad-dash',
    }
    for (const [k, sel] of Object.entries(parts)) {
      const el = root.querySelector(sel)
      const text = el ? (el.textContent || '').trim() : ''
      const id = name + '|' + k + '|' + (el ? text.slice(0, 40) : '')
      if (el && text && !seenHas.has(id)) { seenHas.add(id); log('has', { page: name, part: k, text: text.slice(0, 60) }) }
    }
  }
  new MutationObserver(check).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'], characterData: true })
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput && e.value > 0) log('shift', { page: page(), value: e.value, nodes: (e.sources || []).map((s) => s.node && s.node.className ? String(s.node.className).slice(0, 40) : '?') }) }).observe({ type: 'layout-shift', buffered: false })
  } catch {}
  ap.mark = () => { seenHas.clear(); return performance.now() }
  ap.since = (t0) => ap.ev.filter((e) => e.t >= t0).map((e) => ({ ...e, t: Math.round(e.t - t0) }))
  ap.page = page
})()`

function kindOfSrc(src, name) {
  if (!src) return 'none'
  if (src.startsWith('artist-image://cred-')) return 'credited'
  if (src.startsWith('artist-image://')) return 'artist-photo'
  if (src.startsWith('album-art://')) return 'cover'
  return 'other'
}
/** The picture the page should open on: the preferred one whenever it can be had (offline, a
 *  credited photo that is not on this Mac cannot: the app's photo is right then). */
function expectedKind(name, heroOnMac = false) {
  const t = typeOf(name)
  if (t === 'hero') return heroOnMac || NET === 'home' ? 'credited' : 'artist-photo'
  return t === 'needs' ? 'cover' : 'artist-photo'
}

export default async function artistPages(h) {
  emit = h.emit
  const { picks } = h.backend
  const out = { mode: MODE, visits: [] }
  await h.move(720, 450)
  await h.settle(400, 3000)
  await h.page(OBSERVER)

  const { A, B, C, R, kinds } = CAST
  h.note('artists', CAST)

  const side = (text) => () => h.clickText(text, { within: '.sidebar', exact: true })
  const back = () => h.key('[', ['meta'])
  const fwd = () => h.key(']', ['meta'])
  const chip = (name) => () => h.click({ selector: '.ad-near-artist .ad-near-name', text: name })
  const fromGrid = (name) => () => h.click({ selector: '.ag-name', text: name })

  /** One visit: the step, a wait for late arrivals, then what the page showed. */
  async function visit(label, name, action, { case: kase, waitMs = 1800, expectNav = true } = {}) {
    const heroOnMac = mac.photos.has(heroUrl(name))
    const t0 = await h.page('__ap.mark()')
    const rec = await h.step(label, action, expectNav ? { expect: 'artist:' } : { nav: false })
    await sleep(waitMs)
    const ev = await h.page(`__ap.since(${t0})`)
    const onPage = await h.page('__ap.page()')
    const mine = ev.filter((e) => e.page === name)
    const heroes = mine.filter((e) => e.kind === 'hero-in' || e.kind === 'hero-blank').map((e) => ({ t: e.t, kind: e.kind === 'hero-blank' ? 'blank' : kindOfSrc(e.src, name), instant: e.instant, src: e.src }))
    const at = (part) => { const e = mine.find((x) => x.kind === 'has' && x.part === part); return e ? e.t : null }
    const n0 = rec.nav?.[0]
    const paint = n0?.t?.paint ?? null
    const shifts = mine.filter((e) => e.kind === 'shift' && (paint == null || e.t > paint + 50))
    const v = {
      label, case: kase, artist: name, type: typeOf(name), net: NET, ok: rec.ok && onPage === name, onPage,
      nav: n0 ? { kind: n0.kind, how: n0.how, commit: n0.t.commit, paint: n0.t.paint, settled: n0.t.settled } : null,
      heroes, heroOnMac, expected: expectedKind(name, heroOnMac),
      firstHero: heroes[0] ? heroes[0].kind : null, firstHeroMs: heroes[0] ? heroes[0].t : null,
      substitutions: Math.max(0, heroes.length - 1),
      wrongFirst: heroes.length > 0 && heroes[0].kind !== expectedKind(name, heroOnMac),
      endsRight: heroes.length > 0 && heroes[heroes.length - 1].kind === expectedKind(name, heroOnMac),
      bio: at('bio'), lookingUp: at('lookingUp'), oneliner: at('oneliner'), members: at('members'), related: at('related'), findingConnections: at('findingConnections'), moreFrom: at('moreFrom'),
      shiftAfterPaint: { n: shifts.length, score: +shifts.reduce((s, e) => s + e.value, 0).toFixed(4) },
      long: rec.long, memMB: rec.rendererMemoryMB, ipc: rec.ipc,
      heapAfterGcMB: await h.gcHeapMB(),
    }
    out.visits.push(v)
    h.note(`visit ${label}`, v)
    console.log(`  ${v.ok ? '·' : '✗'} ${label.padEnd(30)} ${String(name).slice(0, 18).padEnd(18)} ${v.type.padEnd(5)} hero ${heroes.map((x) => `${x.kind}@${x.t}`).join(' → ') || '-'}  bio ${v.bio ?? '-'} members ${v.members ?? '-'} related ${v.related ?? '-'} more ${v.moreFrom ?? '-'} shift ${v.shiftAfterPaint.score} paint ${paint}`)
    return v
  }

  // 1. Cold launch, first visits (the app just started: this run's boot).
  await h.step('artists', side('Artists'), { expect: 'artists' })
  await h.settle(800, 6000)
  await visit('first A (cold launch)', A, fromGrid(A), { case: 'first-cold', waitMs: 6000 })
  await visit('first R0 (related)', R[0], chip(R[0]), { case: 'first', waitMs: 6000 })
  await visit('first R1 (related)', R[1], chip(R[1]), { case: 'first', waitMs: 6000 })
  await visit('first R3 (related)', R[3], chip(R[3]), { case: 'first', waitMs: 6000 })
  await visit('first R4 (no profile)', R[4], chip(R[4]), { case: 'first', waitMs: 3000 })

  // 2. Back and Forward through the chain: A → R0 → R1 → R3 → R4.
  await visit('back → R3', R[3], back, { case: 'back', waitMs: 800 })
  await visit('back → R1', R[1], back, { case: 'back', waitMs: 800 })
  await visit('back → R0', R[0], back, { case: 'back', waitMs: 800 })
  await visit('forward → R1', R[1], fwd, { case: 'forward', waitMs: 800 })
  await visit('forward → R3', R[3], fwd, { case: 'forward', waitMs: 800 })

  // 3. Repeat visits (arrive again, same session).
  await h.step('artists again', side('Artists'), { expect: 'artists' })
  await visit('repeat A', A, fromGrid(A), { case: 'repeat', waitMs: 1500 })
  await visit('repeat R0', R[0], chip(R[0]), { case: 'repeat', waitMs: 1500 })

  // 4. Rapid navigation: three hops 150 ms apart, then Back ×3 100 ms apart. The page on screen
  //    must be the last one asked for, and Back must walk the same chain.
  await h.settle(300, 3000)
  const rapid = []
  const onPage = () => h.page('__ap.page()')
  await chip(R[1])(); await sleep(150)
  rapid.push(await onPage())
  await h.click({ selector: '.ad-near-artist .ad-near-name', text: R[2] }).catch((e) => rapid.push(`click failed: ${e.message}`)); await sleep(150)
  rapid.push(await onPage())
  await h.click({ selector: '.ad-near-artist .ad-near-name', text: R[5] }).catch((e) => rapid.push(`click failed: ${e.message}`)); await sleep(150)
  rapid.push(await onPage())
  await h.settle(400, 6000)
  const afterHops = await onPage()
  await back(); await sleep(100); await back(); await sleep(100); await back()
  await h.settle(400, 6000)
  const afterBacks = await onPage()
  const rapidRes = { hopsSeen: rapid, afterHops, afterBacks, expectHops: R[5], expectBacks: R[0] }
  out.rapid = { ...rapidRes, pass: afterBacks === R[0] }
  h.note('rapid', out.rapid)
  console.log(`  rapid: after hops ${afterHops} (want ${R[5]}), after 3× Back ${afterBacks} (want ${R[0]})`)
  // The hero of the page we landed on after the rapid Backs.
  const evRapid = await h.page(`__ap.ev.filter((e) => e.kind === 'hero-in').slice(-6).map((e) => ({ page: e.page, src: e.src }))`)
  h.note('rapid heroes', evRapid)

  // What main forgets on a relaunch: its memory (related lists only lived there 'before'),
  // which profiles homemini confirmed this session, running fetches.
  const relaunch = async () => {
    await h.relaunch()
    if (MODE === 'before') mac.related.clear()
    live.clear(); session.discoRunning.clear()
  }

  // 4b. Jake corrects two photos while their pages are in the history; Back and Forward must
  //     open on the corrected ones, never on the picture remembered from before (heroMemo).
  //     R0 → (its credited header replaced by a new one, already saved on this Mac)
  //     R2 → (a new artist-image file under the same slug: an artist-photo pick)
  {
    const fixedHero = `/api/artist-photo/hfix${fnv('fix:' + key(R[0])).toString(16)}.jpg`
    await visit('correct: open R2 (artist photo)', R[2], chip(R[2]), { case: 'correct', waitMs: 1500 })
    await visit('correct: on to R3', R[3], chip(R[3]), { case: 'correct', waitMs: 1500 })
    heroFix.set(key(R[0]), fixedHero)
    mac.photos.add(fixedHero)
    artistV.set(key(R[2]), 2)
    if (MODE === 'after') emit?.('onArtistProfileSynced', [stateOf(R[0], true)])
    const back2 = await visit('correct: Back → R2 (repicked)', R[2], back, { case: 'correct-back', waitMs: 1500 })
    const back0 = await visit('correct: Back → R0 (new credited)', R[0], back, { case: 'correct-back', waitMs: 1500 })
    const fwd2 = await visit('correct: Forward → R2', R[2], fwd, { case: 'correct-forward', waitMs: 1500 })
    const back0b = await visit('correct: Back → R0 again', R[0], back, { case: 'correct-back', waitMs: 1500 })
    const lastSrc = (v) => v.heroes.filter((x) => x.src).slice(-1)[0]?.src ?? ''
    const fixedSlug = `cred-fix${fnv('fix:' + key(R[0])).toString(16)}`
    out.corrections = {
      r2Back: { last: lastSrc(back2), pass: /v=2/.test(lastSrc(back2)) },
      r0Back: { last: lastSrc(back0), pass: lastSrc(back0).includes(fixedSlug) },
      r2Forward: { last: lastSrc(fwd2), pass: /v=2/.test(lastSrc(fwd2)) },
      r0BackAgain: { last: lastSrc(back0b), pass: lastSrc(back0b).includes(fixedSlug) && back0b.heroes.length === 1 },
    }
    h.note('corrections', out.corrections)
    console.log(`  corrections: ${Object.entries(out.corrections).map(([k, v]) => `${k} ${v.pass ? 'PASS' : 'FAIL'} (${v.last.slice(0, 48)})`).join(' · ')}`)
  }

  // 5. Cold launch again: a cached artist and a never-visited one.
  await relaunch()
  await h.move(720, 450); await h.settle(600, 6000)
  await h.page(OBSERVER)
  await h.step('artists (relaunch)', side('Artists'), { expect: 'artists' })
  await h.settle(800, 6000)
  await visit('relaunch: repeat A', A, fromGrid(A), { case: 'repeat-cold', waitMs: 2500 })
  await h.step('artists', side('Artists'), { expect: 'artists' })
  await visit('relaunch: first B', B, fromGrid(B), { case: 'first-cold', waitMs: 6000 })
  await h.step('artists', side('Artists'), { expect: 'artists' })
  await visit('relaunch: first C (needs)', C, fromGrid(C), { case: 'first-cold', waitMs: 6000 })

  // 6. Offline: relaunch with homemini and the internet away.
  NET = 'offline'
  await relaunch()
  await h.move(720, 450); await h.settle(600, 6000)
  await h.page(OBSERVER)
  await h.step('artists (offline)', side('Artists'), { expect: 'artists' })
  await h.settle(800, 6000)
  await visit('offline: A (visited)', A, fromGrid(A), { case: 'offline-visited', waitMs: 7000 })
  await h.step('artists', side('Artists'), { expect: 'artists' })
  await visit('offline: R0 (visited)', R[0], fromGrid(R[0]), { case: 'offline-visited', waitMs: 7000 })
  await h.step('artists', side('Artists'), { expect: 'artists' })
  await visit('offline: R6 (never)', R[6], fromGrid(R[6]), { case: 'offline-never', waitMs: 7000 })
  // R0 → Artists → R6: Back twice lands on R0 again.
  await visit('offline: back ×2', R[0], async () => { await back(); await sleep(700); await back() }, { case: 'offline-back', waitMs: 1000, expectNav: false })
  NET = 'home'
  h.note('artist-pages', out)
  return out
}
