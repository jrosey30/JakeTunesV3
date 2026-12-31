/**
 * Which music Jake chooses (Brief 278): the words, the one rule, and the state machine that turns
 * what the player says into one record per playback of a library song.
 *
 * The player's own files are protected, so nothing in them says why a song started. This works it out
 * from outside: each change of playback state is one `step`, and a click handler leaves a note just
 * before it acts. A start with no matching note is `advance` only when the song before it reached its
 * end and this one is the next in the queue. Anything else is `unknown`. Never `tap`.
 *
 * Pure: no clock, no random ids (both are passed in), no imports. renderer/listening.ts feeds it;
 * main/listening-context.ts checks what comes out (`cleanListenEvent`) and writes it to the usage log.
 * No play counter and no scorer reads any of it.
 *
 * ⚠️ TWINS: JakeTunesMobile backend/src/util/listeningContext.ts and ios ListeningContext.swift;
 * scripts/taste_intent.py here. The table is in JakeTunesMobile Dr. Claude/278-listening-intent.md.
 */

export const SELECTED = ['song', 'album', 'playlist', 'mix', 'artist', 'genre', 'station', 'tape', 'queue', 'shuffle'] as const
export const FOUND_IN = ['search', 'songs', 'album', 'artist', 'genre', 'playlist', 'mix', 'dj', 'suggestions', 'weekly', 'store', 'top1000',
  'home', 'queue', 'car', 'assistant', 'widget', 'ipod', 'year-in-review'] as const
export const CAUSES = ['tap', 'queue-tap', 'replay', 'advance', 'next', 'previous', 'shuffle', 'repeat', 'resume', 'unknown'] as const
export const ENDS = ['finished', 'skip', 'replaced', 'previous', 'stop', 'interrupted', 'failed', 'tape', 'takeover', 'sleep', 'unknown'] as const
export const ACTS = ['star', 'unstar', 'add', 'remove', 'save', 'reject'] as const

export type Selected = (typeof SELECTED)[number]
export type FoundIn = (typeof FOUND_IN)[number]
export type Cause = (typeof CAUSES)[number]
export type End = (typeof ENDS)[number]
export type Act = (typeof ACTS)[number]

/** Did he choose this song? The one rule; anything not known is no. */
export const deliberate = (c: { cause: Cause; hand?: boolean }): boolean =>
  c.cause === 'tap' || c.cause === 'queue-tap' || c.cause === 'replay' || c.hand === true

/** What he selected and where he found it. */
export interface Origin { sel?: Selected; selId?: string; from?: FoundIn; rec?: string }

export interface ListenRecord extends Origin {
  /** When the song started, epoch ms. */
  startedAt: number
  occ: string
  id: number
  cause: Cause
  pick?: string
  hand?: true
  end: End
  dur?: number
  heard: number
  pos: number
  seek?: true
  shuf?: true
  rep?: 'all' | 'one'
  prev?: number
  run: string
}

/** One look at the player. `plays` changes identity with every PLAY_TRACK and with nothing else. */
export interface PlayerStep {
  at: number
  id: number | null
  playing: boolean
  pos: number
  dur: number
  queue: readonly { id: number }[]
  index: number
  shuffle: boolean
  repeat: 'off' | 'all' | 'one'
  plays: unknown
  /** Crossfade seconds, 0 when it is off. */
  crossfade?: number
}

/** Left by a handler just before it starts a song. `auto`: the app starts it by itself. */
export interface StartNote extends Origin {
  id: number
  cause?: 'tap' | 'queue-tap' | 'replay' | 'shuffle' | 'auto'
}
/** Left just before songs go into Up Next. `at`: where the first one lands. */
export interface QueueNote extends Origin { ids: readonly number[]; at: 'next' | 'end' | number }

const START_NOTE_MS = 5_000
const CONTROL_NOTE_MS = 1_500
/** A song this close to its end when the next one starts has ended by itself. */
const TAIL_S = 1.5
/** The most one step may add to what was heard; the player reports ten times a second. */
const STEP_MAX_S = 5
const STEP_SLACK_S = 0.75
/** Less than this is the clock being put right, not a move of his. */
const JITTER_S = 0.5
const SETTLE_MS = 5_000
export const SITTING_GAP_MS = 30 * 60_000

interface Ctx extends Origin { pick?: string }
/** How a queue entry got there, when not with the selection. `unclear`: copies of one song from
 *  different places that cannot be told apart any more. */
interface Mark extends Ctx { hand: boolean; unclear?: boolean }
const UNCLEAR: Mark = { hand: false, unclear: true }
const alike = (a: Mark | null, b: Mark | null): boolean =>
  a === b || (!!a && !!b && !a.unclear && !b.unclear && a.pick === b.pick && a.hand === b.hand)

interface Open extends Omit<ListenRecord, 'end'> {
  autoPaused: boolean
  /** Until then a jump is the player going back to where it was, not him. */
  settleBy: number
  fade?: { at: number; heard: number }
}

export interface ListeningTracker {
  step: (s: PlayerStep) => ListenRecord[]
  start: (n: StartNote, at: number) => void
  control: (which: 'next' | 'previous', at: number) => void
  queued: (n: QueueNote) => void
  /** Why the song that is about to stop stops. */
  ending: (why: End, at: number) => void
  /** The app (a call, an update) is about to pause it, not him. */
  autoPause: () => void
  /** The app is closing: the open record, if any. */
  flush: () => ListenRecord[]
}

const originOf = (o: Origin): Origin => ({
  ...(o.sel ? { sel: o.sel } : {}), ...(o.selId ? { selId: o.selId } : {}),
  ...(o.from ? { from: o.from } : {}), ...(o.rec ? { rec: o.rec } : {}),
})

export function createListeningTracker(uuid: () => string): ListeningTracker {
  let last: PlayerStep | null = null
  let cur: Open | null = null
  /** The selection the queue came from. */
  let base: Ctx | null = null
  /** Entries of the queue that did not come with that selection, by index. */
  let marks = new Map<number, Mark>()
  let startNote: (StartNote & { at: number }) | null = null
  let controlNote: { which: 'next' | 'previous'; at: number } | null = null
  let queueNote: QueueNote | null = null
  let endNote: { why: End; at: number } | null = null
  let prevId: number | null = null
  let run = ''
  let soundedAt = -Infinity

  const sitting = (at: number): string => {
    if (!run || at - soundedAt > SITTING_GAP_MS) run = uuid()
    soundedAt = at
    return run
  }

  const open = (s: PlayerStep, cause: Cause, ctx: Ctx | null, more: { startedAt?: number; hand?: boolean; heard?: number; settle?: boolean } = {}): void => {
    if (s.id === null || !Number.isSafeInteger(s.id) || s.id <= 0) { cur = null; return }
    cur = {
      startedAt: more.startedAt ?? s.at, occ: uuid(), id: s.id,
      ...(ctx ? originOf(ctx) : {}), cause, ...(ctx?.pick ? { pick: ctx.pick } : {}), ...(more.hand ? { hand: true as const } : {}),
      heard: more.heard ?? 0, pos: s.pos, dur: s.dur,
      ...(s.shuffle ? { shuf: true as const } : {}), ...(s.repeat !== 'off' ? { rep: s.repeat } : {}),
      ...(prevId !== null ? { prev: prevId } : {}), run: sitting(s.at),
      autoPaused: false, settleBy: more.settle ? s.at + SETTLE_MS : 0,
    }
  }

  const close = (end: End): ListenRecord[] => {
    if (!cur) return []
    const { autoPaused: _a, settleBy: _s, fade: _f, ...rest } = cur
    prevId = cur.id
    cur = null
    const { dur, ...r } = rest
    return [{ ...r, end, ...(dur && dur > 0 ? { dur } : {}) }]
  }

  /** Did the song of step `a` reach its end by itself by `at`? */
  const ended = (a: PlayerStep, at: number, evenPaused = false): boolean => {
    if (!(a.dur > 0) || (!a.playing && !evenPaused)) return false
    const since = a.playing ? Math.min(Math.max(0, at - a.at) / 1000, STEP_MAX_S) : 0
    return a.dur - (a.pos + since) <= TAIL_S
  }

  /** The queue changed under the same song: keep every mark on its own entry. */
  const followQueue = (a: PlayerStep, s: PlayerStep): void => {
    const note = queueNote
    queueNote = null
    if (marks.size === 0 && s.queue.length <= a.queue.length) return
    const was = a.queue, now = s.queue
    const grown = now.length - was.length
    let same = 0
    while (same < was.length && same < now.length && was[same]!.id === now[same]!.id) same++

    if (grown > 0) {
      let at = same
      const want = !note || note.ids.length !== grown ? -1 : note.at === 'next' ? a.index + 1 : note.at === 'end' ? was.length : note.at
      const noted = want >= 0 && want <= same && note!.ids.every((id, i) => now[want + i]?.id === id) && samePart(was, want, now, want + grown, was.length - want)
      if (noted) at = want
      if (noted || samePart(was, at, now, at + grown, was.length - at)) {
        const pick = noted ? uuid() : undefined
        shift(at, grown)
        for (let i = 0; i < grown; i++) {
          // A record queued whole is one choice, like a record played: its first song carries it.
          marks.set(at + i, noted ? { ...originOf(note!), pick, hand: note!.sel === 'song' || i === 0 } : { hand: false })
        }
        return
      }
    } else if (grown < 0 && samePart(was, same - grown, now, same, now.length - same)) {
      // Taken out in one piece. Beside a copy of itself, which of the two went cannot be seen.
      let from = same
      while (from > 0 && was[from - 1]!.id === was[same]!.id) from--
      let mixed = false
      for (let i = from; i < same; i++) if (!alike(marks.get(i) ?? null, marks.get(same) ?? null)) mixed = true
      for (let i = same; i < same - grown; i++) marks.delete(i)
      shift(same - grown, grown)
      if (mixed) for (let i = from; i < same; i++) marks.set(i, UNCLEAR)
      return
    }

    // Moved or shuffled: past the part that stayed, each copy finds its mark by its song.
    const byId = new Map<number, Mark | null>()
    for (const i of marks.keys()) if (i >= same && was[i]) byId.set(was[i]!.id, null)
    const seen = new Set<number>()
    for (let i = same; i < was.length; i++) {
      const id = was[i]!.id
      if (!byId.has(id)) continue
      const m = marks.get(i) ?? null
      if (!seen.has(id)) { seen.add(id); byId.set(id, m) } else if (!alike(byId.get(id)!, m)) byId.set(id, UNCLEAR)
    }
    for (const i of [...marks.keys()]) if (i >= same) marks.delete(i)
    for (let i = same; i < now.length; i++) { const m = byId.get(now[i]!.id); if (m) marks.set(i, m) }
  }

  /** Every mark from `at` on moves by `n` places. */
  const shift = (at: number, n: number): void => {
    marks = new Map([...marks].map(([i, m]) => [i < at ? i : i + n, m]))
  }

  const isNext = (a: PlayerStep, s: PlayerStep): boolean =>
    s.index === a.index + 1 || (s.repeat === 'all' && s.index === 0 && a.index === a.queue.length - 1)

  /** What the entry at `index` came with. `use`: it plays now, and its hand mark counts once. */
  const entry = (index: number, use: boolean): { ctx: Ctx | null; hand: boolean; unclear: boolean } => {
    const m = marks.get(index)
    if (!m) return { ctx: base, hand: false, unclear: false }
    if (use && m.hand) marks.set(index, { ...m, hand: false })
    return { ctx: m, hand: use && m.hand, unclear: m.unclear === true }
  }

  const change = (a: PlayerStep, s: PlayerStep): ListenRecord[] => {
    const note = startNote && s.at - startNote.at <= START_NOTE_MS ? startNote : null
    const control = controlNote && s.at - controlNote.at <= CONTROL_NOTE_MS ? controlNote.which : null
    const why = endNote && s.at - endNote.at <= CONTROL_NOTE_MS ? endNote.why : null
    startNote = null; controlNote = null; endNote = null; queueNote = null
    const mine = note?.id === s.id ? note : null
    const auto = mine?.cause === 'auto'
    const fade = cur?.fade && s.at - cur.fade.at <= ((a.crossfade ?? 0) + 3) * 1000 ? cur.fade : null
    const atEnd = !!fade || ended(a, s.at, auto)
    const fresh = s.queue !== a.queue
    const next = isNext(a, s)
    const same = s.id === a.id

    if (mine && mine.cause !== 'auto') {
      // His pick, or a Shuffle button of his (the app picked which song).
      const again = same && cur !== null
      const out = close(fade ? 'finished' : 'replaced')
      const ctx: Ctx = { ...originOf(mine), pick: uuid() }
      let hand = false
      if (mine.cause === 'queue-tap') hand = entry(s.index, true).hand
      else if (mine.cause !== 'replay') { base = ctx; marks = new Map() }
      open(s, mine.cause && mine.cause !== 'tap' ? mine.cause : again ? 'replay' : 'tap', ctx, { hand })
      return out
    }

    // The player starting the song it was already on: a restored session, or a stuck one set right.
    if (same && !note && !control && !(atEnd && next)) {
      if (cur) { cur.settleBy = s.at + SETTLE_MS; return [] }
      open(s, 'resume', null, { settle: true })
      return []
    }

    let cause: Cause = 'unknown'
    let end: End = atEnd ? 'finished' : why ?? 'unknown'
    if (note && !mine) { /* the note was about another song: nothing is known of this start */ }
    else if (why === 'tape' && next) { cause = 'advance'; end = 'tape' }
    else if (control === 'next' && next && !fresh) { cause = 'next'; if (!fade) end = 'skip' }
    else if (control === 'previous') { cause = 'previous'; if (!fade) end = 'previous' }
    else if (atEnd && auto) cause = 'advance'
    else if (atEnd && next && !fresh) cause = s.index === a.index + 1 ? 'advance' : 'repeat'

    if (fresh) { base = null; marks = new Map() }
    if (auto && mine!.sel) { base = { ...originOf(mine!), pick: uuid() }; marks = new Map() }
    const out = close(end)
    const e = entry(s.index, cause === 'advance' || cause === 'next')
    if (e.unclear && cause === 'advance') cause = 'unknown'
    open(s, cause, e.ctx, { hand: e.hand, ...(fade && cause === 'advance' ? { startedAt: fade.at, heard: fade.heard } : {}) })
    return out
  }

  const progress = (a: PlayerStep, s: PlayerStep): ListenRecord[] => {
    const out: ListenRecord[] = []
    if (s.playing && !a.playing) {
      if (cur && s.at - soundedAt > SITTING_GAP_MS) out.push(...close(cur.autoPaused ? 'interrupted' : 'stop'))
      if (!cur) open(s, 'resume', null)
      else cur.autoPaused = false
    }
    if (!cur) return out
    const gone = Math.max(0, s.at - a.at) / 1000
    const dp = s.pos - a.pos
    if (a.playing && s.playing) soundedAt = s.at

    if (cur.fade && s.at - cur.fade.at > ((s.crossfade ?? 0) + 3) * 1000) {
      // No new song came: that was him going back to the start.
      cur.heard += cur.fade.heard
      cur.seek = true
      delete cur.fade
    }
    const small = dp >= 0 && dp <= gone + STEP_SLACK_S
    if (cur.fade) {
      if (a.playing && small) cur.fade.heard += Math.min(dp, STEP_MAX_S)
      return out
    }
    if (dp < 0 && a.playing && s.playing && s.pos < 2) {
      if (s.repeat === 'one' && ended(a, s.at)) {
        const ctx: Ctx = { ...originOf(cur), pick: cur.pick }
        out.push(...close('finished'))
        open(s, 'repeat', ctx, { startedAt: s.at - Math.round(s.pos * 1000), heard: s.pos })
        return out
      }
      const fadeS = s.crossfade ?? 0
      if (fadeS > 0 && s.repeat !== 'one' && a.dur > 0 && a.dur - a.pos <= fadeS + 2) {
        // Two songs sound at once and the clock is already the new one's.
        cur.fade = { at: s.at - Math.round(s.pos * 1000), heard: s.pos }
        return out
      }
    }
    if (small) {
      if (a.playing) { if (dp <= STEP_MAX_S) cur.heard += dp }
      else if (dp > JITTER_S) cur.seek = true   // paused, and the needle moved: only he does that
    } else if (dp > 0 || dp < -JITTER_S) {
      if (s.at <= cur.settleBy) cur.settleBy = 0
      else cur.seek = true
    }
    cur.pos = s.pos
    if (s.dur > 0) cur.dur = s.dur
    return out
  }

  return {
    step(s) {
      const a = last
      last = s
      if (!a) {
        // The first look: a song put back by the launch waits for its Play; one already sounding began unseen.
        if (s.id !== null && s.playing) open(s, 'unknown', null)
        return []
      }
      if (s.id === null) {
        const why = endNote && s.at - endNote.at <= CONTROL_NOTE_MS ? endNote.why : null
        endNote = null
        if (a.id === null) return []
        return close(why ?? (cur?.fade || ended(a, s.at) ? 'finished' : 'unknown'))
      }
      if (a.id === null && s.plays === a.plays && !s.playing) return []   // put back by the launch
      if (s.plays !== a.plays || s.id !== a.id) return change(a, s)
      if (s.queue !== a.queue) followQueue(a, s)
      return progress(a, s)
    },
    start(n, at) { startNote = { ...n, at }; controlNote = null },
    control(which, at) { controlNote = { which, at }; startNote = null },
    queued(n) { queueNote = n },
    ending(why, at) { endNote = { why, at } },
    autoPause() { if (cur) cur.autoPaused = true },
    flush() {
      if (!cur) return []
      return close(last?.playing || cur.autoPaused ? 'interrupted' : 'stop')
    },
  }
}

/** The same songs, `n` of them, from `i` in one queue and `j` in the other? */
function samePart(a: readonly { id: number }[], i: number, b: readonly { id: number }[], j: number, n: number): boolean {
  if (i + n > a.length || j + n > b.length || n < 0) return false
  for (let k = 0; k < n; k++) if (a[i + k]!.id !== b[j + k]!.id) return false
  return true
}

// ── where a list is ──

/** Where a row of a song table was found, from the table's own key. Never a title, never a search's words. */
export function foundIn(listKey: string, searching = false): FoundIn | undefined {
  if (searching) return 'search'
  if (listKey === 'songs') return 'songs'
  if (listKey.startsWith('album:')) return 'album'
  if (listKey.startsWith('genres:')) return 'genre'
  if (listKey.startsWith('ipod-playlist:') || listKey.startsWith('smart:ipod-list-')) return 'ipod'
  if (listKey === 'smart:top-1000') return 'top1000'
  if (listKey === 'smart:listen-more-weekly') return 'weekly'
  if (listKey.startsWith('playlist:') || listKey.startsWith('smart:')) return 'playlist'
  return undefined
}

// ── what may be written down ──

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY_S = 86_400
/** An id, never words: no spaces, at most 80 characters. */
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/
const word = <T extends string>(list: readonly T[], v: unknown): T | undefined => list.find((w) => w === v)
const songId = (v: unknown): number | undefined => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : undefined)
const uuidOf = (v: unknown): string | undefined => (typeof v === 'string' && UUID.test(v) ? v.toLowerCase() : undefined)
const idOf = (v: unknown): string | undefined => (typeof v === 'string' && ID.test(v) ? v : undefined)
const secs = (v: unknown): number | undefined => (typeof v === 'number' && v >= 0 && v <= DAY_S ? Math.round(v * 10) / 10 : undefined)

export interface ListenEvent { t: string; kind: 'listen'; name: 'listen.context' | 'listen.act'; detail: Record<string, string | number | boolean> }

const known = (o: Record<string, string | number | boolean | undefined>): Record<string, string | number | boolean> => {
  const out: Record<string, string | number | boolean> = {}
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v
  return out
}

export function listenEvent(r: ListenRecord): ListenEvent {
  const { startedAt, ...d } = r
  return { t: new Date(startedAt).toISOString(), kind: 'listen', name: 'listen.context', detail: known({ v: 1, ...d }) }
}

/** What he did by hand to a library song. The Record Store keeps its own list of what he saved and turned
 *  down, and its ids are made of the names, so nothing about it is written here. */
export function actEvent(act: Act, id: number, at: number, more: { from?: FoundIn; undo?: boolean } = {}): ListenEvent {
  return { t: new Date(at).toISOString(), kind: 'listen', name: 'listen.act', detail: known({ v: 1, act, id, from: more.from, undo: more.undo ? true : undefined }) }
}

/** One event from the window, field by field, or null. Unknown words and keys are left out. */
export function cleanListenEvent(raw: unknown): ListenEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const e = raw as { t?: unknown; kind?: unknown; name?: unknown; detail?: unknown }
  if (e.kind !== 'listen' || typeof e.t !== 'string' || !e.detail || typeof e.detail !== 'object' || Array.isArray(e.detail)) return null
  const at = Date.parse(e.t)
  if (!Number.isFinite(at)) return null
  const t = new Date(at).toISOString()
  const d = e.detail as Record<string, unknown>
  if (e.name === 'listen.act') {
    const act = word(ACTS, d.act)
    const id = songId(d.id)
    if (!act || id === undefined) return null
    return { t, kind: 'listen', name: 'listen.act', detail: known({ v: 1, act, id, from: word(FOUND_IN, d.from), undo: d.undo === true ? true : undefined }) }
  }
  if (e.name !== 'listen.context') return null
  const occ = uuidOf(d.occ)
  const id = songId(d.id)
  if (!occ || id === undefined) return null
  return {
    t, kind: 'listen', name: 'listen.context',
    detail: known({
      v: 1, occ, id,
      sel: word(SELECTED, d.sel), selId: idOf(d.selId), from: word(FOUND_IN, d.from),
      cause: word(CAUSES, d.cause) ?? 'unknown', pick: uuidOf(d.pick), hand: d.hand === true ? true : undefined,
      end: word(ENDS, d.end) ?? 'unknown', dur: secs(d.dur), heard: secs(d.heard), pos: secs(d.pos),
      seek: d.seek === true ? true : undefined, shuf: d.shuf === true ? true : undefined, rep: word(['all', 'one'] as const, d.rep),
      prev: songId(d.prev), run: uuidOf(d.run), rec: idOf(d.rec), ev: uuidOf(d.ev),
    }),
  }
}
