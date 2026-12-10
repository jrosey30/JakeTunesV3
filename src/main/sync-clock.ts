/**
 * The per-iPod sync's time left (Brief 269, reduced; the rules are common/sync-time-left.ts).
 *
 * Wiring only, outside the engines: the sync's IPC entry calls `begin` with the songs it
 * hands the engine and `finish` with its answer; the engine's own progress events pass
 * through `stamp` on their way to the window, which adds `leftEnds` (when the sync should
 * end, soonest and latest) when there is an honest range. None of it can hold up or fail a
 * sync: `begin` and `finish` return at once and read and write in the background. Reads: the iPod's ID file, the set-up records, the format
 * profiles and this iPod's last timings. Writes: only that timings file, after a clean sync.
 */
import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { convertOptionsForProfile, resolveIpodAudioProfile, type IpodAudioProfile, type SyncConvertChoice } from '../common/ipod-audio-format.ts'
import {
  SYNC_TIMES_FILE, SYNC_TIMES_KEEP, observe, parseSyncTimes, planSync, ratesFrom, startClock, timeLeft, timingOf,
  type ProgressEvent, type SyncClock,
} from '../common/sync-time-left.ts'
import { profileStorePath, readProfileStore } from './ipod-audio-profiles.ts'
import { ipodStateDirFor, readDeviceMarker } from './ipod-identity.ts'
import { readOnboardingRecords } from './ipod-onboarding.ts'

export interface SyncClockKeeper {
  /**
   * A per-iPod sync is starting with these songs. Returns at once with a token for `finish`
   * (null = no estimate this run): the plan is built in the background, never before the sync.
   */
  begin: (mount: string | null, tracks: ReadonlyArray<Record<string, unknown>>, convertOptions?: SyncConvertChoice) => symbol | null
  /** One engine event on its way to the window: the same event, with `leftEnds` (epoch ms) when there is a range. Never throws. */
  stamp: <E extends ProgressEvent>(e: E) => E & { leftEnds?: [number, number] }
  /** The sync answered. Returns at once; a clean sync is remembered for this iPod's next estimate in the background. */
  finish: (token: symbol | null, clean: boolean) => void
  /** Tests: the background work so far has settled. */
  settled: () => Promise<void>
}

/** Events kept while the plan is being built, replayed into it once it is (a few seconds at most). */
const BUFFER_MAX = 2000

export function createSyncClockKeeper(deps: { stateDir: string; now?: () => number; warn?: (m: string) => void }): SyncClockKeeper {
  const now = deps.now ?? (() => Date.now())
  const warn = deps.warn ?? ((m: string) => console.warn(m))
  type Run = { token: symbol; startedAt: number; clock: SyncClock | null; file: string | null; buffered: Array<[ProgressEvent, number]> }
  let run: Run | null = null
  let work: Promise<void> = Promise.resolve()
  const background = (job: () => Promise<void>, what: string): void => {
    work = work.then(job).catch((err) => warn(`[sync-clock] ${what}: ${err instanceof Error ? err.message : String(err)}`))
  }

  async function buildPlan(r: Run, mount: string, tracks: ReadonlyArray<Record<string, unknown>>, convertOptions?: SyncConvertChoice): Promise<void> {
    const marker = await readDeviceMarker(mount)
    if (!marker || run !== r) return   // an iPod JakeTunes can't name has no history to learn from
    const records = await readOnboardingRecords(deps.stateDir).catch(() => [])
    const serial = records.find((x) => x.listId === marker.id && !x.released)?.serial ?? null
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
    if (run !== r) return
    let clock = startClock(plan, ratesFrom(history, plan.codec), r.startedAt)
    for (const [e, t] of r.buffered) clock = observe(clock, e, t)
    r.clock = clock
    r.file = file
    r.buffered = []
  }

  return {
    begin(mount, tracks, convertOptions) {
      if (run || !mount) return null   // one sync at a time; a second click never resets the first's clock
      const r: Run = { token: Symbol('sync'), startedAt: now(), clock: null, file: null, buffered: [] }
      run = r
      background(() => buildPlan(r, mount, tracks, convertOptions), 'no time estimate for this sync')
      return r.token
    },

    stamp(e) {
      try {
        const r = run
        if (!r) return e
        const t = now()
        if (!r.clock) {
          if (r.buffered.length < BUFFER_MAX) r.buffered.push([e, t])
          return e
        }
        r.clock = observe(r.clock, e, t)
        if (e.phase !== 'preflight' && e.phase !== 'copy') return e
        const span = timeLeft(r.clock, t)
        return span ? { ...e, leftEnds: [t + span[0] * 1000, t + span[1] * 1000] } : e
      } catch {
        return e   // the estimate never stands between the engine and the window
      }
    },

    finish(token, clean) {
      const r = run
      if (!token || !r || r.token !== token) return
      run = null
      if (!clean) return
      const endedAt = now()
      background(async () => {
        if (!r.clock || !r.file) return
        const timing = timingOf(r.clock, endedAt)
        if (!timing) return
        const history = parseSyncTimes(JSON.parse(await readFile(r.file, 'utf-8').catch(() => '[]')))
        const next = [...history, timing].slice(-SYNC_TIMES_KEEP)
        await mkdir(dirname(r.file), { recursive: true })
        const tmp = `${r.file}.${process.pid}.tmp`
        await writeFile(tmp, JSON.stringify(next, null, 1), 'utf-8')
        await rename(tmp, r.file)
      }, "couldn't keep this sync's timings (the next estimate uses the older ones)")
    },

    settled: () => work,
  }
}
