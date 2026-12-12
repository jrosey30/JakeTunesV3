/**
 * Playlist sub-vibe clustering + candidate scoring — the brain half of the
 * "Suggested for this playlist" strip (pure; IPC marshaling stays in
 * index.ts, blending/round-robin stays in renderer playlistSuggest.ts).
 *
 * Design history (don't regress — each rule fixed a real complaint):
 *  1. NEVER the playlist's mean centroid — eclectic playlists all average
 *     to the same bland middle.
 *  2. Global-center penalty (λ=0.3) removes generic fits-everything tracks.
 *  3. K-means sub-vibes + renderer round-robin — a Brazilian-heavy playlist
 *     still surfaces its electronic/disco corners.
 *  4. (2026-07-19, Jake: "there is no reason why system of a down should be
 *     there") THE QUALITY FLOOR: farthest-point init hands every outlier
 *     song its own cluster, and the round-robin then GUARANTEED that
 *     cluster a strip slot — one rock song on a 21-track pool playlist gave
 *     nu-metal a permanent seat, served from candidates the brain scored a
 *     weak ~0.5 (nothing in the library actually matches "protest rock on
 *     a pool playlist" — measured healthy-cluster matches run ~0.7+).
 *     Fix: per-playlist floor = median of every cluster's 10th-best raw
 *     similarity, minus a margin. Self-calibrating — an outlier cluster's
 *     junk pool sits far below what the playlist's healthy clusters prove
 *     is achievable, while a genuinely eclectic playlist (all clusters
 *     thin) keeps a proportionally lower bar. A floored-out cluster serves
 *     NOTHING and the renderer's round-robin fills from real vibes.
 */

export function cosine(a: Float32Array, b: Float32Array): number {
  let sum = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) sum += a[i] * b[i]
  return sum
}

/** Cosine Lloyd's with farthest-point init (moved verbatim from index.ts). */
export function kmeansCentroids(vecs: Float32Array[], k: number, iters = 10): Float32Array[] {
  const n = vecs.length
  k = Math.max(1, Math.min(k, n))
  const dim = vecs[0].length
  const centroids: Float32Array[] = [vecs[0].slice()]
  while (centroids.length < k) {
    let far = 0, farD = -1
    for (let i = 0; i < n; i++) {
      let nearest = 2
      for (const c of centroids) { const d = 1 - cosine(vecs[i], c); if (d < nearest) nearest = d }
      if (nearest > farD) { farD = nearest; far = i }
    }
    centroids.push(vecs[far].slice())
  }
  for (let it = 0; it < iters; it++) {
    const sums = centroids.map(() => new Float32Array(dim))
    const counts = new Array(k).fill(0)
    for (const v of vecs) {
      let bi = 0, bs = -2
      for (let c = 0; c < k; c++) { const s = cosine(v, centroids[c]); if (s > bs) { bs = s; bi = c } }
      const sum = sums[bi]; for (let i = 0; i < dim; i++) sum[i] += v[i]; counts[bi]++
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] === 0) continue
      const sum = sums[c]; let nm = 0
      for (let i = 0; i < dim; i++) { sum[i] /= counts[c]; nm += sum[i] * sum[i] }
      nm = Math.sqrt(nm) || 1
      for (let i = 0; i < dim; i++) sum[i] /= nm
      centroids[c] = sum
    }
  }
  return centroids
}

export interface VibeHit { trackId: number; score: number; cluster: number }

/** Margin below the playlist's proven match quality where serving stops.
 *  Calibrated on real playlists (2026-07-19): healthy clusters' 10th-best
 *  candidates spread ≈0.73–0.81 within one playlist (spread ~0.08) while
 *  an outlier cluster's best sat 0.19 below the median — 0.08 cleanly
 *  separates "this playlist's weaker corner" from "nothing fits". */
const FLOOR_MARGIN = 0.08
const FLOOR_PROBE_RANK = 9    // 10th-best candidate = the cluster's proven depth
// Enough candidates for the renderer's round-robin to actually have a choice.
// Below this the strip visibly starves — see the backfill below.
const MIN_SERVABLE_HITS = 40
const LAMBDA = 0.3            // global-center penalty
const PER_CLUSTER_POOL = 60
// Playlist NAME + DESCRIPTION as a clue (2026-09-04, Jake: "use the playlist
// title and description as clues as to what should be suggested as well as
// the music inside"). The text is embedded with the same model as the
// tracks, then (a) every candidate gets a small bonus for matching it and
// (b) the best text matches form their OWN sub-vibe pool with a seat share,
// so "Dinner Party" pulls dinner-party songs the audio alone wouldn't reach.
// Text↔track cosines sit on a lower scale than track↔track, so the hint
// pool is ranked on its own and never enters the quality-floor math.
const HINT_W = 0.15
const HINT_SEED_SHARE = 0.2
// The name only counts when the MUSIC agrees with it (Jake: "sometimes a
// playlist name I use means absolutely nothing (baseball, fuck) but
// sometimes they do mean something!!! it varies!" — and then: "pool,
// q104.3, dinner party mean something"). Gate: how much closer are the
// playlist's own songs to the hint text than the library at large, in
// library-σ units. The hint text is the Claude-expanded musical expectation
// (see index.ts expandPlaylistHint), calibrated 2026-09-04 on the real
// playlists: Movies 2.98, METAL VOL 1 1.91, Rhymes 1.68, Songs That Mix
// Well 1.57, Q104.3 1.48, Salt Air Drift 1.07, Weirdtronic 0.89, Pool Dos
// 0.84, Dinner Party 0.81, Indie sleaze 0.73, 90's 0.61, Pool 0.54 → ON;
// Greenpoint 0.31, Baseball 0.24, Bops 0.21, Justification −0.04 → OFF.
// ("Fuck" lands at 0.63 — Claude reads it as aggressive punk, which is
// what's on it, so its picks still sound right.)
const HINT_MIN_Z = 0.5

/**
 * Who may fill a sub-vibe's pool, applied BEFORE its PER_CLUSTER_POOL cut
 * (2026-10-10, Jake on Rocksurgence: "trash", "like a 0/10"). The embedding
 * is mostly an artist index — ~85% of any track's nearest neighbours are by
 * the same artist — so cutting to 60 first and balancing artists after (the
 * old order) filled the core sub-vibes with the playlist's own artists, then
 * threw them away: Rocksurgence's main cluster kept 51 of 60 slots on its own
 * artists and served FOUR suggestions, while a 2-song French-house corner
 * served ten. admit() returns the artist key, or null to exclude the track
 * (audio missing, an album already on the playlist).
 */
export interface PoolDiversity {
  admit: (trackId: number) => string | null
  playlistArtists: Set<string>
}
/** Per sub-vibe pool: at most this many tracks by one artist… */
const MAX_PER_ARTIST = 2
/** …and by the playlist's own artists, at most this share of the pool. */
const PLAYLIST_ARTIST_SHARE = 0.25
/**
 * NEGATIVE EXAMPLES (2026-10-19, taste-engine repairs): songs Jake ✕'d on
 * this playlist, or added and later took back off. "Sounds similar" is not
 * "belongs here" — a candidate that sits closer to one of those than to its
 * own sub-vibe is demoted by how much closer it is (plus a small margin), so
 * the strip stops serving near-copies of what he already turned down. A
 * candidate nearer its sub-vibe than any negative is untouched.
 */
const NEG_W = 1.0
const NEG_MARGIN = 0.02

/**
 * The full scoring pass: k-means the seed vectors into sub-vibes, assign
 * every candidate to its nearest sub-vibe, floor out clusters that can't
 * produce real matches, return the per-cluster top pools (cluster-tagged
 * for the renderer's round-robin).
 */
interface CandidateRow {
  trackId: number
  /** Final once `vec` is null; until then, the score before the negative penalty. */
  score: number
  rawSim: number
  hs: number
  gpen: number
  /** bs − gpen: where the score starts before the penalty and the name bonus. */
  base: number
  /** The score with no negative penalty: never below the final score. Fixed once set. */
  bound: number
  /** Kept only while the negative penalty is still to be worked out. */
  vec: Float32Array | null
  /** Arrival order: the tie-break a stable sort would have used. */
  order: number
}

/**
 * One sub-vibe's songs in score order (best first, ties in arrival order),
 * exactly as sorting every song by its final score would give, with the
 * NEGATIVE penalty worked out only for songs that reach the front
 * (2026-12-12, Jake: "i am seeing the pinwheel an awful lot"). Rocksurgence
 * had 136 negatives; checking all 15,000 songs against each of them held the
 * desktop's main thread 2.7 s on every add. The penalty only lowers a score,
 * so songs are taken in order of their score without it, and a song is
 * settled once nothing still unchecked could beat it. Songs under the cut are
 * never checked: they are never served. The pools read only the front.
 *
 * Returns servable(cut): the songs with rawSim ≥ cut, in that order. A song's
 * penalty is worked out once, so the backfill's relaxed cuts pay only for
 * songs they reach that the earlier cuts did not.
 */
function rankedByScore(list: CandidateRow[], negatives: Float32Array[], hintOn: boolean): (cut: number) => Iterable<CandidateRow> {
  // Score before the penalty, best first: an upper bound on every final score.
  for (const h of list) h.bound = h.score
  const byBound = [...list].sort((a, b) => b.bound - a.bound || a.order - b.order)
  const better = (a: CandidateRow, b: CandidateRow): boolean => a.score > b.score || (a.score === b.score && a.order < b.order)
  const check = (h: CandidateRow): void => {
    if (!h.vec) return
    let ns = -2
    for (const n of negatives) { const s = cosine(h.vec, n); if (s > ns) ns = s }
    const npen = ns + NEG_MARGIN > h.rawSim ? NEG_W * (ns + NEG_MARGIN - h.rawSim) : 0
    // The same sums in the same order as scoring every song would do them.
    h.score = h.base - npen
    if (hintOn) h.score += HINT_W * h.hs
    h.vec = null
  }
  return (cut: number) => ({
    *[Symbol.iterator]() {
      const waiting: CandidateRow[] = []   // checked, not yet served: a heap, best first
      const push = (h: CandidateRow): void => {
        waiting.push(h)
        let i = waiting.length - 1
        while (i > 0) {
          const p = (i - 1) >> 1
          if (!better(waiting[i], waiting[p])) break
          ;[waiting[i], waiting[p]] = [waiting[p], waiting[i]]
          i = p
        }
      }
      const pop = (): CandidateRow => {
        const top = waiting[0]
        const last = waiting.pop()!
        if (waiting.length > 0) {
          waiting[0] = last
          let i = 0
          for (;;) {
            const l = 2 * i + 1, r = l + 1
            let b = i
            if (l < waiting.length && better(waiting[l], waiting[b])) b = l
            if (r < waiting.length && better(waiting[r], waiting[b])) b = r
            if (b === i) break
            ;[waiting[i], waiting[b]] = [waiting[b], waiting[i]]
            i = b
          }
        }
        return top
      }
      let next = 0
      for (;;) {
        // Strictly better than every unchecked song's bound: nothing left can pass it.
        // (Against the BOUND: an earlier cut may have settled that song's score already.)
        while (next < byBound.length && (waiting.length === 0 || !(waiting[0].score > byBound[next].bound))) {
          const h = byBound[next++]
          if (h.rawSim < cut) continue
          check(h)
          push(h)
        }
        if (waiting.length === 0) return
        yield pop()
      }
    },
  })
}

export function scorePlaylistCandidates(
  seeds: Float32Array[],
  candidates: Iterable<[number, Float32Array]>,
  globalCentroid: Float32Array | null,
  clusters = 5,
  hint: Float32Array | null = null,
  diversity: PoolDiversity | null = null,
  negatives: Float32Array[] = [],
): { hits: VibeHit[]; clusterSeeds: number[] } {
  if (seeds.length === 0) return { hits: [], clusterSeeds: [] }
  const cents = kmeansCentroids(seeds, Math.max(1, Math.min(clusters, seeds.length)))
  // How many PLAYLIST songs seeded each sub-vibe. The renderer weights
  // strip seats by this share: farthest-point init deliberately hands an
  // outlier its own cluster (that's the quality-floor design), but a
  // 1-song corner on a 21-track playlist must not buy a guaranteed seat —
  // that's how Pantera kept landing on pool dos (Jake, 2026-08-07).
  const clusterSeeds = new Array<number>(cents.length).fill(0)
  for (const s of seeds) {
    let bi = 0, bs = -2
    for (let c = 0; c < cents.length; c++) { const sim = cosine(s, cents[c]); if (sim > bs) { bs = sim; bi = c } }
    clusterSeeds[bi]++
  }
  // `score` starts as what the song scores with no negative penalty (an upper
  // bound: the penalty only ever lowers it); `vec` stays until the penalty is
  // settled. See rankedByScore below.
  const perCluster: Array<CandidateRow[]> = cents.map(() => [])
  let hsSum = 0, hsSq = 0, hsN = 0
  let order = 0
  for (const [tid, vec] of candidates) {
    let bi = 0, bs = -2
    for (let c = 0; c < cents.length; c++) { const s = cosine(vec, cents[c]); if (s > bs) { bs = s; bi = c } }
    const gpen = globalCentroid ? LAMBDA * cosine(vec, globalCentroid) : 0
    const hs = hint ? cosine(vec, hint) : 0
    if (hint) { hsSum += hs; hsSq += hs * hs; hsN++ }
    perCluster[bi].push({ trackId: tid, score: bs - gpen, rawSim: bs, hs, gpen, base: bs - gpen, bound: 0, vec: negatives.length ? vec : null, order: order++ })
  }
  // Does the music agree with the name? (see HINT_MIN_Z)
  let hintOn = false
  if (hint && hsN > 1 && seeds.length > 0) {
    const cmean = hsSum / hsN
    const csd = Math.sqrt(Math.max(0, hsSq / hsN - cmean * cmean)) || 1
    const smean = seeds.reduce((a, v) => a + cosine(v, hint), 0) / seeds.length
    hintOn = (smean - cmean) / csd >= HINT_MIN_Z
  }
  if (hintOn) for (const list of perCluster) for (const h of list) h.score += HINT_W * h.hs
  // Each sub-vibe's songs best-first, the negative penalty worked out only for
  // songs that reach the front (see rankedByScore).
  const ranked = perCluster.map((list) => rankedByScore(list, negatives, hintOn))

  // The floor: what does a GOOD match look like for this playlist? Median
  // of each cluster's 10th-best raw similarity, minus the margin. By
  // construction at least half the clusters clear it.
  const depths = perCluster
    .map((list) => [...list].sort((a, b) => b.rawSim - a.rawSim)[Math.min(FLOOR_PROBE_RANK, Math.max(0, list.length - 1))]?.rawSim)
    .filter((d): d is number => typeof d === 'number')
    .sort((a, b) => a - b)
  const floor = depths.length ? depths[depths.length >> 1] - FLOOR_MARGIN : -Infinity

  // 2026-08-25 (Jake, on a 7-song playlist: "only 2 suggestions?????") —
  // BACKFILL. The floor asks "what does a good match look like for THIS
  // playlist", which is right for a playlist with one clear character. On a
  // genuinely eclectic one (School of Rock -> Kompromat -> India Ramey -> XTC)
  // the clusters scatter, almost nothing clears the bar, and the strip served
  // TWO cards. An empty strip is not a quality signal, it just looks broken.
  // So: take the floor's picks first, then, if the pool is too thin for the
  // renderer to choose from, relax in steps and keep taking the best remaining
  // — still best-first, never random. Same doctrine as the discovery lane's
  // LANE_MIN: a small shelf of decent picks beats an empty one.
  const plCap = Math.max(6, Math.floor(PER_CLUSTER_POOL * PLAYLIST_ARTIST_SHARE))
  const collect = (cut: number): VibeHit[] => {
    const out: VibeHit[] = []
    ranked.forEach((servableOf, c) => {
      const servable = servableOf(cut)
      if (!diversity) {
        let taken = 0
        for (const h of servable) {
          if (taken >= PER_CLUSTER_POOL) break
          out.push({ trackId: h.trackId, score: h.score, cluster: c })
          taken++
        }
        return
      }
      // Exclusions and artist caps FIRST, then the pool size — see PoolDiversity.
      const perArtist = new Map<string, number>()
      let fromPlaylistArtists = 0
      let taken = 0
      for (const h of servable) {
        if (taken >= PER_CLUSTER_POOL) break
        const artist = diversity.admit(h.trackId)
        if (artist === null) continue
        if ((perArtist.get(artist) || 0) >= MAX_PER_ARTIST) continue
        const isPl = diversity.playlistArtists.has(artist)
        if (isPl && fromPlaylistArtists >= plCap) continue
        perArtist.set(artist, (perArtist.get(artist) || 0) + 1)
        if (isPl) fromPlaylistArtists++
        out.push({ trackId: h.trackId, score: h.score, cluster: c })
        taken++
      }
    })
    return out
  }
  let hits = collect(floor)
  // ...but ONLY for a mosaic. A playlist with a dominant character is SUPPOSED
  // to shed its outlier corner — the one metal track in a chill playlist must
  // not start pulling metal suggestions, which is the contract the
  // "outlier seed cluster ... serves NOTHING" test pins. Relax only when no
  // single vibe holds half the seeds, i.e. the playlist really is a mosaic and
  // there is no dominant character to protect.
  const totalSeeds = clusterSeeds.reduce((a, b) => a + b, 0)
  const dominant = totalSeeds > 0 && Math.max(...clusterSeeds) / totalSeeds >= 0.5
  if (!dominant) {
    for (const relax of [0.05, 0.12, 0.25]) {
      if (hits.length >= MIN_SERVABLE_HITS) break
      hits = collect(floor - relax)
    }
  }
  // The hint's own pool: cluster index K (after the audio sub-vibes), seeded
  // as if a fifth of the playlist had voted for it (min 2 → seat-eligible),
  // so the name/description always earns a strip seat but never outvotes
  // the music. Ranked on its own scale; the floor above never sees it.
  if (hintOn) {
    const K = cents.length
    // "Matches the name AND sounds like the playlist": text matches that
    // fail the audio floor are lyrics-only coincidences ("Movies" pulled
    // Arcade Fire's Everything Now, Tenacious D's The Metal) — out.
    const hintPool = perCluster.flat().filter((h) => h.rawSim >= floor).map((h) => ({ trackId: h.trackId, score: h.hs - h.gpen })).sort((a, b) => b.score - a.score)
    for (const h of hintPool.slice(0, PER_CLUSTER_POOL)) hits.push({ trackId: h.trackId, score: h.score, cluster: K })
    clusterSeeds.push(Math.max(2, Math.round(seeds.length * HINT_SEED_SHARE)))
  }
  return { hits, clusterSeeds }
}
