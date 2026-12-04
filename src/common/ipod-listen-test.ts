/**
 * Five songs first, then the rest (Gen 1, 2026-12-04). Jake: "we learned lessons with indie
 * sleaze and the ipod nano gen 2... i want those applied to this too."
 *
 * The nano's squeak (Brief 265) went on 206 songs before anyone heard one. So an iPod whose songs
 * are converted (AAC or MP3) gets a small test sync first, and the rest wait for Jake's ears:
 *
 *   'before'  — the next Sync puts five test songs on, not the whole list.
 *   'listen'  — they are on the iPod. Sync waits until Jake says how they sound.
 *   'off'     — Jake said something sounded wrong. Nothing more goes on until that is fixed.
 *   'none'    — no test: the iPod keeps its songs as they are (ALAC), the format was already
 *               heard clean on this iPod (verifiedFormats), or it was synced in this format
 *               before this rule (IndieSleaze, 206 songs heard).
 *
 * "Clean" writes the format into the iPod's profile (verifiedFormats, Brief 265 Part 4: what the
 * physical iPod was proven to play), so the test never comes back for that format.
 *
 * Also here: what a list takes on an iPod in its own format (the set-up size check used to add up
 * the original files: "Gen 1 needs 17 GB; this iPod holds 10 GB", where 320k MP3s are ~6.6 GB).
 *
 * Pure: node --test loads it.
 */
import type { IpodAudioProfile } from './ipod-audio-format.ts'

export const LISTEN_TEST_SONGS = 5

/** The file in the iPod's own state dir that remembers the test. Main writes it; nothing else does. */
export const LISTEN_TEST_FILE = 'listen-test.json'

/**
 * A test sync about to run writes its record first, with syncedAt "pending:<when>", and ties it to
 * its sealed sync after. A pending record whose sync sealed counts as the test, so a record that
 * couldn't be tied never lets the whole list on unheard.
 */
export const LISTEN_TEST_PENDING = 'pending:'

export interface ListenTestRecord {
  /** The sealed sync that put the test songs on (its manifest's syncedAt), or LISTEN_TEST_PENDING + when. */
  syncedAt: string
  ids: number[]
  codec: 'aac' | 'mp3'
  kbps: number | null
  answer: 'clean' | 'off' | null
  answeredAt?: string
}

export function parseListenTest(raw: unknown): ListenTestRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.syncedAt !== 'string' || !r.syncedAt) return null
  if (r.codec !== 'aac' && r.codec !== 'mp3') return null
  const ids = Array.isArray(r.ids) ? r.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []
  const answer = r.answer === 'clean' || r.answer === 'off' ? r.answer : null
  const out: ListenTestRecord = { syncedAt: r.syncedAt, ids, codec: r.codec, kbps: Number(r.kbps) > 0 ? Number(r.kbps) : null, answer }
  if (typeof r.answeredAt === 'string') out.answeredAt = r.answeredAt
  return out
}

export type ListenTestState =
  | { kind: 'none' }
  | { kind: 'before'; format: string }
  | { kind: 'listen'; songs: number; format: string }
  | { kind: 'off'; format: string }

export interface ListenTestInput {
  profile: IpodAudioProfile | null
  /** The Original never gets one: it is ALAC, and it isn't set up through these steps. */
  primary: boolean
  /** The iPod's last sync, from its manifest (readLastSync). */
  last: { sealed: boolean; songs: number; at: string } | null
  test: ListenTestRecord | null
}

/** "320k MP3", "256k AAC". */
export function lossyFormatName(codec: 'aac' | 'mp3', kbps: number | null | undefined): string {
  return `${kbps ?? 256}k ${codec === 'mp3' ? 'MP3' : 'AAC'}`
}

/** Was the iPod's last sealed sync the test? Its own sync, or a pending record's (see LISTEN_TEST_PENDING). */
export function isTestSync(last: ListenTestInput['last'], test: ListenTestRecord | null): boolean {
  if (!last?.sealed || !test) return false
  // Pending only stands for the test until it's answered right (the answer ties it to its sync).
  return last.at === test.syncedAt || (test.syncedAt.startsWith(LISTEN_TEST_PENDING) && test.answer !== 'clean')
}

export function listenTestState(input: ListenTestInput): ListenTestState {
  const p = input.profile
  if (input.primary || !p || !p.enabled || p.codec === 'alac') return { kind: 'none' }
  const codec = p.codec
  if (p.verifiedFormats?.includes(codec)) return { kind: 'none' }
  const format = lossyFormatName(codec, p.kbps)
  const last = input.last
  const test = input.test && input.test.codec === codec ? input.test : null
  const lastIsTest = isTestSync(last, test)
  // Synced in this format before this rule, and not by the test: already heard.
  if (last?.sealed && !lastIsTest) return { kind: 'none' }
  if (lastIsTest && test) {
    if (test.answer === 'off') return { kind: 'off', format }
    if (test.answer === null) return { kind: 'listen', songs: last!.songs, format }
    return { kind: 'none' }
  }
  return { kind: 'before', format }
}

/** What Sync does in each state, in one line for a refusal (null = go ahead). */
export function listenTestSyncRefusal(state: ListenTestState, ipodName: string): string | null {
  if (state.kind === 'listen') return `Listen to the ${state.songs === 1 ? 'test song' : `${state.songs} test songs`} on ${ipodName} first, then say how they sound on this page.`
  if (state.kind === 'off') return `You said the test songs on ${ipodName} didn’t sound right. Nothing more goes on until that’s fixed.`
  return null
}

interface TrackLike { id?: unknown; path?: unknown; fileSize?: unknown; duration?: unknown }

const extOf = (t: TrackLike): string => {
  const p = String(t.path ?? '').toLowerCase()
  const dot = p.lastIndexOf('.')
  return dot >= 0 ? p.slice(dot) : ''
}
/** kbps from the file's size and length (the library's codec label is not trusted: 27 MP3s say 'alac'). */
const kbpsOf = (t: TrackLike): number => {
  const bytes = Number(t.fileSize) || 0
  const ms = Number(t.duration) || 0
  return bytes > 0 && ms > 0 ? (bytes * 8) / (ms / 1000) / 1000 : 0
}

/**
 * The five test songs, from the list itself, in list order where it doesn't matter, chosen so one
 * test hears each kind of file this iPod will get:
 *   the highest-bitrate song (a hi-res master, if the list has one: the nano's squeak case),
 *   an MP3 (goes on as it is), a lossy non-MP3 (an AAC, converted again for an MP3 iPod),
 *   then ordinary CD-quality lossless songs, then anything, until five.
 * Fewer than five when the list is shorter.
 */
export function pickListenTestSongs<T extends TrackLike>(tracks: readonly T[], n = LISTEN_TEST_SONGS): T[] {
  const picked: T[] = []
  const has = new Set<T>()
  const take = (t: T | undefined): void => { if (t && !has.has(t) && picked.length < n) { picked.push(t); has.add(t) } }
  const usable = tracks.filter((t) => Number(t.id) > 0)
  const byRate = usable.map((t) => ({ t, k: kbpsOf(t) }))
  // Highest bitrate (first in list order on a tie).
  let top: { t: T; k: number } | null = null
  for (const r of byRate) if (r.k > 0 && (!top || r.k > top.k)) top = r
  if (top && top.k > 400) take(top.t)
  take(usable.find((t) => extOf(t) === '.mp3'))
  take(byRate.find((r) => extOf(r.t) !== '.mp3' && r.k > 0 && r.k <= 400)?.t)
  for (const r of byRate) if (r.k > 400 && r.k <= 1700) take(r.t)
  for (const t of usable) take(t)
  return picked
}

/** Tags and the like on a converted file, per song. */
const CONVERTED_OVERHEAD_BYTES = 32 * 1024

/**
 * What one song takes on the iPod in its format: the original's size when it goes on as it is,
 * else its length at the profile's bitrate. 'mp3' converts every song that isn't an MP3; 'aac'
 * converts lossless songs (a lossy one goes on as it is, so never more than its own size).
 */
export function songBytesOnIpod(t: TrackLike, profile: IpodAudioProfile | null): number {
  const size = Number(t.fileSize) || 0
  if (!profile || !profile.enabled || profile.codec === 'alac') return size
  const ms = Number(t.duration) || 0
  if (ms <= 0) return size
  const converted = Math.round((ms / 1000) * (profile.kbps ?? 256) * 125) + CONVERTED_OVERHEAD_BYTES
  if (profile.codec === 'mp3') return extOf(t) === '.mp3' && size > 0 ? size : converted
  return size > 0 ? Math.min(size, converted) : converted
}

/** The list's size on the iPod (null when none of its songs is in the library). */
export function listBytesOnIpod(tracks: readonly TrackLike[], profile: IpodAudioProfile | null): number | null {
  let bytes = 0
  let found = 0
  for (const t of tracks) {
    const b = songBytesOnIpod(t, profile)
    if (b > 0) { bytes += b; found++ }
  }
  return found > 0 ? bytes : null
}
