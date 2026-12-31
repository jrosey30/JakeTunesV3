/**
 * Discovery Brain — score NEW-music radar candidates against the REAL taste
 * brain instead of genre heuristics.
 *
 * Why this exists (2026-07-14): the radar's "match %" was genre-spine affinity
 * — Vince Staples read 100% for weeks because "rap matches Jake's rap spine",
 * while the actual brain (embeddings + starred taste + lyrics meaning) never
 * touched Discovery. Now every candidate is embedded into the SAME 1536-d
 * space as the library (via buildEmbeddingText's voice) and scored by cosine
 * similarity against Jake's taste exemplars: the tracks he starred or plays
 * heavily. The % on a Discovery card is finally the brain's opinion.
 *
 * Scoring: mean of the top-K cosines vs the exemplar set (a candidate only
 * needs to sit near SOME corner of Jake's taste, not its average — the
 * daily-mixes lesson: never score against a mean centroid of everything).
 */
// Lazy: ai/embeddings pulls the electron state dir at load, which would make
// this module untestable under node --test. The pure pieces (buildCandidateText,
// pickTasteExemplars, cosineToPct) must stay importable by the suite.

export interface BrainScoreTrack {
  id?: number
  rating?: number
  playCount?: number
}

export interface BrainScorable {
  artist: string
  title: string
  genre?: string
  year?: string
  /** 'album' | 'song' | 'artist' — shapes the embed text like the library's. */
  type?: string
  /** Sonic one-liner (the card's why/connection). Not embedded since
   *  2026-10-10 — the library vectors no longer carry descriptors, so it
   *  would only add noise (see buildCandidateText). Kept on the type for
   *  the callers that pass it. */
  desc?: string
}

/**
 * The candidate's embedding text, shaped exactly like buildEmbeddingText's
 * library text (same lines, same order) so the cosines compare like with
 * like. ⚠️ TWIN: src/main/ai/embeddings.ts buildEmbeddingText.
 * 2026-08-21: candidates used to embed as a bare "Artist — Title" while the
 * library side carried genre and more — the score was mostly measuring
 * whether the model recognized the artist's name. 2026-10-10: the library
 * side is plain now (artist — title, album (year), genre), so the sonic
 * description (desc) left the candidate text too — matched against a library
 * that no longer describes sound, it was only noise.
 */
export function buildCandidateText(c: BrainScorable): string {
  const lines = [`${c.artist} — ${c.title}`]
  if (c.type === 'album') lines.push(`album: ${c.title}${c.year ? ` (${c.year})` : ''}`)
  else if (c.year) lines.push(`year: ${c.year}`)
  if (c.genre) lines.push(`genre: ${c.genre}`)
  return lines.join('\n')
}

/** Pick the exemplar track ids that define "Jake's taste": starred first,
 *  then heavy rotation. Capped so the cosine pass stays cheap. */
export function pickTasteExemplars(tracks: BrainScoreTrack[], cap = 400): number[] {
  const scored = tracks
    .filter((t) => typeof t.id === 'number' && ((t.rating ?? 0) >= 4 || (t.playCount ?? 0) >= 6))
    .map((t) => ({ id: t.id as number, w: (t.rating ?? 0) * 10 + Math.min(t.playCount ?? 0, 40) }))
    .sort((a, b) => b.w - a.w)
  return scored.slice(0, cap).map((s) => s.id)
}

/** The same, from what he chose himself (Brief 278): starred, or started by his own hand six times.
 *  `chosen` is each song's deliberate plays. A song that only played by itself, however often, is no
 *  exemplar. A song `chosen` says nothing about (its plays are from before anyone kept track) is
 *  judged by its play count, as above. NOT used yet: pickTasteExemplars decides everywhere. */
export function pickChosenExemplars(tracks: BrainScoreTrack[], chosen: ReadonlyMap<number, number>, cap = 400): number[] {
  return pickTasteExemplars(tracks.map((t) => ({ ...t, playCount: (typeof t.id === 'number' ? chosen.get(t.id) : undefined) ?? t.playCount })), cap)
}

// ── Verdict adjustment (2026-08-21, C of the pick-quality overhaul) ──
// A rejection's blast radius. Below the margin a reject says nothing about
// this candidate (everything is ~0.3 from everything in this space); above
// it the penalty grows steep enough that sounding like rejected music
// outweighs sounding liked: topK 0.50 with a 0.40 reject nearby → 0.425
// (mild); with a 0.50 reject → 0.275, which lands under the quality floor.
export const REJECT_MARGIN = 0.35
export const REJECT_WEIGHT = 1.5

/** Fold the nearest rejection into the raw taste cosine. */
export function adjustedCosine(topKMean: number, maxRejectSim: number): number {
  return topKMean - REJECT_WEIGHT * Math.max(0, maxRejectSim - REJECT_MARGIN)
}

/** Map a raw top-K cosine (empirically ~0.25 weak … ~0.60 soulmate in this
 *  space) onto a human-readable 40–99%. Calibration, not decoration: 100%
 *  is unreachable by design — the brain never claims certainty about music
 *  Jake hasn't heard. */
export function cosineToPct(c: number): number {
  const pct = 40 + ((c - 0.25) / 0.3) * 59
  return Math.max(40, Math.min(99, Math.round(pct)))
}

/**
 * Score candidates against the taste brain. Returns brainPct per candidate
 * (aligned with input order), or null if the brain isn't usable (no key, no
 * exemplar embeddings) — callers fall back to the heuristic score.
 *
 * `verdicts` (2026-08-21): the shop's own accept/reject stream finally
 * teaches the score. Accepted cards join the exemplar set — they are the
 * purest "shop taste" signal there is — and rejected cards become negative
 * anchors: the closer a candidate sits to something Jake explicitly turned
 * down, the harder its score falls (adjustedCosine). One embed batch covers
 * candidates + verdicts together.
 */
export async function brainMatchCandidates(
  candidates: BrainScorable[],
  libraryTracks: BrainScoreTrack[],
  topK = 5,
  verdicts?: { accepts?: BrainScorable[]; rejects?: BrainScorable[] },
): Promise<number[] | null> {
  if (candidates.length === 0) return []
  try {
    const { embedTexts, getEmbeddingsMap, cosine } = await import('./ai/embeddings.ts')
    const embMap = await getEmbeddingsMap()
    if (embMap.size === 0) return null
    const exemplarIds = pickTasteExemplars(libraryTracks)
    const exemplars: Float32Array[] = []
    for (const id of exemplarIds) {
      const v = embMap.get(id)
      if (v) exemplars.push(v)
    }
    if (exemplars.length < 20) return null   // not enough taste signal yet

    const accepts = verdicts?.accepts ?? []
    const rejects = verdicts?.rejects ?? []

    // Same textual voice as the library vectors so the cosines are honest.
    const texts = [...candidates, ...accepts, ...rejects].map(buildCandidateText)
    const vecs = await embedTexts(texts)
    const candVecs = vecs.slice(0, candidates.length)
    const acceptVecs = vecs.slice(candidates.length, candidates.length + accepts.length).filter(Boolean)
    const rejectVecs = vecs.slice(candidates.length + accepts.length).filter(Boolean)
    exemplars.push(...acceptVecs)

    return candVecs.map((v) => {
      if (!v) return 40
      const sims: number[] = []
      for (const e of exemplars) sims.push(cosine(v, e))
      sims.sort((a, b) => b - a)
      const k = Math.min(topK, sims.length)
      let sum = 0
      for (let i = 0; i < k; i++) sum += sims[i]
      let maxRej = 0
      for (const r of rejectVecs) { const s = cosine(v, r); if (s > maxRej) maxRej = s }
      return cosineToPct(adjustedCosine(sum / k, maxRej))
    })
  } catch {
    return null   // embed failure → heuristic fallback, never a crash
  }
}
