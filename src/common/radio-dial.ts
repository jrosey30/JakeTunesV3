/**
 * The receiver's dial on the desktop's JakeTunes Radio page (2026-12-13; Jake:
 * "make it like a fucking radio"). A glass window with the stations
 * printed across it, a needle, a big knob that snaps to stations, ← and →.
 * Positions are 0…1 across the glass; a station's
 * `place` is its order along it, 1 to DIAL_LAST (jaketunes-radio.ts radioLineup). Pure: renderer/views/RadioView.tsx draws
 * it; src/main/__tests__/radio-dial.test.ts holds the rules.
 */

import { DIAL_STOPS } from './jaketunes-radio.ts'

/** The first and last places sit this far in from the glass's ends. */
export const DIAL_EDGE = 0.06
/** Closer than this (in places) the needle is on a station; past it, quiet. */
export const DIAL_CAPTURE = 0.25
const FIRST = 1
/** One place per station on the lineup, the real ones too. */
export const DIAL_LAST = DIAL_STOPS
/** One scroll notch, in wheel pixels. */
const WHEEL_NOTCH = 100

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const gap = (1 - 2 * DIAL_EDGE) / (DIAL_LAST - FIRST)

/** Where a place sits on the glass. */
export function dialPosition(place: number): number {
  return DIAL_EDGE + (clamp(place, FIRST, DIAL_LAST) - FIRST) * gap
}

/**
 * Which side of the ticks a station's number is printed on: turn and turn about, so a number has
 * two places of room (2026-12-19; Jake, on thirteen in one row: "this looks too merged together").
 */
export type DialRow = 'above' | 'below'
export function dialRow(place: number): DialRow {
  return (place - FIRST) % 2 === 0 ? 'above' : 'below'
}

/** Short ticks from one station to the next. */
const TICKS_PER_PLACE = 8

export interface DialTick { pos: number; station: number | null; row: DialRow | null }

/** The ticks, left to right: a long one at each station, toward its number, and even short ones between. */
export function dialTicks(): DialTick[] {
  return Array.from({ length: (DIAL_LAST - FIRST) * TICKS_PER_PLACE + 1 }, (_, i) => {
    const station = i % TICKS_PER_PLACE === 0 ? FIRST + i / TICKS_PER_PLACE : null
    return { pos: DIAL_EDGE + (i / TICKS_PER_PLACE) * gap, station, row: station === null ? null : dialRow(station) }
  })
}

/** The station nearest the needle, and how far off it is, in places. */
export function dialNearest(pos: number): { place: number; off: number } {
  const exact = FIRST + (clamp(pos, 0, 1) - DIAL_EDGE) / gap
  const place = clamp(Math.round(exact), FIRST, DIAL_LAST)
  return { place, off: Math.abs(exact - place) }
}

/** The needle is on a station (lamps lit, sound) rather than between two. */
export function isOnStation(pos: number): boolean {
  return dialNearest(pos).off < DIAL_CAPTURE
}

/**
 * ← (-1) or → (+1): the next station along that homemini serves. Stops at the
 * ends, as a dial does. With nothing tuned, → is the first and ← the last.
 */
export function dialStep(served: readonly number[], from: number | null, dir: 1 | -1): number | null {
  const s = [...served].sort((a, b) => a - b)
  if (s.length === 0) return null
  if (from === null) return dir > 0 ? s[0] : s[s.length - 1]
  if (dir > 0) return s.find((c) => c > from) ?? s[s.length - 1]
  for (let i = s.length - 1; i >= 0; i--) if (s[i] < from) return s[i]
  return s[0]
}

/** The knob's turn for a needle position: three quarters of a turn end to end. */
export function knobAngle(pos: number): number {
  return -135 + clamp(pos, 0, 1) * 270
}

/** The needle after dragging the knob by (dx, dy) px: right or up turns it up; `span` px is the whole dial. */
export function dialFromDrag(startPos: number, dx: number, dy: number, span: number): number {
  if (!(span > 0)) return clamp(startPos, 0, 1)
  return clamp(startPos + (dx - dy) / span, 0, 1)
}

/** A scroll over the knob: one station along per notch. */
export function dialFromWheel(served: readonly number[], from: number | null, deltaY: number): number | null {
  const notches = Math.trunc(deltaY / WHEEL_NOTCH)
  if (notches === 0) return from
  let at = from
  for (let i = 0; i < Math.abs(notches); i++) at = dialStep(served, at, notches > 0 ? 1 : -1)
  return at
}

/** The place under the needle, a fraction between stations. */
export function dialPlace(pos: number): number {
  return FIRST + (clamp(pos, 0, 1) - DIAL_EDGE) / gap
}

/** Letting go of the knob: the served station nearest the needle. */
export function dialSnap(served: readonly number[], pos: number): number | null {
  let best: number | null = null
  let bestOff = Infinity
  for (const c of served) {
    const off = Math.abs(dialPosition(c) - pos)
    if (off < bestOff - 1e-12) { best = c; bestOff = off }
  }
  return best
}

const SEGMENTS: Readonly<Record<string, string>> = {
  '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg',
  '5': 'acdfg', '6': 'acdefg', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg', '-': 'g',
}

/** The lit segments of one display digit (a top, b top right … g middle). */
export function sevenSegment(ch: string): string {
  return SEGMENTS[ch] ?? ''
}

export type RadioTransportAction = 'play-pause' | 'next' | 'previous'
export type RadioTransportRoute = { to: 'library' } | { to: 'off' } | { to: 'stay' } | { to: 'tune'; place: number }

/**
 * The toolbar pill's buttons (and Space, ⌘← ⌘→, the media keys) while the
 * radio is on: play/pause is power, next / previous tune the next / previous
 * station homemini serves. A song is never skipped. Radio off: the library's.
 */
export function radioTransport(radioOn: boolean, served: readonly number[], place: number | null,
  action: RadioTransportAction): RadioTransportRoute {
  if (!radioOn) return { to: 'library' }
  if (action === 'play-pause') return { to: 'off' }
  // Round the end of the dial: Next on the last station is the first (2026-12-16; it did nothing).
  const order = [...served].sort((x, y) => x - y)
  if (order.length === 0) return { to: 'stay' }
  const dir = action === 'next' ? 1 : -1
  const step = dialStep(order, place, dir)
  const next = step !== null && step !== place ? step : dir > 0 ? order[0] : order[order.length - 1]
  return next === place ? { to: 'stay' } : { to: 'tune', place: next }
}

/** The song Star means: the one on the air while the radio is on (none on a real station), else the library's. */
export function songOnAir(radio: { stationId: string | null; status: string; track: { id: number } | null }, library: number | undefined): number | null {
  if (radio.stationId === null) return library ?? null
  return radio.status === 'on' ? radio.track?.id ?? null : null
}
