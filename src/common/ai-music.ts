/**
 * Preferences › AI › AI Music (2027-01-01). Jake: "i also want a silent AI music detector that
 * flags any suspicious AI music for me to review and either keep or delete. should be in settings
 * somewhere." And: accuracy before volume, with the reason and the source when he asks.
 *
 * homemini listens to each new song once, in the background, and decides; this is the shape of its
 * list and the words on it. It is about one recording, never an artist.
 * ⚠️ CONTRACT: JakeTunesMobile backend/src/routes/aiMusic.ts.
 */
import { isSongId } from './song-id.ts'

/** confirmed: the file carries a generator's own stamp. probable: its pattern in every part, in a recording with no registration from before 2023. */
export const AI_MUSIC_WHYS = ['confirmed', 'probable'] as const
export type AiMusicWhy = (typeof AI_MUSIC_WHYS)[number]
export interface AiMusicFlag {
  id: number
  why: AiMusicWhy
  /** What the file's own notes say. */
  says?: string
  /** The name is on a public list of AI acts. */
  listed?: true
  /** The recording's registration code and its year. */
  isrc?: string
  year?: number
  /** The recording on Deezer, and the oldest release on that artist's page. */
  deezer?: number
  since?: number
}
export interface AiMusicList {
  flagged: AiMusicFlag[]
  kept: number[]
  checked: number
  toCheck: number
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

/** null: not the list. A row this build doesn't know is left out, never guessed at. */
export function parseAiMusicList(raw: unknown): AiMusicList | null {
  const r = raw as { ok?: unknown; flagged?: unknown; kept?: unknown; checked?: unknown; toCheck?: unknown } | null
  if (!r || r.ok !== true || !Array.isArray(r.flagged) || !Array.isArray(r.kept)) return null
  const flagged = (r.flagged as Array<Record<keyof AiMusicFlag, unknown> | null>).flatMap((f): AiMusicFlag[] => {
    if (!f || !isSongId(f.id) || !AI_MUSIC_WHYS.includes(f.why as AiMusicWhy)) return []
    const out: AiMusicFlag = { id: f.id, why: f.why as AiMusicWhy }
    if (typeof f.says === 'string' && f.says.trim()) out.says = f.says.trim().slice(0, 200)
    if (f.listed === true) out.listed = true
    if (typeof f.isrc === 'string' && /^[A-Za-z0-9-]{12,15}$/.test(f.isrc)) out.isrc = f.isrc
    for (const k of ['year', 'deezer', 'since'] as const) if (count(f[k])) out[k] = count(f[k])
    return [out]
  })
  return { flagged, kept: r.kept.filter(isSongId), checked: count(r.checked), toCheck: count(r.toCheck) }
}

export const AI_MUSIC_HEADING = 'AI Music'
export const AI_MUSIC_INTRO = 'New songs are checked quietly in the background. One shows up here only when there’s real evidence.'
export const AI_MUSIC_AWAY = 'Can’t get the list right now.'
export const AI_MUSIC_NOT_SAVED = 'Couldn’t save that. Try again when you’re back online.'
export const AI_MUSIC_WHY_WORDS: Record<AiMusicWhy, string> = { confirmed: 'Made with AI', probable: 'Probably made with AI' }

export interface AiMusicReason { text: string; url?: string; source?: string }
/** Every reason behind a flag, and what speaks against it, each with where it comes from. */
export function aiMusicReasons(f: AiMusicFlag): AiMusicReason[] {
  const out: AiMusicReason[] = []
  if (f.says) out.push({ text: `The file’s own notes say “${f.says}”.` })
  if (f.why === 'probable') out.push({ text: 'Every part of the song has the pattern AI music generators leave.', source: 'The research', url: 'https://github.com/thomas0barand/robust-deepfake-detector' }, { text: 'A real recording that was restored or remastered with AI tools can have it too.' })
  if (f.year) out.push({ text: `This recording was registered in ${f.year}.`, ...(f.deezer ? { source: 'Deezer', url: `https://www.deezer.com/track/${f.deezer}` } : {}) })
  if (f.listed) out.push({ text: 'The name is also on a public list of AI acts. That alone is never enough to flag a song.', source: 'The list', url: 'https://github.com/CennoxX/spotify-ai-blocker' })
  if (f.since && f.year && f.since < f.year) out.push({ text: `The artist’s page goes back to ${f.since}, so this could be a real musician using AI, or someone else with the same name.` })
  return out
}

/**
 * "Nothing suspicious in 5,676 songs." / "13 songs to review. 412 left to check."
 * `notHere`: flagged songs this Mac doesn't have (yet); with one, "nothing suspicious" isn't ours to say.
 */
export function aiMusicStatus(toReview: number, list: Pick<AiMusicList, 'checked' | 'toCheck'>, notHere = 0): string {
  const left = list.toCheck > 0 ? ` ${list.toCheck.toLocaleString('en-US')} left to check.` : ''
  if (toReview > 0) return `${toReview === 1 ? '1 song' : `${toReview.toLocaleString('en-US')} songs`} to review.${left}`
  if (list.checked === 0) return 'The first check hasn’t finished yet.'
  const songs = list.checked === 1 ? '1 song' : `${list.checked.toLocaleString('en-US')} songs`
  return notHere > 0 ? `${songs} checked.${left}` : `Nothing suspicious in ${songs}.${left}`
}
export const aiMusicKeptLine = (n: number): string => (n === 1 ? '1 song you kept' : `${n.toLocaleString('en-US')} songs you kept`)
