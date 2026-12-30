/**
 * The daily tapes Jake kept (2026-10-22, parity gap #9; an archive since Brief 281, 2026-12-30).
 *
 * Until then homemini made each day's mixes into AI MIXTAPES (Mobile Brief 133: one side, 25 songs
 * at most, one per artist) and Keep made one permanent. Now the day's mixes are playlists and no
 * tape is made; GET /api/mixtapes still serves the kept ones. Both devices read that store, and
 * "Remove from Mixtapes" (POST /api/mixtapes/ai/:id/keep) shows on both.
 *
 * Only the AI tapes are taken from that reply. The rest of it is this Mac's own mixtapes.json,
 * published to the NAS for the phone; the desktop already has those from its own file.
 *
 * ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/MixtapesCollectionView.swift `kept`.
 * ⚠️ TWIN: JakeTunesMobile backend/src/util/aiMixtapes.ts `loadAiMixtapes`, the wire shape parsed
 *   here (`source: 'ai'`, `kept`, one side of tracks).
 */
import { toSongId } from './song-id.ts'

export interface AiMixtape {
  id: string
  title: string
  commentary: string
  createdAt: string
  kept: boolean
  /** The tape in play order. One side, no cuts: an AI tape just plays through. */
  trackIds: number[]
}

export type AiMixtapesSource = 'homemini' | 'cache' | 'none'

/** What main hands the renderer (src/main/ai-mixtapes-client.ts). */
export interface AiMixtapesState {
  tapes: AiMixtape[]
  source: AiMixtapesSource
  /** null until the first GET has answered (or failed) this session. */
  reachable: boolean | null
}

interface WireSide { tracks?: Array<{ id?: unknown }> }
interface WireTape {
  id?: unknown
  title?: unknown
  commentary?: unknown
  createdAt?: unknown
  source?: unknown
  kept?: unknown
  sides?: WireSide[]
}

/**
 * The AI tapes in a GET /api/mixtapes reply, in the order homemini sent them
 * (newest first). null when the reply is not that document at all (HTML from
 * a proxy, an error body), so a bad answer never replaces a good cache. An
 * empty list is a real answer: every tape rolled over or there are none yet.
 */
export function parseAiMixtapes(body: unknown): AiMixtape[] | null {
  if (!body || typeof body !== 'object') return null
  const items = (body as { items?: unknown }).items
  if (!Array.isArray(items)) return null
  const out: AiMixtape[] = []
  const seen = new Set<string>()
  for (const raw of items as WireTape[]) {
    if (!raw || typeof raw !== 'object' || raw.source !== 'ai') continue
    if (typeof raw.id !== 'string' || !raw.id || seen.has(raw.id)) continue
    const trackIds: number[] = []
    for (const side of Array.isArray(raw.sides) ? raw.sides : []) {
      for (const t of Array.isArray(side?.tracks) ? side.tracks : []) {
        const id = toSongId(t?.id)
        if (id !== null) trackIds.push(id)
      }
    }
    if (trackIds.length === 0) continue
    seen.add(raw.id)
    out.push({
      id: raw.id,
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : 'Mixtape',
      commentary: typeof raw.commentary === 'string' ? raw.commentary : '',
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
      kept: raw.kept === true,
      trackIds,
    })
  }
  return out
}

/** The shelf's kept tapes: daily tapes made permanent by Keep (phone `kept`). */
export function keptAiTapes(all: readonly AiMixtape[]): AiMixtape[] {
  return all.filter((t) => t.kept)
}

/** The list with one tape's Keep flag set (the optimistic flip and its undo). */
export function withAiTapeKept(all: readonly AiMixtape[], id: string, kept: boolean): AiMixtape[] {
  return all.map((t) => (t.id === id && t.kept !== kept ? { ...t, kept } : t))
}

/** The keep route for one tape (phone `LibraryAPI.keepAiMixtape`). */
export function aiTapeKeepPath(id: string): string {
  return `/api/mixtapes/ai/${encodeURIComponent(id)}/keep`
}
