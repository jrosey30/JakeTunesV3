/**
 * Radio, the live instance (2026-12-13; Jake: "'jaketunes radio' should just
 * say 'Radio'"). The player is
 * jtRadioEngine.ts; this wires it to the window: homemini through the
 * 'jt-radio:*' IPC (main/ipc/jaketunes-radio-ipc.ts), plain <audio> elements on
 * the same ipod-audio:// path the library plays from (a song not on this Mac
 * streams from homemini, lossless), and the window's clock.
 *
 * The radio page (views/RadioView.tsx) tunes and turns it off; the bridge
 * (components/JakeTunesRadioBridge.tsx) follows Jake's volume and turns it off
 * when the library starts playing. While it is on, the toolbar pill is the
 * radio's (components/playback/RadioNowPlaying.tsx), and the pill's buttons,
 * Space, ⌘← ⌘→ and the media keys go through radioTransportNow below.
 */
import { useSyncExternalStore } from 'react'
import { createRadioEngine, type RadioAudio, type RadioSnapshot } from './jtRadioEngine.ts'
import { createLiveRadio, type LiveAudio, type LiveSnapshot } from './jtLiveRadio.ts'
import { radioLineup, liveStation, type RadioPreset, type RadioStationInfo } from '../common/jaketunes-radio.ts'
import { radioTransport, songOnAir, type RadioTransportAction } from '../common/radio-dial.ts'

let musicRoot: string | null = null

/** The breaks fetched last, so their memory is given back; more than can be on the air at once. */
const breakUrls: string[] = []
const KEPT_BREAKS = 6

/** A break's sound, from homemini. Asked each time: one recorded again keeps its key. */
async function breakUrl(key: string): Promise<string | null> {
  const bytes = await window.electronAPI.jtRadioVoice?.(key)
  if (!bytes) return null
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'audio/mp4' }))
  breakUrls.push(url)
  while (breakUrls.length > KEPT_BREAKS) URL.revokeObjectURL(breakUrls.shift()!)
  return url
}

const songRadio = createRadioEngine({
  fetchStation: async (id) => (await window.electronAPI.jtRadioStation?.(id)) ?? { ok: false, reason: 'unreachable' },
  makeAudio: () => new Audio() as unknown as RadioAudio,
  urlFor: async (row) => {
    if (row.voice) return breakUrl(row.voice)
    if (!row.path) return null
    if (musicRoot === null) musicRoot = await window.electronAPI.getMusicLibraryPath().catch(() => '')
    return 'ipod-audio://' + encodeURIComponent((musicRoot || '') + row.path.replace(/:/g, '/'))
  },
  now: () => Date.now(),
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (h) => window.clearTimeout(h),
})

/** The real stations (WFAN, the Mets, ESPN, WINS): an internet stream each (jtLiveRadio.ts). */
const liveRadio = createLiveRadio({
  makeAudio: () => new Audio() as unknown as LiveAudio,
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (h) => window.clearTimeout(h),
})

let lastSong: RadioSnapshot | null = null
let lastLive: LiveSnapshot | null = null
let joined: RadioSnapshot = songRadio.snapshot()

/** What every surface reads: the real station when one is on, else JakeTunes's. Kept while nothing changes. */
function joinedSnapshot(): RadioSnapshot {
  const song = songRadio.snapshot()
  const live = liveRadio.snapshot()
  if (song === lastSong && live === lastLive) return joined
  lastSong = song
  lastLive = live
  const s = liveStation(live.stationId)
  joined = s && live.status !== 'off'
    ? { stationId: s.id, station: { id: s.id, channel: s.channel, name: s.call }, status: live.status, track: null, live: s }
    : song
  return joined
}

/**
 * The radio, one for the whole window: JakeTunes's stations from homemini, and the real ones
 * (2026-12-21; Jake: "can we get the real radio stations on desktop"). Tuning one turns the other
 * off, so the two never sound together; every surface (the dial, the pill, the keys) goes through here.
 */
export const jtRadio = {
  snapshot: joinedSnapshot,
  subscribe(cb: () => void): () => void {
    const a = songRadio.subscribe(cb)
    const b = liveRadio.subscribe(cb)
    return () => { a(); b() }
  },
  /** A station by its id: a real one plays its stream, one of JakeTunes's plays from homemini. */
  async tune(stationId: string): Promise<void> {
    const s = liveStation(stationId)
    if (s) { songRadio.stop(); liveRadio.tune(s); return }
    liveRadio.stop()
    await songRadio.tune(stationId)
  },
  stop(): void {
    liveRadio.stop()
    songRadio.stop()
  },
  /** The song on the air, for the pill; a real station has no song to time. */
  clock(): { elapsedMs: number; durationMs: number } | null {
    return liveRadio.snapshot().stationId !== null ? null : songRadio.clock()
  },
  setVolume(v: number): void {
    songRadio.setVolume(v)
    liveRadio.setVolume(v)
  },
}

export function useJtRadio(): RadioSnapshot {
  return useSyncExternalStore(jtRadio.subscribe, jtRadio.snapshot)
}

// ── the stations homemini serves, asked once and kept for every surface ──

let stations: RadioStationInfo[] | null = null
let stationsAway = false
let asking: Promise<void> | null = null
const stationListeners = new Set<() => void>()
let stationsSnap: { stations: RadioStationInfo[] | null; away: boolean } = { stations: null, away: false }
const emitStations = (): void => {
  stationsSnap = { stations, away: stationsAway }
  for (const l of stationListeners) l()
}

/** Ask homemini for its stations (once at a time); the last answer stays until a new one. */
export function refreshRadioStations(): Promise<void> {
  if (asking) return asking
  asking = (async () => {
    const r = await window.electronAPI.jtRadioStations?.().catch(() => null)
    if (r?.ok) { stations = r.stations; stationsAway = false } else if (stations === null) stationsAway = true
    emitStations()
  })().finally(() => { asking = null })
  return asking
}

export function useRadioStations(): { stations: RadioStationInfo[] | null; away: boolean } {
  return useSyncExternalStore(
    (cb) => { stationListeners.add(cb); return () => { stationListeners.delete(cb) } },
    () => stationsSnap,
  )
}

/** The presets in the dial's order, the real stations among them, with homemini's own names where it serves them. */
export function radioPresetsNow(): RadioPreset[] {
  return radioLineup(stations ?? [])
}

/** The song "this song" means: the one on the air while the radio is on (none on a real station), else the library's. */
export function songPlayingNow(library: number | undefined): number | null {
  return songOnAir(jtRadio.snapshot(), library)
}

/**
 * The pill's play/pause, previous and next (and Space, ⌘← ⌘→, the media
 * keys) while the radio is on: play/pause is power, previous / next tune the
 * station before / after. True: the radio took it. False: the library's.
 * The library is already paused while the radio plays (one sound at a time),
 * so tuning here pauses nothing.
 */
export function radioTransportNow(action: RadioTransportAction): boolean {
  const snap = jtRadio.snapshot()
  const presets = radioPresetsNow()
  const place = presets.find((p) => p.id === snap.stationId || p.channel === snap.station?.channel)?.place ?? null
  const route = radioTransport(snap.stationId !== null, presets.filter((p) => p.served).map((p) => p.place), place, action)
  switch (route.to) {
    case 'library': return false
    case 'off': jtRadio.stop(); return true
    case 'stay': return true
    case 'tune': {
      const p = presets.find((x) => x.place === route.place)
      if (p?.served) void jtRadio.tune(p.id)
      return true
    }
  }
}
