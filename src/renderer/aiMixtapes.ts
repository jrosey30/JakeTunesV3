// The daily tapes Jake kept, on the shelf — renderer store. An archive since Brief 281
// (2026-12-30): the daily mixes are playlists (MadeForYou.tsx) and homemini makes no new tape.
//
// Same module-store idiom as homeShelves.ts and mixtapes.ts. Main owns the network and the cache
// (src/main/ai-mixtapes-client.ts). Nothing here writes this Mac's mixtapes.json: a kept tape
// lives on homemini.
//
// ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/MixtapesCollectionView.swift — "Remove from
//   Mixtapes" (waits for homemini, then moves).

import { keptAiTapes, withAiTapeKept, type AiMixtape, type AiMixtapesState } from '../common/ai-mixtapes'
import { MAX_TAPE_SONGS } from '../common/tape-physics'
import { setNotice } from './activity'
import { pickInk } from './mixtapes'
import type { Mixtape } from './types'

let tapes: AiMixtape[] = []
let loaded = false
const listeners = new Set<() => void>()

function notify(): void {
  for (const l of listeners) l()
}

export function subscribeAiMixtapes(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}
export function getAiMixtapes(): AiMixtape[] {
  return tapes
}

function put(state: AiMixtapesState | undefined): void {
  if (!state || typeof state !== 'object' || !Array.isArray(state.tapes)) return
  tapes = state.tapes
  notify()
}

/** Paint from main's cache at once, then listen for its refreshes. */
export function ensureAiMixtapesLoaded(): void {
  if (loaded) return
  loaded = true
  const api = window.electronAPI
  api.onAiMixtapesUpdated?.((state) => put(state))
  void api.aiMixtapesGet?.().then((r) => { if (r?.ok) put(r.state) }).catch((err: unknown) => {
    console.warn('[ai-mixtapes] read failed:', err instanceof Error ? err.message : err)
  })
}

/** The shelf's kept tapes (kept on a Mac or on the phone). */
export function getKeptAiTapes(): AiMixtape[] {
  return keptAiTapes(tapes)
}
export function findAiTape(id: string): AiMixtape | undefined {
  return tapes.find((t) => t.id === id)
}

function flip(id: string, kept: boolean): void {
  tapes = withAiTapeKept(tapes, id, kept)
  notify()
}

/**
 * "Remove from Mixtapes" on the shelf — the phone shelf's unkeep: it waits
 * for homemini, then the tape leaves the shelf. homemini's file still has it.
 */
export async function removeKeptAiTape(tape: AiMixtape): Promise<boolean> {
  let ok = false
  try {
    ok = (await window.electronAPI.aiMixtapesKeep?.(tape.id, false))?.ok === true
  } catch (err) {
    console.warn('[ai-mixtapes] unkeep failed:', err instanceof Error ? err.message : err)
  }
  if (ok) {
    flip(tape.id, false)
    setNotice(`“${tape.title}” removed from Mixtapes`, { kind: 'success' })
  } else {
    setNotice("Offline. Couldn't move that tape.", { kind: 'error', durationMs: 6000 })
  }
  return ok
}

/**
 * An AI tape in the desktop's own Mixtape shape, so the tape page and the
 * tape rules (from the top, no skipping, one clock) treat it like any other
 * tape. One flat run of songs: no sides, no cuts, no intro, no talkovers.
 * Never saved — it is homemini's, not this Mac's.
 */
export function aiTapeAsMixtape(t: AiMixtape): Mixtape {
  return {
    id: t.id,
    title: t.title,
    commentary: t.commentary,
    tracks: t.trackIds.slice(0, MAX_TAPE_SONGS),
    tapeLength: 90,
    sideA: [],
    sideB: [],
    linerNotes: [],
    createdAt: t.createdAt,
    inkColor: pickInk(t.id),
  }
}
