/**
 * The real stations' player on the desktop (2026-12-21; Jake: "can we get the real radio stations
 * on desktop??? i dont like how theyre only on mobile"). One stream at a time, on a plain <audio>
 * element: the stations are internet streams (common/jaketunes-radio.ts LIVE_STATIONS), not songs
 * on a clock, so there is no plan, no break and no song.
 *
 * - Tuning makes a fresh element; the one before is paused and its address taken away, so its
 *   connection closes and nothing plays under the new one.
 * - "tuning" until the stream makes a sound, then "on".
 * - A stream that drops (an error, an end) or never makes a sound is tried again on a fresh
 *   connection, LIVE_RETRIES times; sound resets the count. Then "unreachable", and it stays quiet.
 * - Off: paused, the address taken away, every timer cleared.
 *
 * Pure: the element and the timers are passed in, so src/main/__tests__/radio-live-stations.test.ts
 * runs it with fakes. renderer/jtRadio.ts puts it behind the same `jtRadio` as JakeTunes's stations.
 */
import type { LiveStation } from '../common/jaketunes-radio.ts'

/** The bits of HTMLAudioElement the player uses. */
export interface LiveAudio {
  src: string
  volume: number
  preload: string
  play(): Promise<void>
  pause(): void
  load(): void
  removeAttribute(name: string): void
  addEventListener(type: string, fn: () => void): void
}

export interface LiveRadioDeps {
  makeAudio(): LiveAudio
  setTimer(fn: () => void, ms: number): number
  clearTimer(handle: number): void
}

export type LiveStatus = 'off' | 'tuning' | 'on' | 'unreachable'

export interface LiveSnapshot {
  stationId: string | null
  status: LiveStatus
}

/** A stream with no sound this long after it was asked for is tried again. */
export const LIVE_START_GIVE_UP_MS = 15_000
/** The wait before a dropped stream is asked for again. */
export const LIVE_RETRY_MS = 2_000
/** Fresh connections tried before the station is called unreachable. */
export const LIVE_RETRIES = 3

const OFF: LiveSnapshot = { stationId: null, status: 'off' }

export function createLiveRadio(deps: LiveRadioDeps) {
  let snap: LiveSnapshot = OFF
  const listeners = new Set<() => void>()
  let station: LiveStation | null = null
  let audio: LiveAudio | null = null
  let timer: number | null = null
  let tries = 0
  let volume = 1

  const set = (next: LiveSnapshot): void => {
    if (next.stationId === snap.stationId && next.status === snap.status) return
    snap = next
    for (const l of listeners) l()
  }

  const clearTimer = (): void => {
    if (timer !== null) { deps.clearTimer(timer); timer = null }
  }

  /** Let go of the element: paused, and its address taken away so the connection closes. */
  const release = (): void => {
    clearTimer()
    if (!audio) return
    const a = audio
    audio = null
    a.pause()
    a.removeAttribute('src')
    a.load()
  }

  const dropped = (a: LiveAudio): void => {
    if (a !== audio || !station) return
    release()
    if (tries >= LIVE_RETRIES) { set({ stationId: station.id, status: 'unreachable' }); return }
    tries++
    set({ stationId: station.id, status: 'tuning' })
    timer = deps.setTimer(() => { timer = null; connect() }, LIVE_RETRY_MS)
  }

  const connect = (): void => {
    if (!station) return
    const a = deps.makeAudio()
    audio = a
    a.preload = 'auto'
    a.volume = volume
    a.addEventListener('playing', () => {
      if (a !== audio || !station) return
      clearTimer()
      tries = 0
      set({ stationId: station.id, status: 'on' })
    })
    a.addEventListener('error', () => dropped(a))
    a.addEventListener('ended', () => dropped(a))
    a.src = station.url
    a.play().catch(() => dropped(a))
    timer = deps.setTimer(() => { timer = null; if (snap.status !== 'on') dropped(a) }, LIVE_START_GIVE_UP_MS)
  }

  return {
    snapshot: (): LiveSnapshot => snap,
    subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb) } },

    /** Turn a real station on. */
    tune(s: LiveStation): void {
      release()
      station = s
      tries = 0
      set({ stationId: s.id, status: 'tuning' })
      connect()
    },

    /** Off: the stream let go, every timer cleared. */
    stop(): void {
      release()
      station = null
      tries = 0
      set(OFF)
    },

    /** Jake's volume (the slider), 0…1. */
    setVolume(v: number): void {
      volume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : volume
      if (audio) audio.volume = volume
    },
  }
}

export type LiveRadio = ReturnType<typeof createLiveRadio>
