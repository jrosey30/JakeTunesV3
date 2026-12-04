/**
 * When the Mac's copy of every artist profile is refreshed (Desktop Artist
 * Experience, 2026-12-04). The work itself is artist-profile-client.ts syncAll;
 * this decides when it runs and hands what changed to the open windows.
 *
 *   want(names)  — the page side's artist names (canonical, as the page asks),
 *                  sent once the library is indexed. The first sync runs
 *                  FIRST_DELAY_MS later, out of the launch's way; then every
 *                  EVERY_MS while the app runs, with the newest names.
 *   One run at a time. A run that fails (homemini away, an older homemini
 *   without the batch route) changes nothing and waits for the next turn: the
 *   page still asks homemini for one profile when it opens, as before.
 *
 * Cost (homemini's 2,249 profiles, 2026-12-04): the first copy is 12 requests,
 * 3.4 MB; a refresh with nothing changed is 12 requests, 62 KB.
 *
 * Electron-free and clock-injected (__tests__/artist-profile-sync.test.ts).
 */
import type { ArtistProfileState } from '../common/artist-profile.ts'
import type { SyncResult } from './artist-profile-client.ts'

export const SYNC_FIRST_DELAY_MS = 30_000
export const SYNC_EVERY_MS = 6 * 3600 * 1000
/** Changed profiles per push to a window (one IPC message stays small). */
export const PUSH_SLICE = 200

export interface ProfileSyncDeps {
  sync: (names: readonly string[]) => Promise<SyncResult>
  /** Changed profiles, in slices of PUSH_SLICE, for the open windows' memory. */
  onChanged: (states: ArtistProfileState[]) => void
  log?: (msg: string) => void
  firstDelayMs?: number
  everyMs?: number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
  now?: () => number
}

export interface ProfileSync {
  want(names: readonly string[]): void
  /** Run now (tests; or a later "refresh everything"). Resolves when the run is done. */
  runNow(): Promise<SyncResult | null>
  stop(): void
}

export function createProfileSync(deps: ProfileSyncDeps): ProfileSync {
  const setTimer = deps.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); (t as { unref?: () => void }).unref?.(); return t })
  const clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>))
  const now = deps.now ?? Date.now
  const log = deps.log ?? ((m: string) => console.log(m))
  let names: readonly string[] = []
  let timer: unknown = null
  let running: Promise<SyncResult | null> | null = null
  let stopped = false

  const schedule = (ms: number): void => {
    if (stopped) return
    if (timer !== null) clearTimer(timer)
    timer = setTimer(() => { timer = null; void runNow() }, ms)
  }

  function runNow(): Promise<SyncResult | null> {
    if (running) return running
    if (!names.length) return Promise.resolve(null)
    const began = now()
    running = (async () => {
      let r: SyncResult | null = null
      try {
        r = await deps.sync(names)
        for (let i = 0; i < r.changed.length; i += PUSH_SLICE) deps.onChanged(r.changed.slice(i, i + PUSH_SLICE))
        log(r.unsupported
          ? '[artist-profile] sync: homemini has no batch route yet — pages keep asking one artist at a time'
          : `[artist-profile] sync ${r.ok ? 'done' : 'stopped (homemini unreachable)'}: ${names.length} artists, ${r.changed.length} changed, ${r.same} same, ${r.missing} without a profile, ${r.unavailable} not readable on homemini (kept), ${r.heldDrops ? `${r.heldDrops} drops held by the brake, ` : ''}${r.requests} requests, ${Math.round(now() - began)} ms`)
      } catch (err) {
        log(`[artist-profile] sync failed: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        running = null
        schedule(deps.everyMs ?? SYNC_EVERY_MS)
      }
      return r
    })()
    return running
  }

  return {
    want(list) {
      const first = names.length === 0
      names = [...list]
      if (first && names.length && timer === null && !running) schedule(deps.firstDelayMs ?? SYNC_FIRST_DELAY_MS)
    },
    runNow,
    stop() { stopped = true; if (timer !== null) clearTimer(timer); timer = null },
  }
}
