/**
 * The sidebar's "is an iPod plugged in?" poll ('check-ipod-mounted', every
 * 2.5 s from Sidebar.tsx), kept cheap (2026-11-29).
 *
 * The usage log: 701 slow calls in a week, p50 2.4 s, up to ~10 s and more.
 * Two things made one poll take seconds:
 *   - when the plugged-in iPod was slow to answer (a sleeping disk spinning
 *     up, a flapping fskit mount), the volume scan's 500 ms budget left it
 *     out, and the poll then stat'ed its iTunesDB again with no limit at all,
 *     so the poll waited for the disk: about 3 s at a time, 14 s at worst;
 *   - nothing stopped polls from stacking: the renderer asks every 2.5 s
 *     whether or not the last ask has answered, and each stacked poll started
 *     its own scan and its own stat on the same slow disk.
 *
 * Now one poll runs at a time and a second ask shares it; the last-known
 * mount's stat gets the same budget as the scan, and a stat still out is
 * reused, never started again. A slow answer is not an unplug: an unplugged
 * iPod's stat fails at once. So while its stat is slow the iPod stays shown,
 * as it was, and only a slow answer that lasts IPOD_SLOW_GIVE_UP_MS counts
 * toward the miss streak (a mount that hangs for good must not stay up
 * forever). What the poll decides is otherwise unchanged: the sync hold, the
 * miss streak, a new mount being a new plug-in.
 */

export interface IpodMountSnapshot {
  mount: string | null
  volume: string | null
  missStreak: number
}

export interface IpodMountCheckDeps {
  getMount: () => IpodMountSnapshot
  setMount: (next: Partial<IpodMountSnapshot>) => void
  /** A sync or rename holds the device: answer the last-known mount without looking. */
  isHeld: () => boolean
  /** The volume scan (findIpodMount({ remount: 'background' })). */
  find: () => Promise<string | null>
  /** Does the last-known mount still have its iTunesDB? (a stat; throws or false = no) */
  stillThere: (mount: string) => Promise<boolean>
  volumeName: (mount: string) => string
  /** A new plug-in (absent → mounted, or another iPod's mount). */
  onNew: (mount: string) => void
  now?: () => number
  budgetMs?: number
}

export type IpodMountAnswer = { mounted: boolean; name: string | null }

/** ~3 polls (~7.5 s) of true absence before "disconnected". */
export const IPOD_MISS_THRESHOLD = 3
/** The last-known mount's stat may take this long before this poll answers without it. */
export const IPOD_STAT_BUDGET_MS = 500
/** A stat slow this long is treated like a miss (a mount hung for good). */
export const IPOD_SLOW_GIVE_UP_MS = 30_000

export function createIpodMountCheck(deps: IpodMountCheckDeps): () => Promise<IpodMountAnswer> {
  const now = deps.now ?? (() => Date.now())
  const budget = deps.budgetMs ?? IPOD_STAT_BUDGET_MS
  let running: Promise<IpodMountAnswer> | null = null
  let statOut: { mount: string; p: Promise<boolean> } | null = null
  let slowSince = 0

  /** The last-known mount's stat: true / false, or 'slow' past the budget. One at a time per mount. */
  const statWithin = async (mount: string): Promise<boolean | 'slow'> => {
    if (!statOut || statOut.mount !== mount) {
      const mine = { mount, p: deps.stillThere(mount).catch(() => false) }
      statOut = mine
      void mine.p.finally(() => { if (statOut === mine) statOut = null })
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    return Promise.race([
      statOut.p,
      new Promise<'slow'>((resolve) => { timer = setTimeout(() => resolve('slow'), budget) }),
    ]).finally(() => { if (timer) clearTimeout(timer) })
  }

  const once = async (): Promise<IpodMountAnswer> => {
    let state = deps.getMount()
    // Hold the last-known mount while a sync remounts the volume (or a rename moves it).
    if (deps.isHeld() && state.mount) return { mounted: true, name: state.volume }
    let mount = await deps.find()
    // The scan can transiently miss a flapping fskit mount even while it's fully
    // readable, or leave a slow one out of its pass: look at the last-known iTunesDB itself.
    if (!mount && state.mount) {
      const seen = await statWithin(state.mount)
      if (seen === true) mount = state.mount
      else if (seen === 'slow') {
        if (!slowSince) slowSince = now()
        // Slow is not gone: shown as it was, unless it has been slow for good.
        if (now() - slowSince < IPOD_SLOW_GIVE_UP_MS) return { mounted: true, name: state.volume }
      }
    }
    if (mount) {
      slowSince = 0
      const volume = deps.volumeName(mount)
      // A different mount is a different iPod: a fresh plug-in, so its identity is checked first.
      const isNew = !state.mount || state.mount !== mount
      deps.setMount({ mount, volume, missStreak: 0 })
      if (isNew) deps.onNew(mount)
      return { mounted: true, name: volume }
    }
    // No mount this poll. Ride out a brief flap rather than yanking the iPod from the UI.
    state = deps.getMount()
    if (state.mount && state.missStreak < IPOD_MISS_THRESHOLD) {
      deps.setMount({ missStreak: state.missStreak + 1 })
      return { mounted: true, name: state.volume }
    }
    slowSince = 0
    deps.setMount({ mount: null, volume: null, missStreak: 0 })
    return { mounted: false, name: null }
  }

  return () => {
    if (running) return running
    const mine = once().catch(() => ({ mounted: false, name: null }))
    running = mine
    void mine.finally(() => { if (running === mine) running = null })
    return mine
  }
}
