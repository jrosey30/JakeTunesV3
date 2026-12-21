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
  /** Ms of soft opening right before `in` that sounds under the end of what came before, at full level. */
  lead?: number
  /** Ms the song keeps sounding under the next one, fading out. */
  tail?: number
  /** dB to bring the song to the station's loudness. */
  gain?: number
  /** A break, not a song: a commercial, a station ID or the news, by its key. Its id is negative. */
  voice?: string
}

/** The keys homemini gives its breaks (`GET /api/radio/voice/:key`); a commercial's is `id-ads-…`. */
export const RADIO_BREAK_KEY = /^(id|news)-[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/

export interface RadioStationInfo {
  id: string
  channel: number
  name: string
  /** The station's logo, when homemini has one (http(s) or an image data: address). */
  logo?: string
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
  /** A break's key: it has no row in the library, only its sound on homemini. */
  voice?: string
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

/** Further than this from homemini's clock, the air goes back to the clock (JTRadioEngine.maxLeadMs). */
export const MAX_LEAD_MS = 3_600_000
/** A song behind the clock by more than this: the air waits for it (JTRadioEngine.followSlackMs). */
export const FOLLOW_SLACK_MS = 80

export interface RadioChange {
  /** The song that goes on the air next. */
  slot: RadioSlot
  /** How far ahead of homemini's clock the air runs from here (ms; behind is negative). */
  leadMs: number
  /** Where in its file it starts. */
  fileStartMs: number
}

/**
 * The song after `cur`, at the moment the air (homemini's clock plus `leadMs`)
 * is `airNowMs`. A song plays to its end, so the next one starts when it ends:
 * at its slot's end, or now when its file ran out early (`early`). Its slot may
 * start later (songs that can't play here passed over): the air moves to its
 * start, and the lead carries that difference, so every later song still keeps
 * its own length. Null: go back to the clock (nothing to play, the change came
 * after the next song was already over, or the air is over an hour off).
 *
 * ⚠️ TWIN: JakeTunesMobile ios JTRadioEngine.swift changeSong / slot(after:) /
 * fileMs (feat/home-radio, on Jake's phone; main's mix engine lays songs end to
 * end by the same rule).
 */
export function radioNextOnAir(doc: RadioStationDoc, cur: RadioSlot, airNowMs: number, leadMs: number,
  early: boolean, playable: (id: number) => boolean): RadioChange | null {
  const boundary = slotEnd(cur)
  const after = radioPosition(doc, 0, boundary, playable)
  if (!after) return null
  const n = after.slot
  const startsAt = early ? airNowMs : boundary
  const lead = leadMs + n.start - startsAt
  const airThen = airNowMs + (lead - leadMs)
  if (airThen >= slotEnd(n) || Math.abs(lead) > MAX_LEAD_MS) return null
  const fileStartMs = (n.in ?? 0) + (early ? 0 : Math.max(0, airThen - n.start))
  return { slot: n, leadMs: lead, fileStartMs }
}

/**
 * The lead after a look at the song playing: a song that fell behind where the
 * air says (a stall, a slow start) takes the air back with it, so the change
 * never cuts it short. Never forward.
 */
export function radioFollow(leadMs: number, expectedFileMs: number, heardFileMs: number): number {
  if (!Number.isFinite(heardFileMs) || !Number.isFinite(expectedFileMs)) return leadMs
  const lag = expectedFileMs - heardFileMs
  return lag > FOLLOW_SLACK_MS ? leadMs - lag : leadMs
}

/** The stations, in the phone's order (RadioScreen.lineup). */
export const RADIO_LINEUP: ReadonlyArray<RadioStationInfo> = [
  { channel: 1, id: 'top100', name: 'Top 100' },
  { channel: 2, id: 'plaid', name: 'Plaid Radio' },
  { channel: 3, id: 'classic-rock', name: 'Classic Rock' },
  { channel: 4, id: 'deep-cuts', name: 'Deep Cuts' },
  { channel: 5, id: 'ax', name: 'AX Radio' },
  { channel: 6, id: 'y2k', name: 'Y2K' },
  { channel: 7, id: 'indie-sleaze', name: 'Indie Sleaze' },
  { channel: 8, id: 'punk', name: 'Punk' },
  { channel: 9, id: 'twelve-inch', name: '12" Radio' },
  { channel: 10, id: 'one-hit-wonder', name: 'One Hit Wonder' },
  { channel: 11, id: 'rocksurgence', name: 'Rocksurgence' },
  { channel: 12, id: 'random', name: 'Random Radio' },
  { channel: 13, id: 'justification', name: 'Justification' },
]

/**
 * Each station's place on the dial, by channel: the number on its own sticker (2026-12-16,
 * Jake: "assign each station its respective FM number"); all FM (2026-12-17, "One hit wonders shouldn't be AM"). TWIN of the phone's RadioDial.numbers.
 */
export const RADIO_NUMBERS: Readonly<Record<number, { number: string; band: 'FM' | 'AM' }>> = {
  1: { number: '100.0', band: 'FM' },
  2: { number: '91.2', band: 'FM' },
  3: { number: '103.8', band: 'FM' },
  4: { number: '88.2', band: 'FM' },
  5: { number: '137.5', band: 'FM' },
  6: { number: '102.4', band: 'FM' },
  7: { number: '95.4', band: 'FM' },
  8: { number: '89.8', band: 'FM' },
  9: { number: '106.0', band: 'FM' },
  10: { number: '111.1', band: 'FM' },
  11: { number: '330.9', band: 'FM' },
  12: { number: '107.8', band: 'FM' },
  13: { number: '112.4', band: 'FM' },
}

/** A name without the number it is shown beside: "WAXB 137.5 FM" is "WAXB". */
export function radioShortName(name: string, channel: number): string {
  const n = RADIO_NUMBERS[channel]
  return (n && name.replace(` ${n.number} ${n.band}`, '')) || name
}

export interface RadioPreset extends RadioStationInfo {
  /** Where it sits on the dial, 1 (left) to the last: FM low to high, then AM. */
  place: number
  number: string
  band: 'FM' | 'AM'
  /** homemini serves it (or, for a real station, it streams from the internet), so it tunes. */
  served: boolean
  /** A real station: it plays from its own stream, not from homemini. */
  live?: LiveStation
}

/** A real station on the dial. */
export interface LiveStation {
  /** Its id on the dial; never one of homemini's station ids. */
  id: string
  /** Its place in the lineup's channel numbers, past JakeTunes's own. */
  channel: number
  /** What the dial and the presets call it. */
  call: string
  /** What it is: the pill's second line. */
  name: string
  number: string
  band: 'FM' | 'AM'
  url: string
}

/**
 * The real stations (2026-12-21; Jake: "can we get the real radio stations on desktop??? i dont like
 * how theyre only on mobile"). TWIN of the phone's FMRadioEngine.builtInStations and homemini's
 * routes/fm.ts: the same four, the same numbers. They stream from the internet, so they play with
 * homemini away. WINS plays its direct AAC stream: the phone's address is HLS, which an <audio>
 * element can't play.
 */
export const LIVE_STATIONS: ReadonlyArray<LiveStation> = [
  { id: 'live-wfan', channel: 101, call: 'WFAN', name: 'Sports Radio', number: '101.9', band: 'FM', url: 'https://live.amperwave.net/direct/audacy-wfanamaac-imc' },
  { id: 'live-mets', channel: 102, call: 'Mets Radio', name: 'New York Mets', number: '88.0', band: 'FM', url: 'https://live.amperwave.net/direct/audacy-metsradioaac-imc' },
  { id: 'live-wins', channel: 103, call: 'WINS', name: 'All News', number: '1010', band: 'AM', url: 'https://live.amperwave.net/direct/audacy-winsamaac-imc' },
  { id: 'live-wepn', channel: 104, call: 'WEPN', name: 'ESPN New York', number: '98.7', band: 'FM', url: 'https://stream.abacast.net/direct/goodkarma-wepnamaac-ibc' },
]

/** The real station with this id, or null. */
export function liveStation(id: string | null | undefined): LiveStation | null {
  return LIVE_STATIONS.find((s) => s.id === id) ?? null
}

/** Every stop on the dial: JakeTunes's stations and the real ones. */
export const DIAL_STOPS = RADIO_LINEUP.length + LIVE_STATIONS.length

/** Every station in the dial's order, the real ones among them by their numbers; one homemini serves takes its id and name by channel (RadioScreen.presets). */
export function radioLineup(served: readonly RadioStationInfo[]): RadioPreset[] {
  const byChannel = new Map<number, RadioStationInfo>()
  for (const s of served) if (!byChannel.has(s.channel)) byChannel.set(s.channel, s)
  const ours: RadioPreset[] = RADIO_LINEUP.map((slot) => {
    const s = byChannel.get(slot.channel)
    const dial = { place: 0, ...RADIO_NUMBERS[slot.channel] }
    if (!s) return { ...slot, ...dial, name: radioShortName(slot.name, slot.channel), served: false }
    const p: RadioPreset = { channel: slot.channel, id: s.id, ...dial, name: radioShortName(s.name, slot.channel), served: true }
    if (s.logo) p.logo = s.logo
    return p
  })
  const real: RadioPreset[] = LIVE_STATIONS.map((s) => ({
    channel: s.channel, id: s.id, name: s.call, place: 0, number: s.number, band: s.band, served: true, live: s,
  }))
  const at = (p: RadioPreset): number => Number(p.number) + (p.band === 'AM' ? 10_000 : 0)
  return [...ours, ...real].sort((a, b) => at(a) - at(b)).map((p, i) => ({ ...p, place: i + 1 }))
}

/** The display's four digit cells, a point lit after the one it follows: "88.2" is [" ", "8", "8.", "2"]. */
export function radioDigits(number: string | null | undefined): string[] {
  const cells = number ? number.match(/\d\.?/g) ?? [] : ['-', '-']
  return [...Array<string>(Math.max(0, 4 - cells.length)).fill(' '), ...cells]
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

const LOGO_ADDRESS = /^(https?:\/\/|data:image\/)/i

function parseStation(v: unknown): RadioStationInfo | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id || typeof v.name !== 'string') return null
  const channel = num(v.channel)
  if (channel === null) return null
  const out: RadioStationInfo = { id: v.id, channel, name: v.name }
  if (typeof v.logo === 'string' && LOGO_ADDRESS.test(v.logo)) out.logo = v.logo
  return out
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
  const inMs = num(v.in), lead = num(v.lead), tail = num(v.tail), gain = num(v.gain)
  if (inMs !== null) out.in = inMs
  if (lead !== null && lead > 0) out.lead = Math.min(lead, inMs ?? 0)
  if (tail !== null) out.tail = tail
  if (gain !== null) out.gain = gain
  if (typeof v.voice === 'string' && RADIO_BREAK_KEY.test(v.voice)) out.voice = v.voice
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
  const slots = body.slots.map(parseSlot).filter((s): s is RadioSlot => s !== null)
  // A break shows the station's name, as on the phone (RadioSlot.breakTrack).
  const breaks = slots.filter((s) => s.voice).map((s): RadioTrackRow =>
    ({ id: s.id, title: station.name, artist: 'JakeTunes Radio', album: '', duration: s.dur, voice: s.voice }))
  return {
    station,
    serverNow,
    crate: { day: typeof body.crate.day === 'string' ? body.crate.day : '', ids },
    slots,
    tracks: [...body.tracks.map(parseRow).filter((t): t is RadioTrackRow => t !== null), ...breaks],
  }
}
