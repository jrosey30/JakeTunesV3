/**
 * The per-iPod sync's time left (Brief 269, reduced; the rules are common/sync-time-left.ts).
 *
 * Wiring only, outside the engines: the sync's IPC entry calls `begin` with the songs it
 * hands the engine and `finish` with its answer; the engine's own progress events pass
 * through `stamp` on their way to the window, which adds `left` ("12–18 min left") when
 * there is an honest range. Reads: the iPod's ID file, the set-up records, the format
 * profiles and this iPod's last timings. Writes: only that timings file, after a clean sync.
 */
import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { convertOptionsForProfile, resolveIpodAudioProfile, type IpodAudioProfile, type SyncConvertChoice } from '../common/ipod-audio-format.ts'
import {
  SYNC_TIMES_FILE, SYNC_TIMES_KEEP, leftLabel, observe, parseSyncTimes, planSync, ratesFrom, startClock, timeLeft, timingOf,
  type ProgressEvent, type SyncClock,
} from '../common/sync-time-left.ts'
import { profileStorePath, readProfileStore } from './ipod-audio-profiles.ts'
import { ipodStateDirFor, readDeviceMarker } from './ipod-identity.ts'
import { readOnboardingRecords } from './ipod-onboarding.ts'

export interface SyncClockKeeper {
  /** A per-iPod sync is starting with these songs. Returns a token for `finish`; null = no estimate this run. */
  begin: (mount: string | null, tracks: ReadonlyArray<Record<string, unknown>>, convertOptions?: SyncConvertChoice) => Promise<symbol | null>
  /** One engine event on its way to the window: the same event, with `left` when there is a range. */
  stamp: <E extends ProgressEvent>(e: E) => E & { left?: string }
  /** The sync answered. A clean one is remembered for this iPod's next estimate. */
  finish: (token: symbol | null, clean: boolean) => Promise<void>
}

export function createSyncClockKeeper(deps: { stateDir: string; now?: () => number; warn?: (m: string) => void }): SyncClockKeeper {
  const now = deps.now ?? (() => Date.now())
  const warn = deps.warn ?? ((m: string) => console.warn(m))
  let run: { token: symbol; clock: SyncClock; file: string } | null = null

  return {
    async begin(mount, tracks, convertOptions) {
      if (run || !mount) return null   // one sync at a time; a second click never resets the first's clock
      try {
        const marker = await readDeviceMarker(mount)
        if (!marker) return null   // an iPod JakeTunes can't name has no history to learn from
        const records = await readOnboardingRecords(deps.stateDir).catch(() => [])
        const serial = records.find((r) => r.listId === marker.id && !r.released)?.serial ?? null
        const read = await readProfileStore(profileStorePath(deps.stateDir))
        const profile = read.ok
          ? resolveIpodAudioProfile(read.store, { serial, deviceId: marker.id, listId: marker.id, primary: !!marker.primary })
          : null
        // The format the engine will use: the iPod's own profile, else the Device page's setting.
        const used = convertOptionsForProfile(profile, convertOptions)
        const sizing: IpodAudioProfile | null = used?.enabled
          ? { codec: used.codec ?? 'aac', kbps: used.targetKbps as IpodAudioProfile['kbps'], enabled: true }
          : null
        const plan = planSync(tracks, sizing)
        const file = join(ipodStateDirFor(deps.stateDir, marker), SYNC_TIMES_FILE)
        const history = parseSyncTimes(JSON.parse(await readFile(file, 'utf-8').catch(() => '[]')))
        if (run) return null
        const token = Symbol('sync')
        run = { token, clock: startClock(plan, ratesFrom(history, plan.codec), now()), file }
        return token
      } catch (err) {
        warn(`[sync-clock] no time estimate for this sync: ${err instanceof Error ? err.message : String(err)}`)
        return null
      }
    },

    stamp(e) {
      if (!run) return e
      const t = now()
      run.clock = observe(run.clock, e, t)
      if (e.phase !== 'preflight' && e.phase !== 'copy') return e
      const left = leftLabel(timeLeft(run.clock, t))
      return left ? { ...e, left } : e
    },

    async finish(token, clean) {
      if (!token || !run || run.token !== token) return
      const { clock, file } = run
      run = null
      if (!clean) return
      const timing = timingOf(clock, now())
      if (!timing) return
      try {
        const history = parseSyncTimes(JSON.parse(await readFile(file, 'utf-8').catch(() => '[]')))
        const next = [...history, timing].slice(-SYNC_TIMES_KEEP)
        await mkdir(dirname(file), { recursive: true })
        const tmp = `${file}.${process.pid}.tmp`
        await writeFile(tmp, JSON.stringify(next, null, 1), 'utf-8')
        await rename(tmp, file)
      } catch (err) {
        warn(`[sync-clock] couldn't keep this sync's timings (the next estimate uses the older ones): ${err instanceof Error ? err.message : String(err)}`)
      }
    },
  }
}
