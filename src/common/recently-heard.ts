/**
 * Songs heard on this Mac but not played to the end (Brief 283, 2027-01-01).
 *
 * The phone has always called a song played after 30 seconds (half of a short one); this Mac only at
 * its last second, so about one song in six that Jake listened to here never reached Recently
 * Played. This is that same rule, for WHEN a song was last heard and nothing else: no play is
 * counted, nothing goes in the library, the play log, the taste or the charts.
 * ⚠️ TWIN of the phone's playCountThreshold (JakeTunesMobile AudioPlayer.swift). Pure.
 */
import { toSongId } from './song-id.ts'

/** More than Recently Played can show. */
export const HEARD_KEPT = 300

/** Seconds of a song that make it heard. */
export function heardAfter(durationSec: number): number {
  return Math.min(30, Math.max(5, durationSec * 0.5))
}

export interface HeardWatch { id: number | null; pos: number; heard: number; told: boolean }
export const NO_WATCH: HeardWatch = { id: null, pos: 0, heard: 0, told: false }
export interface PlayerLook { id: number | null; playing: boolean; pos: number; dur: number }

/**
 * One look at the player. Only time that went by while it played counts: a seek is not listening,
 * and neither is a song restored at its place. `now` true once per playing of a song.
 */
export function lookForHeard(w: HeardWatch, p: PlayerLook): { watch: HeardWatch; now: boolean } {
  if (p.id === null) return { watch: NO_WATCH, now: false }
  const again = p.id === w.id && p.pos < 1 && w.pos > heardAfter(p.dur)   // repeat one, or back to the top
  if (p.id !== w.id || again) return { watch: { id: p.id, pos: p.pos, heard: 0, told: false }, now: false }
  const step = p.pos - w.pos
  const heard = p.playing && step > 0 && step <= 2 ? w.heard + step : w.heard
  const now = !w.told && p.dur > 0 && heard >= heardAfter(p.dur)
  return { watch: { id: p.id, pos: p.pos, heard, told: w.told || now }, now }
}

/** song id → when it was last heard (epoch ms) */
export type Heard = Record<string, number>

/** The file's or IPC's answer, read defensively. */
export function parseHeard(raw: unknown): Heard {
  const out: Heard = {}
  const h = raw && typeof raw === 'object' ? (raw as { heard?: unknown }).heard : null
  if (!h || typeof h !== 'object' || Array.isArray(h)) return out
  for (const [k, v] of Object.entries(h)) {
    const id = toSongId(k)
    if (id !== null && typeof v === 'number' && Number.isFinite(v) && v > 0) out[String(id)] = v
  }
  return out
}

/** `heard` with one more, the newest HEARD_KEPT kept. */
export function withHeard(heard: Heard, id: number, at: number): Heard {
  const next = { ...heard, [String(id)]: Math.max(at, heard[String(id)] ?? 0) }
  const all = Object.entries(next)
  return all.length <= HEARD_KEPT ? next : Object.fromEntries(all.sort((a, b) => b[1] - a[1]).slice(0, HEARD_KEPT))
}
