/**
 * The sidebar's iPod poll stays cheap (main/ipod-mount-check.ts, 2026-11-29).
 *
 * The usage log: 'check-ipod-mounted' slow 701 times in a week, p50 2.4 s. When
 * the plugged-in iPod was slow to answer, the volume scan left it out after its
 * 500 ms and the poll then stat'ed its iTunesDB with no limit, waiting for the
 * disk; and polls every 2.5 s stacked on each other.
 *
 *   • a slow last-known iTunesDB: answered within the budget, still shown, no miss counted
 *   • the slow stat is reused by the next poll, never started again
 *   • polls asked together share one look
 *   • a stat slow for good counts as a miss after IPOD_SLOW_GIVE_UP_MS
 *   • unchanged: the sync hold, the miss streak, a new mount is a new plug-in
 *   • the network-mount table is read once, again only for a name it hasn't seen
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createIpodMountCheck, IPOD_MISS_THRESHOLD, IPOD_SLOW_GIVE_UP_MS, type IpodMountSnapshot } from '../ipod-mount-check.ts'
import { networkMountsFor, forgetNetworkMounts, NET_MOUNTS_KEEP_MS } from '../platform.ts'

const IPOD = '/Volumes/JAKE IPOD'

function rig(opts: { found?: string | null; stat?: () => Promise<boolean>; held?: boolean; mount?: string | null } = {}) {
  let snap: IpodMountSnapshot = { mount: opts.mount === undefined ? IPOD : opts.mount, volume: opts.mount === null ? null : 'JAKE IPOD', missStreak: 0 }
  let t = 1_000
  const seen = { finds: 0, stats: 0, plugged: [] as string[] }
  const s = {
    found: opts.found ?? null,
    stat: opts.stat ?? (async () => { throw new Error('ENOENT') }),
    held: opts.held ?? false,
  }
  const check = createIpodMountCheck({
    getMount: () => snap,
    setMount: (n) => { snap = { ...snap, ...n } },
    isHeld: () => s.held,
    find: async () => { seen.finds++; await new Promise((r) => setTimeout(r, 5)); return s.found },
    stillThere: (m) => { seen.stats++; return s.stat.call(null, m) },
    volumeName: (m) => m.replace('/Volumes/', ''),
    onNew: (m) => { seen.plugged.push(m) },
    now: () => t,
    budgetMs: 30,
  })
  return { check, seen, s, snap: () => snap, advance: (ms: number) => { t += ms } }
}

const never = () => new Promise<boolean>(() => {})

describe('check-ipod-mounted', () => {
  it('a slow iTunesDB: answered within the budget, still shown, no miss counted', async () => {
    const r = rig({ stat: never })
    const t0 = Date.now()
    assert.deepEqual(await r.check(), { mounted: true, name: 'JAKE IPOD' })
    assert.ok(Date.now() - t0 < 500, `answered in ${Date.now() - t0} ms`)
    assert.equal(r.snap().missStreak, 0)
    assert.equal(r.snap().mount, IPOD)
  })

  it('the slow stat is reused by the next poll, never started again', async () => {
    const r = rig({ stat: never })
    await r.check()
    await r.check()
    await r.check()
    assert.equal(r.seen.stats, 1)
  })

  it('polls asked together share one look', async () => {
    const r = rig({ found: IPOD })
    const answers = await Promise.all([r.check(), r.check(), r.check()])
    assert.equal(r.seen.finds, 1)
    for (const a of answers) assert.deepEqual(a, { mounted: true, name: 'JAKE IPOD' })
    await r.check()
    assert.equal(r.seen.finds, 2, 'once the look is back, the next poll looks again')
  })

  it('a stat slow for good counts as a miss after the give-up time', async () => {
    const r = rig({ stat: never })
    await r.check()
    r.advance(IPOD_SLOW_GIVE_UP_MS)
    for (let i = 0; i < IPOD_MISS_THRESHOLD; i++) assert.equal((await r.check()).mounted, true)
    assert.equal(r.snap().missStreak, IPOD_MISS_THRESHOLD)
    assert.deepEqual(await r.check(), { mounted: false, name: null })
    assert.equal(r.snap().mount, null)
  })

  it('a stat that answers: the iPod is there; one that fails: the miss streak, then unplugged', async () => {
    const there = rig({ stat: async () => true })
    assert.deepEqual(await there.check(), { mounted: true, name: 'JAKE IPOD' })
    assert.deepEqual(there.seen.plugged, [], 'the same mount is not a new plug-in')
    const gone = rig()
    for (let i = 0; i < IPOD_MISS_THRESHOLD; i++) assert.equal((await gone.check()).mounted, true)
    assert.deepEqual(await gone.check(), { mounted: false, name: null })
  })

  it('held by a sync: the last-known mount, without looking', async () => {
    const r = rig({ held: true })
    assert.deepEqual(await r.check(), { mounted: true, name: 'JAKE IPOD' })
    assert.equal(r.seen.finds, 0)
  })

  it('a new mount is a new plug-in', async () => {
    const r = rig({ mount: null, found: '/Volumes/PUNKPOD' })
    assert.deepEqual(await r.check(), { mounted: true, name: 'PUNKPOD' })
    assert.deepEqual(r.seen.plugged, ['/Volumes/PUNKPOD'])
    assert.equal(r.snap().mount, '/Volumes/PUNKPOD')
  })
})

describe('the network-mount table is not read on every poll', () => {
  it('kept while /Volumes holds only names it was read with; read again for a new name, after the keep time, or after a change', async () => {
    forgetNetworkMounts()
    let reads = 0
    const read = async () => { reads++; return new Set(['/Volumes/JakeShared']) }
    const t = 10_000
    await networkMountsFor(['Macintosh HD', 'JakeShared'], read, t)
    await networkMountsFor(['Macintosh HD', 'JakeShared'], read, t + 2_500)
    await networkMountsFor(['Macintosh HD'], read, t + 5_000)
    assert.equal(reads, 1)
    await networkMountsFor(['Macintosh HD', 'JakeShared', 'Movies'], read, t + 6_000)
    assert.equal(reads, 2, 'a name it has not seen: read again before anything is stat\'ed')
    await networkMountsFor(['Macintosh HD'], read, t + 6_000 + NET_MOUNTS_KEEP_MS)
    assert.equal(reads, 3)
    forgetNetworkMounts()
    await networkMountsFor(['Macintosh HD'], read, t + 6_001 + NET_MOUNTS_KEEP_MS)
    assert.equal(reads, 4)
  })

  it('a table that could not be read is not kept', async () => {
    forgetNetworkMounts()
    let reads = 0
    const bad = async () => { reads++; return null }
    assert.deepEqual([...await networkMountsFor(['A'], bad, 1)], [])
    await networkMountsFor(['A'], bad, 2)
    assert.equal(reads, 2)
  })
})
