/**
 * 4.5: per-playlist suggestions — 5 library tracks that fit what's already on
 * the playlist. Pure + deterministic (tested in src/main/__tests__):
 * profiles the playlist's artists / genres / decades, scores every library
 * track not already on it, keeps a top pool, then picks ONE per artist for
 * variety (relaxing only if the pool is artist-poor). `rotate` pages deeper (↻).
 *
 * Local compute only — no AI call, instant on every visit, and adding a
 * suggestion naturally re-ranks the rest (the added track joins the profile).
 */
export interface SuggestibleTrack {
  id: number
  title?: string
  artist?: string
  albumArtist?: string
  album?: string
  genre?: string
  /** AI taxonomy (2026-06): broad subgenre + full general→specific path. */
  subgenre?: string
  subgenrePath?: string
  year?: number | string
  rating?: number
  playCount?: number
  bpm?: number
  camelotKey?: string
  audioMissing?: boolean
}

// ── Taxonomy distance (2026-08-07, Jake: "master the songs genre by genre",
// validated punk-first on METAL VOL 1). Every song carries an AI-classified
// path like "Rock › Punk › Hardcore"; suggestion fit walks that tree:
// same micro-shelf > same family (level-2 subtree) > same root > elsewhere.
// This is what lets a 4-song playlist with a clear identity get suggestions
// that RESPECT it — the vibe engine alone can't see that Punk and Metal are
// neighbors while Synth-Pop is a different continent.
const pathSegs = (p: string | undefined): string[] =>
  (p || '').split('›').map((s) => s.trim().toLowerCase()).filter(Boolean)

/** Playlist taxonomy profile: weight per level-2 family + per root. */
export function buildGenreProfile(tracks: SuggestibleTrack[]): { fam: Map<string, number>; root: Map<string, number>; total: number } {
  const fam = new Map<string, number>()
  const root = new Map<string, number>()
  let total = 0
  for (const t of tracks) {
    const segs = pathSegs(t.subgenrePath || t.subgenre)
    if (segs.length === 0) continue
    total++
    root.set(segs[0], (root.get(segs[0]) || 0) + 1)
    const famKey = segs.slice(0, 2).join('›')
    fam.set(famKey, (fam.get(famKey) || 0) + 1)
  }
  return { fam, root, total }
}

/** 0..1 taxonomy fit of one candidate against the playlist profile. */
export function genreFit(t: SuggestibleTrack, profile: { fam: Map<string, number>; root: Map<string, number>; total: number }): number {
  if (profile.total === 0) return 0.5           // no taxonomy data → neutral
  const segs = pathSegs(t.subgenrePath || t.subgenre)
  if (segs.length === 0) return 0.35            // unclassified candidate: mild penalty
  const famKey = segs.slice(0, 2).join('›')
  const famW = (profile.fam.get(famKey) || 0) / profile.total
  const rootW = (profile.root.get(segs[0]) || 0) / profile.total
  // Family membership dominates; root membership keeps neighbors (Punk on a
  // Metal list) in the running; elsewhere sinks.
  return Math.min(1, 0.15 + 0.65 * famW + 0.35 * rootW)
}

const norm = (s: string | undefined): string => (s || '').toLowerCase().trim()

/**
 * The family of a genre TAG — the user's own tag, which is reliable where the
 * AI subgenre path is not (2026-10-10). Measured: 47% of 2021+ rock-tagged
 * tracks carry a non-rock AI root, and the reverse happens too: Marlo Thomas's
 * "It's Alright To Cry" is tagged Kids but labelled "Rock › Classic Rock", so
 * genreFit alone ranked it into Q104.3's first strip. Catch-all genres keep
 * their own tag ("other:jazz" ≠ "other:kids").
 */
export function tagFamily(g0: string | undefined): string {
  const g = norm(g0)
  if (!g) return ''
  if (/(hip-hop|hip hop|rap|dub-hop|g-punk)/.test(g)) return 'hiphop'
  if (/(house|electro|dance|disco|techno|garage$|uk garage|big beat|breakbeat|dnb|drum|chillwave|indietronica|trip hop|dubstep|2 step|trance|dark wave|electronic|berlin|edm|idm)/.test(g) && !/alternative garage|garage rock/.test(g)) return 'electronic'
  if (/(r&b|soul|funk$|^funk|boogie|nu funk)/.test(g) && !/funk rock|funk metal|soul rock/.test(g)) return 'soul/funk'
  if (/(country|folk|americana$|bluegrass)/.test(g) && !/americana rock/.test(g)) return 'country/folk'
  if (/(jazz|bossa|mpb|samba$|reggae|dancehall|^latin$|latin pop|world|soundtrack|comedy|easy listening|kids|video game|^game$|blues|classical)/.test(g)) return `other:${g}`
  if (/(pop)/.test(g) && !/pop-punk|pop\/rock|rock, pop/.test(g)) return 'pop'
  return 'rock/alt'
}
/** Below this share of the playlist, a tag family is foreign to it. */
const TAG_FAMILY_MIN_SHARE = 0.15

// Camelot harmonic neighbours of a key (e.g. "8A" → 8A, 7A, 9A, 8B): the same
// key, ±1 around the wheel (same letter), and the relative major/minor (same
// number, other letter). Standard DJ harmonic-mixing compatibility.
function camelotNeighbors(c: string): string[] {
  const m = /^(\d{1,2})([AB])$/.exec(c)
  if (!m) return []
  const n = Number(m[1]); const L = m[2]; const o = L === 'A' ? 'B' : 'A'
  const up = (n % 12) + 1; const down = ((n - 2 + 12) % 12) + 1
  return [`${n}${L}`, `${up}${L}`, `${down}${L}`, `${n}${o}`]
}

export function suggestForPlaylist<T extends SuggestibleTrack>(
  playlistTracks: T[],
  library: T[],
  limit = 5,
  rotate = 0,
  // How many picks to return (default `limit`): the page still starts at
  // rotate × limit; more than `limit` gives keepStripSteady its refills.
  take = limit,
): T[] {
  if (playlistTracks.length === 0 || library.length === 0 || limit <= 0) return []
  const inPlaylist = new Set(playlistTracks.map(t => t.id))

  // The playlist's profile.
  const artistCount = new Map<string, number>()
  const genreCount = new Map<string, number>()
  const decadeCount = new Map<number, number>()
  for (const t of playlistTracks) {
    const a = norm(t.albumArtist || t.artist)
    if (a) artistCount.set(a, (artistCount.get(a) || 0) + 1)
    const g = norm(t.genre)
    if (g) genreCount.set(g, (genreCount.get(g) || 0) + 1)
    const y = Number(t.year)
    if (Number.isFinite(y) && y > 1900) {
      const d = Math.floor(y / 10) * 10
      decadeCount.set(d, (decadeCount.get(d) || 0) + 1)
    }
  }

  const gProfile = buildGenreProfile(playlistTracks)
  const scored: Array<{ t: T; score: number }> = []
  for (const t of library) {
    if (inPlaylist.has(t.id) || t.audioMissing) continue
    const a = norm(t.albumArtist || t.artist)
    const g = norm(t.genre)
    let score = 0
    const ac = a ? artistCount.get(a) || 0 : 0
    if (ac > 0) score += 6 + Math.min(ac, 3) * 2          // recurring artists pull hardest
    const gc = g ? genreCount.get(g) || 0 : 0
    if (gc > 0) score += 2 + Math.min(gc, 4)              // raw-tag genre fit
    // Taxonomy fit — counts toward the entry threshold, so a playlist thin
    // in exact tags (METAL VOL 1 in a library with 5 Metal-tagged songs)
    // still fills from its genre FAMILY (Punk/Hardcore/Hard Rock shelves).
    if (gProfile.total > 0) score += 5 * genreFit(t, gProfile)
    const y = Number(t.year)
    if (Number.isFinite(y) && y > 1900) {
      const d = Math.floor(y / 10) * 10
      if (decadeCount.has(d)) score += 2
      else if (decadeCount.has(d - 10) || decadeCount.has(d + 10)) score += 1
    }
    if (score < 3) continue                                // must actually FIT, not just exist
    if ((t.rating || 0) >= 4) score += 1.5                 // taste tiebreakers
    if ((t.playCount || 0) >= 3) score += 1
    scored.push({ t, score })
  }

  scored.sort((x, y) =>
    y.score - x.score ||
    (y.t.rating || 0) - (x.t.rating || 0) ||
    (y.t.playCount || 0) - (x.t.playCount || 0) ||
    norm(x.t.title).localeCompare(norm(y.t.title)),
  )

  // Pool = several pages of candidates; ↻ rotates the starting offset.
  const pool = scored.slice(0, Math.max(limit * 6, limit))
  if (pool.length === 0) return []
  const start = (rotate * limit) % pool.length
  const rotated = [...pool.slice(start), ...pool.slice(0, start)]

  // Diversity: ONE pick per artist, for maximum variety. Only when the pool is
  // too artist-poor to reach `limit` do we relax the cap by one and pass again
  // (→ 2 each, then 3…), so a playlist dominated by a few artists still fills.
  // No uncapped backfill — that was what produced same-artist clusters.
  const want = Math.max(limit, take)
  const picks: T[] = []
  const perArtist = new Map<string, number>()
  for (let cap = 1; picks.length < want && cap <= want; cap++) {
    for (const { t } of rotated) {
      if (picks.length >= want) break
      if (picks.includes(t)) continue
      const a = norm(t.albumArtist || t.artist)
      if ((perArtist.get(a) || 0) >= cap) continue
      perArtist.set(a, (perArtist.get(a) || 0) + 1)
      picks.push(t)
    }
  }
  return picks
}

/**
 * 4.5: brain-driven suggestions. `hits` are candidates tagged with the playlist
 * SUB-VIBE cluster they best match (the `playlist-similar` IPC k-means the seeds
 * into the playlist's distinct moods). We blend each by vibe + adaptive BPM +
 * harmonic key, drop same-album/playlist tracks, prefer fresh artists, then
 * ROUND-ROBIN one per cluster so EVERY mood on the playlist is represented — not
 * just the densest one (a Brazilian-heavy eclectic playlist still surfaces its
 * electronic / hip-hop corners). ↻ advances the rank within each cluster.
 * Falls back to suggestForPlaylist (metadata) when no embeddings exist.
 */
export interface SuggestBlendWeights { vibe?: number; genre?: number; taste?: number; era?: number }
export interface SuggestDiag { vn: number; g: number; b: number; ta: number; e: number; k?: number; tv?: number }

/** ⚠️ TWIN: homemini's ranking (JakeTunesMobile backend) uses the same 0.15. */
export const INTENT_NUDGE = 0.15

export function suggestFromVibeHits<T extends SuggestibleTrack>(
  playlistTracks: T[],
  library: T[],
  hits: Array<{ trackId: number; score: number; cluster: number }>,
  limit = 5,
  rotate = 0,
  clusterSeeds: number[] = [],
  // Taste-ledger loop (2026-08-07): learned per-playlist multipliers from
  // the nightly learner, plus an out-map of each candidate's blend
  // components so accept/pass events record WHY a pick ranked where it
  // did — the learner needs that to know which dial to turn.
  weights: SuggestBlendWeights = {},
  diagOut?: Map<number, SuggestDiag>,
  // Strip memory (src/common/strip-memory.ts): songs this playlist ✕'d, took
  // back, or refreshed past twice — never served here again (in-session ✕s
  // land here before main's next pool arrives).
  exclude: ReadonlySet<number> = new Set(),
  // The nightly taste engine's learned percentile per song (served only while
  // its ranking is promoted — src/main/taste-state.ts). On held-back strip
  // verdicts it ranked the songs Jake added at AUC 0.64 vs 0.56 for the
  // stars/plays term below, which stays the fallback.
  learnedTaste?: ReadonlyMap<number, number>,
  // The Top 1000 Quiz's standings (src/main/top1000-scores.ts, 2026-10-24): Jake's own
  // verdicts on 5,000+ questions, 1 = the song he loves most. The best "would he add
  // this" signal there is, so it leads the taste term; the engine, then stars/plays,
  // are the fallbacks. Diag `tv` says which one spoke: 0 stars/plays, 1 engine, 2 quiz.
  quizLove?: ReadonlyMap<number, number>,
  // How many picks to return (default `limit`): the page still starts at
  // rotate × limit; more than `limit` gives keepStripSteady its refills.
  take = limit,
  // How much more he chooses a song than it merely plays, -1..1 (src/main/taste-intent.ts,
  // Brief 278). A nudge of at most INTENT_NUDGE on the taste term, whichever signal spoke;
  // absent, or a song it says nothing about: the score as it was.
  intentAdj?: ReadonlyMap<number, number>,
): T[] {
  if (playlistTracks.length === 0 || hits.length === 0 || limit <= 0) return []
  // Seat eligibility by SEED SHARE (2026-08-07, Jake: "pool dos sometimes
  // suggests like pantera or rage against the machine"): farthest-point
  // clustering deliberately isolates outliers, and equal round-robin then
  // GUARANTEED a 1-song corner a strip seat every time. On a playlist big
  // enough to have a real character (≥7 tracks), a sub-vibe must be seeded
  // by at least 2 songs or 15% of the playlist to earn seats. Tiny
  // playlists keep every cluster — with 5 songs, each one IS the vibe.
  const totalSeeds = clusterSeeds.reduce((s, n) => s + n, 0)
  // Only playlists with a clear dominant character drop their outliers — a
  // GENUINELY eclectic playlist (no vibe holds half the songs) keeps every
  // corner, or the strip thins out to two vibes (Jake, same day: "now
  // there is less suggestions… UGH"). pool dos (chill-dominant) still
  // sheds its one metal track; a 5-vibe mosaic keeps all five.
  //
  // 2026-10-10 (Jake on Rocksurgence: "trash", "0/10"): the mosaic exception
  // let a 2-song corner of a 39-song playlist keep every candidate it found —
  // no sub-vibe held half the seeds, so a single-genre rock playlist counted
  // as "eclectic", and two French-house-labelled songs served ten house and
  // disco picks. A corner now earns seats on its own size, mosaic or not: 3+
  // songs, or 2+ songs that are at least a tenth of the playlist. A lone
  // song's corner never does (the Pool Dos rule). Pools are fuller now that
  // exclusions run before the cut (playlist-vibes.ts PoolDiversity), so this
  // no longer starves an eclectic strip.
  const clusterEligible = (c: number): boolean => {
    if (playlistTracks.length < 7 || totalSeeds === 0) return true
    const seeds = clusterSeeds[c] ?? 0
    return seeds >= 3 || (seeds >= 2 && seeds / totalSeeds >= 0.10)
  }
  const byId = new Map(library.map(t => [t.id, t]))
  const inPlaylist = new Set(playlistTracks.map(t => t.id))
  const albumKey = (t: T): string => norm(t.albumArtist || t.artist) + ' ' + norm(t.album)
  const plArtists = new Set(playlistTracks.map(t => norm(t.albumArtist || t.artist)).filter(Boolean))
  const plAlbums = new Set(playlistTracks.map(albumKey).filter(s => s.length > 1))

  // Score each candidate: vibe (primary) + ADAPTIVE BPM fit + harmonic (Camelot)
  // fit. BPM matching is a Gaussian centered on the playlist's median tempo with
  // σ = the playlist's OWN BPM spread — a tight-tempo playlist gets tight
  // suggestions, an eclectic one stays broad (a fixed window wrongly collapsed
  // everything to one BPM). Camelot only counts when the playlist is genuinely
  // key-cohesive (else every key looks "compatible" and it's just noise).
  const plBpms = playlistTracks.map(t => Number(t.bpm) || 0).filter(b => b > 0).sort((a, b) => a - b)
  const median = plBpms.length ? plBpms[plBpms.length >> 1] : 0
  let sigma = 8
  if (plBpms.length > 1) {
    const mean = plBpms.reduce((s, b) => s + b, 0) / plBpms.length
    sigma = Math.max(8, Math.sqrt(plBpms.reduce((s, b) => s + (b - mean) ** 2, 0) / plBpms.length))
  }
  const compat = new Set<string>()
  for (const t of playlistTracks) {
    const c = (t.camelotKey || '').toUpperCase()
    if (c) for (const nb of camelotNeighbors(c)) compat.add(nb)
  }
  const keyWeight = compat.size > 0 && compat.size <= 14 ? 0.15 : 0   // only when key-cohesive
  // ERA (2026-09-04, Jake: "wrong decade picks are unacceptable but not
  // all of those are supposed to be centered around a decade"). Two kinds
  // of playlist: ERA-CENTERED (Y2k Burnt CD, 90's Music, Q104.3, Weirdtronic
  // — the middle half of its songs spans ≤10 years) and everything else
  // (Dinner Party, Movies, METAL VOL 1 — a mood across decades). Centered:
  // a dated candidate outside [Q1−3, Q3+3] is CUT outright (a demotion was
  // not enough — the round-robin hands every sub-vibe a seat, so a cluster
  // of 1991 grunge kept reaching a 2002–2006 CD) and the survivors rank by
  // a Gaussian on the median year (σ = the playlist's own spread, floor 3).
  // Not centered: era is switched OFF — neutral 0.5 for every candidate,
  // no cut — a 1975 Zeppelin cut on Dinner Party is right; a 1975 cut
  // because the median happens to be 1998 is not. Playlists with <7 dated
  // songs rank by era but never cut (each song IS the vibe). Undated
  // candidates are always neutral. Calibrated on the real playlists
  // (IQR: Y2k 4, Weirdtronic 4, 90's 8, Q104.3 10 · Dinner Party 43,
  // Movies 19, METAL VOL 1 23).
  const plYears = playlistTracks.map(t => Number(t.year) || 0).filter(y => y > 1900).sort((a, b) => a - b)
  const medianYear = plYears.length >= 3 ? plYears[plYears.length >> 1] : 0
  let ySigma = 3
  if (plYears.length > 1) {
    const ymean = plYears.reduce((s, y) => s + y, 0) / plYears.length
    ySigma = Math.max(3, Math.sqrt(plYears.reduce((s, y) => s + (y - ymean) ** 2, 0) / plYears.length))
  }
  const q1 = plYears.length ? plYears[Math.floor(plYears.length / 4)] : 0
  const q3 = plYears.length ? plYears[Math.floor((3 * plYears.length) / 4)] : 0
  const eraCentered = plYears.length >= 7 && q3 - q1 <= 10
  const eraRanks = eraCentered || plYears.length < 7
  const eraFit = (t: T): number => {
    const y = Number(t.year) || 0
    return (eraRanks && y > 1900 && medianYear > 0) ? Math.exp(-0.5 * ((y - medianYear) / ySigma) ** 2) : 0.5
  }
  const eraCut = (t: T): boolean => {
    if (!eraCentered) return false
    const y = Number(t.year) || 0
    return y > 1900 && (y < q1 - 3 || y > q3 + 3)
  }

  // Group candidates by their SUB-VIBE cluster (vibe score = sim to that cluster).
  const byCluster = new Map<number, Array<{ t: T; vibe: number }>>()
  let vmin = Infinity, vmax = -Infinity
  for (const h of hits) {
    if (!clusterEligible(h.cluster)) continue
    const t = byId.get(h.trackId)
    if (!t || inPlaylist.has(t.id) || exclude.has(t.id) || t.audioMissing || plAlbums.has(albumKey(t))) continue
    if (eraCut(t)) continue   // era-centered playlist, wrong decade — out (see above)
    let arr = byCluster.get(h.cluster)
    if (!arr) { arr = []; byCluster.set(h.cluster, arr) }
    arr.push({ t, vibe: h.score })
    if (h.score < vmin) vmin = h.score
    if (h.score > vmax) vmax = h.score
  }
  if (byCluster.size === 0) return []
  const vrange = vmax - vmin || 1

  // Within each cluster: blend (vibe + taxonomy fit + adaptive BPM + harmonic
  // key), fresh first. Taxonomy fit is the "master the genres" layer — a
  // candidate from the playlist's own genre family outranks an equal-vibe
  // stranger, so METAL VOL 1 pulls from the Punk/Metal shelves, not from
  // whatever happens to share its energy.
  const gProfile = buildGenreProfile(playlistTracks)
  const tagShares = { byFam: new Map<string, number>(), total: 0 }
  for (const pt of playlistTracks) {
    const f = tagFamily(pt.genre)
    if (!f) continue
    tagShares.byFam.set(f, (tagShares.byFam.get(f) || 0) + 1)
    tagShares.total++
  }
  const blendSort = (list: Array<{ t: T; vibe: number }>): T[] => {
    const scored = list.map(({ t, vibe }) => {
      const vn = (vibe - vmin) / vrange
      const b = Number(t.bpm) || 0
      const bpmFit = (b > 0 && median > 0) ? Math.exp(-0.5 * ((b - median) / sigma) ** 2) : 0.5
      const key = (t.camelotKey || '').toUpperCase()
      const keyFit = key ? (compat.has(key) ? 1 : 0.15) : 0.5
      // The user's tag vetoes the AI label when they disagree: a candidate
      // whose tag family the playlist barely uses fits like "elsewhere".
      const fam = tagFamily(t.genre)
      const foreignTag = tagShares.total >= 5 && fam !== '' && (tagShares.byFam.get(fam) || 0) / tagShares.total < TAG_FAMILY_MIN_SHARE
      const gFit = foreignTag ? Math.min(genreFit(t, gProfile), 0.15) : genreFit(t, gProfile)
      // Taste voice (2026-08-07, Jake: "the AI has no feel for playlists"):
      // stars + play history nudge the songs he'd actually ADD above
      // equal-vibe strangers. Small weight — fit still leads.
      const ql = quizLove?.get(t.id)
      const lt = learnedTaste?.get(t.id)
      const plain = ql !== undefined ? ql : lt !== undefined ? lt : Math.min(1, ((Number(t.rating) || 0) / 5) * 0.6 + Math.min((Number(t.playCount) || 0) / 8, 1) * 0.4)
      const adj = intentAdj?.get(t.id)
      const taste = adj !== undefined ? plain * (1 + INTENT_NUDGE * adj) : plain
      const eFit = eraFit(t)
      if (diagOut) diagOut.set(t.id, { vn, g: gFit, b: bpmFit, ta: taste, e: eFit, k: keyWeight * keyFit, tv: ql !== undefined ? 2 : lt !== undefined ? 1 : 0 })
      const wV = weights.vibe ?? 1, wG = weights.genre ?? 1, wT = weights.taste ?? 1, wE = weights.era ?? 1
      return { t, s: 0.45 * wV * vn + 0.22 * wG * gFit + 0.15 * bpmFit + keyWeight * keyFit + 0.10 * wT * taste + 0.15 * wE * eFit }
    })
    scored.sort((a, b) => b.s - a.s)
    const fr = scored.filter(x => !plArtists.has(norm(x.t.albumArtist || x.t.artist))).map(x => x.t)
    const fa = scored.filter(x => plArtists.has(norm(x.t.albumArtist || x.t.artist))).map(x => x.t)
    return [...fr, ...fa]
  }
  // Denser sub-vibes fill first — the playlist's dominant character leads.
  const clusterOrder = [...byCluster.entries()]
    .sort((a, b) => (clusterSeeds[b[0]] ?? 0) - (clusterSeeds[a[0]] ?? 0))
  const clusterLists = clusterOrder.map(([, list]) => blendSort(list))
  // Seats in proportion to the songs behind each sub-vibe (2026-10-10): a
  // 16-song core and a 3-song corner no longer take equal turns.
  const seatWeights = clusterOrder.map(([c]) => Math.max(0.0001, clusterSeeds[c] ?? 1))

  // Interleave the clusters round-robin into ONE ranked pool (denser
  // sub-vibes lead each round; one-per-artist until the pool runs thin),
  // then PAGE the strip through it. Every ↻ press replaces ALL five slots
  // (2026-08-07, Jake: "a lot of songs that stay every refresh, in the
  // same spots. all 5 need to rotate") — the old per-cluster modulo pinned
  // a 1-candidate cluster to the same song in the same slot forever.
  // Pages walk the whole pool before wrapping, so a healthy playlist gives
  // dozens of fully-fresh strips.
  const pool: T[] = []
  const inPool = new Set<T>()
  const perArtist = new Map<string, number>()
  const totalWeight = seatWeights.reduce((s, w) => s + w, 0)
  for (let cap = 1; cap <= 3 && pool.length < limit * 12; cap++) {
    // Smooth weighted round-robin: each turn, every live sub-vibe gains its
    // weight in credit and the richest one serves its next candidate.
    const next = clusterLists.map(() => 0)
    const credit = clusterLists.map(() => 0)
    for (;;) {
      let best = -1
      for (let i = 0; i < clusterLists.length; i++) {
        if (next[i] >= clusterLists[i].length) continue
        credit[i] += seatWeights[i]
        if (best < 0 || credit[i] > credit[best]) best = i
      }
      if (best < 0) break
      credit[best] -= totalWeight
      const t = clusterLists[best][next[best]++]
      if (inPool.has(t)) continue
      const a = norm(t.albumArtist || t.artist)
      if ((perArtist.get(a) || 0) >= cap) continue
      perArtist.set(a, (perArtist.get(a) || 0) + 1)
      inPool.add(t)
      pool.push(t)
    }
  }
  if (pool.length === 0) return []
  if (pool.length <= limit) return pool
  const start = (rotate * limit) % pool.length
  const want = Math.max(limit, take)
  const picks: T[] = []
  for (let i = 0; i < pool.length && picks.length < want; i++) {
    picks.push(pool[(start + i) % pool.length])
  }
  return picks
}

/**
 * May `t` still be suggested on this playlist? The exclusions every pick
 * passes (suggestFromVibeHits): not on it, not ✕'d / taken back (`hidden`),
 * playable, and not from an album already on it.
 */
export function suggestableOn<T extends SuggestibleTrack>(playlistTracks: readonly T[], hidden: ReadonlySet<number>): (t: T) => boolean {
  const albumKey = (t: T): string => norm(t.albumArtist || t.artist) + ' ' + norm(t.album)
  const inPlaylist = new Set(playlistTracks.map((t) => t.id))
  const albums = new Set(playlistTracks.map(albumKey).filter((k) => k.length > 1))
  return (t) => !inPlaylist.has(t.id) && !hidden.has(t.id) && !t.audioMissing && !albums.has(albumKey(t))
}

/**
 * The strip after the playlist changed under it (2026-11-03, Jake: "why is
 * it when i add a song, the whole row refreshes? its like ok but annoying,
 * there must be a better way"). Adding a song re-centred the pool and
 * rebuilt all five cards. Now every card that may still be suggested keeps
 * its slot; only a slot that emptied (the song he added, one he ✕'d, one the
 * playlist now rules out) takes the best candidate not already showing, by
 * an artist not already showing (any artist when no fresh one is left). ↻ is
 * still how he asks for five new ones. `candidates` are the recomputed picks,
 * best first, deeper than the strip.
 */
export function keepStripSteady<T extends SuggestibleTrack>(
  shown: readonly T[],
  candidates: readonly T[],
  stillOk: (t: T) => boolean,
  limit: number,
): T[] {
  const artistKey = (t: T): string => norm(t.albumArtist || t.artist)
  const slots: Array<T | null> = shown.slice(0, limit).map((t) => (stillOk(t) ? t : null))
  while (slots.length < limit) slots.push(null)
  const ids = new Set(slots.filter((t): t is T => t !== null).map((t) => t.id))
  const artists = new Set(slots.filter((t): t is T => t !== null).map(artistKey))
  const usable = candidates.filter((c) => !ids.has(c.id) && stillOk(c))
  for (let i = 0; i < slots.length; i++) {
    if (slots[i] !== null) continue
    const pick = usable.find((c) => !ids.has(c.id) && !artists.has(artistKey(c))) ?? usable.find((c) => !ids.has(c.id))
    if (!pick) continue
    slots[i] = pick
    ids.add(pick.id)
    artists.add(artistKey(pick))
  }
  return slots.filter((t): t is T => t !== null)
}

/**
 * One render's strip (2026-11-08, Jake: "rocksurgence spazzes when i click
 * it"). The page re-renders on every playback tick, and this step runs each
 * time. It used to start a fresh strip whenever the last one was EMPTY, from
 * picks that keepStripSteady then threw out (the metadata fallback offered
 * songs from albums already on the playlist): five cards, none, five, none…
 * on every tick, and the song list under the strip jumped with it. Now only
 * picks that may be suggested here are ever shown, and a strip for the same
 * key is always kept steady, empty or not, so a repeat render with nothing
 * new returns the same strip.
 */
export function nextStrip<T extends SuggestibleTrack>(
  prev: { key: string; ids: number[] } | null,
  key: string,
  candidates: readonly T[],
  pool: readonly T[],
  stillOk: (t: T) => boolean,
  limit: number,
): T[] {
  if (prev && prev.key === key) {
    const byId = new Map(pool.map((t) => [t.id, t]))
    const shown = prev.ids.map((id) => byId.get(id)).filter((t): t is T => t !== undefined)
    return keepStripSteady(shown, candidates, stillOk, limit)
  }
  return candidates.filter(stillOk).slice(0, limit)
}
