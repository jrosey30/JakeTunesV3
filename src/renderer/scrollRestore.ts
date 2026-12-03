/**
 * The rules for putting a page back where it was (Project Fluidity P1-4, 2026-12-02), pure:
 * hooks/useScrollPersistence.ts does the DOM part; src/main/__tests__/scroll-restore.test.ts
 * drives these.
 *
 * Before: a page whose content comes late (the Record Shop after a relaunch, Home, Discover)
 * mounted short, the remembered position couldn't be reached, and the page painted at the top
 * (the rig: scrollHeight 627, first frame at 0). A loop then re-applied the position for up to
 * 4 s, so when the content landed the page jumped 2,000 px. Page Up / arrow keys pressed with the
 * focus outside the page didn't count as the hand taking over, so it could pull you back after
 * you had moved.
 *
 * Now:
 *   - the page is given the room it needs at once (space under the content, `reserve`), so the
 *     very first frame is at the remembered position; the content fills in where it belongs;
 *   - the room only ever shrinks, and goes as soon as the content is tall enough;
 *   - the hand wins: from the first wheel, press, touch or key anywhere, the position is the
 *     hand's. Nothing is re-applied after that, and the room shrinks to what keeps the hand's
 *     position where it is, so nothing moves under it;
 *   - after 4 s (the old loop's limit) the room goes whatever happened: content that never
 *     came is a page that is shorter now.
 */

/** How long a restore may wait for its content (the old loop's limit). */
export const RESTORE_WAIT_MS = 4000

export interface RestoreFrame {
  /** The page's own height: scrollHeight without the room this restore added. */
  natural: number
  clientHeight: number
  scrollTop: number
  /** A wheel, press, touch or key since the restore began. */
  userTookOver: boolean
  /** RESTORE_WAIT_MS have passed. */
  expired: boolean
}

export interface RestorePlan {
  /** The room under the content, in px (0 = none). */
  reserve: number
  /** Put the page here (null = leave it). */
  scrollTo: number | null
  /** Nothing left to do: the restore ends. */
  done: boolean
}

/**
 * This frame's plan. `reserve` never grows: it starts as what the remembered position needs and
 * shrinks from there (so a scroller that doesn't count the space can't make it grow either).
 */
export function planRestore(target: number, prevReserve: number, f: RestoreFrame): RestorePlan {
  if (f.expired) return { reserve: 0, scrollTo: null, done: true }
  const anchor = f.userTookOver ? f.scrollTop : target
  const needed = Math.max(0, Math.ceil(anchor + f.clientHeight - f.natural))
  const reserve = Math.min(prevReserve, needed)
  const scrollTo = !f.userTookOver && Math.abs(f.scrollTop - target) > 2 ? target : null
  // With the hand in charge there is nothing to put back: only the room is left to give up.
  return { reserve, scrollTo, done: reserve === 0 && (f.userTookOver || scrollTo === null) }
}

/** The room a restore starts with: what makes `target` reachable now. */
export function initialReserve(target: number, scrollHeight: number, clientHeight: number): number {
  return Math.max(0, Math.ceil(target + clientHeight - scrollHeight))
}

/**
 * The room, measured again once it is in place. A page shorter than its window reports the
 * window's height as its scrollHeight, so the first guess comes up short by the difference (the
 * Record Shop, loading: 1,673 px of 2,000 reachable); the room is then made up by what is missing.
 */
export function correctedReserve(reserve: number, target: number, scrollHeight: number, clientHeight: number): number {
  const short = target - (scrollHeight - clientHeight)
  return short > 0 ? reserve + Math.ceil(short) : reserve
}

/**
 * The remembered positions are kept within bounds (Project Fluidity P1-4). Every album, artist,
 * playlist, concert and mix page has its own key ("album-detail:<key>"), so the map grew with
 * every page ever opened, and so did ui-state.json (145 entries on 2026-12-02). A page's own key
 * (no ":" in it: 'home', 'songs', 'albums'…) is a fixed set and is always kept; of the pages
 * with a subject, the SUBJECT_KEYS_KEPT used most recently are kept.
 */
export const SUBJECT_KEYS_KEPT = 300

export const isSubjectKey = (key: string): boolean => key.includes(':')

/**
 * The keys to forget so the map stays in bounds. `keys` in order of use, oldest first
 * (a Map's insertion order, with a key moved to the end when it is used).
 */
export function keysToForget(keys: Iterable<string>, cap = SUBJECT_KEYS_KEPT): string[] {
  const subject: string[] = []
  for (const k of keys) if (isSubjectKey(k)) subject.push(k)
  return subject.length > cap ? subject.slice(0, subject.length - cap) : []
}
