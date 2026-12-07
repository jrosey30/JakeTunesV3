/**
 * Time left in a per-iPod sync (Brief 269, reduced scope, Jake 2026-12-07).
 *
 * Step 0 found the only estimate was the set-up sheet's one line: the list's size over
 * 12 and 4 MB/s, conversion never counted (firstSyncEstimate). Gen 1's first sync said
 * 9–28 minutes and took 98, 87 of them converting.
 *
 * This reads only what already exists: the list's songs as the sync is handed them, the
 * iPod's format (the existing size-on-the-iPod rule, songBytesOnIpod), the engine's own
 * progress events, and how long this iPod's last syncs took, phase by phase. The engines,
 * the converters and the cache are untouched, and nothing is scanned.
 *
 * What it can't know, and how it leans: whether a song is already converted in the cache.
 * The events can't say (Step 0, finding 6), so before a sync has shown its pace every song
 * that isn't in the iPod's format counts as a conversion. Once the sync has done enough of
 * a step, its own pace takes over.
 */
import { songBytesOnIpod } from './ipod-listen-test.ts'
import type { IpodAudioProfile } from './ipod-audio-format.ts'

export type SyncCodec = 'mp3' | 'aac' | 'alac'

interface TrackLike { path?: unknown; fileSize?: unknown; duration?: unknown }

/** What the sync is about to do, from the songs it was handed. */
export interface SyncPlan {
  codec: SyncCodec
  songs: number
  /** On the iPod, in its format (songBytesOnIpod). */
  bytes: number
  /** Seconds of audio to convert, counting every song not already in the iPod's format. */
  convertSec: number
}

/** One finished sync of this iPod, phase by phase. Kept in the iPod's own state folder. */
export interface SyncTiming {
  at: string
  codec: SyncCodec
  /** The plan's averages, for the songs this run actually prepared. */
  songs: number
  convertSec: number
  prepareMs: number
  copied: number
  /** Estimated: the plan's average size × songs copied (no file is measured). */
  copyBytes: number
  copyMs: number
  tailMs: number
}

export const SYNC_TIMES_FILE = 'ipod-sync-times.json'
export const SYNC_TIMES_KEEP = 12

const LOSSLESS = new Set(['.flac', '.wav', '.wave', '.aif', '.aiff', '.alac'])

const extOf = (t: TrackLike): string => {
  const p = String(t.path ?? '').toLowerCase()
  const dot = p.lastIndexOf('.')
  return dot >= 0 ? p.slice(dot) : ''
}

const kbpsOf = (t: TrackLike): number => {
  const sec = (Number(t.duration) || 0) / 1000
  const size = Number(t.fileSize) || 0
  return sec > 0 && size > 0 ? (size * 8) / sec / 1000 : 0
}

/** Does this song get converted on its way to an iPod of this format? Unknown leans yes. */
export function needsConversion(t: TrackLike, codec: SyncCodec): boolean {
  const ext = extOf(t)
  if (codec === 'mp3') return ext !== '.mp3'
  if (codec === 'aac') {
    if (LOSSLESS.has(ext)) return true
    if (ext === '.m4a' || ext === '.mp4') { const k = kbpsOf(t); return k === 0 || k > 400 }
    return false
  }
  // ALAC iPods: FLAC and hi-res become 16-bit / 44.1 kHz ALAC; the rest go on as they are.
  return ext === '.flac' || kbpsOf(t) > 1700
}

/** The format a sync uses: the iPod's converting profile, else originals (ALAC iPods). */
export function syncCodec(profile: IpodAudioProfile | null): SyncCodec {
  return profile && profile.enabled && profile.codec !== 'alac' ? profile.codec : 'alac'
}

export function planSync(tracks: readonly TrackLike[], profile: IpodAudioProfile | null): SyncPlan {
  const codec = syncCodec(profile)
  let bytes = 0
  let convertSec = 0
  for (const t of tracks) {
    bytes += songBytesOnIpod(t, profile)
    if (needsConversion(t, codec)) convertSec += (Number(t.duration) || 0) / 1000
  }
  return { codec, songs: tracks.length, bytes, convertSec }
}

// ── Rates ────────────────────────────────────────────────────────────────────

/** A [fast, slow] pair: the range's two ends. */
type Span = [number, number]

export interface SyncRates {
  /** Seconds of wall time per second of audio converted. */
  convert: Span
  /** Bytes per second onto the card (fast end first). */
  copyBps: Span
  /** Check + song list + finish, seconds. */
  tailSec: Span
}

/**
 * With no history. Conversion: Gen 1's MP3s ran at ~8.3 s per ~4-minute song on the
 * MacBook (Dec 4); the AAC and ALAC encoders are unmeasured, so wider. Copy: the set-up
 * sheet's existing 12 and 4 MB/s.
 */
const DEFAULT_CONVERT: Record<SyncCodec, Span> = { mp3: [0.025, 0.045], aac: [0.02, 0.06], alac: [0.02, 0.06] }
const DEFAULT_COPY: Span = [12e6, 4e6]
const DEFAULT_TAIL: Span = [60, 240]
/** A prepare step faster than this per second of audio was mostly cache hits: no evidence of conversion speed. */
const CACHED_BELOW = 0.01

/** The median of this iPod's recent runs, with a fixed band around it. */
const band = (vals: number[], lo: number, hi: number): Span | null => {
  if (vals.length === 0) return null
  const v = [...vals].sort((a, b) => a - b)
  const m = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2
  return [m * lo, m * hi]
}

export function ratesFrom(history: readonly SyncTiming[], codec: SyncCodec): SyncRates {
  const recent = history.slice(-6)
  const conv = recent
    .filter((h) => h.codec === codec && h.convertSec >= 60)
    .map((h) => h.prepareMs / 1000 / h.convertSec)
    .filter((r) => r >= CACHED_BELOW)
  const copy = recent
    .filter((h) => h.copied >= 10 && h.copyMs >= 30_000 && h.copyBytes > 0)
    .map((h) => h.copyBytes / (h.copyMs / 1000))
  const tail = recent.filter((h) => h.tailMs > 0).map((h) => h.tailMs / 1000)
  return {
    convert: band(conv, 0.85, 1.2) ?? DEFAULT_CONVERT[codec],
    copyBps: band(copy, 1.15, 0.8) ?? DEFAULT_COPY,   // bytes per second: the fast end is the larger
    tailSec: band(tail, 0.8, 1.3) ?? DEFAULT_TAIL,
  }
}

// ── The running clock ────────────────────────────────────────────────────────

export interface ProgressEvent { phase: string; current: number; total: number; title: string }

export interface SyncClock {
  plan: SyncPlan
  rates: SyncRates
  startedAt: number
  /** `at`: the first prepare event; `loopAt`: the first of the per-song loop ("Preparing: …"). */
  prepare: { at: number; loopAt: number | null; current: number; total: number } | null
  copy: { at: number; current: number; total: number } | null
  tailAt: number | null
  /** The engine sent a song count for the prepare step: the songs this run is really for. */
  songs: number
}

export function startClock(plan: SyncPlan, rates: SyncRates, now: number): SyncClock {
  return { plan, rates, startedAt: now, prepare: null, copy: null, tailAt: null, songs: plan.songs }
}

const isRemoval = (title: string): boolean => /^(wiping|removing)/i.test(title)
/** The prepare step's per-song loop, counted against the run's song total. Its other lines
 *  (asking homemini, checking the card, fetching) count their own things and are only time. */
const isSongLoop = (title: string): boolean => /^(preparing|converting|skipped)\b/i.test(title)

/** Fold one engine event in. Pure; unknown phases change nothing. */
export function observe(c: SyncClock, e: ProgressEvent, now: number): SyncClock {
  if (e.phase === 'preflight' && !c.copy && !c.tailAt) {
    const p = c.prepare ?? { at: now, loopAt: null, current: 0, total: c.songs }
    if (!isSongLoop(e.title) || e.total <= 0) return { ...c, prepare: p }
    return { ...c, songs: e.total, prepare: { ...p, loopAt: p.loopAt ?? now, current: Math.max(p.current, e.current), total: e.total } }
  }
  if (e.phase === 'copy' && !c.tailAt) {
    if (isRemoval(e.title)) return c
    if (e.total <= 0) return c
    return { ...c, copy: { at: c.copy?.at ?? now, current: Math.max(0, e.current), total: e.total } }
  }
  if ((e.phase === 'verify' || e.phase === 'db') && c.copy && !c.tailAt) return { ...c, tailAt: now }
  return c
}

const add = (a: Span, b: Span): Span => [a[0] + b[0], a[1] + b[1]]
const scale = (k: number, s: Span): Span => [k * s[0], k * s[1]]

/** How far a step must be before its own pace is trusted over the plan. */
const PREPARE_TRUST = { songs: 10, ms: 30_000 }
const COPY_TRUST = { songs: 5, ms: 20_000 }

/** Seconds left, [soonest, latest]; null when there is nothing honest to say. */
export function timeLeft(c: SyncClock, now: number): Span | null {
  const { plan, rates } = c
  if (plan.songs <= 0) return null
  const perSongConvert = plan.convertSec / plan.songs
  const perSongBytes = plan.bytes / plan.songs
  const copySpan = (songs: number): Span => [songs * perSongBytes / rates.copyBps[0], songs * perSongBytes / rates.copyBps[1]]

  if (c.tailAt !== null) {
    const gone = (now - c.tailAt) / 1000
    if (gone >= rates.tailSec[1]) return null
    return [Math.max(0, rates.tailSec[0] - gone), rates.tailSec[1] - gone]
  }

  if (c.copy) {
    const { at, current, total } = c.copy
    const rest = Math.max(0, total - current)
    const ms = now - at
    const copyRest: Span = current >= COPY_TRUST.songs && ms >= COPY_TRUST.ms
      ? scale(rest * (ms / 1000) / current, [0.85, 1.2])
      : copySpan(rest)
    return add(copyRest, rates.tailSec)
  }

  // Before the copy: the rest of the prepare step, then every song copied (a swap copies
  // fewer; the copy step's own count corrects it), then the tail.
  const songs = c.songs
  let prepRest: Span
  if (c.prepare) {
    const { loopAt, current, total } = c.prepare
    const rest = Math.max(0, total - current)
    const ms = loopAt === null ? 0 : now - loopAt
    prepRest = current >= PREPARE_TRUST.songs && ms >= PREPARE_TRUST.ms
      ? scale(rest * (ms / 1000) / current, [0.85, 1.2])
      : scale(rest * perSongConvert, rates.convert)
  } else {
    prepRest = scale(songs * perSongConvert, rates.convert)
  }
  return add(add(prepRest, copySpan(songs)), rates.tailSec)
}

/** A span in words: "4–9 min", "6 min", "1–2½ hours", "a minute". `one`: a single figure, not a range. */
export function rangeWords(span: Span): { words: string; one: boolean } {
  const [lo, hi] = [Math.max(0, span[0]), Math.max(0, span[1])]
  if (hi < 90) return { words: 'a minute', one: true }
  const loM = lo / 60
  const hiM = hi / 60
  if (hiM <= 90) {
    const step = hiM <= 15 ? 1 : 5
    const a = Math.max(1, Math.floor(loM / step) * step)
    const b = Math.max(a, Math.ceil(hiM / step) * step)
    return a === b ? { words: `${b} min`, one: true } : { words: `${a}–${b} min`, one: false }
  }
  const half = (m: number, up: boolean): number => (up ? Math.ceil(m / 30) : Math.floor(m / 30)) / 2
  const hours = (h: number): string => {
    const whole = Math.floor(h)
    return h % 1 ? `${whole === 0 ? '' : whole}½` : String(whole)
  }
  const b = half(hiM, true)
  // Under an hour at the near end: minutes there ("40 min–2½ hours"), never "½–2½ hours".
  if (loM < 60) return { words: `${Math.max(1, Math.floor(loM / 5) * 5)} min–${hours(b)} hours`, one: false }
  const a = Math.min(b, half(loM, false))
  return a === b ? { words: `${hours(b)} hours`, one: true } : { words: `${hours(a)}–${hours(b)} hours`, one: false }
}

/** "12–18 min left", "about 6 min left"; null when there is nothing to say. */
export function leftLabel(span: Span | null): string | null {
  if (!span) return null
  const { words, one } = rangeWords(span)
  return `${one ? 'about ' : ''}${words} left`
}

/** No word from the sync for this long: the range is not shown (it would only be a guess). */
export const SYNC_STALL_MS = 120_000

/**
 * The bar's words at `now`, from the ends the last event worked out (epoch ms): the range
 * counts down between events, and goes away when the sync has said nothing for two
 * minutes or has run past the range's far end.
 */
export function liveLeftLabel(ends: readonly [number, number] | undefined, lastEventAt: number | undefined, now: number): string | null {
  if (!ends || lastEventAt === undefined) return null
  if (now - lastEventAt > SYNC_STALL_MS) return null
  if (ends[1] <= now) return null
  return leftLabel([(ends[0] - now) / 1000, (ends[1] - now) / 1000])
}

/** The set-up sheet's line for a first sync: the same rules as the bar, with no history yet. */
export function firstSyncWords(plan: SyncPlan): string | null {
  if (plan.songs <= 0 || plan.bytes <= 0) return null
  const span = timeLeft(startClock(plan, ratesFrom([], plan.codec), 0), 0)
  if (!span) return null
  return `It takes about ${rangeWords(span).words}. Keep the Mac awake.`
}

/** The finished run as a history entry; null when it never reached the copy (nothing to learn). */
export function timingOf(c: SyncClock, endedAt: number): SyncTiming | null {
  if (!c.prepare || !c.copy || c.tailAt === null) return null
  const songs = c.songs
  const perSongConvert = c.plan.songs > 0 ? c.plan.convertSec / c.plan.songs : 0
  const perSongBytes = c.plan.songs > 0 ? c.plan.bytes / c.plan.songs : 0
  return {
    at: new Date(endedAt).toISOString(),
    codec: c.plan.codec,
    songs,
    convertSec: Math.round(songs * perSongConvert),
    prepareMs: c.copy.at - c.prepare.at,
    copied: c.copy.total,
    copyBytes: Math.round(c.copy.total * perSongBytes),
    copyMs: c.tailAt - c.copy.at,
    tailMs: endedAt - c.tailAt,
  }
}

export function parseSyncTimes(raw: unknown): SyncTiming[] {
  if (!Array.isArray(raw)) return []
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
  return raw.filter((h): h is SyncTiming => !!h && typeof h === 'object'
    && ['mp3', 'aac', 'alac'].includes((h as SyncTiming).codec)
    && num((h as SyncTiming).songs) && num((h as SyncTiming).convertSec) && num((h as SyncTiming).prepareMs)
    && num((h as SyncTiming).copied) && num((h as SyncTiming).copyBytes) && num((h as SyncTiming).copyMs) && num((h as SyncTiming).tailMs))
}
