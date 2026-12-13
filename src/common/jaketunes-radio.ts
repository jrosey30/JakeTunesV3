/**
 * JakeTunes Radio on the desktop (2026-12-13; Jake: "jaketunes radio enters
 * jaketunes under full sets in side bar"). homemini plans each station: a crate
 * of songs and a rotation of slots back to back on ONE clock
 * (`GET /api/radio/:id`, JakeTunesMobile backend/src/routes/radio.ts). The
 * radio is live: what plays is what that clock says is on, so every device
 * hears the same thing. Everything here is pure: the station's answers read,
 * which song is on and where in it, and the level a song plays at.
 *
 * ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/RadioSchedule.swift
 * (RadioClock.position, its fallback loop and fnv) and RadioMix.swift (gain
 * held to -12…+6 dB, a tail's straight line down).
 */

export interface RadioSlot {
  id: number
  /** Epoch ms the song starts, on homemini's clock. */
  start: number
  /** Ms until the next song starts. */
  dur: number
  /** Ms into the file the slot starts (leading silence skipped). */
  in?: number
  /** Ms the song keeps sounding under the next one, fading out. */
  tail?: number
  /** dB to bring the song to the station's loudness. */
  gain?: number
}

export interface RadioStationInfo {
  id: string
  channel: number
  name: string
}

/** A full library row as homemini serves it (/api/tracks shape); the fields read here. */
export interface RadioTrackRow {
  id: number
  title: string
  artist: string
  album: string
  /** ms */
  duration: number
  path?: string
  artworkHash?: string
}

export interface RadioStationDoc {
  station: RadioStationInfo
  /** homemini's clock when it answered (epoch ms). */
  serverNow: number
  crate: { day: string; ids: number[] }
  slots: RadioSlot[]
  /** Rows for every crate and slot id. */
  tracks: RadioTrackRow[]
}

export interface RadioPosition {
  trackId: number
  /** Ms since the slot started on the clock. */
  offsetMs: number
  /** The next three songs, for fetching ahead (never shown). */
  upcoming: number[]
  upcomingSlots: RadioSlot[]
  /** Where to read the file now: the slot's `in` plus `offsetMs`. */
  fileOffsetMs: number
  gainDb: number
  /** Clock ms until the next song starts. */
  msToNext: number
  /** How long this song sounds under the next one. */
  tailMs: number
  slot: RadioSlot
}

/** What the desktop's IPC answers (main/jaketunes-radio-client.ts). */
export type RadioMiss = { ok: false; reason: 'unreachable' | 'unknown' | 'bad-answer' }
export type RadioStationsResult = { ok: true; stations: RadioStationInfo[] } | RadioMiss
export type RadioStationResult = { ok: true; doc: RadioStationDoc } | RadioMiss

/** Under this much left, tuning in starts the next song instead. */
export const TUNE_IN_TAIL_MS = 1_000
/** homemini is asked again this often while a station is on… */
export const REFETCH_EVERY_MS = 30 * 60_000
/** …and whenever less than this much of the plan is left. */
export const PLANNED_FLOOR_MS = 2 * 3_600_000

/** homemini's clock minus this device's, when the answer arrived. */
export function clockOffsetMs(serverNow: number, receivedAtDeviceMs: number): number {
  return serverNow - receivedAtDeviceMs
}

/** FNV-1a 64 over the UTF-8 bytes: stable on every device (Swift's RadioClock.fnv). */
export function fnv1a64(s: string): bigint {
  let h = 14695981039346656037n
  for (const b of new TextEncoder().encode(s)) h = ((h ^ BigInt(b)) * 1099511628211n) & 0xFFFFFFFFFFFFFFFFn
  return h
}

const slotEnd = (s: RadioSlot): number => s.start + s.dur

/**
 * Past the end of homemini's schedule: the crate in order, from a start fixed
 * by the station and the crate's day, so every device that is cut off the same
 * way plays the same thing.
 */
function appendFallback(timeline: RadioSlot[], doc: RadioStationDoc, lengths: Map<number, number>,
  until: number, playable: (id: number) => boolean): void {
  const loop = doc.crate.ids.filter((id) => (lengths.get(id) ?? 0) > 0 && playable(id))
  if (loop.length === 0) return
  const last = timeline[timeline.length - 1]
  let at = last ? slotEnd(last) : doc.serverNow
  if (at > until) return
  const lastScheduled = doc.slots[doc.slots.length - 1]?.id
  let i: number
  const k = last && timeline.length > doc.slots.length ? loop.indexOf(last.id) : -1
  if (k >= 0) {
    i = k + 1
  } else {
    i = Number(fnv1a64(`${doc.station.id}|${doc.crate.day}`) % BigInt(loop.length))
    if (loop.length > 1 && loop[i] === lastScheduled) i += 1
  }
  while (at <= until) {
    const id = loop[i % loop.length]
    const dur = lengths.get(id)!
    timeline.push({ id, start: at, dur })
    at += dur
    i += 1
  }
}

/**
 * What is on at `deviceNowMs + clockOffsetMs`: the first playable song whose
 * slot hasn't ended, how far into it, and the three after it. Null when
 * nothing can play.
 */
export function radioPosition(doc: RadioStationDoc, clockOffset: number, deviceNowMs: number,
  playable: (id: number) => boolean): RadioPosition | null {
  const now = deviceNowMs + clockOffset
  const lengths = new Map<number, number>()
  for (const t of doc.tracks) if (!lengths.has(t.id)) lengths.set(t.id, t.duration)
  const timeline = doc.slots.slice()
  appendFallback(timeline, doc, lengths, now, playable)

  const at = timeline.findIndex((s) => now < slotEnd(s))
  if (at < 0) return null
  let index = at
  let offset = now - timeline[at].start
  if (timeline[at].dur - offset < TUNE_IN_TAIL_MS || !playable(timeline[at].id)) {
    index = at + 1
    offset = 0
  }
  const extend = (): boolean => {
    const before = timeline.length
    const last = timeline[timeline.length - 1]
    appendFallback(timeline, doc, lengths, (last ? slotEnd(last) : now) + 1, playable)
    return timeline.length > before
  }
  // Past anything unplayable, extending the loop if the schedule runs out.
  for (;;) {
    if (index >= timeline.length && !extend()) return null
    if (playable(timeline[index].id)) break
    index += 1
    offset = 0
  }
  const upcoming: number[] = []
  const upcomingSlots: RadioSlot[] = []
  for (let j = index + 1; upcoming.length < 3; j++) {
    if (j >= timeline.length && !extend()) break
    if (playable(timeline[j].id)) { upcoming.push(timeline[j].id); upcomingSlots.push(timeline[j]) }
  }
  const slot = timeline[index]
  return {
    trackId: slot.id,
    offsetMs: offset,
    upcoming,
    upcomingSlots,
    fileOffsetMs: (slot.in ?? 0) + offset,
    gainDb: slot.gain ?? 0,
    msToNext: slot.dur - offset,
    tailMs: slot.tail ?? 0,
    slot,
  }
}

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0)

/** A slot's gain as a level, held to -12…+6 dB like the phone. */
export function radioGainLinear(db: number): number {
  if (!Number.isFinite(db)) return 1
  return Math.pow(10, Math.min(6, Math.max(-12, db)) / 20)
}

/** What the radio's <audio> element is set to: Jake's volume times the slot's
 *  gain times a tail's fade. An element can't go over 1, so a gain above 0 dB
 *  only counts while there is room under Jake's volume. */
export function radioElementVolume(userVolume: number, gainDb: number, fade = 1): number {
  return clamp01(clamp01(userVolume) * radioGainLinear(gainDb) * clamp01(fade))
}

/** A tail's level `elapsedMs` after the next song started: a straight line to nothing. */
export function tailLevel(elapsedMs: number, tailMs: number): number {
  if (tailMs <= 0) return 0
  return clamp01(1 - elapsedMs / tailMs)
}

/** Ask homemini again: every half hour, or when the plan is running out. */
export function refetchDue(doc: RadioStationDoc, clockNowMs: number, fetchedAtDeviceMs: number, deviceNowMs: number): boolean {
  if (deviceNowMs - fetchedAtDeviceMs >= REFETCH_EVERY_MS) return true
  const last = doc.slots[doc.slots.length - 1]
  return !last || slotEnd(last) - clockNowMs < PLANNED_FLOOR_MS
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

function parseStation(v: unknown): RadioStationInfo | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id || typeof v.name !== 'string') return null
  const channel = num(v.channel)
  return channel === null ? null : { id: v.id, channel, name: v.name }
}

/** `GET /api/radio/stations`. Null when the answer isn't one. */
export function parseRadioStations(body: unknown): RadioStationInfo[] | null {
  if (!isObj(body) || !Array.isArray(body.stations)) return null
  return body.stations.map(parseStation).filter((s): s is RadioStationInfo => s !== null)
}

/** The presets, in channel order. */
export function presetsInOrder(stations: readonly RadioStationInfo[]): RadioStationInfo[] {
  return stations.slice().sort((a, b) => a.channel - b.channel)
}

function parseSlot(v: unknown): RadioSlot | null {
  if (!isObj(v)) return null
  const id = num(v.id), start = num(v.start), dur = num(v.dur)
  if (id === null || start === null || dur === null) return null
  const out: RadioSlot = { id, start, dur }
  const inMs = num(v.in), tail = num(v.tail), gain = num(v.gain)
  if (inMs !== null) out.in = inMs
  if (tail !== null) out.tail = tail
  if (gain !== null) out.gain = gain
  return out
}

function parseRow(v: unknown): RadioTrackRow | null {
  if (!isObj(v)) return null
  const id = num(v.id)
  if (id === null) return null
  const s = (x: unknown): string => (typeof x === 'string' ? x : '')
  const out: RadioTrackRow = { id, title: s(v.title), artist: s(v.artist), album: s(v.album), duration: num(v.duration) ?? 0 }
  if (typeof v.path === 'string' && v.path) out.path = v.path
  if (typeof v.artworkHash === 'string' && v.artworkHash) out.artworkHash = v.artworkHash
  return out
}

/** `GET /api/radio/:id`. Null when the answer isn't one. */
export function parseRadioStationDoc(body: unknown): RadioStationDoc | null {
  if (!isObj(body)) return null
  const station = parseStation(body.station)
  const serverNow = num(body.serverNow)
  if (!station || serverNow === null || typeof body.serverNow !== 'number') return null
  if (!isObj(body.crate) || !Array.isArray(body.slots) || !Array.isArray(body.tracks)) return null
  const ids = Array.isArray(body.crate.ids) ? body.crate.ids.map(num).filter((n): n is number => n !== null) : []
  return {
    station,
    serverNow,
    crate: { day: typeof body.crate.day === 'string' ? body.crate.day : '', ids },
    slots: body.slots.map(parseSlot).filter((s): s is RadioSlot => s !== null),
    tracks: body.tracks.map(parseRow).filter((t): t is RadioTrackRow => t !== null),
  }
}
