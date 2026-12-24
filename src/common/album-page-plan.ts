/**
 * THE ALBUM PAGE'S RULES (Brief 275, the drawing Jake approved 2026-12-24).
 *
 * What the page shows, worked out from what this Mac holds. The artist page's rules carry over
 * (artist-page-plan.ts): no line written to fill space, nothing said twice, a name never cut, a
 * number that is zero or unknown is not shown, a section with nothing to say is left out.
 *
 * ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/AlbumPagePlan.swift. The same rules on the phone;
 * a change here is a change there.
 *
 * Pure: no DOM, no IPC, no clock.
 */
import type { ReleaseKind } from './release-kind.ts'
import { firstSentence, type PlanNumber } from './artist-page-plan.ts'

// ── The small line above the title ───────────────────────────────────────

const KIND_WORD: Record<ReleaseKind, string | null> = { album: null, ep: 'EP', single: 'SINGLE', live: 'LIVE', compilation: 'COMPILATION' }

/** What a record that is not an album says it is. `live`: a concert record the kind does not stamp. */
export function albumKindWord(kind: ReleaseKind, live = false): string | null {
  return live ? 'LIVE' : KIND_WORD[kind] ?? null
}

/** "THE BAND · 1991"; "THE BAND · SINGLE · 2024". No year leaves no dot. */
export function albumEyebrow(p: { artist: string; kind: ReleaseKind; live?: boolean; year?: number | string | null }): string {
  const year = Number(p.year) > 0 ? String(Math.trunc(Number(p.year))) : ''
  return [String(p.artist ?? '').trim().toUpperCase(), albumKindWord(p.kind, !!p.live) ?? '', year].filter(Boolean).join(' · ')
}

// ── The title ────────────────────────────────────────────────────────────

export interface AlbumTitle {
  main: string
  /** What was in brackets at the end, for the quiet line under the title. */
  sub: string | null
}

/** "Unplugged (Live)" → ["Unplugged", "Live"]; null unless a name is left in front of it. */
function trailingGroup(text: string): [string, string] | null {
  const close = text.at(-1)
  if (close !== ')' && close !== ']') return null
  const open = close === ')' ? '(' : '['
  let depth = 0
  for (let i = text.length - 1; i >= 0; i--) {
    if (text[i] === close) depth++
    else if (text[i] === open && --depth === 0) {
      const head = text.slice(0, i).trim()
      const inner = text.slice(i + 1, -1).trim()
      return head && inner ? [head, inner] : null
    }
  }
  return null
}

/** The name; a trailing "- EP" / "- Single" dropped (the small line says the kind); trailing brackets on the quiet line. */
export function albumTitle(raw: string): AlbumTitle {
  let main = String(raw ?? '').trim()
  const parts: string[] = []
  for (let moved = true; moved;) {
    moved = false
    for (const suffix of [' - EP', ' - Single']) {
      if (main.endsWith(suffix) && main.length > suffix.length) { main = main.slice(0, -suffix.length).trim(); moved = true }
    }
    const group = trailingGroup(main)
    if (group) { main = group[0]; parts.unshift(group[1]); moved = true }
  }
  return { main, sub: parts.length ? parts.join(' · ') : null }
}

// ── His numbers, closing the list ────────────────────────────────────────

export interface AlbumSong {
  title?: string
  trackNumber?: number | string | null
  discNumber?: number | string | null
  /** Plays on every device (the page counts them). */
  plays: number
  duration?: number | string | null
}

/** plays · songs · min · in the Top 1000. One number alone is not a row. */
export function albumNumbers(songs: readonly AlbumSong[], top1000: number | null | undefined): PlanNumber[] {
  const out: PlanNumber[] = []
  const plays = songs.reduce((s, t) => s + Math.max(0, Number(t.plays) || 0), 0)
  if (plays > 0) out.push({ value: plays, label: plays === 1 ? 'play' : 'plays' })
  if (songs.length >= 2) {
    out.push({ value: songs.length, label: 'songs' })
    const ms = songs.reduce((s, t) => s + Math.max(0, Number(t.duration) || 0), 0)
    if (ms > 0) out.push({ value: Math.max(1, Math.round(ms / 60_000)), label: 'min' })
  }
  if (top1000 && top1000 > 0 && songs.length > 0) out.push({ value: top1000, label: 'in the Top 1000' })
  return out.length >= 2 ? out : []
}

// ── The line beside a song ───────────────────────────────────────────────

export const mostPlays = (songs: readonly { plays: number }[]): number => songs.reduce((m, t) => Math.max(m, Number(t.plays) || 0), 0)

/** How long the orange line is: the song's plays over the record's most played song. Never played: no line. */
export function playShare(plays: number | null | undefined, most: number): number | null {
  if (!plays || plays <= 0 || most <= 0) return null
  return Math.min(1, plays / most)
}

// ── The story ────────────────────────────────────────────────────────────

/** The history's first sentence, and what "Read the whole story" adds. No history: no section. */
export function albumStory(history: string | null | undefined): { sentence: string; rest: string } | null {
  const whole = String(history ?? '').trim()
  if (!whole) return null
  const sentence = firstSentence(whole)
  if (!sentence) return null
  return { sentence, rest: whole.startsWith(sentence) ? whole.slice(sentence.length).trim() : '' }
}

// ── The band ─────────────────────────────────────────────────────────────

/** One line of the sleeve (personnel-roles.ts arrangePersonnel). */
export interface CreditLineIn {
  name: string
  group: 'band' | 'guest' | 'production'
  /** The parts shown, each with its track numbers when it is not on the whole record. */
  roles: readonly string[]
  /** Every part. */
  allRoles: readonly string[]
}

export interface BandTile<M> {
  /** As the band's own line-up names them; else as the sleeve does. */
  name: string
  /** What they played on THIS record: "Guitar, lead vocals". */
  roles: string
  /** Their place in the artist's line-up (photo, their own page), when this Mac holds it. */
  member: M | null
}

/** "vocals (3, 8)" → base "vocals", ref "3, 8". A bracket of words ("guitar (acoustic)") is part of the role. */
export function splitRef(role: string): { base: string; ref: string | null } {
  const trimmed = String(role ?? '').trim()
  const open = trimmed.lastIndexOf('(')
  if (!trimmed.endsWith(')') || open <= 0) return { base: trimmed, ref: null }
  const inner = trimmed.slice(open + 1, -1)
  const base = trimmed.slice(0, open).trim()
  if (!base || !/\d/.test(inner) || !/^[\d,\s\-–—]+$/.test(inner)) return { base: trimmed, ref: null }
  return { base, ref: inner.trim() }
}

const sentenceCase = (parts: readonly string[]): string => {
  const line = parts.map((r) => r.trim()).filter(Boolean).join(', ')
  return line ? line.charAt(0).toUpperCase() + line.slice(1) : ''
}

/** A tile has no room for which songs: "lead vocals (3, 4, 8–10)" is "lead vocals". */
export function tileRoles(roles: readonly string[]): string {
  const seen = new Set<string>()
  return sentenceCase(roles.map((r) => splitRef(r).base).filter((r) => r && !seen.has(r.toLowerCase()) && !!seen.add(r.toLowerCase())))
}

/**
 * The record's band: who the line-up lists, in its order and its spelling; then the rest as the
 * sleeve has them. A solo artist on his own record is not a band (he is in the whole list).
 */
export function albumBand<M extends { name: string }>(
  lines: readonly CreditLineIn[], lineUp: readonly M[], sameAs: (credited: string, member: string) => boolean,
): BandTile<M>[] {
  const band = lines.filter((l) => l.group === 'band')
  const placed = band.map((l, row) => {
    const at = lineUp.findIndex((m) => sameAs(l.name, m.name))
    return { at, row, tile: { name: at >= 0 ? lineUp[at]!.name : l.name.trim(), roles: tileRoles(l.roles), member: at >= 0 ? lineUp[at]! : null } }
  })
  if (placed.length === 1 && placed[0]!.at < 0) return []
  const seen = new Set<string>()
  return placed
    .filter((p) => p.tile.name && !seen.has(p.tile.name.toLowerCase()) && !!seen.add(p.tile.name.toLowerCase()))
    .sort((a, b) => (a.at >= 0 && b.at >= 0 ? a.at - b.at : a.at >= 0 ? -1 : b.at >= 0 ? 1 : a.row - b.row))
    .map((p) => p.tile)
}

// ── The credits ──────────────────────────────────────────────────────────

export interface AlbumCredit { label: string; value: string }

/** "cello (12)" is "cello on “<that song>”" when the page can name it: one number, one disc, the song on the page. */
export function roleText(role: string, songs: readonly AlbumSong[]): string {
  const { base, ref } = splitRef(role)
  if (ref === null || !/^\d+$/.test(ref)) return role
  if (new Set(songs.map((s) => Number(s.discNumber) || 1)).size > 1) return role
  const hits = songs.filter((s) => Number(s.trackNumber) === Number(ref))
  const title = hits.length === 1 ? String(hits[0]!.title ?? '').trim() : ''
  return title ? `${base} on “${title}”` : role
}

/** Who mixed the record, two names at most. Someone who mixed one song is named only when nobody mixed all of it. */
function mixedBy(lines: readonly CreditLineIn[]): string[] {
  const whole: string[] = []
  const part: string[] = []
  for (const l of lines) {
    if (l.group !== 'production') continue
    const mixes = l.allRoles.map(splitRef).filter((r) => r.base.toLowerCase().startsWith('mix'))
    if (!mixes.length) continue
    if (mixes.some((r) => r.ref === null)) whole.push(l.name)
    else part.push(l.name)
  }
  return (whole.length ? whole : part).slice(0, 2)
}

/** Four plain lines at most: who guested, who produced it, who mixed it, the label. */
export function albumCredits(p: { lines: readonly CreditLineIn[]; producer?: string | null; label?: string | null; songs: readonly AlbumSong[] }): AlbumCredit[] {
  const out: AlbumCredit[] = []
  const guests = p.lines.filter((l) => l.group === 'guest')
  if (guests.length === 1) {
    out.push({ label: 'GUEST', value: [guests[0]!.name, ...guests[0]!.roles.map((r) => roleText(r, p.songs))].filter(Boolean).join(', ') })
  } else if (guests.length > 1) {
    const named = guests.slice(0, 3).map((g) => g.name).join(', ')
    out.push({ label: 'GUESTS', value: guests.length > 3 ? `${named} and ${guests.length - 3} more` : named })
  }
  const producer = String(p.producer ?? '').trim()
    || p.lines.filter((l) => l.group === 'production' && l.allRoles.some((r) => splitRef(r).base.toLowerCase() === 'producer')).slice(0, 3).map((l) => l.name).join(', ')
  if (producer) out.push({ label: 'PRODUCED', value: producer })
  const mixers = mixedBy(p.lines)
  if (mixers.length) out.push({ label: 'MIXED', value: mixers.join(', ') })
  const label = String(p.label ?? '').trim()
  if (label) out.push({ label: 'LABEL', value: label })
  return out
}

/** How many the whole list holds; null when the band's tiles already show everyone. */
export function allCreditsCount(lines: readonly CreditLineIn[]): number | null {
  return lines.some((l) => l.group !== 'band') ? lines.length : null
}

export interface CreditGroup { title: string; lines: { name: string; roles: string }[] }

/** Everyone, as the sleeve credits them: the band, the guests, production. */
export function allCredits(lines: readonly CreditLineIn[], songs: readonly AlbumSong[]): CreditGroup[] {
  const group = (key: CreditLineIn['group'], one: string, many: string): CreditGroup | null => {
    const of = lines.filter((l) => l.group === key)
    if (!of.length) return null
    return { title: of.length === 1 ? one : many, lines: of.map((l) => ({ name: l.name, roles: sentenceCase(l.allRoles.map((r) => roleText(r, songs))) })) }
  }
  return [group('band', 'BAND', 'BAND'), group('guest', 'GUEST', 'GUESTS'), group('production', 'PRODUCTION', 'PRODUCTION')].filter((g): g is CreditGroup => !!g)
}

// ── What arrives after the page is up ────────────────────────────────────

/**
 * An answer that lands after the first frame goes on the page only where nothing on screen
 * moves: before the lower sections are built (`settled` off), or while the place they start is
 * still under the window. Otherwise it is kept for the next visit.
 */
export function mayShowInfo(p: { changed: boolean; settled: boolean; belowScreen: boolean }): boolean {
  return p.changed && (!p.settled || p.belowScreen)
}

// ── More by the artist ───────────────────────────────────────────────────

const KIND_ORDER: readonly ReleaseKind[] = ['album', 'ep', 'single', 'live', 'compilation']
const KIND_SINGULAR: Record<ReleaseKind, string> = { album: 'Album', ep: 'EP', single: 'Single', live: 'Live', compilation: 'Compilation' }

/** Under a tile's title, only when the record is not an album. */
export const kindUnderTitle = (kind: ReleaseKind): string | null => (kind === 'album' ? null : KIND_SINGULAR[kind])

/** The artist's other records: albums first, then the rest by kind, each newest first. */
export function moreByRecords<R extends { key: string; name: string; year?: number | string | null; kind: ReleaseKind }>(records: readonly R[], except: string): R[] {
  const rank = (k: ReleaseKind): number => { const i = KIND_ORDER.indexOf(k); return i < 0 ? KIND_ORDER.length : i }
  return records.filter((r) => r.key !== except).sort((a, b) =>
    rank(a.kind) - rank(b.kind)
    || (Number(b.year) || 0) - (Number(a.year) || 0)
    || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    || a.key.localeCompare(b.key))
}
