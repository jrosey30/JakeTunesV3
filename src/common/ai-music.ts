/**
 * Preferences › AI › AI Music (2027-01-01). Jake: "i also want a silent AI music detector that
 * flags any suspicious AI music for me to review and either keep or delete. should be in settings
 * somewhere."
 *
 * homemini listens to each new song once, in the background, and keeps the list; this is its shape
 * and the words on it. ⚠️ CONTRACT: JakeTunesMobile backend/src/routes/aiMusic.ts.
 */
import { isSongId } from './song-id.ts'

/** confirmed: the pattern and a public list agree. sure: the pattern alone, which a remix or a
 *  restored tape can have too, so its words never say the song is AI. listed, trace: a maybe. */
export const AI_MUSIC_WHYS = ['confirmed', 'sure', 'listed', 'trace'] as const
export type AiMusicWhy = (typeof AI_MUSIC_WHYS)[number]
export interface AiMusicFlag {
  id: number
  why: AiMusicWhy
  /** The year of the artist's oldest music, from before AI could make a song. */
  since?: number
  /** The artist is on a show's bill. */
  live?: true
}
export interface AiMusicList {
  /** Most certain first. */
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
  const flagged = (r.flagged as Array<Record<keyof AiMusicFlag, unknown> | null>)
    .filter((f): f is NonNullable<typeof f> => !!f && isSongId(f.id) && AI_MUSIC_WHYS.includes(f.why as AiMusicWhy))
    .map((f): AiMusicFlag => ({
      id: f.id as number, why: f.why as AiMusicWhy, ...(count(f.since) ? { since: count(f.since) } : {}), ...(f.live === true ? { live: true as const } : {}),
    }))
  return { flagged, kept: r.kept.filter(isSongId), checked: count(r.checked), toCheck: count(r.toCheck) }
}

export const AI_MUSIC_HEADING = 'AI Music'
export const AI_MUSIC_INTRO = 'New songs are checked in the background for a pattern AI music tools leave behind. A remix or remaster made with those tools can have it too, so listen first.'
export const AI_MUSIC_AWAY = 'Can’t get the list right now.'
export const AI_MUSIC_NOT_SAVED = 'Couldn’t save that. Try again when you’re back online.'

/** Why it's on the list, and what speaks against it. */
export function aiMusicWhyLine(f: Omit<AiMusicFlag, 'id'>): string {
  if (f.why === 'confirmed') return 'AI-made. It has the pattern, and a public list of AI acts has the name.'
  if (f.why === 'listed') return 'Faint AI pattern, and a public list of AI acts has the name.'
  if (f.why === 'trace') return 'Faint AI pattern'
  if (f.since) return `Clear AI pattern, but the artist has music from ${f.since}.`
  return f.live ? 'Clear AI pattern, but the artist plays live.' : 'Clear AI pattern'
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
