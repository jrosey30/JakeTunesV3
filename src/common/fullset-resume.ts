/**
 * A Full Set remembers where Jake left off (2026-12-13; Jake: "full sets have
 * no memory of where i left off"). The way an audiobook works in iTunes.
 *
 *   • Leaving a Full Set part way saves its spot: pausing, playing something
 *     else, quitting, or a crash (a save every 10 s while it plays).
 *   • Playing it again starts 3 s before that spot, so the music doesn't
 *     come back in mid-note.
 *   • The last 30 s count as finished: the spot is cleared and it starts
 *     from the top next time.
 *   • An explicit start (Start from the beginning) wins over the spot.
 *   • Only Full Sets (merged tracks). An ordinary song never gets a seek, a
 *     save or a clear from here.
 *
 * The spots live on this Mac only, in the app's data folder
 * (fullset-positions.json, main/fullset-positions.ts), keyed by mergedTrackId.
 * Never in library.json.
 *
 * Pure: no imports, no IPC. The renderer hook (renderer/fullsetResume.ts)
 * feeds `stepResume` what the player says on every change and carries out the
 * effects it answers.
 *
 * The phone (JakeTunesMobile LiveConcertsView.startShow) does not keep a spot
 * per show; it starts every show at 0:00.
 */

export const RESUME_BACKUP_MS = 3_000
export const NEAR_END_MS = 30_000
export const SAVE_EVERY_MS = 10_000
/** A start counts as "at the top" only below this; past it the set is adopted as under way. */
const START_WINDOW_MS = 2_000
/** A seek has landed when the player reads within this of where it was sent. */
const LANDED_WITHIN_MS = 5_000
/** A seek with no landing stops holding saves after this. */
const SETTLE_GIVE_UP_MS = 15_000

export interface SavedSpot {
  positionMs: number
  durationMs: number
  savedAt: string
}

export interface FullSetPositions {
  version: 1
  spots: Record<string, SavedSpot>
}

export function isNearEnd(positionMs: number, durationMs: number): boolean {
  return durationMs > 0 && positionMs >= durationMs - NEAR_END_MS
}

export function shouldSaveNow(lastSaveAtMs: number | null, nowMs: number): boolean {
  return lastSaveAtMs == null || nowMs - lastSaveAtMs >= SAVE_EVERY_MS
}

/** Where a Full Set starts, and whether its saved spot should go. */
export function planResume(o: { saved: SavedSpot | null; durationMs: number; explicitStartMs?: number | null }): { startMs: number; clear: boolean } {
  const explicit = o.explicitStartMs
  if (explicit != null && Number.isFinite(explicit)) return { startMs: Math.max(0, Math.round(explicit)), clear: false }
  const saved = o.saved
  if (!saved) return { startMs: 0, clear: false }
  const dur = o.durationMs > 0 ? o.durationMs : saved.durationMs
  if (dur > 0 && (saved.positionMs >= dur || isNearEnd(saved.positionMs, dur))) return { startMs: 0, clear: true }
  return { startMs: Math.max(0, Math.round(saved.positionMs - RESUME_BACKUP_MS)), clear: false }
}

// ── The tracker ─────────────────────────────────────────────────────────────

export interface ResumeObservation {
  trackId: number | null
  isFullSet: boolean
  isPlaying: boolean
  positionMs: number
  durationMs: number
  nowMs: number
}

export type ResumeEffect =
  | { kind: 'seek'; trackId: number; positionMs: number }
  | { kind: 'save'; trackId: number; positionMs: number; durationMs: number }
  | { kind: 'clear'; trackId: number }

export interface ResumeTracker {
  id: number | null
  fullSet: boolean
  lastPosMs: number
  lastDurMs: number
  lastSaveAtMs: number | null
  wasPlaying: boolean
  cleared: boolean
  /** A seek on its way (ours, or the launch restore's): no saves until it lands. */
  settle: { targetMs: number; issued: boolean; sinceMs: number | null } | null
}

export function newResumeTracker(): ResumeTracker {
  return { id: null, fullSet: false, lastPosMs: 0, lastDurMs: 0, lastSaveAtMs: null, wasPlaying: false, cleared: false, settle: null }
}

function leaveEffects(t: ResumeTracker): ResumeEffect[] {
  if (t.id == null || !t.fullSet || t.settle) return []
  if (isNearEnd(t.lastPosMs, t.lastDurMs)) return t.cleared ? [] : [{ kind: 'clear', trackId: t.id }]
  return [{ kind: 'save', trackId: t.id, positionMs: Math.round(t.lastPosMs), durationMs: Math.round(t.lastDurMs) }]
}

/**
 * One look at the player. `saved` is the spot on file for `obs.trackId`;
 * `explicitStartMs` a start Jake asked for on that set (consumed when used).
 */
export function stepResume(
  prev: ResumeTracker,
  obs: ResumeObservation,
  ctx: { saved: SavedSpot | null; explicitStartMs: number | null },
): { tracker: ResumeTracker; effects: ResumeEffect[]; consumedExplicit: boolean } {
  const effects: ResumeEffect[] = []
  let consumedExplicit = false
  let t: ResumeTracker = { ...prev }

  if (obs.trackId !== t.id || obs.isFullSet !== t.fullSet) {
    effects.push(...leaveEffects(t))
    // The first save comes 10 s in: a 0:00 at the start says nothing.
    t = { ...newResumeTracker(), id: obs.trackId, fullSet: obs.trackId != null && obs.isFullSet, wasPlaying: obs.isPlaying, lastSaveAtMs: obs.nowMs }
    if (!t.fullSet) return { tracker: t, effects, consumedExplicit }
    if (obs.positionMs >= START_WINDOW_MS) {
      // Already somewhere: the launch restore (paused, its own seek on play),
      // or a set recognised late. Never seeked from here.
      if (!obs.isPlaying) t.settle = { targetMs: obs.positionMs, issued: true, sinceMs: null }
    } else if (obs.isPlaying) {
      const plan = planResume({ saved: ctx.saved, durationMs: obs.durationMs, explicitStartMs: ctx.explicitStartMs })
      consumedExplicit = ctx.explicitStartMs != null
      if (plan.clear) effects.push({ kind: 'clear', trackId: obs.trackId as number })
      if (plan.startMs > 0) t.settle = { targetMs: plan.startMs, issued: false, sinceMs: obs.nowMs }
    }
  } else if (t.fullSet && ctx.explicitStartMs != null && t.id != null) {
    // Start from the beginning on the set that is already current.
    const target = Math.max(0, Math.round(ctx.explicitStartMs))
    effects.push({ kind: 'seek', trackId: t.id, positionMs: target })
    t.settle = { targetMs: target, issued: true, sinceMs: obs.nowMs }
    t.cleared = false
    consumedExplicit = true
  }
  if (!t.fullSet || t.id == null) return { tracker: t, effects, consumedExplicit }

  if (t.settle) {
    const s = { ...t.settle }
    if (!s.issued && obs.isPlaying && obs.durationMs > 0) {
      effects.push({ kind: 'seek', trackId: t.id, positionMs: s.targetMs })
      s.issued = true
      s.sinceMs = obs.nowMs
    }
    if (s.sinceMs == null && obs.isPlaying) s.sinceMs = obs.nowMs
    // Only a playing player has landed: the paused restore already reads its target.
    const landed = s.issued && obs.isPlaying && Math.abs(obs.positionMs - s.targetMs) <= LANDED_WITHIN_MS
    const gaveUp = s.sinceMs != null && obs.nowMs - s.sinceMs >= SETTLE_GIVE_UP_MS
    if (landed || gaveUp) {
      t.settle = null
      t.lastSaveAtMs = obs.nowMs
    } else {
      t.settle = s
      t.wasPlaying = obs.isPlaying
      return { tracker: t, effects, consumedExplicit }
    }
  }

  t.lastPosMs = obs.positionMs
  t.lastDurMs = obs.durationMs
  if (isNearEnd(obs.positionMs, obs.durationMs)) {
    if (!t.cleared) effects.push({ kind: 'clear', trackId: t.id })
    t.cleared = true
    t.wasPlaying = obs.isPlaying
    return { tracker: t, effects, consumedExplicit }
  }
  t.cleared = false
  const paused = t.wasPlaying && !obs.isPlaying
  if (paused || (obs.isPlaying && shouldSaveNow(t.lastSaveAtMs, obs.nowMs))) {
    effects.push({ kind: 'save', trackId: t.id, positionMs: Math.round(obs.positionMs), durationMs: Math.round(obs.durationMs) })
    t.lastSaveAtMs = obs.nowMs
  }
  t.wasPlaying = obs.isPlaying
  return { tracker: t, effects, consumedExplicit }
}

/** Quitting: where the current Full Set is, now, without waiting for the 10 s. */
export function flushResume(t: ResumeTracker): ResumeEffect[] {
  return leaveEffects(t)
}

// ── The file ────────────────────────────────────────────────────────────────

export function cleanSpot(raw: unknown): SavedSpot | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const p = r.positionMs, d = r.durationMs
  if (typeof p !== 'number' || !Number.isFinite(p) || p < 0) return null
  if (typeof d !== 'number' || !Number.isFinite(d) || d < 0) return null
  return { positionMs: Math.round(p), durationMs: Math.round(d), savedAt: typeof r.savedAt === 'string' ? r.savedAt : '' }
}

export function parseFullSetPositions(raw: unknown): FullSetPositions {
  const out: FullSetPositions = { version: 1, spots: {} }
  if (!raw || typeof raw !== 'object') return out
  const spots = (raw as Record<string, unknown>).spots
  if (!spots || typeof spots !== 'object') return out
  for (const [k, v] of Object.entries(spots as Record<string, unknown>)) {
    if (!/^\d+$/.test(k)) continue
    const s = cleanSpot(v)
    if (s) out.spots[k] = s
  }
  return out
}

export function withSpot(doc: FullSetPositions, mergedTrackId: number, spot: SavedSpot | null): FullSetPositions {
  const key = String(mergedTrackId)
  if (!spot && !(key in doc.spots)) return doc
  const spots = { ...doc.spots }
  if (spot) spots[key] = spot
  else delete spots[key]
  return { version: 1, spots }
}

// ── The quiet line under Play Full Set ──────────────────────────────────────

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

/** "Paused in ‘Rooster’ · 41:12" — the song at the spot and the time. */
export function resumeLine(spot: SavedSpot, cues: ReadonlyArray<{ startMs: number; title: string }>, clean: (t: string) => string = (t) => t): string {
  let hit: { title: string } | null = null
  for (const c of cues) if (c.startMs <= spot.positionMs) hit = c
  return hit ? `Paused in ‘${clean(hit.title)}’ · ${clock(spot.positionMs)}` : `Paused at ${clock(spot.positionMs)}`
}
