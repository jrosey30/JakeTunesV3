import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { scorePlaylistCandidates, kmeansCentroids, cosine } from '../playlist-vibes.ts'

/** Unit vector in a 8-dim space, angled between axes a and b. */
function vec(a: number, b: number, mix = 0): Float32Array {
  const v = new Float32Array(8)
  const wa = Math.cos((mix * Math.PI) / 2)
  const wb = Math.sin((mix * Math.PI) / 2)
  v[a] = wa; v[b] = wb
  return v
}

// Two real vibes (axis 0 = "groove", axis 1 = "samba") with tight seed
// packs, plus ONE outlier seed off on axis 7 ("rock"). Candidate pool:
// plenty of close groove/samba matches, and only FAR matches near the
// outlier axis (nothing in the library sounds like it).
function fixture() {
  const seeds = [
    vec(0, 2, 0.05), vec(0, 2, 0.10), vec(0, 2, 0.15), vec(0, 2, 0.08),   // groove pack
    vec(1, 3, 0.05), vec(1, 3, 0.12), vec(1, 3, 0.09),                     // samba pack
    vec(7, 6, 0.05),                                                       // the lone rock song
  ]
  const candidates: Array<[number, Float32Array]> = []
  let id = 100
  for (let i = 0; i < 15; i++) candidates.push([id++, vec(0, 2, 0.06 + i * 0.01)])   // strong groove matches
  for (let i = 0; i < 15; i++) candidates.push([id++, vec(1, 3, 0.06 + i * 0.01)])   // strong samba matches
  for (let i = 0; i < 15; i++) candidates.push([id++, vec(7, 5, 0.75 - i * 0.01)])   // WEAK rock-ish matches (mostly axis 5)
  return { seeds, candidates }
}

describe('playlist-vibes — scorePlaylistCandidates quality floor', () => {
  it('an outlier seed cluster with only weak matches serves NOTHING', () => {
    const { seeds, candidates } = fixture()
    const { hits } = scorePlaylistCandidates(seeds, candidates, null, 3)
    const servedIds = new Set(hits.map((h) => h.trackId))
    // every weak rock-ish candidate (ids 130-144) is floored out
    for (let id = 130; id < 145; id++) assert.equal(servedIds.has(id), false, `weak match ${id} must not serve`)
    // both real vibes still serve their strong matches
    assert.ok([...servedIds].some((i) => i >= 100 && i < 115), 'groove cluster serves')
    assert.ok([...servedIds].some((i) => i >= 115 && i < 130), 'samba cluster serves')
  })

  it('healthy multi-vibe playlists keep every cluster (no diversity regression)', () => {
    const { seeds, candidates } = fixture()
    // drop the outlier seed + its weak candidates → all clusters healthy
    const { hits } = scorePlaylistCandidates(seeds.slice(0, 7), candidates.slice(0, 30), null, 2)
    const clusters = new Set(hits.map((h) => h.cluster))
    assert.equal(clusters.size, 2, 'both sub-vibes represented')
  })

  it('the floor self-calibrates: uniformly weaker space still serves', () => {
    const { seeds, candidates } = fixture()
    // scale every candidate down (poorer matches across the board — e.g.
    // after a re-embed shifts the space). Median-relative floor must adapt.
    const damped: Array<[number, Float32Array]> = candidates.slice(0, 30).map(([id, v]) => {
      const w = new Float32Array(v.length)
      for (let i = 0; i < v.length; i++) w[i] = v[i] * 0.7
      w[4] = Math.sqrt(1 - 0.49) // keep unit-ish norm, off-vibe component
      return [id, w]
    })
    const { hits } = scorePlaylistCandidates(seeds.slice(0, 7), damped, null, 2)
    assert.ok(hits.length > 0, 'a uniformly-weak library still suggests its best')
  })

  it('single-vibe playlist works (k collapses to seed count)', () => {
    const seeds = [vec(0, 2, 0.05), vec(0, 2, 0.1)]
    const candidates: Array<[number, Float32Array]> = [[1, vec(0, 2, 0.07)], [2, vec(0, 2, 0.12)]]
    const { hits } = scorePlaylistCandidates(seeds, candidates, null, 5)
    assert.equal(hits.length, 2)
  })

  it('empty inputs are safe', () => {
    assert.deepEqual(scorePlaylistCandidates([], [], null, 5), { hits: [], clusterSeeds: [] })
    assert.deepEqual(scorePlaylistCandidates([vec(0, 1)], [], null, 5).hits, [])
  })

  it('global-center penalty still applies to scores', () => {
    const seeds = [vec(0, 2, 0.05), vec(0, 2, 0.1)]
    const generic = vec(0, 2, 0.07)
    const hitsNoGc = scorePlaylistCandidates(seeds, [[1, generic]], null, 1).hits
    const hitsGc = scorePlaylistCandidates(seeds, [[1, generic]], generic, 1).hits
    assert.ok(hitsGc[0].score < hitsNoGc[0].score, 'penalized when near the global center')
  })

  it('clusterSeeds reports how many playlist songs seeded each sub-vibe', () => {
    const { seeds, candidates } = fixture()
    const { clusterSeeds } = scorePlaylistCandidates(seeds, candidates, null, 3)
    assert.equal(clusterSeeds.reduce((s, n) => s + n, 0), seeds.length, 'every seed assigned')
    // The fixture's outlier is a single seed — exactly one 1-seed cluster.
    assert.ok(clusterSeeds.includes(1), 'outlier occupies its own 1-seed cluster')
  })
})

describe('playlist-vibes — kmeansCentroids', () => {
  it('separates two obvious packs', () => {
    const packA = [vec(0, 2, 0.02), vec(0, 2, 0.06), vec(0, 2, 0.1)]
    const packB = [vec(5, 6, 0.02), vec(5, 6, 0.06), vec(5, 6, 0.1)]
    const cents = kmeansCentroids([...packA, ...packB], 2)
    assert.equal(cents.length, 2)
    const simsA = cents.map((c) => cosine(packA[0], c))
    const simsB = cents.map((c) => cosine(packB[0], c))
    assert.notEqual(simsA.indexOf(Math.max(...simsA)), simsB.indexOf(Math.max(...simsB)))
  })

  it('k is clamped to the seed count', () => {
    assert.equal(kmeansCentroids([vec(0, 1)], 5).length, 1)
  })
})

// 2026-08-25 — Jake on a 7-song eclectic playlist: "only 2 suggestions?????"
// The floor is right for a playlist with one clear character; on a mosaic it
// starved the strip. The backfill must relax rather than serve an empty shelf.
describe('vibe floor backfill — an eclectic playlist still fills the strip', () => {
  it('yields a usable pool instead of a handful', () => {
    const dim = 8
    const unit = (i: number) => { const v = new Float32Array(dim); v[i % dim] = 1; return v }
    const seeds = [0, 1, 2, 3, 4].map(unit)   // five distant corners = a mosaic
    const candidates = new Map<number, Float32Array>()
    for (let i = 0; i < 120; i++) {
      const v = new Float32Array(dim)
      v[i % 5] = 0.6
      v[(i * 7) % dim] += 0.4
      candidates.set(i + 1, v)
    }
    const { hits } = scorePlaylistCandidates(seeds, candidates, null)
    assert.ok(hits.length >= 40, `expected a usable pool, got ${hits.length}`)
  })
})

describe('playlist hint (name + description)', () => {
  const seeds = [0.1, 0.2, 0.15, 0.05, 0.12, 0.18, 0.08, 0.14, 0.11, 0.16].map(m => vec(0, 1, m))
  const cands: Array<[number, Float32Array]> = [[1, vec(0, 1, 0.13)], [2, vec(0, 1, 0.9)], [3, vec(3, 4, 0.5)], [4, vec(5, 6, 0.5)], [5, vec(2, 7, 0.3)]]

  it('a name the music AGREES with adds its own pool (extra cluster, seat share) and nudges every score', () => {
    const hint = vec(0, 1, 0.12)   // reads like the music
    const plain = scorePlaylistCandidates(seeds, cands, null, 2)
    const withHint = scorePlaylistCandidates(seeds, cands, null, 2, hint)
    const K = withHint.clusterSeeds.length - 1
    assert.equal(withHint.clusterSeeds.length, plain.clusterSeeds.length + 1)
    assert.equal(withHint.clusterSeeds[K], 2)                        // 20% of 10 seeds → seat-eligible
    const pool = withHint.hits.filter(h => h.cluster === K)
    assert.equal(pool[0]?.trackId, 1)                                // best text match leads the hint pool
    const a = plain.hits.find(h => h.trackId === 1 && h.cluster !== K)!
    const b = withHint.hits.find(h => h.trackId === 1 && h.cluster !== K)!
    assert.ok(b.score > a.score)                                     // every candidate feels the hint
  })

  it('a name that means nothing (Baseball) — music no closer to it than the library — is ignored entirely', () => {
    const hint = vec(5, 6, 0.5)    // nothing like the music
    const plain = scorePlaylistCandidates(seeds, cands, null, 2)
    const withHint = scorePlaylistCandidates(seeds, cands, null, 2, hint)
    assert.deepEqual(withHint, plain)
  })

  it('no hint → identical output to before', () => {
    assert.deepEqual(scorePlaylistCandidates(seeds, cands, null, 2, null), scorePlaylistCandidates(seeds, cands, null, 2))
  })
})

// ── 2026-10-10: exclusions and artist caps run BEFORE the pool cut ───────
// The embedding is mostly an artist index, so a sub-vibe's 60 nearest are
// mostly the playlist's own artists. Cutting first and balancing after left
// Rocksurgence's core sub-vibe with 4 usable picks out of 60.
describe('PoolDiversity — exclude first, then cut', () => {
  const dim = 8
  const at = (x: number): Float32Array => { const v = new Float32Array(dim); v[0] = 1; v[1] = x; const n = Math.hypot(1, x); v[0] /= n; v[1] /= n; return v }
  const seeds = Array.from({ length: 6 }, () => at(0))
  // 100 near-identical tracks by ONE playlist artist score highest; 40 by
  // forty other artists sit just behind them.
  const cands: Array<[number, Float32Array]> = [
    ...Array.from({ length: 100 }, (_, i): [number, Float32Array] => [i + 1, at(0.001 * i)]),
    ...Array.from({ length: 40 }, (_, i): [number, Float32Array] => [1000 + i, at(0.2 + 0.001 * i)]),
  ]
  const artist = (id: number): string => (id < 1000 ? 'geese' : `other${id}`)
  it('without it, the playlist artist fills the whole pool', () => {
    const { hits } = scorePlaylistCandidates(seeds, cands, null, 1)
    assert.ok(hits.every((h) => h.trackId < 1000), 'old order: 60 of one artist, then balancing finds nothing else')
  })
  it('with it, the pool holds other artists and caps the playlist artist', () => {
    const { hits } = scorePlaylistCandidates(seeds, cands, null, 1, null, { admit: artist, playlistArtists: new Set(['geese']) })
    const own = hits.filter((h) => h.trackId < 1000).length
    assert.ok(own <= 2, `≤2 per artist (got ${own})`)
    assert.ok(hits.filter((h) => h.trackId >= 1000).length >= 30, 'other artists reach the pool')
  })
  it('admit() returning null excludes a track (missing audio, an album already on the playlist)', () => {
    const { hits } = scorePlaylistCandidates(seeds, cands, null, 1, null, { admit: (id) => (id === 1000 ? null : artist(id)), playlistArtists: new Set() })
    assert.ok(!hits.some((h) => h.trackId === 1000))
  })
})

describe('playlist-vibes — negative examples (2026-10-19)', () => {
  it('demotes a candidate that sits closer to a rejected song than to its sub-vibe, and only that one', () => {
    const seeds = [vec(0, 2, 0.05), vec(0, 2, 0.10), vec(0, 2, 0.15)]
    const near = vec(0, 2, 0.6)       // drifted toward axis 2
    const core = vec(0, 2, 0.1)       // right in the playlist's vibe
    const rejected = vec(0, 2, 0.62)  // what Jake ✕'d: almost exactly `near`
    const cands: Array<[number, Float32Array]> = [[1, near], [2, core]]
    const plain = scorePlaylistCandidates(seeds, cands, null, 1).hits
    const withNeg = scorePlaylistCandidates(seeds, cands, null, 1, null, null, [rejected]).hits
    const score = (hs: typeof plain, id: number) => hs.find((h) => h.trackId === id)?.score ?? NaN
    assert.ok(score(withNeg, 1) < score(plain, 1) - 0.1, 'the near-copy of a rejected song drops')
    assert.equal(score(withNeg, 2), score(plain, 2), 'a candidate nearer its sub-vibe is untouched')
  })
})

// 2026-12-12, Jake: "i am seeing the pinwheel an awful lot". Rocksurgence
// remembered 136 turned-down songs, and every refresh of the strip compared
// all 15,000 songs with each of them on the main thread: 2.7 s frozen per add.
// The penalty only ever LOWERS a score, so a song is only worth that check
// when it could still reach a pool. Same picks, same order, same scores.
describe('playlist-vibes — negatives cost only what can reach the strip (2026-12-12)', () => {
  /** Seeded generator: the same "random" library every run. */
  function rng(seed: number): () => number {
    let s = seed >>> 0
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
  }
  function unit(r: () => number, dim: number, around?: Float32Array, spread = 1): Float32Array {
    const v = new Float32Array(dim)
    let n = 0
    for (let i = 0; i < dim; i++) { v[i] = (around ? around[i] : 0) + (r() - 0.5) * spread; n += v[i] * v[i] }
    n = Math.sqrt(n) || 1
    for (let i = 0; i < dim; i++) v[i] /= n
    return v
  }
  function library(seed: number, size: number, negCount: number, spread = 1.4) {
    const r = rng(seed)
    const dim = 16
    const centers = [unit(r, dim), unit(r, dim), unit(r, dim)]
    const seeds = Array.from({ length: 18 }, (_, i) => unit(r, dim, centers[i % 3], 0.6))
    const candidates: Array<[number, Float32Array]> = Array.from({ length: size }, (_, i) => [1000 + i, unit(r, dim, centers[i % 3], spread)])
    const negatives = Array.from({ length: negCount }, (_, i) => unit(r, dim, centers[i % 3], 0.9))
    const g = unit(r, dim)
    const hint = unit(r, dim, centers[0], 0.5)
    const artistOf = (id: number) => `artist-${id % 37}`
    const diversity = { admit: (id: number) => (id % 11 === 0 ? null : artistOf(id)), playlistArtists: new Set(['artist-3', 'artist-4']) }
    return { seeds, candidates, negatives, g, hint, diversity }
  }
  /** Did everySongScored's last run walk the sub-vibes again with a lower cut? */
  let lastRelaxed = false
  /** Every song scored against every negative, then sorted: the rule as written before. */
  function everySongScored(seeds: Float32Array[], candidates: Array<[number, Float32Array]>, g: Float32Array | null, k: number, hint: Float32Array | null, diversity: { admit: (id: number) => string | null; playlistArtists: Set<string> } | null, negatives: Float32Array[]) {
    const cents = kmeansCentroids(seeds, Math.max(1, Math.min(k, seeds.length)))
    const clusterSeeds = new Array<number>(cents.length).fill(0)
    for (const s of seeds) { let bi = 0, bs = -2; for (let c = 0; c < cents.length; c++) { const x = cosine(s, cents[c]); if (x > bs) { bs = x; bi = c } } clusterSeeds[bi]++ }
    const per: Array<Array<{ trackId: number; score: number; rawSim: number; hs: number; gpen: number }>> = cents.map(() => [])
    let hsSum = 0, hsSq = 0, hsN = 0
    for (const [tid, v] of candidates) {
      let bi = 0, bs = -2
      for (let c = 0; c < cents.length; c++) { const x = cosine(v, cents[c]); if (x > bs) { bs = x; bi = c } }
      const gpen = g ? 0.3 * cosine(v, g) : 0
      const hs = hint ? cosine(v, hint) : 0
      if (hint) { hsSum += hs; hsSq += hs * hs; hsN++ }
      let npen = 0
      if (negatives.length) { let ns = -2; for (const n of negatives) { const x = cosine(v, n); if (x > ns) ns = x } if (ns + 0.02 > bs) npen = ns + 0.02 - bs }
      per[bi].push({ trackId: tid, score: bs - gpen - npen, rawSim: bs, hs, gpen })
    }
    let hintOn = false
    if (hint && hsN > 1) {
      const cmean = hsSum / hsN
      const csd = Math.sqrt(Math.max(0, hsSq / hsN - cmean * cmean)) || 1
      const smean = seeds.reduce((a, v) => a + cosine(v, hint), 0) / seeds.length
      hintOn = (smean - cmean) / csd >= 0.5
    }
    if (hintOn) for (const l of per) for (const h of l) h.score += 0.15 * h.hs
    const depths = per.map((l) => [...l].sort((a, b) => b.rawSim - a.rawSim)[Math.min(9, Math.max(0, l.length - 1))]?.rawSim).filter((d): d is number => typeof d === 'number').sort((a, b) => a - b)
    const floor = depths.length ? depths[depths.length >> 1] - 0.08 : -Infinity
    const plCap = Math.max(6, Math.floor(60 * 0.25))
    const collect = (cut: number) => {
      const out: Array<{ trackId: number; score: number; cluster: number }> = []
      per.forEach((l, c) => {
        const servable = l.filter((h) => h.rawSim >= cut).sort((a, b) => b.score - a.score)
        if (!diversity) { for (const h of servable.slice(0, 60)) out.push({ trackId: h.trackId, score: h.score, cluster: c }); return }
        const perArtist = new Map<string, number>()
        let fromPl = 0, taken = 0
        for (const h of servable) {
          if (taken >= 60) break
          const a = diversity.admit(h.trackId)
          if (a === null || (perArtist.get(a) || 0) >= 2) continue
          const isPl = diversity.playlistArtists.has(a)
          if (isPl && fromPl >= plCap) continue
          perArtist.set(a, (perArtist.get(a) || 0) + 1)
          if (isPl) fromPl++
          out.push({ trackId: h.trackId, score: h.score, cluster: c })
          taken++
        }
      })
      return out
    }
    let hits = collect(floor)
    lastRelaxed = false
    const total = clusterSeeds.reduce((a, b) => a + b, 0)
    if (!(total > 0 && Math.max(...clusterSeeds) / total >= 0.5)) for (const relax of [0.05, 0.12, 0.25]) { if (hits.length >= 40) break; hits = collect(floor - relax); lastRelaxed = true }
    if (hintOn) {
      const K = cents.length
      const pool = per.flat().filter((h) => h.rawSim >= floor).map((h) => ({ trackId: h.trackId, score: h.hs - h.gpen })).sort((a, b) => b.score - a.score)
      for (const h of pool.slice(0, 60)) hits.push({ trackId: h.trackId, score: h.score, cluster: K })
      clusterSeeds.push(Math.max(2, Math.round(seeds.length * 0.2)))
    }
    return { hits, clusterSeeds }
  }

  it('gives exactly the picks, order and scores of scoring every song against every negative', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const L = library(seed, 1500, 25)
      for (const withHint of [false, true]) for (const withDiversity of [false, true]) for (const negs of [[], L.negatives]) {
        const hint = withHint ? L.hint : null
        const div = withDiversity ? L.diversity : null
        const got = scorePlaylistCandidates(L.seeds, L.candidates, L.g, 5, hint, div, negs)
        const want = everySongScored(L.seeds, L.candidates, L.g, 5, hint, div, negs)
        assert.deepEqual(got, want, `seed ${seed}, hint ${withHint}, diversity ${withDiversity}, negatives ${negs.length}`)
      }
    }
  })

  // A thin, eclectic library: the floor leaves too few songs, so the backfill
  // walks the same sub-vibes again with lower cuts. A song settled by an
  // earlier cut must not let the next walk serve anything early (Y2K Burnt CD,
  // caught on the real library before this shipped).
  it('stays identical when the backfill walks the sub-vibes again with lower cuts', () => {
    let relaxed = 0
    for (const seed of [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]) {
      const L = library(seed, 45, 30, 2.4)
      const want = everySongScored(L.seeds, L.candidates, L.g, 5, null, L.diversity, L.negatives)
      if (lastRelaxed) relaxed++
      assert.deepEqual(scorePlaylistCandidates(L.seeds, L.candidates, L.g, 5, null, L.diversity, L.negatives), want, `seed ${seed}`)
    }
    assert.ok(relaxed > 0, 'the fixture reaches the backfill')
  })

  // The same recording on its album and on a compilation has the same vector,
  // so exact ties are real: they must keep arrival order, as the old stable sort did.
  it('keeps arrival order for songs that score exactly the same', () => {
    for (const seed of [21, 22, 23, 24, 25, 26]) {
      const L = library(seed, 300, 20)
      const round = (v: Float32Array) => v.map((x) => Math.round(x * 4) / 4) as Float32Array
      const doubled: Array<[number, Float32Array]> = []
      L.candidates.forEach(([id, v], i) => { const r = round(v); doubled.push([id, r]); if (i % 2 === 0) doubled.push([id + 100000, r]) })
      const negs = L.negatives.map(round)
      for (const hint of [null, L.hint]) for (const div of [null, L.diversity]) {
        assert.deepEqual(
          scorePlaylistCandidates(L.seeds, doubled, L.g, 5, hint, div, negs),
          everySongScored(L.seeds, doubled, L.g, 5, hint, div, negs),
          `seed ${seed}, hint ${!!hint}, diversity ${!!div}`,
        )
      }
    }
  })

  it('checks the negatives only for songs that could still reach a pool', () => {
    const L = library(42, 6000, 40)
    let looks = 0
    const counted = Object.assign([...L.negatives], {
      [Symbol.iterator]() { looks++; return Array.prototype[Symbol.iterator].call(this) },
    })
    scorePlaylistCandidates(L.seeds, L.candidates, L.g, 5, null, L.diversity, counted)
    assert.ok(looks < L.candidates.length / 4, `negatives were checked for ${looks} of ${L.candidates.length} songs`)
  })
})
