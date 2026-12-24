/**
 * homemini's extras for every artist, in the renderer's memory from boot (Brief 275): how many
 * of their songs are in the Top 1000, how many iPods carry them, the records Jake does not have
 * and the library artists nearest to them (common/artist-extras.ts). Main keeps the copy on
 * disk and syncs it behind the app (main/artist-extras-client.ts); artistPageSeed.ts fills this
 * at launch.
 *
 * The artist page reads `peek` ONCE, when it opens: what arrives during a visit is for the next
 * one, so nothing on an open page changes under the reader.
 */
import type { ArtistExtras } from '../common/artist-extras'

const held = new Map<string, ArtistExtras>()
let seeded = false
const waiting = new Set<() => void>()

export const artistExtrasStore = {
  /** The table main read from disk at boot, and every later sync's changes. */
  merge(extras: Record<string, ArtistExtras> | null | undefined): void {
    if (!extras || typeof extras !== 'object') return
    for (const [name, x] of Object.entries(extras)) if (x && typeof x === 'object') held.set(name, x)
  },
  /** What is held for this artist (by the name the page asks with), right now. */
  peek(name: string): ArtistExtras | null {
    return held.get(name) ?? null
  },
  size(): number { return held.size },
  /** The disk copy has been read (or there is none): from here `peek` is this Mac's answer. */
  markSeeded(): void {
    if (seeded) return
    seeded = true
    for (const fn of [...waiting]) fn()
    waiting.clear()
  },
  /**
   * Calls `fn` once when the disk copy lands, only if it has not yet (a launch that reopens on
   * an artist page can beat it by a moment). Already read: never called. Returns the undo.
   */
  whenSeeded(fn: () => void): () => void {
    if (seeded) return () => {}
    waiting.add(fn)
    return () => { waiting.delete(fn) }
  },
}
