import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  SYNC_STALL_MS, firstSyncWords, leftLabel, liveLeftLabel, needsConversion, observe, parseSyncTimes, planSync, ratesFrom, startClock, timeLeft, timingOf,
  type SyncClock, type SyncTiming,
} from '../../common/sync-time-left.ts'
import { GEN1_IPOD_ID, type IpodAudioProfile } from '../../common/ipod-audio-format.ts'
import { buildDeviceMarker, IPOD_MARKER_REL } from '../../common/ipod-identity.ts'
import { createSyncClockKeeper } from '../sync-clock.ts'

const MP3_320: IpodAudioProfile = { codec: 'mp3', kbps: 320, enabled: true }
const MIN = 60_000

/** Gen 1's list as it was on Dec 4: 631 songs of about 4 minutes, almost none of them MP3s. */
function gen1Tracks(): Array<Record<string, unknown>> {
  return Array.from({ length: 631 }, (_, i) => ({
    id: i + 1,
    path: i % 20 === 0 ? `:iPod_Control:Music:F00:S${i}.mp3` : `:iPod_Control:Music:F00:S${i}.m4a`,
    duration: 240_000,
    fileSize: i % 20 === 0 ? 9_600_000 : 30_000_000,
  }))
}

/** Seconds → whole minutes, for readable assertions. */
const mins = (s: [number, number] | null): [number, number] => {
  assert.ok(s)
  return [Math.round(s[0] / 60), Math.round(s[1] / 60)]
}

/** Gen 1's real first sync, Dec 4, as this clock would have recorded it: 98 minutes, 87 preparing. */
const GEN1_DEC4: SyncTiming = {
  at: '2026-12-04T20:00:00.000Z', codec: 'mp3', songs: 631, convertSec: 599 * 240,
  prepareMs: 87 * MIN, copied: 631, copyBytes: 6_100_000_000, copyMs: 10 * MIN, tailMs: 1 * MIN,
}

describe('the plan: what the sync is about to do', () => {
  test('an MP3 iPod converts every song that is not an MP3; the size is the existing format-aware one', () => {
    const plan = planSync(gen1Tracks(), MP3_320)
    assert.equal(plan.codec, 'mp3')
    assert.equal(plan.songs, 631)
    // 32 MP3s go on as they are; 599 are converted, 4 minutes each.
    assert.equal(plan.convertSec, 599 * 240)
    // 599 × (240 s × 320 kbps + tags) + 32 × 9.6 MB: the set-up sheet's own rule (songBytesOnIpod).
    assert.equal(plan.bytes, 599 * (240 * 320 * 125 + 32 * 1024) + 32 * 9_600_000)
  })

  test('AAC converts lossless only; ALAC iPods convert FLAC and hi-res only; an unknown m4a leans yes', () => {
    const alacM4a = { path: 'a.m4a', duration: 240_000, fileSize: 30_000_000 }
    const aacM4a = { path: 'b.m4a', duration: 240_000, fileSize: 7_700_000 }
    assert.equal(needsConversion(alacM4a, 'aac'), true)
    assert.equal(needsConversion(aacM4a, 'aac'), false)
    assert.equal(needsConversion({ path: 'c.m4a' }, 'aac'), true)
    assert.equal(needsConversion({ path: 'd.flac', duration: 1, fileSize: 1 }, 'alac'), true)
    assert.equal(needsConversion(alacM4a, 'alac'), false)
    assert.equal(needsConversion({ path: 'e.m4a', duration: 240_000, fileSize: 160_000_000 }, 'alac'), true)
    assert.equal(planSync([alacM4a], null).codec, 'alac')
    assert.equal(planSync([alacM4a], null).convertSec, 0)
  })
})

describe('before the sync shows its pace', () => {
  test('no history: Gen 1 first sync is now a range that holds the real 98 minutes, conversion counted', () => {
    const plan = planSync(gen1Tracks(), MP3_320)
    const c = startClock(plan, ratesFrom([], 'mp3'), 0)
    const [lo, hi] = mins(timeLeft(c, 0))
    assert.ok(lo <= 98 && hi >= 98, `${lo}–${hi} should hold 98`)
    assert.ok(lo > 28, `the old estimate topped out at 28; this starts at ${lo}`)
  })

  test('with Gen 1’s Dec 4 sync remembered, the next full conversion is a tight range around it', () => {
    const plan = planSync(gen1Tracks(), MP3_320)
    const c = startClock(plan, ratesFrom([GEN1_DEC4], 'mp3'), 0)
    const [lo, hi] = mins(timeLeft(c, 0))
    assert.ok(lo >= 80 && lo <= 98 && hi >= 98 && hi <= 125, `${lo}–${hi}`)
  })

  test('a sync that was mostly cache hits says nothing about conversion speed and does not shrink the estimate', () => {
    const cached: SyncTiming = { ...GEN1_DEC4, at: '2026-12-05T20:00:00.000Z', prepareMs: 2 * MIN }
    assert.deepEqual(ratesFrom([GEN1_DEC4, cached], 'mp3').convert, ratesFrom([GEN1_DEC4], 'mp3').convert)
    // With only cached runs, the conservative defaults stand.
    assert.deepEqual(ratesFrom([cached], 'mp3').convert, ratesFrom([], 'mp3').convert)
  })

  test('the rates are the median of recent runs, not the extremes', () => {
    const slow = { ...GEN1_DEC4, prepareMs: 120 * MIN }
    const fast = { ...GEN1_DEC4, prepareMs: 60 * MIN }
    const mid = ratesFrom([GEN1_DEC4], 'mp3').convert
    assert.deepEqual(ratesFrom([slow, GEN1_DEC4, fast], 'mp3').convert, mid)
    const r = ratesFrom([{ ...GEN1_DEC4, tailMs: 1 * MIN }, { ...GEN1_DEC4, tailMs: 3 * MIN }], 'mp3').tailSec
    assert.deepEqual(r.map((x) => Math.round(x)), [96, 156], 'median of 60 s and 180 s is 120 s')
  })

  test('another format’s history is not used for conversion', () => {
    assert.deepEqual(ratesFrom([GEN1_DEC4], 'aac').convert, ratesFrom([], 'aac').convert)
  })
})

describe('recalculated as the sync goes', () => {
  /** Gen 1 replayed: a song prepared every 8.3 s, then copied at ~1 s a song. */
  function replayGen1Prepare(c: SyncClock, upTo: number): SyncClock {
    c = observe(c, { phase: 'preflight', current: 1, total: 3, title: 'Checking homemini: a song' }, 0)
    for (let i = 0; i <= upTo; i++) {
      c = observe(c, { phase: 'preflight', current: i, total: 631, title: `Preparing: song ${i}` }, 1000 + i * 8300)
      c = observe(c, { phase: 'preflight', current: i, total: 631, title: `Converting → 320k MP3: song ${i}` }, 1000 + i * 8300 + 5)
    }
    return c
  }

  test('during the prepare step its own pace takes over', () => {
    const plan = planSync(gen1Tracks(), MP3_320)
    const c = replayGen1Prepare(startClock(plan, ratesFrom([], 'mp3'), 0), 100)
    const now = 1000 + 100 * 8300
    // 531 songs left at 8.3 s ≈ 73 min, plus the copy (9–28) and the tail (1–4).
    const [lo, hi] = mins(timeLeft(c, now))
    assert.ok(lo >= 65 && lo <= 85 && hi >= 100 && hi <= 125, `${lo}–${hi}`)
  })

  test('the homemini check counts its own songs and does not move the prepare count', () => {
    const plan = planSync(gen1Tracks(), MP3_320)
    let c = startClock(plan, ratesFrom([], 'mp3'), 0)
    c = observe(c, { phase: 'preflight', current: 3, total: 3, title: 'Checking homemini: x' }, 10)
    assert.equal(c.prepare?.current, 0)
    assert.equal(c.prepare?.loopAt, null)
  })

  test('a cached re-sync: the prepare step runs fast and the range falls with it', () => {
    const plan = planSync(gen1Tracks(), MP3_320)
    let c = startClock(plan, ratesFrom([GEN1_DEC4], 'mp3'), 0)
    for (let i = 0; i <= 300; i++) c = observe(c, { phase: 'preflight', current: i, total: 631, title: `Preparing: ${i}` }, i * 200)
    const [lo, hi] = mins(timeLeft(c, 300 * 200))
    assert.ok(hi <= 20, `half the songs prepared in a minute: ${lo}–${hi}`)
  })

  test('in the copy step: only the songs being copied count, at the pace they are going', () => {
    const plan = planSync(gen1Tracks(), MP3_320)
    let c = startClock(plan, ratesFrom([GEN1_DEC4], 'mp3'), 0)
    c = observe(c, { phase: 'preflight', current: 631, total: 631, title: 'Preparing: last' }, 0)
    c = observe(c, { phase: 'copy', current: 0, total: 40, title: 'Removing 40 songs leaving the iPod…' }, 1000)
    assert.equal(c.copy, null, 'removing songs is not copying them')
    c = observe(c, { phase: 'copy', current: 0, total: 40, title: '' }, 2000)
    for (let k = 1; k <= 10; k++) c = observe(c, { phase: 'copy', current: k, total: 40, title: `s${k}` }, 2000 + k * 3000)
    // 30 left at 3 s each = 1.5 min, plus the remembered 1-minute tail.
    const [lo, hi] = mins(timeLeft(c, 32_000))
    assert.ok(lo >= 1 && hi <= 4, `${lo}–${hi}`)
  })

  test('the last step counts down, then says nothing rather than a wrong time', () => {
    const plan = planSync(gen1Tracks(), MP3_320)
    let c = startClock(plan, ratesFrom([], 'mp3'), 0)
    c = observe(c, { phase: 'preflight', current: 0, total: 631, title: 'Preparing: a' }, 0)
    c = observe(c, { phase: 'copy', current: 0, total: 631, title: '' }, 1000)
    c = observe(c, { phase: 'verify', current: 0, total: 1, title: 'Checking' }, 2000)
    assert.ok(timeLeft(c, 3000))
    assert.equal(timeLeft(c, 2000 + 241_000), null)
  })
})

describe('what the bar says', () => {
  test('plain ranges', () => {
    assert.equal(leftLabel(null), null)
    assert.equal(leftLabel([10, 50]), 'about a minute left')
    assert.equal(leftLabel([4 * 60, 9 * 60]), '4–9 min left')
    assert.equal(leftLabel([62 * 60, 88 * 60]), '60–90 min left')
    assert.equal(leftLabel([73 * 60, 146 * 60]), '1–2½ hours left')
    assert.equal(leftLabel([6 * 60, 6 * 60]), 'about 6 min left')
  })
})

describe('between events', () => {
  test('the range counts down, and goes when the sync falls quiet or runs past it', () => {
    const ends: [number, number] = [20 * MIN, 30 * MIN]
    assert.equal(liveLeftLabel(ends, 0, 0), '20–30 min left')
    assert.equal(liveLeftLabel(ends, 4 * MIN, 5 * MIN), '15–25 min left')
    assert.equal(liveLeftLabel(ends, 0, SYNC_STALL_MS + 1), null, 'two minutes with no word from the sync: no time')
    assert.equal(liveLeftLabel(ends, 29 * MIN, 30 * MIN), null, 'past the far end: no time')
    assert.equal(liveLeftLabel(undefined, 0, 0), null)
  })
})

describe('the set-up sheet says the same as the bar', () => {
  test('Gen 1’s first sync, before it starts: conversion counted, the bar’s own words', () => {
    const plan = planSync(gen1Tracks(), MP3_320)
    const words = firstSyncWords(plan)
    assert.equal(words, `It takes about ${leftLabel(timeLeft(startClock(plan, ratesFrom([], 'mp3'), 0), 0))!.replace(/^about /, '').replace(/ left$/, '')}. Keep the Mac awake.`)
    assert.equal(words, 'It takes about 1–2½ hours. Keep the Mac awake.')
    assert.equal(firstSyncWords({ ...plan, bytes: 0 }), null)
  })
})

describe('what is remembered', () => {
  test('a finished run becomes a timing, and timings that do not parse are dropped', () => {
    const plan = planSync(gen1Tracks(), MP3_320)
    let c = startClock(plan, ratesFrom([], 'mp3'), 0)
    c = observe(c, { phase: 'preflight', current: 0, total: 631, title: 'Checking homemini: x' }, 0)
    c = observe(c, { phase: 'preflight', current: 0, total: 631, title: 'Preparing: a' }, 1000)
    c = observe(c, { phase: 'copy', current: 0, total: 631, title: '' }, 87 * MIN)
    c = observe(c, { phase: 'db', current: 0, total: 1, title: 'Writing' }, 97 * MIN)
    const t = timingOf(c, 98 * MIN)
    assert.ok(t)
    assert.equal(t.prepareMs, 87 * MIN)
    assert.equal(t.copyMs, 10 * MIN)
    assert.equal(t.tailMs, 1 * MIN)
    assert.equal(t.convertSec, 599 * 240)
    assert.equal(parseSyncTimes([t, { codec: 'ogg' }, null, 'x']).length, 1)
    assert.equal(timingOf(startClock(plan, ratesFrom([], 'mp3'), 0), 5), null, 'a run that never copied teaches nothing')
  })
})

describe('the keeper: wiring outside the engine', () => {
  async function fakeGen1(): Promise<{ stateDir: string; mount: string }> {
    const root = await mkdtemp(join(tmpdir(), 'jt-sync-clock-'))
    const stateDir = join(root, 'state')
    const mount = join(root, 'GEN1')
    await mkdir(stateDir, { recursive: true })
    await mkdir(join(mount, IPOD_MARKER_REL[0]), { recursive: true })
    const marker = buildDeviceMarker({ id: GEN1_IPOD_ID, name: 'Gen 1', primary: false, now: '2026-12-04T00:00:00.000Z' })
    await writeFile(join(mount, ...IPOD_MARKER_REL), JSON.stringify(marker), 'utf-8')
    return { stateDir, mount }
  }
  const timesFile = (stateDir: string): string => join(stateDir, 'ipod-pools', GEN1_IPOD_ID, 'ipod-sync-times.json')

  test('begin returns at once: events before the plan is ready pass untouched and are counted once it is', async () => {
    const { stateDir, mount } = await fakeGen1()
    let t = 0
    const k = createSyncClockKeeper({ stateDir, now: () => t, warn: () => {} })
    const token = k.begin(mount, gen1Tracks(), { enabled: false, targetKbps: 256 })
    assert.ok(token, 'a token, synchronously, before anything is read')
    assert.equal(k.begin(mount, gen1Tracks()), null, 'a second click never resets the running clock')
    const early = k.stamp({ phase: 'preflight', current: 0, total: 631, title: 'Preparing: a' })
    assert.equal(early.leftEnds, undefined, 'no range yet, and the event is the engine’s own')
    await k.settled()
    t = 1000
    const next = k.stamp({ phase: 'preflight', current: 1, total: 631, title: 'Preparing: b' })
    assert.ok(next.leftEnds && next.leftEnds[1] > next.leftEnds[0], 'Gen 1’s MP3 format, a range')
    assert.ok(next.leftEnds[0] - t > 60 * MIN, 'conversion counted: over an hour')
    t = 87 * MIN; k.stamp({ phase: 'copy', current: 0, total: 631, title: '' })
    t = 97 * MIN; const db = k.stamp({ phase: 'db', current: 0, total: 1, title: 'Writing' })
    assert.equal(db.leftEnds, undefined, 'the bar is not given a range in the last steps')
    t = 98 * MIN
    assert.equal(k.finish(token, true), undefined, 'finish returns at once')
    await k.settled()
    const kept = parseSyncTimes(JSON.parse(await readFile(timesFile(stateDir), 'utf-8')))
    assert.equal(kept.length, 1)
    assert.equal(kept[0].codec, 'mp3')
    assert.equal(kept[0].prepareMs, 87 * MIN, 'the prepare step timed from the first event, buffered or not')
    assert.equal(k.stamp({ phase: 'copy', current: 1, total: 2, title: '' }).leftEnds, undefined)
  })

  test('a failed or cancelled sync is not remembered; an unknown card or a broken read gets no estimate and no error', async () => {
    const { stateDir, mount } = await fakeGen1()
    const k = createSyncClockKeeper({ stateDir, now: () => 0, warn: () => {} })
    const token = k.begin(mount, gen1Tracks())
    await k.settled()
    k.stamp({ phase: 'preflight', current: 0, total: 631, title: 'Preparing: a' })
    k.finish(token, false)
    await k.settled()
    await assert.rejects(readFile(timesFile(stateDir), 'utf-8'))
    const blank = await mkdtemp(join(tmpdir(), 'jt-sync-clock-blank-'))
    const t2 = k.begin(blank, gen1Tracks())
    await k.settled()
    assert.equal(k.stamp({ phase: 'preflight', current: 1, total: 2, title: 'Preparing: a' }).leftEnds, undefined)
    k.finish(t2, true)
    assert.equal(k.begin(null, gen1Tracks()), null)
    // A history file that isn't JSON: the sync goes on, the estimate just has no history.
    await mkdir(join(stateDir, 'ipod-pools', GEN1_IPOD_ID), { recursive: true })
    await writeFile(timesFile(stateDir), 'not json', 'utf-8')
    const warned: string[] = []
    const k2 = createSyncClockKeeper({ stateDir, now: () => 0, warn: (m) => warned.push(m) })
    const t3 = k2.begin(mount, gen1Tracks())
    await k2.settled()
    assert.ok(t3)
    assert.equal(warned.length, 1)
    assert.equal(k2.stamp({ phase: 'preflight', current: 1, total: 2, title: 'Preparing: a' }).leftEnds, undefined)
  })
})
