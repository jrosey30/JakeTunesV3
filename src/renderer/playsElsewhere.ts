// Plays heard elsewhere — renderer store (2026-10-20). The phone's and
// workmini's plays, counted in this Mac's views too (Jake: "count all of them").
//
// Same module-store idiom as homeShelves.ts. Main owns the network and the
// cache (src/main/plays-elsewhere-client.ts) and keeps it fresh. This store
// only READS: the overlay sits beside the library and is never dispatched or
// saved — homemini already adds these plays to the counts this Mac publishes
// (src/common/plays-elsewhere.ts has the why; the test locks the wiring).

import { useMemo, useSyncExternalStore } from 'react'
import { overlayOf, withPlaysElsewhere, NO_PLAYS_ELSEWHERE, type ElsewhereOverlay, type PlaysElsewhereState } from '../common/plays-elsewhere.ts'
import type { Track } from './types'

let overlay: ElsewhereOverlay = NO_PLAYS_ELSEWHERE
let loaded = false
const listeners = new Set<() => void>()

function put(state: PlaysElsewhereState | undefined): void {
  if (!state || typeof state !== 'object' || !('source' in state)) return
  overlay = overlayOf(state.doc)
  for (const l of listeners) l()
}

function ensureLoaded(): void {
  if (loaded) return
  loaded = true
  const api = window.electronAPI
  api.onPlaysElsewhereUpdated?.((state) => put(state))
  void api.playsElsewhereGet?.().then((r) => { if (r?.ok) put(r.state) }).catch((err: unknown) => {
    console.warn('[plays-elsewhere] read failed:', err instanceof Error ? err.message : err)
  })
}

function subscribe(cb: () => void): () => void {
  ensureLoaded()
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}
const getSnapshot = (): ElsewhereOverlay => overlay

/** Each song's plays and last-played moment heard on the phone and workmini. */
export function usePlaysElsewhere(): ElsewhereOverlay {
  return useSyncExternalStore(subscribe, getSnapshot)
}

const subscribeToNothing = (): (() => void) => () => {}
const none = (): ElsewhereOverlay => NO_PLAYS_ELSEWHERE

/**
 * The store for a caller that may not need it. `needed` false never listens and reads "none",
 * so an update cannot re-render that caller: the Songs list's table was redrawn on every play
 * the phone reported, for a number only the album page's play lines use.
 */
export function elsewhereStore(needed: boolean): { subscribe: (cb: () => void) => () => void; getSnapshot: () => ElsewhereOverlay } {
  return needed ? { subscribe, getSnapshot } : { subscribe: subscribeToNothing, getSnapshot: none }
}

/** usePlaysElsewhere, only for a caller that needs it (see elsewhereStore). */
export function usePlaysElsewhereWhen(needed: boolean): ElsewhereOverlay {
  const s = elsewhereStore(needed)
  return useSyncExternalStore(s.subscribe, s.getSnapshot)
}

/**
 * The library as it reads everywhere — for ranking and selecting (Top 25,
 * Recently Played, Best of). Map what you pick back to the library's own
 * tracks by id before showing, playing or saving anything.
 */
export function useTracksEverywhere(tracks: Track[]): Track[] {
  const o = usePlaysElsewhere()
  return useMemo(() => withPlaysElsewhere(tracks, o), [tracks, o])
}
