/**
 * Which music Jake chooses (Brief 278), the window's half. The rules are in common/listening-context.ts.
 *
 * Handlers leave a note just before they act ("he tapped this song, in Songs"); the watcher App mounts
 * (useListeningContext.ts) shows each change of playback state to the tracker; what comes out leaves in
 * one one-way message every 2 s and is never waited for. Nothing here changes what plays or what is drawn.
 *
 * Off unless main says, once per load, that this Mac's switch is on (main/listening-context.ts). Off,
 * there is no tracker, every note is one `if`, and nothing is sent.
 */
import {
  actEvent, createListeningTracker, listenEvent,
  type Act, type End, type FoundIn, type ListenEvent, type ListeningTracker, type PlayerStep, type QueueNote, type StartNote,
} from '../common/listening-context.ts'

const FLUSH_MS = 2000
const MAX_BATCH = 200
/** More songs than this in one go is housekeeping, not a word about each of them. */
const MAX_ACTS = 100

let tracker: ListeningTracker | null = null
let waiting: ListenEvent[] = []
let timer: ReturnType<typeof setTimeout> | null = null

/** Main's word at load. Called with no note and no step before it; the watcher then looks at once. */
export function turnListeningOn(): void {
  if (tracker) return
  tracker = createListeningTracker(() => crypto.randomUUID())
  for (const look of starting) look()
}
const starting = new Set<() => void>()
/** The watcher's first look is before main speaks: it looks again the moment it is on. */
export function whenListeningStarts(look: () => void): () => void {
  starting.add(look)
  return () => { starting.delete(look) }
}
export const listeningOn = (): boolean => tracker !== null

function send(): void {
  if (timer) { clearTimeout(timer); timer = null }
  while (waiting.length) {
    const batch = waiting.splice(0, MAX_BATCH)
    try { window.electronAPI.listeningContext?.(batch) } catch { /* observation only */ }
  }
}
function keep(events: ListenEvent[]): void {
  if (!events.length) return
  waiting.push(...events)
  timer ??= setTimeout(send, FLUSH_MS)
}

/** One look at the player. */
export function lookAtPlayer(s: Omit<PlayerStep, 'at'>): void {
  if (tracker) keep(tracker.step({ ...s, at: Date.now() }).map(listenEvent))
}
/** The window is going: the song that plays, and whatever waits. */
export function finishListening(): void {
  if (!tracker) return
  keep(tracker.flush().map(listenEvent))
  send()
}

// ── notes ──

/** `song` is about to start because of what he did (or, `cause: 'auto'`, by itself). */
export function noteStart(song: { id: number } | undefined | null, o: Omit<StartNote, 'id'> = {}): void {
  if (tracker && song) tracker.start({ ...o, id: song.id }, Date.now())
}
export function noteControl(which: 'next' | 'previous'): void {
  tracker?.control(which, Date.now())
}
/** He is about to put these in Up Next. */
export function noteQueued(songs: readonly { id: number }[], at: QueueNote['at'], o: Omit<QueueNote, 'ids' | 'at'> = {}): void {
  tracker?.queued({ ...o, ids: songs.map((t) => t.id), at })
}
/** Why the song that is about to stop stops. */
export function noteEnding(why: End): void {
  tracker?.ending(why, Date.now())
}
/** The app is about to pause the music by itself (a call, an update). */
export function noteAutoPause(): void {
  tracker?.autoPause()
}
/** What he did by hand: a star, a song on a playlist, a record saved or turned down. */
export function noteAct(act: Act, ids: readonly (number | string)[], o: { from?: FoundIn; undo?: boolean } = {}): void {
  if (tracker && ids.length <= MAX_ACTS) keep(ids.map((id) => actEvent(act, id, Date.now(), o)))
}

// Before the page has finished loading, which is when main speaks.
if (typeof window !== 'undefined') window.electronAPI?.onListeningContext?.(turnListeningOn)
