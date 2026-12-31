/**
 * 4.5: holder for the mix being viewed in MixDetailView. Daily mixes are
 * ephemeral (fetched from the homemini backend, not in the library), so they
 * can't be routed by a library key like albums are. Instead the card stashes
 * the mix here and flips the view to 'mix-detail'; MixDetailView reads it back.
 * Mirrors how the iOS app pushes MixDetailView on a card tap (commit #144 —
 * "tapping a mix card opens the mix, doesn't auto-play").
 *
 * 2026-12-02 (Project Fluidity P0-4): a mix page is a place, like a concert's.
 * Every mix opened this session is kept by id, so Back / Forward to a mix page
 * reopens THAT mix (it showed whichever mix was opened last), and the store can
 * be watched (MainContent keys the page by it, NavigationContext records it).
 * A relaunch reopens a saved mix from its songs (mixFromSaved).
 */
import type { Track, ViewName } from '../types'

export interface VibeMix {
  id: string
  title: string
  subtitle: string
  tracks: Track[]
}

/** What a relaunch needs to put a mix page back (App.tsx saves it with the page). */
export interface SavedMix {
  id: string
  title: string
  subtitle: string
  trackIds: number[]
}

/** On Repeat is a playlist of its own already, so its mix is not one of the day's
 *  (⚠️ TWIN: JakeTunesMobile backend/src/util/dailyMixPlaylists.ts). */
export const isDailyMix = (mix: { id: string }): boolean => mix.id !== 'mix-onrepeat'

interface OwnPlaylist { id: string; name: string; trackIds: number[] }

/** A daily mix is gone tomorrow: this is the playlist that keeps it. null = he has it already.
 *  "Daily Mix 1" comes back with other songs, so a name he already has gets the day.
 *  (⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/DailyMixes.swift `copy`.) */
export function playlistFromMix(mix: VibeMix, own: readonly OwnPlaylist[], now: Date): OwnPlaylist | null {
  const trackIds = mix.tracks.map((t) => t.id)
  const dated = `${mix.title} (${now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})`
  const named = own.filter((p) => p.name === mix.title || p.name.startsWith(`${mix.title} (`))
  if (named.some((p) => p.trackIds.length === trackIds.length && p.trackIds.every((id, i) => id === trackIds[i]))) return null
  return { id: `pl-${now.getTime()}`, name: own.some((p) => p.name === mix.title) ? dated : mix.title, trackIds }
}

/** The day's mixes, new ones in place of the old, and what he made with "Make me a vibe" kept in front. */
export function withDayOfMixes(shown: readonly VibeMix[], day: readonly VibeMix[]): VibeMix[] {
  return [...shown.filter((m) => m.id.startsWith('vibe-')), ...day]
}

let active: VibeMix | null = null
let returnView: ViewName = 'home'
const opened = new Map<string, VibeMix>()
const listeners = new Set<() => void>()
const emit = (): void => { for (const l of listeners) l() }

/** Stash the mix and remember where to return on Back. */
export function openMix(mix: VibeMix, from: ViewName): void {
  active = mix
  returnView = from
  opened.set(mix.id, mix)
  emit()
}
export function getActiveMix(): VibeMix | null { return active }
export function getMixReturnView(): ViewName { return returnView }
/** The open mix's id (useSyncExternalStore snapshot). */
export function getActiveMixId(): string | null { return active?.id ?? null }
export function subscribeActiveMix(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

/** Back / Forward / a relaunch put a mix page back: make that mix the open one. False when it isn't known. */
export function reopenMix(id: string): boolean {
  const mix = opened.get(id)
  if (!mix) return false
  if (active !== mix) { active = mix; emit() }
  return true
}

/** The open mix as a relaunch saves it (only its songs' ids). */
export function savedMixOf(mix: VibeMix | null): SavedMix | null {
  return mix ? { id: mix.id, title: mix.title, subtitle: mix.subtitle, trackIds: mix.tracks.map((t) => t.id) } : null
}

/** A saved mix, rebuilt from the library's songs (the ones still there, in order). Null when none are. */
export function mixFromSaved(saved: unknown, tracks: Track[]): VibeMix | null {
  if (!saved || typeof saved !== 'object') return null
  const s = saved as Partial<SavedMix>
  if (typeof s.id !== 'string' || !Array.isArray(s.trackIds)) return null
  const byId = new Map(tracks.map((t) => [t.id, t] as const))
  const found = s.trackIds.map((id) => byId.get(id)).filter((t): t is Track => !!t)
  if (!found.length) return null
  return { id: s.id, title: typeof s.title === 'string' ? s.title : '', subtitle: typeof s.subtitle === 'string' ? s.subtitle : '', tracks: found }
}
