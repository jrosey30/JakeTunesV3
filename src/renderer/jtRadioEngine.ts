/**
 * JakeTunes Radio's player on the desktop (2026-12-13). A station is live: what
 * plays is what homemini's clock says is on (common/jaketunes-radio.ts
 * radioPosition), tuned in mid-song. From there the songs follow each other by
 * the phone's rules (radioNextOnAir, radioFollow; ⚠️ TWIN: JakeTunesMobile
 * JTRadioEngine.swift on feat/home-radio), so the desktop and the iPhone tuned
 * to one station play the same song at the same place:
 *   - a song plays to its end: one that fell behind (a stall, a slow start)
 *     takes the air back with it, and the station waits for it;
 *   - a file that runs out early starts the next song at once;
 *   - a song that can't play here is passed over, and the next starts when the
 *     last one ends, keeping its own length;
 *   - the air runs that much ahead of (or behind) the clock from then on, and
 *     goes back to the clock when the next song would already be over, when
 *     it is an hour off, or when nothing loaded in time.
 * At a change the old song fades under the next for its `tail`, and the next
 * one's soft opening (its `lead`) already sounds under the old one's end. The
 * next song is fetched ahead on its own element, waiting at its first sound.
 *
 * Its own <audio> elements, never the library's player (hooks/useAudio.ts):
 * nothing here touches the queue, Now Playing, play counts, lastPlayed, the
 * listening history or homemini's play log, so a radio song is never a play
 * (Jake's rule, 2026-12-11). The phone's radio does the same.
 * Between songs homemini also plans breaks (commercials, station IDs, the news):
 * slots like any other, whose sound comes from homemini (`row.voice`). One that
 * can't be fetched is passed over like a song.
 * No skipping, no seeking, no queue: tune, or turn it off.
 *
 * Pure of the DOM: elements, the clock, timers and homemini are passed in, so
 * it runs under node:test (src/main/__tests__/jaketunes-radio-engine.test.ts).
 * The live instance is renderer/jtRadio.ts.
 */
import {
  radioPosition, radioNextOnAir, radioFollow, clockOffsetMs, radioElementVolume, tailLevel, refetchDue,
  type RadioSlot, type RadioStationDoc, type RadioStationInfo, type RadioStationResult, type RadioTrackRow,
  type LiveStation,
} from '../common/jaketunes-radio.ts'

/** The bits of HTMLAudioElement the radio uses. */
export interface RadioAudio {
  src: string
  currentTime: number
  volume: number
  preload: string
  readonly duration: number
  readonly ended: boolean
  play(): Promise<void>
  pause(): void
  load(): void
  removeAttribute(name: string): void
  addEventListener(type: string, fn: () => void, opts?: { once?: boolean }): void
}

export interface RadioEngineDeps {
  fetchStation(id: string): Promise<RadioStationResult>
  makeAudio(): RadioAudio
  /** The address the song plays from (null: it can't play here). */
  urlFor(row: RadioTrackRow): Promise<string | null>
  now(): number
  setTimer(fn: () => void, ms: number): number
  clearTimer(handle: number): void
}

export type RadioStatus = 'off' | 'tuning' | 'on' | 'unreachable' | 'nothing'

export interface RadioSnapshot {
  stationId: string | null
  station: RadioStationInfo | null
  status: RadioStatus
  /** The song on now. */
  track: RadioTrackRow | null
  /** A real station is on (renderer/jtRadio.ts): its stream, not a song from homemini. */
  live?: LiveStation
}

/** A song that hasn't loaded in this long is passed over. */
export const LOAD_GIVE_UP_MS = 20_000
/** The longest wait between two looks at the song playing (the phone's 0.1 s step). */
const STEP_MS = 100
/** A break homemini didn't have is asked for again this often while the song before it plays… */
const BREAK_RETRY_MS = 10_000
/** …until this close to its turn. */
const BREAK_RETRY_FLOOR_MS = 5_000
/** How often, while on, the plan's age is looked at. */
const PLAN_LOOK_MS = 60_000
/** Closer than this to where it should be, an element is left where it is. */
const SEEK_SLACK_S = 0.25
/** A song whose soft opening is already sounding is never set back or forward by its change: the air follows it. */
const LEADING_SLACK_S = 8
/** The most of a song's soft opening that plays under music (homemini's marks.ts LEAD_UNDER_MUSIC_MS). */
const LEAD_UNDER_MUSIC_MS = 1_200

interface Deck {
  slot: RadioSlot
  row: RadioTrackRow
  audio: RadioAudio
  /** true once it can play from its place; false when it can't. */
  ready: Promise<boolean>
  /** It is making its song: the air may follow it (the phone's `following`). */
  following: boolean
  /** Sounding: the steps may change songs. */
  live: boolean
  /** Its soft opening is sounding under the one on the air. */
  leading: boolean
  /** homemini had nothing for it (as against a sound that won't play). */
  missing: boolean
}

const OFF: RadioSnapshot = { stationId: null, station: null, status: 'off', track: null }

export function createRadioEngine(deps: RadioEngineDeps) {
  let snap: RadioSnapshot = OFF
  const listeners = new Set<() => void>()
  /** Bumped by every tune, rejoin and stop: an answer for an older one is dropped. */
  let gen = 0
  let doc: RadioStationDoc | null = null
  let offset = 0
  /** How far ahead of homemini's clock this Mac's air is running (ms). */
  let leadMs = 0
  let fetchedAt = 0
  let refetching = false
  let current: Deck | null = null
  let next: Deck | null = null
  let fades: Array<{ deck: Deck; startedAt: number; tailMs: number }> = []
  let stepTimer: number | null = null
  let planTimer: number | null = null
  let breakTimer: number | null = null
  /** Breaks homemini didn't have, asked for again while `current` plays. */
  let missing: Deck[] = []
  const failed = new Set<number>()
  let userVolume = 1

  const set = (patch: Partial<RadioSnapshot>): void => {
    snap = { ...snap, ...patch }
    for (const l of listeners) l()
  }
  /** Where the air is on the slots' clock: homemini's clock plus the lead. */
  const airNow = (): number => deps.now() + offset + leadMs
  const rowOf = (id: number): RadioTrackRow | undefined => doc?.tracks.find((t) => t.id === id)
  const playable = (id: number): boolean => {
    const row = rowOf(id)
    return !failed.has(id) && !!(row?.path || row?.voice)
  }
  const volumeOf = (slot: RadioSlot, fade = 1): number => radioElementVolume(userVolume, slot.gain ?? 0, fade)
  /** Where the file should be for a slot at the air's moment (ms), never before its `in`. */
  const fileMs = (slot: RadioSlot): number => (slot.in ?? 0) + Math.max(0, airNow() - slot.start)
  /** Where the file's first sound is: its soft opening, when it has one. */
  const leadsFrom = (slot: RadioSlot): number => Math.max(0, (slot.in ?? 0) - (slot.lead ?? 0))
  const sameSlot = (a: RadioSlot, b: RadioSlot): boolean => a.id === b.id && a.start === b.start

  function release(deck: Deck | null): void {
    if (!deck) return
    deck.live = false
    try { deck.audio.pause() } catch { /* already gone */ }
    try { deck.audio.removeAttribute('src'); deck.audio.load() } catch { /* already gone */ }
  }

  function clearTimers(): void {
    for (const h of [stepTimer, planTimer, breakTimer]) if (h !== null) deps.clearTimer(h)
    stepTimer = planTimer = breakTimer = null
    missing = []
  }

  function teardown(): void {
    clearTimers()
    release(current)
    release(next)
    for (const f of fades) release(f.deck)
    current = next = null
    fades = []
  }

  /** An element for `slot`, loading; it waits at the slot's start (`in`). */
  function openDeck(slot: RadioSlot): Deck {
    const row = rowOf(slot.id)!
    const audio = deps.makeAudio()
    audio.preload = 'auto'
    const deck: Deck = { slot, row, audio, ready: Promise.resolve(false), following: false, live: false, leading: false, missing: false }
    deck.ready = new Promise<boolean>((resolve) => {
      let done = false
      const finish = (ok: boolean): void => {
        if (done) return
        done = true
        if (giveUp !== null) deps.clearTimer(giveUp)
        if (!ok) failed.add(slot.id)
        resolve(ok)
      }
      const giveUp: number | null = deps.setTimer(() => finish(false), LOAD_GIVE_UP_MS)
      audio.addEventListener('loadedmetadata', () => {
        try { if (slot.in) audio.currentTime = leadsFrom(slot) / 1000 } catch { /* not seekable yet: the start sets it */ }
        finish(true)
      }, { once: true })
      audio.addEventListener('error', () => finish(false), { once: true })
      void deps.urlFor(row).then((url) => { if (url) audio.src = url; else { deck.missing = true; finish(false) } }, () => { deck.missing = true; finish(false) })
    })
    return deck
  }

  /** Start the element at `atMs` into its file; the air follows it once it is there. */
  function sound(deck: Deck, atMs: number): void {
    const t = atMs / 1000
    deck.following = false
    deck.live = true
    if (Math.abs(deck.audio.currentTime - t) > (deck.leading ? LEADING_SLACK_S : SEEK_SLACK_S)) {
      try {
        deck.audio.addEventListener('seeked', () => { deck.following = true }, { once: true })
        deck.audio.currentTime = t
      } catch { deck.following = true }
    } else {
      deck.following = true
    }
    deck.audio.volume = volumeOf(deck.slot)
    void deck.audio.play().catch(() => { /* a later src change aborts it: nothing to do */ })
  }

  /** The file is already over at `atMs` (a file shorter than its slot). */
  const pastItsEnd = (deck: Deck, atMs: number): boolean =>
    Number.isFinite(deck.audio.duration) && deck.audio.duration > 0 && atMs >= deck.audio.duration * 1000

  function stepFades(): void {
    const t = deps.now()
    fades = fades.filter((f) => {
      const level = tailLevel(t - f.startedAt, f.tailMs)
      if (level <= 0) { release(f.deck); return false }
      f.deck.audio.volume = volumeOf(f.deck.slot, level)
      return true
    })
  }

  function fadeOut(deck: Deck): void {
    const tailMs = deck.slot.tail ?? 0
    if (tailMs <= 0) { release(deck); return }
    fades.push({ deck, startedAt: deps.now(), tailMs })
  }

  function adopt(d: RadioStationDoc): void {
    doc = d
    offset = clockOffsetMs(d.serverNow, deps.now())
    fetchedAt = deps.now()
    set({ station: d.station })
  }

  /** Ask homemini for a fresh plan when it is due; the old one plays on meanwhile. */
  function refreshIfDue(g: number): void {
    if (!doc || refetching || !snap.stationId || !refetchDue(doc, deps.now() + offset, fetchedAt, deps.now())) return
    refetching = true
    const id = snap.stationId
    void deps.fetchStation(id).then((r) => { if (g === gen && r.ok) adopt(r.doc) }, () => { /* keep the plan we have */ })
      .finally(() => { refetching = false })
  }

  function lookAtPlan(g: number): void {
    planTimer = null
    if (g !== gen) return
    refreshIfDue(g)
    planTimer = deps.setTimer(() => lookAtPlan(g), PLAN_LOOK_MS)
  }

  /** The song after the one playing, fetched now so it is ready at the change. */
  function prepareNext(g: number): void {
    if (!doc || !current || next) return
    const after = radioPosition(doc, 0, current.slot.start + current.slot.dur, playable)
    if (!after || after.slot.start < current.slot.start + current.slot.dur) return
    const deck = openDeck(after.slot)
    next = deck
    void deck.ready.then((ok) => {
      if (ok || g !== gen || next !== deck) return
      next = null          // passed over: the one after it instead
      if (deck.slot.voice && deck.missing && !missing.some((m) => sameSlot(m.slot, deck.slot))) {
        missing.push(deck)
        retryBreaks(g)
      }
      prepareNext(g)
    })
  }

  /** Breaks that weren't there (homemini restarting, the news still being made): asked for again before their turn. */
  function retryBreaks(g: number): void {
    if (breakTimer !== null) return
    breakTimer = deps.setTimer(() => {
      breakTimer = null
      if (g !== gen) return
      const before = current
      const late = (): boolean => g !== gen || !before || current !== before
        || before.slot.start + before.slot.dur - airNow() < BREAK_RETRY_FLOOR_MS
      missing = missing.filter((m) => m.slot.start > airNow())
      if (missing.length === 0) return
      if (late()) { retryBreaks(g); return }
      const asked = missing
      void Promise.all(asked.map((m) => deps.urlFor(m.row).catch(() => null))).then((urls) => {
        if (g !== gen) return
        const here = asked.filter((_, i) => urls[i])
        if (here.length > 0 && !late()) {
          missing = missing.filter((m) => !here.includes(m))
          for (const m of here) failed.delete(m.slot.id)
          release(next)
          next = null
          prepareNext(g)
        }
        if (missing.length > 0) retryBreaks(g)
      })
    }, BREAK_RETRY_MS)
  }

  /** Every tenth of a second while on (and exactly at a change): follow the song, change songs, fade. */
  function step(g: number): void {
    stepTimer = null
    if (g !== gen) return
    const cur = current
    if (cur && cur.live && doc) {
      if (cur.following && !cur.audio.ended) {
        leadMs = radioFollow(leadMs, fileMs(cur.slot), cur.audio.currentTime * 1000)
      }
      const t = airNow()
      const boundary = cur.slot.start + cur.slot.dur
      if (t >= boundary || cur.audio.ended) void changeSong(g, t, t < boundary)
      else leadIn(t)
      if (g !== gen) return
    }
    stepFades()
    schedule(g)
  }

  /** When the next song's soft opening starts sounding under the one on the air (null: it has none, or it began). */
  function leadAt(): number | null {
    if (!current || !next || next.leading || nextLead() <= 0) return null
    return Math.max(current.slot.start, current.slot.start + current.slot.dur - nextLead())
  }

  /** How much of it: less when what it was planned to play under (a DJ's line) was passed over. */
  function nextLead(): number {
    const lead = next?.slot.lead ?? 0
    return current && next && next.slot.start !== current.slot.start + current.slot.dur ? Math.min(lead, LEAD_UNDER_MUSIC_MS) : lead
  }

  function leadIn(t: number): void {
    const at = leadAt()
    if (at === null || t < at || !next) return
    const deck = next
    const place = ((deck.slot.in ?? 0) - (current!.slot.start + current!.slot.dur - t)) / 1000
    // Not loaded yet: the change starts it, where it kicks in.
    if (!(deck.audio.duration > 0)) return
    deck.leading = true
    if (Math.abs(deck.audio.currentTime - place) > SEEK_SLACK_S) try { deck.audio.currentTime = Math.max(0, place) } catch { /* the change sets it */ }
    deck.audio.volume = volumeOf(deck.slot)
    void deck.audio.play().catch(() => { /* the change plays it */ })
  }

  function schedule(g: number): void {
    if (stepTimer !== null || g !== gen) return
    let wait = STEP_MS
    if (current?.live) {
      const t = airNow()
      const lead = leadAt()
      wait = Math.max(0, Math.min(STEP_MS, current.slot.start + current.slot.dur - t, lead !== null && lead > t ? lead - t : STEP_MS))
    }
    stepTimer = deps.setTimer(() => step(g), wait)
  }

  /** The next song on the air: the old one fades out under it (or stops, cold or early). */
  async function changeSong(g: number, t: number, early: boolean, joining = false): Promise<void> {
    const cur = current
    if (!doc || !cur) return
    const c = radioNextOnAir(doc, cur.slot, t, leadMs, early, playable)
    if (!c && joining) {
      // The clock's song is over in its file and nothing comes after it here.
      teardown()
      set({ status: 'nothing', track: null })
      return
    }
    if (!c) { void join(g); return }
    let deck: Deck
    if (next && sameSlot(next.slot, c.slot)) {
      deck = next
    } else {
      release(next)
      deck = openDeck(c.slot)
    }
    next = null
    leadMs = c.leadMs
    if (early) release(cur)
    else fadeOut(cur)
    current = deck
    set({ track: deck.row })
    stepFades()
    const ok = await deck.ready
    if (g !== gen || current !== deck) return
    if (!ok) { void join(g); return }        // nothing loaded in time: back to the clock
    sound(deck, c.fileStartMs)
    schedule(g)
    prepareNext(g)
  }

  /** Back to the clock's song and place (tuning in, or after a rejoin). */
  async function join(g0: number): Promise<void> {
    if (g0 !== gen || !doc) return
    const g = ++gen
    teardown()
    leadMs = 0
    planTimer = deps.setTimer(() => lookAtPlan(g), PLAN_LOOK_MS)
    for (let tries = 0; tries < 50; tries++) {
      const pos = radioPosition(doc, offset, deps.now(), playable)
      if (!pos) {
        teardown()
        set({ status: 'nothing', track: null })
        return
      }
      const deck = openDeck(pos.slot)
      current = deck
      set({ track: deck.row, status: snap.status === 'on' ? 'on' : 'tuning' })
      const ok = await deck.ready
      if (g !== gen || current !== deck) return
      if (!ok) { current = null; continue }   // passed over: whatever the clock has next
      const at = fileMs(deck.slot)
      if (pastItsEnd(deck, at)) {
        // Nothing left of the clock's song in its file: the next song, from its start.
        deck.live = true
        await changeSong(g, airNow(), true, true)
        set({ status: 'on' })
        return
      }
      sound(deck, at)
      set({ status: 'on' })
      schedule(g)
      prepareNext(g)
      return
    }
  }

  return {
    snapshot: (): RadioSnapshot => snap,
    subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb) } },

    /** Turn a station on, at whatever is on the air right now. */
    async tune(stationId: string): Promise<void> {
      teardown()
      const g = ++gen
      doc = null
      leadMs = 0
      failed.clear()
      set({ stationId, station: null, status: 'tuning', track: null })
      const r = await deps.fetchStation(stationId).catch((): RadioStationResult => ({ ok: false, reason: 'unreachable' }))
      if (g !== gen) return
      if (!r.ok) {
        set({ ...OFF, status: r.reason === 'unknown' ? 'nothing' : 'unreachable' })
        return
      }
      adopt(r.doc)
      await join(g)
    },

    /** The radio off: every element let go, every timer cleared. */
    stop(): void {
      gen++
      teardown()
      doc = null
      if (snap.status !== 'off' || snap.stationId !== null) set(OFF)
    },

    /** The song on the air: how far in (from where its sound starts) and how long, for the toolbar pill. */
    clock(): { elapsedMs: number; durationMs: number } | null {
      if (!current?.live || snap.status !== 'on') return null
      const elapsedMs = Math.max(0, Math.round(current.audio.currentTime * 1000 - (current.slot.in ?? 0)))
      return { elapsedMs, durationMs: current.row.duration }
    },

    /** Jake's volume (the slider), 0…1. */
    setVolume(v: number): void {
      userVolume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : userVolume
      if (current) current.audio.volume = volumeOf(current.slot)
      if (next?.leading) next.audio.volume = volumeOf(next.slot)
    },
  }
}

export type RadioEngine = ReturnType<typeof createRadioEngine>
