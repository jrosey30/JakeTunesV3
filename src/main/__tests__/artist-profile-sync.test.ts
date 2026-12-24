// The Mac's own copy of every artist profile (Desktop Artist Experience, 2026-12-04).
// Before this the Mac held only artists whose page had been opened (124 of 2,348 on the
// MacBook), so a first visit drew its header from the app's own photo and swapped to the
// credited one (or the cover) when homemini answered, and the bio and members came late.
//
//   syncAll       — homemini's batch route: changed profiles only, a withdrawn one dropped,
//                   never a build queued (that is homemini's side), an older homemini = no-op
//   refresh       — the cached profile's photos start at once, not after the 304
//   prefetchHeroes — owned related artists' credited header photos, ahead of the click
//   createProfileSync — when: 30 s after the names arrive, then every 6 h, one run at a time
// A fake homemini and a fake clock: no network, no Electron.
import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { artistPhotoFileOf, photoCacheSlug, profileCacheFile } from '../../common/artist-profile.ts'
import { createArtistProfileClient, SYNC_BATCH, SYNC_PATH, PREFETCH_MAX, READ_ALL_LIMIT, SYNC_DROP_BRAKE, type ProfileFetchLike, type SyncResult } from '../artist-profile-client.ts'
import { createProfileSync, SYNC_FIRST_DELAY_MS, SYNC_EVERY_MS, PUSH_SLICE } from '../artist-profile-sync.ts'
import { waitFor } from './wait-for.ts'

const profile = (name: string, extra: Record<string, unknown> = {}) => ({
  version: 1, name, kind: 'group', heroPhoto: name.toLowerCase(), facts: [], updatedAt: '2026-12-01T00:00:00Z',
  bio: { lede: `${name} lede`, body: 'body', sources: [], checkedAt: '2026-12-01' }, ...extra,
})
const hero = (file: string) => ({ url: `/api/artist-photo/${file}.jpg`, source: 'commons', credit: 'someone' })

interface Batch { names: string[]; have: Record<string, string> }
interface World {
  profiles: Map<string, { etag: string; doc: Record<string, unknown> }>
  batches: Batch[]
  gets: string[]
  photos: string[]
  photoDelayMs: number
  batchRoute: 'ok' | 'absent' | 'down'
  /** Profiles homemini has but cannot read right now (its answer: `unavailable`). */
  unreadable?: Set<string>
}

function fakeHub(w: World): ProfileFetchLike {
  return async (url, init) => {
    if (w.batchRoute === 'down') throw new Error('ECONNREFUSED')
    if (url.endsWith(SYNC_PATH)) {
      if (w.batchRoute === 'absent') return { ok: false, status: 404, json: async () => ({ error: 'Cannot POST' }) }
      const body = JSON.parse(String(init?.body)) as Batch
      w.batches.push(body)
      const profiles: Record<string, unknown> = {}
      for (const n of body.names) {
        const p = w.profiles.get(n.toLowerCase())
        if (w.unreadable?.has(n.toLowerCase())) profiles[n] = { unavailable: true }
        else if (!p) profiles[n] = { missing: true }
        else if (body.have[n] === p.etag) profiles[n] = { same: true }
        else profiles[n] = { etag: p.etag, profile: p.doc }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, profiles }) }
    }
    if (url.includes('/api/artist-photo/')) {
      w.photos.push(url.split('/').pop()!)
      if (w.photoDelayMs) await new Promise((r) => setTimeout(r, w.photoDelayMs))
      return { ok: true, status: 200, json: async () => null, arrayBuffer: async () => new Uint8Array([255, 216, 255, 224]).buffer, headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? 'image/jpeg' : null) } }
    }
    // GET /api/artist/:name/profile
    const name = decodeURIComponent(url.split('/api/artist/')[1]!.replace(/\/profile$/, ''))
    w.gets.push(name)
    const p = w.profiles.get(name.toLowerCase())
    if (!p) return { ok: false, status: 404, json: async () => ({}) }
    const inm = (init?.headers as Record<string, string> | undefined)?.['If-None-Match']
    if (inm === p.etag) return { ok: false, status: 304, json: async () => null }
    return { ok: true, status: 200, json: async () => p.doc, headers: { get: (n: string) => (n.toLowerCase() === 'etag' ? p.etag : null) } }
  }
}

describe('syncAll: every artist\'s profile on this Mac, changed ones only', () => {
  let dir: string
  let w: World
  const client = (extra: Record<string, unknown> = {}) => createArtistProfileClient({
    baseUrl: 'http://homemini:3000', profileDir: join(dir, 'profiles'), photoDir: join(dir, 'photos'),
    fetchImpl: fakeHub(w), warn: () => {}, syncGapMs: 0, ...extra,
  })
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'jt-profile-sync-'))
    w = { profiles: new Map(), batches: [], gets: [], photos: [], photoDelayMs: 0, batchRoute: 'ok' }
    w.profiles.set('geese', { etag: '"g1"', doc: profile('Geese', { hero: hero('aaaa1111aaaa1111') }) })
    w.profiles.set('sublime', { etag: '"s1"', doc: profile('Sublime', { heroNeedsPhoto: true }) })
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })

  it('first sync writes every profile, a missing one as "missing", and the page reads them with no network', async () => {
    const c = client()
    const r = await c.syncAll(['Geese', 'Sublime', 'Twisted Teens', 'geese', ''])
    assert.equal(r.ok, true)
    assert.equal(r.requests, 1)
    assert.deepEqual(w.batches[0]!.names, ['Geese', 'Sublime', 'Twisted Teens'], 'each artist once, as the page names it')
    assert.deepEqual(r.changed.map((s) => [s.name, s.source]).sort(), [['Geese', 'homemini'], ['Sublime', 'homemini'], ['Twisted Teens', 'missing']])
    const fresh = client()
    const all = await fresh.readAll()
    assert.equal(all.complete, true)
    assert.deepEqual(all.states.map((s) => s.name).sort(), ['Geese', 'Sublime', 'Twisted Teens'])
    assert.equal((await fresh.read('geese')).profile?.hero?.url, '/api/artist-photo/aaaa1111aaaa1111.jpg', 'the first frame knows the credited photo')
    assert.equal((await fresh.read('Sublime')).profile?.heroNeedsPhoto, true, 'and that the app photo is the wrong line-up')
    assert.equal(w.gets.length, 0, 'no per-artist GET (that one queues a build on homemini)')
    assert.equal(w.photos.length, 0, 'a sync fetches text only')
  })

  it('the next sync sends what it has and rewrites nothing unchanged', async () => {
    const c = client()
    await c.syncAll(['Geese', 'Sublime', 'Twisted Teens'])
    const file = join(dir, 'profiles', profileCacheFile('Geese'))
    const before = await readFile(file, 'utf-8')
    w.profiles.set('sublime', { etag: '"s2"', doc: profile('Sublime', { oneLiner: 'Long Beach ska punk.' }) })
    const r = await c.syncAll(['Geese', 'Sublime', 'Twisted Teens'])
    assert.deepEqual(w.batches[1]!.have, { Geese: '"g1"', Sublime: '"s1"' }, 'etags of what is cached; nothing for "missing"')
    assert.deepEqual(r.changed.map((s) => s.name), ['Sublime'])
    assert.equal(r.same, 1)
    assert.equal(await readFile(file, 'utf-8'), before, 'an unchanged profile is not rewritten')
    assert.equal((await c.read('Sublime')).profile?.oneLiner, 'Long Beach ska punk.')
  })

  it('a profile homemini withdrew is dropped (better empty than wrong)', async () => {
    const c = client()
    await c.syncAll(['Geese'])
    w.profiles.delete('geese')
    const r = await c.syncAll(['Geese'])
    assert.deepEqual(r.changed.map((s) => [s.name, s.source]), [['Geese', 'missing']])
    assert.equal((await c.read('Geese')).profile, null)
  })

  // Review of #899 / #545: unavailable is not missing.
  it('a profile homemini cannot read right now is kept, untouched, and counted', async () => {
    const c = client()
    await c.syncAll(['Geese', 'Sublime'])
    const file = join(dir, 'profiles', profileCacheFile('Geese'))
    const before = await readFile(file, 'utf-8')
    w.unreadable = new Set(['geese'])
    const r = await c.syncAll(['Geese', 'Sublime'])
    assert.equal(r.unavailable, 1)
    assert.equal(r.missing, 0)
    assert.deepEqual(r.changed, [])
    assert.equal(await readFile(file, 'utf-8'), before, 'the copy on this Mac is not touched')
    assert.equal((await c.read('Geese')).profile?.name, 'Geese')
  })

  it(`the limit is exactly ${SYNC_DROP_BRAKE}: ${SYNC_DROP_BRAKE} withdrawn at once are dropped, ${SYNC_DROP_BRAKE + 1} are all kept`, async () => {
    for (const total of [SYNC_DROP_BRAKE, SYNC_DROP_BRAKE + 1]) {
      const names = Array.from({ length: 2000 }, (_, i) => `Act ${total} ${i}`)
      for (const n of names) w.profiles.set(n.toLowerCase(), { etag: `"${n}"`, doc: profile(n) })
      const c = client()
      await c.syncAll(names)
      for (const n of names.slice(0, total)) w.profiles.delete(n.toLowerCase())
      const r = await c.syncAll(names)
      if (total === SYNC_DROP_BRAKE) {
        assert.equal(r.heldDrops, 0, `${total} of 2,000 is within the limit`)
        assert.equal(r.changed.filter((s) => s.source === 'missing').length, total)
      } else {
        assert.equal(r.heldDrops, total, `${total} of 2,000 (1.3%) is over the limit: no share of the library lets it through`)
        assert.deepEqual(r.changed, [])
        assert.equal((await c.read(names[0]!)).profile?.name, names[0])
      }
    }
  })

  it(`a run that would drop more than ${SYNC_DROP_BRAKE} saved profiles at once drops none (a store that went away), and says so`, async () => {
    const names = Array.from({ length: 60 }, (_, i) => `Band ${i}`)
    for (const n of names) w.profiles.set(n.toLowerCase(), { etag: `"${n}"`, doc: profile(n) })
    const warned: string[] = []
    const c = client({ warn: (_k: string, m: string) => warned.push(m) })
    await c.syncAll(names)
    for (const n of names) w.profiles.delete(n.toLowerCase())   // homemini's store "empty"
    const r = await c.syncAll(names)
    assert.equal(r.heldDrops, 60)
    assert.deepEqual(r.changed, [])
    for (const n of names.slice(0, 5)) assert.equal((await c.read(n)).profile?.name, n, `${n} kept`)
    assert.ok(warned.some((m) => /keeping them all/.test(m)))
    // One page withdrawn among many is a real withdrawal: dropped.
    for (const n of names) w.profiles.set(n.toLowerCase(), { etag: `"${n}"`, doc: profile(n) })
    w.profiles.delete('band 7')
    const one = await c.syncAll(names)
    assert.equal(one.heldDrops, 0)
    assert.deepEqual(one.changed.map((s) => [s.name, s.source]), [['Band 7', 'missing']])
  })

  it(`asks ${SYNC_BATCH} artists a request`, async () => {
    const names = Array.from({ length: SYNC_BATCH * 2 + 5 }, (_, i) => `Artist ${i}`)
    const r = await client().syncAll(names)
    assert.equal(r.requests, 3)
    assert.deepEqual(w.batches.map((b) => b.names.length), [SYNC_BATCH, SYNC_BATCH, 5])
  })

  it('an older homemini (no batch route) or homemini away changes nothing', async () => {
    const c = client()
    await c.syncAll(['Geese'])
    const before = await readdir(join(dir, 'profiles'))
    w.batchRoute = 'absent'
    assert.deepEqual(await c.syncAll(['Geese', 'Sublime']), { ok: false, unsupported: true, changed: [], same: 0, missing: 0, unavailable: 0, heldDrops: 0, superseded: 0, requests: 1 })
    w.batchRoute = 'down'
    const down = await c.syncAll(['Geese', 'Sublime'])
    assert.equal(down.ok, false)
    assert.deepEqual(await readdir(join(dir, 'profiles')), before)
    assert.equal((await c.read('Geese')).profile?.name, 'Geese', 'the copy stands')
  })

  it('readAll hands every profile over now (it stopped at 600; homemini has 2,249)', () => {
    assert.ok(READ_ALL_LIMIT >= 10_000)
  })
})

describe('photos: the cached profile\'s start at once; owned related artists\' ahead of the click', () => {
  let dir: string
  let w: World
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'jt-profile-photos-'))
    w = { profiles: new Map(), batches: [], gets: [], photos: [], photoDelayMs: 0, batchRoute: 'ok' }
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })

  // The guarantee: the photo is asked for WITHOUT waiting for the GET's answer (it waited for the
  // 304 before, ~75 ms, while the page showed the app's photo). Which of the two requests leaves
  // first is not part of it: the photo path stats the cache and the photo file first, so on a busy
  // CI runner the GET can leave a moment earlier (CI run 47361100745 failed on an order assert).
  // So the GET is held unanswered, and the photo must be asked for, and land, while it is held.
  it('refresh of a cached profile asks for its credited photo while homemini has not answered the GET', async () => {
    w.profiles.set('geese', { etag: '"g1"', doc: profile('Geese', { hero: hero('bbbb2222bbbb2222') }) })
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => { release = r })
    const inner = fakeHub(w)
    let getAsked = false, getAnswered = false
    const photoAskedWhileGetOpen: boolean[] = []
    const fetchImpl: ProfileFetchLike = async (url, init) => {
      if (url.includes('/api/artist/') && url.endsWith('/profile')) {
        getAsked = true
        await gate
        getAnswered = true
      }
      if (url.includes('/api/artist-photo/')) photoAskedWhileGetOpen.push(!getAnswered)
      return inner(url, init)
    }
    const landed: string[] = []
    const c = createArtistProfileClient({ baseUrl: 'http://h', profileDir: join(dir, 'p'), photoDir: join(dir, 'ph'), fetchImpl, warn: () => {}, syncGapMs: 0, onUpdate: (s) => { if (s.photos['/api/artist-photo/bbbb2222bbbb2222.jpg']) landed.push(s.name) } })
    await c.syncAll(['Geese'])
    const p = c.refresh('Geese')
    await waitFor(() => landed.length > 0, 'the credited photo saved while the GET is still unanswered', 3000)
    assert.equal(getAsked, true, 'the revalidation still runs beside it')
    assert.equal(getAnswered, false, 'and has not answered yet')
    assert.deepEqual(photoAskedWhileGetOpen, [true], 'the photo was asked for before the GET answered')
    release()
    await p
    await c.idle()
    assert.equal(getAnswered, true)
  })

  it('prefetchHeroes: credited header photos only, of cached profiles, not already saved, at most 8', async () => {
    const names: string[] = []
    for (let i = 0; i < 12; i++) {
      const n = `Band ${i}`
      names.push(n)
      w.profiles.set(n.toLowerCase(), { etag: `"e${i}"`, doc: profile(n, i === 3 ? { heroNeedsPhoto: true } : { hero: hero(`cccc${String(i).padStart(4, '0')}cccc0000`), members: { mode: 'current', people: [{ name: 'M', roles: [], photo: { url: `/api/artist-photo/dddd${String(i).padStart(4, '0')}dddd0000.jpg`, source: 'commons' } }] } }) })
    }
    const updates: string[] = []
    const c = createArtistProfileClient({ baseUrl: 'http://h', profileDir: join(dir, 'p'), photoDir: join(dir, 'ph'), fetchImpl: fakeHub(w), warn: () => {}, syncGapMs: 0, onUpdate: (s) => updates.push(s.name) })
    await c.syncAll(names.slice(0, 11))   // Band 11 has no cached profile
    const r = await c.prefetchHeroes([...names, 'Nobody'])
    assert.equal(r.started, PREFETCH_MAX)
    await c.idle()
    assert.equal(w.photos.length, PREFETCH_MAX)
    assert.ok(w.photos.every((f) => f.startsWith('cccc')), 'header photos only, never member photos')
    assert.equal(w.photos.some((f) => f.startsWith('cccc0003')), false, 'heroNeedsPhoto has none')
    assert.equal(updates.length, PREFETCH_MAX, 'each one announced as it lands')
    const again = await c.prefetchHeroes(names.slice(0, 3))
    assert.equal(again.started, 0, 'saved ones are not fetched again')
    const file = artistPhotoFileOf('/api/artist-photo/cccc0000cccc0000.jpg')!
    assert.ok((await readdir(join(dir, 'ph'))).includes(`${photoCacheSlug(file)}.jpg`))
  })
})

describe('createProfileSync: when the copy is refreshed', () => {
  function clock() {
    const timers: Array<{ at: number; fn: () => void; id: number }> = []
    let now = 0, seq = 0
    return {
      now: () => now,
      setTimer: (fn: () => void, ms: number) => { const id = ++seq; timers.push({ at: now + ms, fn, id }); return id },
      clearTimer: (id: unknown) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1) },
      advance: async (ms: number) => {
        now += ms
        for (;;) {
          timers.sort((a, b) => a.at - b.at)
          const t = timers[0]
          if (!t || t.at > now) break
          timers.shift(); t.fn()
          await new Promise((r) => setImmediate(r))
        }
      },
      pending: () => timers.length,
    }
  }
  const ok = (changed = 0): SyncResult => ({ ok: true, changed: Array.from({ length: changed }, (_, i) => ({ name: `A${i}`, profile: null, source: 'missing', photos: {}, fetchedAt: 1 })), same: 0, missing: changed, unavailable: 0, heldDrops: 0, superseded: 0, requests: 1 })

  it(`first run ${SYNC_FIRST_DELAY_MS / 1000} s after the names arrive, then every ${SYNC_EVERY_MS / 3600_000} h, with the newest names`, async () => {
    const c = clock()
    const asked: number[] = []
    const s = createProfileSync({ sync: async (names) => { asked.push(names.length); return ok() }, onChanged: () => {}, log: () => {}, ...c })
    s.want(['a', 'b'])
    s.want(['a', 'b', 'c'])
    await c.advance(SYNC_FIRST_DELAY_MS - 1)
    assert.deepEqual(asked, [])
    await c.advance(1)
    assert.deepEqual(asked, [3])
    await c.advance(SYNC_EVERY_MS)
    assert.deepEqual(asked, [3, 3])
    assert.equal(c.pending(), 1, 'one timer, never a pile')
    s.stop()
    await c.advance(SYNC_EVERY_MS * 3)
    assert.deepEqual(asked, [3, 3])
  })

  it('one run at a time, and what changed reaches the windows in slices', async () => {
    const c = clock()
    let release: (r: SyncResult) => void = () => {}
    let runs = 0
    const pushed: number[] = []
    const s = createProfileSync({ sync: () => { runs++; return new Promise((r) => { release = r }) }, onChanged: (st) => pushed.push(st.length), log: () => {}, ...c })
    s.want(['a'])
    const first = s.runNow()
    const second = s.runNow()
    assert.equal(first, second)
    release(ok(PUSH_SLICE + 7))
    await first
    assert.equal(runs, 1)
    assert.deepEqual(pushed, [PUSH_SLICE, 7])
  })

  it('a failed run changes nothing and tries again next turn', async () => {
    const c = clock()
    let n = 0
    const logs: string[] = []
    const s = createProfileSync({ sync: async () => { n++; if (n === 1) throw new Error('boom'); return { ok: false, unsupported: true, changed: [], same: 0, missing: 0, unavailable: 0, heldDrops: 0, superseded: 0, requests: 1 } }, onChanged: () => { throw new Error('nothing to push') }, log: (m) => logs.push(m), ...c })
    s.want(['a'])
    await c.advance(SYNC_FIRST_DELAY_MS)
    await c.advance(SYNC_EVERY_MS)
    assert.equal(n, 2)
    assert.match(logs[0]!, /sync failed: boom/)
    assert.match(logs[1]!, /no batch route yet/)
  })
})

describe('WIRING — the page sends its names once, main pushes what changed', () => {
  const root = join(import.meta.dirname, '..', '..')
  const read = (p: string) => readFileSync(join(root, p), 'utf-8')
  it('the seed starts the sync with the names the page asks by (canonical), and merges the pushes', () => {
    const seed = read('renderer/artistPageSeed.ts')
    assert.match(seed, /api\.onArtistProfileSynced\?\.\(\(states\) => \{ if \(Array\.isArray\(states\)\) artistProfileStore\.merge\(states\) \}\)/)
    assert.match(seed, /canonicalArtist\(n\)/)
    assert.match(seed, /await api\.artistProfileSync\?\.\(\[\.\.\.asked\]\)/)
  })
  it('main registers the sync and the prefetch beside the profile routes', () => {
    const ipc = read('main/ipc/artist-profile-ipc.ts')
    assert.match(ipc, /ipc\.handle\('artist-profile:sync'/)
    assert.match(ipc, /ipc\.handle\('artist-profile:prefetch'/)
    assert.match(ipc, /webContents\.send\('artist-profile:synced', states\)/)
    const pre = read('preload/index.ts')
    for (const ch of ["'artist-profile:sync'", "'artist-profile:prefetch'", "'artist-profile:synced'"]) assert.ok(pre.includes(ch), ch)
  })
  it('the page prefetches the artists it links to (homemini\'s nearest, the ones Jake has) a second after it shows', () => {
    const page = read('renderer/views/ArtistDetailView.tsx')
    assert.match(page, /artistProfilePrefetch\?\.\(names\)/)
    // the first six, asked once per set of names: a play or a star does not ask again
    assert.match(page, /const nearFirst = near\.slice\(0, 6\)\.map\(\(a\) => a\.name\)\.join\('\\n'\)/)
    assert.match(page, /const names = nearFirst\.split\('\\n'\)/)
  })
})


// Review of #545: an older batch answer must never overwrite a newer one — a page's own refresh,
// or the GET after Jake's member-photo correction. homemini here answers each question with what
// was true WHEN IT WAS ASKED, and holds every answer until the test releases it.
describe('the newest-asked answer wins: a slow batch never overwrites a newer refresh or a correction', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'jt-profile-race-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })

  const NAME = 'Geese'
  const doc = (v: string, extra: Record<string, unknown> = {}) => ({ etag: `"${v}"`, body: profile(NAME, { oneLiner: v, members: { mode: 'current', people: [{ name: 'Cameron Winter', roles: [] }] }, ...extra }) })
  function heldHub() {
    let now = doc('v1')
    const held: Array<{ kind: 'batch' | 'get' | 'put'; release: () => void }> = []
    const fetchImpl: ProfileFetchLike = async (url, init) => {
      if (url.includes('/api/artist-photo/')) return { ok: true, status: 200, json: async () => null, arrayBuffer: async () => new Uint8Array([255, 216, 255, 224]).buffer, headers: { get: () => 'image/jpeg' } }
      const kind = url.endsWith(SYNC_PATH) ? 'batch' : String(init?.method ?? 'GET') === 'PUT' ? 'put' : 'get'
      if (kind === 'put') {   // Jake's member photo: homemini's profile now carries it
        now = doc('v-jake', { members: { mode: 'current', people: [{ name: 'Cameron Winter', roles: [], photo: { url: '/api/artist-photo/aaaa0000aaaa0000.jpg', source: 'jake' } }] } })
        return { ok: true, status: 200, json: async () => ({ ok: true }) }
      }
      const snap = now                                   // what homemini says at the moment it is asked
      await new Promise<void>((r) => held.push({ kind, release: r }))
      if (kind === 'batch') {
        const b = JSON.parse(String(init?.body)) as { names: string[]; have: Record<string, string> }
        return { ok: true, status: 200, json: async () => ({ ok: true, profiles: Object.fromEntries(b.names.map((n) => [n, b.have[n] === snap.etag ? { same: true } : { etag: snap.etag, profile: snap.body }])) }) }
      }
      const inm = (init?.headers as Record<string, string> | undefined)?.['If-None-Match']
      if (inm === snap.etag) return { ok: false, status: 304, json: async () => null }
      return { ok: true, status: 200, json: async () => snap.body, headers: { get: (h: string) => (h.toLowerCase() === 'etag' ? snap.etag : null) } }
    }
    const asked = (kind: string) => waitFor(() => held.find((h) => h.kind === kind), `homemini asked (${kind})`, 3000)
    const answer = async (kind: string) => { const h = await asked(kind); held.splice(held.indexOf(h), 1); h.release() }
    return { fetchImpl, set: (v: string) => { now = doc(v) }, answer, asked }
  }
  const make = (hub: ReturnType<typeof heldHub>) => createArtistProfileClient({ baseUrl: 'http://h', profileDir: join(dir, 'p'), photoDir: join(dir, 'ph'), fetchImpl: hub.fetchImpl, warn: () => {}, syncGapMs: 0 })
  const onDisk = async (c: ReturnType<typeof make>) => (await c.read(NAME)).profile?.oneLiner

  async function seeded() {
    const hub = heldHub()
    const c = make(hub)
    const first = c.syncAll([NAME]); await hub.answer('batch'); await first
    assert.equal(await onDisk(c), 'v1')
    return { hub, c }
  }

  it('batch asked first, a page refresh asked later answers first: the batch\'s older answer is not written', async () => {
    const { hub, c } = await seeded()
    hub.set('v2'); const sync = c.syncAll([NAME]); await hub.asked('batch')
    hub.set('v3'); const page = c.refresh(NAME, { force: true }); await hub.asked('get')
    await hub.answer('get'); await page
    assert.equal(await onDisk(c), 'v3')
    await hub.answer('batch')
    const r = await sync
    assert.equal(await onDisk(c), 'v3', 'the page\'s newer answer stands')
    assert.equal(r.superseded, 1)
    assert.deepEqual(r.changed, [], 'and the older copy is not pushed to the page')
    await c.idle()
  })

  it("Jake's member-photo correction during a sync stands when the older batch answer lands", async () => {
    const { hub, c } = await seeded()
    hub.set('v2'); const sync = c.syncAll([NAME]); await hub.asked('batch')
    // Jake drops a photo on a member tile: PUT, then the profile is asked for again (force) with its photos.
    const put = c.putMemberPhoto(NAME, 'Cameron Winter', new Uint8Array([255, 216, 255, 224]))
    await hub.answer('get')
    const done = await put
    assert.equal(done.ok, true)
    assert.equal(await onDisk(c), 'v-jake')
    await hub.answer('batch')
    const r = await sync
    assert.equal(await onDisk(c), 'v-jake', "Jake's correction stands")
    assert.equal((await c.read(NAME)).profile?.members?.people[0]?.photo?.source, 'jake')
    assert.equal(r.superseded, 1)
    assert.deepEqual(r.changed, [])
    await c.idle()
  })

  it('the other way round: a page refresh asked first, a batch asked later answers first — the refresh\'s older answer is not written', async () => {
    const { hub, c } = await seeded()
    hub.set('v2'); const page = c.refresh(NAME, { force: true }); await hub.asked('get')
    hub.set('v3'); const sync = c.syncAll([NAME]); await hub.asked('batch')
    await hub.answer('batch'); await sync
    assert.equal(await onDisk(c), 'v3')
    await hub.answer('get'); await page
    assert.equal(await onDisk(c), 'v3', 'newest asked wins, whichever path asked')
    await c.idle()
  })

  it('a 304 to an earlier question never re-saves the copy it read before asking', async () => {
    const { hub, c } = await seeded()
    const page = c.refresh(NAME, { force: true }); await hub.asked('get')   // asked while homemini still has v1 → will be a 304
    hub.set('v2'); const sync = c.syncAll([NAME]); await hub.asked('batch')
    await hub.answer('batch'); await sync
    assert.equal(await onDisk(c), 'v2')
    await hub.answer('get'); await page
    assert.equal(await onDisk(c), 'v2', 'the 304 did not put v1 back')
    await c.idle()
  })
})
