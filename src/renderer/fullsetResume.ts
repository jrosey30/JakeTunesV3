/**
 * Full Sets remember where Jake left off (common/fullset-resume.ts has the
 * rules). This file is the renderer's half: the spots this Mac has on file,
 * and the one hook App mounts that watches the player and carries out what
 * the rules answer.
 *
 * It lives OUTSIDE the protected player files (PlaybackContext, useAudio,
 * NowPlaying): it only reads playback state and calls App's existing `seek`.
 * Every start of a Full Set (Play Full Set, a click on the show, the sidebar,
 * Up Next) goes through playTrack, so watching nowPlaying covers them all.
 * An ordinary song gets nothing from here (stepResume is a no-op for it).
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { usePlayback } from './context/PlaybackContext'
import { subscribeLiveSets, getLiveSetsSnapshot, ensureLiveSetsLoaded, mergedTrackIndex } from './liveSets'
import {
  newResumeTracker, stepResume, flushResume,
  type ResumeEffect, type SavedSpot,
} from '../common/fullset-resume'

interface ResumeState { loaded: boolean; spots: Record<string, SavedSpot> }

let state: ResumeState = { loaded: false, spots: {} }
const listeners = new Set<() => void>()
let loadPromise: Promise<void> | null = null
/** A start Jake asked for on one set (Start from the beginning). Consumed when used. */
let explicitStart: { id: number; ms: number; at: number } | null = null
/** A request whose start never came (the play failed) is forgotten. */
const EXPLICIT_TTL_MS = 10_000

function setState(next: ResumeState): void {
  state = next
  for (const l of listeners) l()
}

export function subscribeFullSetSpots(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}
export function getFullSetSpots(): ResumeState { return state }

export function ensureFullSetSpotsLoaded(): Promise<void> {
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const r = await window.electronAPI.loadFullSetPositions?.()
        setState({ loaded: true, spots: { ...(r?.spots ?? {}), ...state.spots } })
      } catch (err) {
        console.warn('[fullset-resume] load failed:', err)
        setState({ ...state, loaded: true })
      }
    })()
  }
  return loadPromise
}

/** The spot on file for a Full Set, or null. */
export function fullSetSpot(mergedTrackId: number): SavedSpot | null {
  return state.spots[String(mergedTrackId)] ?? null
}

function put(id: number, spot: SavedSpot | null): void {
  const key = String(id)
  if (!spot && !(key in state.spots)) return
  const spots = { ...state.spots }
  if (spot) spots[key] = spot
  else delete spots[key]
  setState({ ...state, spots })
  void window.electronAPI.saveFullSetPosition?.(id, spot).then((r) => {
    if (r && !r.ok) console.warn('[fullset-resume] save refused:', r.error)
  }, (err) => console.warn('[fullset-resume] save failed:', err))
}

/** "Start from the beginning": the next start of this set (or now, if it is current) goes to 0:00. */
export function requestFullSetStartFromTop(mergedTrackId: number): void {
  explicitStart = { id: mergedTrackId, ms: 0, at: Date.now() }
}

function apply(effects: ResumeEffect[], seekSec: (sec: number) => void): void {
  for (const e of effects) {
    if (e.kind === 'seek') seekSec(e.positionMs / 1000)
    else if (e.kind === 'save') put(e.trackId, { positionMs: e.positionMs, durationMs: e.durationMs, savedAt: new Date().toISOString() })
    else put(e.trackId, null)
  }
}

/**
 * Mount once (App). `seek` is useAudio's (a fraction of the current track).
 */
export function useFullSetResume(seek: (pct: number) => void): void {
  const { state: pb } = usePlayback()
  useEffect(() => { void ensureLiveSetsLoaded(); void ensureFullSetSpotsLoaded() }, [])
  // Re-run when the declared sets load or change, so a set is recognised.
  const sets = useSyncExternalStore(subscribeLiveSets, getLiveSetsSnapshot).sets
  const tracker = useRef(newResumeTracker())
  const seekRef = useRef(seek)
  seekRef.current = seek
  const durationRef = useRef(0)
  durationRef.current = pb.duration
  const seekSec = (sec: number): void => {
    const d = durationRef.current
    if (d > 0) seekRef.current(Math.max(0, Math.min(1, sec / d)))
  }

  const id = pb.nowPlaying?.id ?? null
  useEffect(() => {
    if (explicitStart && Date.now() - explicitStart.at > EXPLICIT_TTL_MS) explicitStart = null
    const isFullSet = id != null && mergedTrackIndex().has(id)
    const r = stepResume(tracker.current, {
      trackId: id,
      isFullSet,
      isPlaying: pb.isPlaying,
      positionMs: pb.position * 1000,
      durationMs: pb.duration * 1000,
      nowMs: Date.now(),
    }, {
      saved: isFullSet && id != null ? fullSetSpot(id) : null,
      explicitStartMs: isFullSet && explicitStart && explicitStart.id === id ? explicitStart.ms : null,
    })
    tracker.current = r.tracker
    if (r.consumedExplicit) explicitStart = null
    apply(r.effects, seekSec)
    // seekSec reads refs; the deps are what the player says.
  }, [id, pb.isPlaying, pb.position, pb.duration, sets]) // eslint-disable-line react-hooks/exhaustive-deps

  // Quitting: the spot as it is now, not as of the last 10 s.
  useEffect(() => window.electronAPI.onAppQuitFade?.(() => {
    apply(flushResume(tracker.current), () => { /* nothing to seek on the way out */ })
  }), [])
}
