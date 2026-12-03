/**
 * Back / forward RETURNS to a page; it doesn't arrive there again (2026-10-21).
 *
 * NavigationContext marks a history navigation just before it replays the
 * stored location; MainContent reads the mark when the new page mounts and
 * renders it with data-nav="return", which switches off the entrance
 * choreography (the view fade, Home's card/section rise-ins, the artist page's
 * staggered rise) and keeps the page's remembered scroll position. Measured
 * before this: back to the artist page sat WHITE for ~400 ms — the restored
 * scroll position landed inside sections whose rise-in was still waiting out
 * its delay at opacity 0 — and back to Home showed 13 blank frames.
 *
 * The mark names the page it is for (Project Fluidity R2, 2026-12-02). Until
 * then it was a flag on a 500 ms timer, taken by whichever page mounted next:
 * a frame slower than 500 ms (a busy Mac) turned Back into a fresh arrival —
 * the entrance replayed and the saved scroll position was thrown away — and a
 * Back that changed nothing leaked the flag into the next click. Now only the
 * page Back is going to takes it; a new navigation of any other kind drops it.
 * No timer. Reproduced and pinned by tools/renderer-rig/scenarios/nav-identity.mjs (P3-2).
 *
 * Module state, not context: the mark crosses from a click handler to the next
 * render of a different component.
 */
export type HistoryDirection = 'back' | 'forward'

let intent: { targetKey: string; direction: HistoryDirection } | null = null

/** Back / Forward is about to replay the page whose identity is `targetKey` (nav-history.ts locationKey). */
export function markHistoryNavigation(direction: HistoryDirection, targetKey: string): void {
  intent = { targetKey, direction }
}

/**
 * The direction of the history move to `key`, without taking it: the page
 * slide decides which way to go before the new page mounts. With no key: the
 * direction of whatever move is waiting.
 */
export function peekHistoryDirection(key?: string): HistoryDirection | null {
  if (!intent) return null
  return key === undefined || intent.targetKey === key ? intent.direction : null
}

/** Is the page `key` being reached by Back / Forward? A pure read: rendering it twice changes nothing. */
export function isHistoryArrival(key: string): boolean {
  return intent !== null && intent.targetKey === key
}

/** The page Back / Forward was going to is on screen: the move is over. */
export function settleHistoryNavigation(key: string): void {
  if (intent && intent.targetKey === key) intent = null
}

/** Any other navigation happened: a waiting Back / Forward mark no longer applies. */
export function clearHistoryNavigation(): void {
  intent = null
}

/**
 * How a page was reached, for the page itself (NavArrivalContext): Back /
 * Forward is a 'return'; the first page shown after a launch is a 'restore'
 * (the page you were on, reopened — it keeps its scroll, as it always did);
 * anything else is an 'arrive' and starts at the top.
 */
export function pageArrival(firstPage: boolean, fromHistory: boolean): 'arrive' | 'return' | 'restore' {
  return fromHistory ? 'return' : firstPage ? 'restore' : 'arrive'
}
