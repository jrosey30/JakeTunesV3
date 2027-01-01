/**
 * Plays an iPod brings home stay (Brief 283, 2027-01-01).
 *
 * At launch the saved overrides were laid over the library as they were. For a song that had ever
 * finished on this Mac they hold an older play count and last-played time, so every iPod play
 * brought home since was undone at the next launch.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keepCounter } from '../../common/play-counters.ts'
import { planRestore, readLedgers, restoreIpodPlays, RESTORE_FILE, type RestoreHost } from '../ipod-plays-restore.ts'

const day = (n: number): number => Date.UTC(2026, 10, n, 12)
const iso = (n: number): string => new Date(day(n)).toISOString()

describe('a saved counter never lowers the library', () => {
  it('the higher of the two stands, for every counter', () => {
    assert.equal(keepCounter('playCount', 5, 4), 5)
    assert.equal(keepCounter('playCount', 4, 5), 5)
    assert.equal(keepCounter('lastPlayedAt', day(9), day(3)), day(9))
    assert.equal(keepCounter('skipCount', 2, 1), 2)
    assert.equal(keepCounter('playCount', undefined, 3), 3)
    assert.equal(keepCounter('playCount', '7', 3), 7)
  })
  it('anything else is his edit, and the saved value stands', () => {
    assert.equal(keepCounter('rating', 5, 0), 0)
    assert.equal(keepCounter('title', 'Zed', 'Abc'), 'Abc')
    assert.equal(keepCounter('year', 1999, 1984), 1984)
  })
  it('the library load goes through it', () => {
    const app = readFileSync(join(import.meta.dirname, '../../renderer/App.tsx'), 'utf-8')
    assert.match(app, /tr\[field\] = keepCounter\(field, tr\[field\], coerced\)/)
  })
})

const run = (when: number, plays: Array<[number, number, number]>): { when: number; plays: Array<{ id: number; delta: number; lastPlayedMs: number }> } =>
  ({ when: day(when), plays: plays.map(([id, delta, at]) => ({ id, delta, lastPlayedMs: at })) })
const ov = (playCount: number, last: number): { fields: Record<string, string> } => ({ fields: { playCount: String(playCount), lastPlayedAt: String(last) } })

describe('planRestore', () => {
  it('adds back what came home after the saved count, and its newest time', () => {
    const p = planRestore(
      [run(5, [[1, 2, day(4)]]), run(9, [[1, 1, day(8)]])],
      [{ id: 1, playCount: 3, lastPlayedAt: day(2) }],
      { 1: ov(3, day(2)) })
    assert.deepEqual(p.targets, { 1: { playCount: 6, lastPlayedAt: day(8) } })
    assert.deepEqual(p.before, { 1: { playCount: 3, lastPlayedAt: day(2) } })
    assert.equal(p.plays, 3)
  })
  it('a song played on the Mac after the iPod came home is left alone: its count may have them', () => {
    const p = planRestore([run(5, [[1, 2, day(4)]])], [{ id: 1, playCount: 9, lastPlayedAt: day(7) }], { 1: ov(9, day(7)) })
    assert.deepEqual(p.targets, {})
  })
  it('a song with no saved count kept its plays', () => {
    const p = planRestore([run(5, [[1, 2, day(4)]])], [{ id: 1, playCount: 2, lastPlayedAt: day(4) }], {})
    assert.deepEqual(p.targets, {})
  })
  it('a library that still holds them is never raised twice', () => {
    const p = planRestore([run(5, [[1, 2, day(4)]])], [{ id: 1, playCount: 5, lastPlayedAt: day(4) }], { 1: ov(3, day(2)) })
    assert.deepEqual(p.targets, {})
  })
  it('an iPod with no clock gives its plays and not its 1970', () => {
    const p = planRestore([run(5, [[1, 1, 600_000]])], [{ id: 1, playCount: 3, lastPlayedAt: day(2) }], { 1: ov(3, day(2)) })
    assert.deepEqual(p.targets, { 1: { playCount: 4, lastPlayedAt: day(2) } })
  })
  it('an id given to a song added since is not that song; song 0 is a song; a song that left is skipped', () => {
    const p = planRestore(
      [run(5, [[0, 1, day(4)], [2, 1, day(4)], [3, 1, day(4)]])],
      [{ id: 0, playCount: 1, lastPlayedAt: day(1) }, { id: 2, playCount: 1, lastPlayedAt: day(1), dateAdded: iso(20) }],
      { 0: ov(1, day(1)), 2: ov(1, day(1)), 3: ov(1, day(1)) })
    assert.deepEqual(Object.keys(p.targets), ['0'])
  })
})

describe('restoreIpodPlays', () => {
  const setup = (): { dir: string; lib: Array<{ id: number; playCount: number; lastPlayedAt: number }>; sent: unknown[]; host: RestoreHost } => {
    const dir = mkdtempSync(join(tmpdir(), 'plays-stay-'))
    mkdirSync(join(dir, 'ipod-pools', 'a'), { recursive: true })
    const line = (when: number, id: number, at: number): string => JSON.stringify({ kind: 'roundtrip', when: iso(when), plays: [{ id, delta: 1, lastPlayedMs: at }] })
    writeFileSync(join(dir, 'ipod-roundtrip-ledger.jsonl'), `${line(5, 1, day(4))}\n{"torn`)
    writeFileSync(join(dir, 'ipod-pools', 'a', 'ipod-roundtrip-ledger.jsonl'), `${line(6, 1, day(5))}\n`)
    const lib = [{ id: 1, playCount: 3, lastPlayedAt: day(2) }]
    const sent: unknown[] = []
    const host: RestoreHost = {
      stateDir: dir, library: async () => lib, overrides: async () => ({ 1: ov(3, day(2)) }),
      send: (updates, summary) => { sent.push({ updates, summary }) }, blocked: () => false,
    }
    return { dir, lib, sent, host }
  }
  it('reads every iPod\'s ledger, a torn line skipped', async () => {
    const { dir } = setup()
    assert.equal((await readLedgers(dir)).length, 2)
  })
  it('sends once, writes what stood before, and is done once the library has them', async () => {
    const { dir, lib, sent, host } = setup()
    assert.equal(await restoreIpodPlays(host), 'sent')
    assert.deepEqual(sent, [{ updates: [{ id: 1, field: 'playCount', value: 5 }, { id: 1, field: 'lastPlayedAt', value: day(5) }], summary: { plays: 2, tracks: 1 } }])
    assert.deepEqual(JSON.parse(readFileSync(join(dir, RESTORE_FILE), 'utf-8')).before, { 1: { playCount: 3, lastPlayedAt: day(2) } })
    lib[0] = { id: 1, playCount: 5, lastPlayedAt: day(5) }
    assert.equal(await restoreIpodPlays(host), 'done')
    assert.equal(await restoreIpodPlays(host), 'already')
    assert.equal(sent.length, 1)
  })
  it('quit before the library saved: the same numbers go again, never more', async () => {
    const { sent, host } = setup()
    await restoreIpodPlays(host)
    assert.equal(await restoreIpodPlays(host), 'sent')
    assert.deepEqual(sent[0], sent[1])
  })
  it('a play on the Mac in between counts on top', async () => {
    const { lib, sent, host } = setup()
    await restoreIpodPlays(host)
    lib[0] = { id: 1, playCount: 6, lastPlayedAt: day(9) }
    assert.equal(await restoreIpodPlays(host), 'done')
    assert.equal(sent.length, 1)
  })
  it('saves locked, or the library not read: nothing is sent and nothing is written down', async () => {
    const { dir, sent, host } = setup()
    assert.equal(await restoreIpodPlays({ ...host, blocked: () => true }), 'waiting')
    assert.equal(await restoreIpodPlays({ ...host, library: async () => [] }), 'waiting')
    assert.equal(sent.length, 0)
    assert.throws(() => readFileSync(join(dir, RESTORE_FILE)))
  })
  it('planned at launch: a song that finishes here before they are sent keeps its own play too', async () => {
    const { lib, sent, host } = setup()
    assert.equal(await restoreIpodPlays(host, true), 'planned')
    assert.equal(sent.length, 0)
    lib[0] = { id: 1, playCount: 4, lastPlayedAt: day(9) }
    assert.equal(await restoreIpodPlays({ ...host, overrides: async () => ({ 1: ov(4, day(9)) }) }), 'sent')
    assert.deepEqual((sent[0] as { updates: unknown }).updates, [{ id: 1, field: 'playCount', value: 6 }])
  })
  it('no ledger, no saved counts, or a ledger that won\'t read: not finished, it looks again next time', async () => {
    const { dir, host } = setup()
    assert.equal(await restoreIpodPlays({ ...host, stateDir: mkdtempSync(join(tmpdir(), 'plays-none-')) }), 'nothing')
    assert.equal(await restoreIpodPlays({ ...host, overrides: async () => ({}) }), 'nothing')
    mkdirSync(join(dir, 'ipod-pools', 'b', 'ipod-roundtrip-ledger.jsonl'), { recursive: true })
    await assert.rejects(restoreIpodPlays(host))
    assert.throws(() => readFileSync(join(dir, RESTORE_FILE)))
    assert.equal(await restoreIpodPlays({ ...host, stateDir: setup().dir }), 'sent')
  })
  it('a record that can\'t be read stops it: twice is worse than late', async () => {
    const { dir, sent, host } = setup()
    writeFileSync(join(dir, RESTORE_FILE), '{"torn')
    assert.equal(await restoreIpodPlays(host), 'waiting')
    assert.equal(sent.length, 0)
  })
})
