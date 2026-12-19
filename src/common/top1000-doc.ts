/**
 * The Top 1000 wire contract — what homemini serves:
 *
 *   GET /api/top1000 → { version: 1, progress, list: [{ id, rank, pIn, lastWeekRank?, isNew? }], comparedTo? }
 *
 * The list is learned and published on homemini (JakeTunesMobile backend/src/util/top1000.ts +
 * routes/top1000.ts). The quiz that asked Jake about his songs is retired (2026-12-19, Brief 272):
 * his answers stay there and keep teaching the list; the blind check is common/top1000-audit-doc.ts.
 * Pure — node --test loads it.
 */
import { toSongId } from './song-id.ts'

export interface QuizSongRef {
  id: number
  title: string
  artist: string
  album: string
  hookMs: number
}

export interface QuizProgress {
  answered: number
  settled: number
  moving: number
  /** seats held by the locked albums and pinned lists (homemini ≥ #593) */
  fixed?: number
  /** songs without a seat that could still win one (homemini ≥ #593) */
  contenders?: number
  /** the tournament (homemini ≥ #594): the round and what is left of it */
  round?: number
  heatsLeft?: number
  duelsLeft?: number
  /** the finish line (homemini, 2026-10-23 late): rounds before the 1000 is set, how far through this
   *  round (0–1, only forward), songs knocked out, how sure the brain is of the 1000 (0–1) */
  totalRounds?: number
  roundDone?: number
  out?: number
  sure?: number
  /** the genre brackets (homemini, 2026-10-27): the tour of the genres — which bracket is up, of
   *  how many — then the finals and how many champions' duels are left. `ties` (2026-11-03): genuine
   *  ties only, and `ties` is how many are open */
  stage?: 'brackets' | 'finals' | 'ties'
  bracket?: { name: string; index: number; total: number }
  finalsLeft?: number
  ties?: number
}
function num(v: unknown): number | null {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function parseProgress(raw: unknown): QuizProgress | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const answered = num(r.answered)
  const settled = num(r.settled)
  const moving = num(r.moving)
  if (answered === null || settled === null || moving === null) return null
  const out: QuizProgress = { answered, settled, moving }
  for (const k of ['fixed', 'contenders', 'round', 'heatsLeft', 'duelsLeft', 'totalRounds', 'roundDone', 'out', 'sure', 'finalsLeft', 'ties'] as const) {
    const v = num(r[k])
    if (v !== null) out[k] = v
  }
  if (r.stage === 'brackets' || r.stage === 'finals' || r.stage === 'ties') out.stage = r.stage
  const b = r.bracket as Record<string, unknown> | undefined
  if (b && typeof b === 'object' && typeof b.name === 'string' && b.name) {
    const index = num(b.index)
    const total = num(b.total)
    if (index !== null && total !== null) out.bracket = { name: b.name, index, total }
  }
  return out
}

/** One `{ track, hookMs }` song as homemini serves it (the blind check's); null without a track id. */
export function parseQuizSongRef(raw: unknown): QuizSongRef | null {
  const t = (raw as { track?: Record<string, unknown> } | null)?.track
  const id = toSongId(t?.id)
  if (!t || id === null) return null
  return {
    id,
    title: String(t.title ?? ''),
    artist: String(t.artist ?? ''),
    album: String(t.album ?? ''),
    hookMs: Math.max(0, num((raw as { hookMs?: unknown }).hookMs) ?? 0),
  }
}

/**
 * One song of the list. `lastWeekRank` / `isNew` (homemini 2026-11-24) are the movement of
 * the PUBLISHED list against the one it replaced by the same rules: absent from an older homemini
 * or on ?live=1; null / false on a fresh start (first publish, or new rules).
 */
export interface QuizListEntry { id: number; rank: number; pIn: number; lastWeekRank?: number | null; isNew?: boolean }

export function parseQuizList(raw: unknown): { progress: QuizProgress; list: QuizListEntry[]; comparedTo?: string | null } | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const progress = parseProgress(r.progress)
  if (!progress || !Array.isArray(r.list)) return null
  const list: QuizListEntry[] = []
  for (const e of r.list) {
    const id = toSongId((e as { id?: unknown })?.id)
    const rank = num((e as { rank?: unknown })?.rank)
    const pIn = num((e as { pIn?: unknown })?.pIn)
    if (id === null || rank === null || pIn === null) continue
    const entry: QuizListEntry = { id, rank, pIn }
    const lw = (e as { lastWeekRank?: unknown }).lastWeekRank
    if (lw === null) entry.lastWeekRank = null
    else { const n = num(lw); if (n !== null && Number.isInteger(n) && n > 0) entry.lastWeekRank = n }
    const isNew = (e as { isNew?: unknown }).isNew
    if (typeof isNew === 'boolean') entry.isNew = isNew
    list.push(entry)
  }
  // When the list this one replaced was published (weekly, monthly from 2027); null on a fresh start; absent
  // from an older homemini.
  if (!('comparedTo' in r)) return { progress, list }
  return { progress, list, comparedTo: typeof r.comparedTo === 'string' ? r.comparedTo : null }
}
