/**
 * When the library's next save goes out (Project Fluidity, 2026-12-02).
 *
 * A change waits 1 s for the changes that come with it (one save, not ten). Until now that
 * wait restarted on every change, so while changes kept coming less than a second apart — a
 * run of stars, a sync landing, the hub catalog — no save went out at all: in the rig, edits
 * every 400 ms for 15 s waited up to 15.9 s to be saved, and a crash in that stretch would have
 * lost all of them. Now a save goes out no later than MAX_WAIT_MS after the first change it
 * carries, however busy it gets (tools/renderer-rig/scenarios/sustained-edits.mjs).
 */
export const SAVE_DEBOUNCE_MS = 1000
export const SAVE_MAX_WAIT_MS = 2000

/** How long to wait before saving, at `now`, when the oldest unsaved change came at `pendingSince`. */
export function saveDelay(now: number, pendingSince: number, debounceMs = SAVE_DEBOUNCE_MS, maxWaitMs = SAVE_MAX_WAIT_MS): number {
  return Math.max(0, Math.min(debounceMs, pendingSince + maxWaitMs - now))
}
