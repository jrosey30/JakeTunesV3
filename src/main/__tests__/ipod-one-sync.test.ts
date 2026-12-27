/**
 * One button per iPod (Jake, 2026-11-07: "activity sync is kind of obsolete.
 * can we just make the sync process for specific ipods easy and pretty
 * straight forward").
 *
 * The plan that one Sync puts on the plugged-in iPod:
 *   • the Original → its Top 1000 (exactly 1,000, most-loved fill when the list is short)
 *   • any other registered iPod → its list from homemini, whole (at most 5,000), never filler
 *   • an unknown iPod, or none → refused
 * No size picker, no brief, no Music Man — for either.
 */
import { IPOD_LIST_MAX } from '../../common/ipod-list-doc.ts'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { planOneSync, ONE_SYNC_SIZE, type OneSyncDeps, type OneSyncIpod, type OneSyncTrack } from '../ipod-one-sync.ts'
import { readyLine, leftOffLine, listErrorLine, syncButtonLabel, lastSyncedLine, syncingStep } from '../../common/ipod-one-sync-plan.ts'
import { syncFailureCopy } from '../../common/sync-failure-copy.ts'
import { planTracks } from '../../renderer/utils/workoutIpodSync.ts'
import type { Track } from '../../renderer/types.ts'

const device = readFileSync(join(import.meta.dirname, '..', '..', 'renderer/views/DeviceView.tsx'), 'utf-8')

const ORIGINAL: OneSyncIpod = { status: 'known', id: 'orig-0001', name: 'Original', color: 'silver', primary: true }
const PUNK: OneSyncIpod = { status: 'known', id: '0d8fc490-74d1-4232-9a35-1801a66f4fde', name: 'punkPod', color: 'pink', primary: false }

function song(id: number, extra: Partial<OneSyncTrack> = {}): OneSyncTrack {
  return { id, title: `Song ${id}`, artist: `Band ${id % 97}`, path: `:iPod_Control:Music:F00:${id}.m4a`, codec: 'alac', duration: 200_000, genre: 'Rock', ...extra }
}
const library = (n: number, from = 1): OneSyncTrack[] => Array.from({ length: n }, (_, i) => song(from + i))

interface Calls { top1000: number; list: number }
function deps(ipod: OneSyncIpod, over: Partial<OneSyncDeps> = {}): { d: OneSyncDeps; calls: Calls } {
  const calls: Calls = { top1000: 0, list: 0 }
  const d: OneSyncDeps = {
    ipod: async () => ipod,
    top1000: async () => { calls.top1000++; return null },
    list: async () => { calls.list++; return null },
    ineligible: async () => new Set<number>(),
    ...over,
  }
  if (over.top1000) { const f = over.top1000; d.top1000 = async () => { calls.top1000++; return f() } }
  if (over.list) { const f = over.list; d.list = async () => { calls.list++; return f() } }
  return { d, calls }
}

describe('the Original: its Top 1000', () => {
  it('syncs the ranked list, best first, exactly 1,000, and never asks for a list', async () => {
    const lib = library(3000)
    const ranked = Array.from({ length: 1000 }, (_, i) => 2000 - i)   // rank 1 = id 2000
    const { d, calls } = deps(ORIGINAL, { top1000: async () => ranked })
    const plan = await planOneSync(d, lib)
    assert.ok(plan.ok)
    assert.equal(plan.kind, 'original')
    assert.equal(plan.setName, 'Top 1000')
    assert.equal(plan.trackIds.length, ONE_SYNC_SIZE)
    assert.deepEqual(plan.trackIds.slice(0, 3), [2000, 1999, 1998])
    assert.deepEqual(plan.leftOff, [])
    assert.equal(plan.note, null)
    assert.equal(calls.top1000, 1)
    assert.equal(calls.list, 0, 'the Original never reads a list')
  })

  it('a song that can’t go on is skipped, and the most-loved songs in the library fill to 1,000', async () => {
    const lib = library(1500)
    lib[4] = song(5, { audioMissing: true })                 // ranked, can't board
    lib[9] = song(10, { title: 'Intro (Skit)' })              // ranked, a skit
    lib[1399] = song(1400, { rating: 100, playCount: 50 })    // not ranked, most loved
    const ranked = Array.from({ length: 1000 }, (_, i) => i + 1)
    const concert = new Set([20])
    const { d } = deps(ORIGINAL, { top1000: async () => ranked, ineligible: async () => concert })
    const plan = await planOneSync(d, lib)
    assert.ok(plan.ok)
    assert.equal(plan.trackIds.length, 1000)
    assert.ok(!plan.trackIds.includes(5) && !plan.trackIds.includes(10) && !plan.trackIds.includes(20))
    assert.equal(plan.trackIds[997], 1400, 'the first fill seat goes to the most-loved song')
    assert.equal(new Set(plan.trackIds).size, 1000)
    // The app fills the seats itself and says nothing (2026-11-19).
    assert.equal(plan.note, null)
  })

  it('homemini away: refused in plain words — no Music Man, no guess', async () => {
    const { d } = deps(ORIGINAL)
    const plan = await planOneSync(d, library(2000))
    assert.equal(plan.ok, false)
    assert.equal(plan.kind, 'original')
    assert.equal(plan.ok ? '' : plan.error, 'Can’t get the Top 1000 right now. Try again in a minute.')
    assert.equal(syncFailureCopy(plan.ok ? '' : plan.error).stage, 'build')
  })

  it('song 0 stays song 0 when a later library row has no id', async () => {
    const song0 = song(0, { title: 'New York Telephone Conversation', artist: 'Lou Reed' })
    const blank = { ...song(99), id: null as unknown as number, title: 'broken row', artist: 'Nobody' }
    const lib = [song0, blank, song(1)]
    const { d } = deps(ORIGINAL, { top1000: async () => [0, 1] })
    const plan = await planOneSync(d, lib)
    assert.ok(plan.ok)
    assert.deepEqual(plan.trackIds, [0, 1])
    const rows = planTracks(plan, lib as unknown as Track[])
    assert.deepEqual(rows.map((t) => t.id), [0, 1])
    assert.equal(rows[0]?.title, 'New York Telephone Conversation')
  })
})

describe('any other iPod: its list, never filler', () => {
  it('syncs exactly its list from homemini, in list order, and never asks for the Top 1000', async () => {
    const lib = library(5000)
    const ids = [4200, 17, 999, 3]
    const { d, calls } = deps(PUNK, { list: async () => ({ ids, note: null }) })
    const plan = await planOneSync(d, lib)
    assert.ok(plan.ok)
    assert.equal(plan.kind, 'list')
    assert.equal(plan.ipodName, 'punkPod')
    assert.equal(plan.setName, 'punkPod')
    assert.deepEqual(plan.trackIds, ids)
    assert.equal(calls.list, 1)
    assert.equal(calls.top1000, 0, 'a list-only iPod never reads the Top 1000')
  })

  it('a list keeps song 0 and never boards a blank id as that song', async () => {
    const song0 = song(0, { title: 'New York Telephone Conversation', artist: 'Lou Reed' })
    const blank = { ...song(99), id: null as unknown as number, title: 'broken row', artist: 'Nobody' }
    const lib = [song0, blank, song(1)]
    const plan = await planOneSync(deps(PUNK, { list: async () => ({ ids: [0, 1], note: null }) }).d, lib)
    assert.ok(plan.ok)
    assert.deepEqual(plan.trackIds, [0, 1])
    const rows = planTracks(plan, lib as unknown as Track[])
    assert.equal(rows[0]?.title, 'New York Telephone Conversation')
    assert.deepEqual(rows.map((t) => t.id), [0, 1])
  })

  it('what can’t go on is left off and named; a song not in the library or in a full concert is left off quietly (2026-11-19)', async () => {
    const lib = library(50)
    lib[1] = song(2, { audioMissing: true, title: 'Gone', artist: 'Ghost Band' })
    const ids = [1, 2, 3, 77777, 4, 5]
    const { d } = deps(PUNK, { list: async () => ({ ids, note: null }), ineligible: async () => new Set([4]) })
    const plan = await planOneSync(d, lib)
    assert.ok(plan.ok)
    assert.deepEqual(plan.trackIds, [1, 3, 5])
    assert.deepEqual(plan.leftOff.map((l) => [l.id, l.why]), [
      [2, 'its audio file is missing everywhere'],
    ])
    assert.equal(plan.leftOff[0].title, 'Gone')
    // Jake, 2026-11-19, on "Can’t sync 3 songs on iBANDCAMP’s list: Song 13903 (it isn’t in this
    // library) and 2 more.": one plain line, names, no ids, no brackets, no "and N more".
    assert.equal(leftOffLine(plan), '1 song is missing its file and was left off: Gone.')
    assert.equal(listErrorLine(plan), leftOffLine(plan))
    assert.doesNotMatch(leftOffLine(plan) ?? '', /\d{4,}|\(|and \d+ more|Song \d/)
  })

  it('a short song, an intro or a segue on the list goes on: a list is what Jake chose (2026-11-17)', async () => {
    const lib = library(10)
    lib[2] = song(3, { title: 'Intro', duration: 50_000, genre: 'Pop' })
    const plan = await planOneSync(deps(PUNK, { list: async () => ({ ids: [1, 2, 3, 4], note: null }) }).d, lib)
    assert.ok(plan.ok)
    assert.deepEqual(plan.trackIds, [1, 2, 3, 4])
    assert.deepEqual(plan.leftOff, [])
    assert.equal(listErrorLine(plan), null)
  })

  it('a list past 1,000 goes on whole, in order (2026-11-13: a list’s cap can be raised to 5,000)', async () => {
    const lib = library(1500)
    const { d } = deps(PUNK, { list: async () => ({ ids: lib.map((t) => t.id), note: null }) })
    const plan = await planOneSync(d, lib)
    assert.ok(plan.ok)
    assert.equal(plan.trackIds.length, 1500)
    assert.deepEqual([plan.trackIds[0], plan.trackIds[1], plan.trackIds[1499]], [1, 2, 1500])
  })

  it('all of a full list go on; nothing past IPOD_LIST_MAX ever does (5,000 → 10,000 on 2026-11-18, 25,000 on 2026-12-09)', async () => {
    const lib = library(IPOD_LIST_MAX + 200)
    const { d } = deps(PUNK, { list: async () => ({ ids: lib.map((t) => t.id), note: null }) })
    const plan = await planOneSync(d, lib)
    assert.ok(plan.ok)
    assert.equal(plan.trackIds.length, IPOD_LIST_MAX)
    assert.equal(new Set(plan.trackIds).size, IPOD_LIST_MAX)
    assert.equal(plan.trackIds[IPOD_LIST_MAX - 1], IPOD_LIST_MAX)
  })

  it('homemini away: the last good list is used quietly (2026-11-19: the app fixes it, says nothing)', async () => {
    const note = 'homemini didn’t answer — using the list from Nov 7, 1:15 PM.'
    const { d } = deps(PUNK, { list: async () => ({ ids: [1, 2], note }) })
    const plan = await planOneSync(d, library(5))
    assert.ok(plan.ok)
    assert.deepEqual(plan.trackIds, [1, 2])
    assert.equal(plan.note, null)
  })

  it('an empty list, or none of it able to go on, is refused before anything is written', async () => {
    const empty = await planOneSync(deps(PUNK, { list: async () => ({ ids: [], note: null }) }).d, library(5))
    assert.equal(empty.ok, false)
    assert.equal(empty.ok ? '' : empty.error, 'punkPod has no songs yet.')
    assert.equal(syncFailureCopy(empty.ok ? '' : empty.error).stage, 'build')
    const none = await planOneSync(deps(PUNK, { list: async () => ({ ids: [900, 901], note: null }) }).d, library(5))
    assert.equal(none.ok, false)
    assert.equal(none.ok ? '' : none.error, 'None of punkPod’s songs can go on it.')
    assert.equal(syncFailureCopy(none.ok ? '' : none.error).stage, 'build')
  })
})

describe('no iPod, or one JakeTunes doesn’t know: refused', () => {
  it('unknown → refused, and neither the Top 1000 nor a list is read', async () => {
    const { d, calls } = deps({ status: 'unknown' }, { top1000: async () => [1, 2], list: async () => ({ ids: [1], note: null }) })
    const plan = await planOneSync(d, library(10))
    assert.equal(plan.ok, false)
    assert.equal(plan.kind, 'unknown')
    assert.deepEqual(calls, { top1000: 0, list: 0 })
  })
  it('none → refused', async () => {
    const plan = await planOneSync(deps({ status: 'none' }).d, library(10))
    assert.equal(plan.ok, false)
    assert.equal(plan.kind, 'none')
  })
  it('an identity read that throws counts as no iPod, never as the Original', async () => {
    const plan = await planOneSync(deps(ORIGINAL, { ipod: async () => { throw new Error('card gone') } }).d, library(10))
    assert.equal(plan.ok, false)
    assert.equal(plan.kind, 'none')
  })
})

describe('the words on the Device page', () => {
  it('names are never shortened', async () => {
    const plan = await planOneSync(deps(PUNK, { list: async () => ({ ids: Array.from({ length: 847 }, (_, i) => i + 1), note: null }) }).d, library(900))
    assert.ok(plan.ok)
    assert.equal(readyLine(plan), 'punkPod · 847 songs ready')
    assert.equal(syncButtonLabel('punkPod'), 'Sync punkPod')
    assert.equal(syncButtonLabel('A Very Long iPod Name That Keeps Going'), 'Sync A Very Long iPod Name That Keeps Going')
    assert.equal(leftOffLine(plan), null)
  })
  it('last synced reads like a date, and the progress step says the count in words', () => {
    assert.match(lastSyncedLine('2026-11-07T18:15:00Z'), /^Last synced Nov 7, \d{1,2}:15 [AP]M$/)
    assert.equal(lastSyncedLine(null), 'Not synced yet')
    assert.equal(lastSyncedLine('junk'), 'Not synced yet')
    assert.equal(syncingStep('Top 1000', 1000), 'Syncing 1,000 songs to Top 1000…')
    // The strip's target travels as a number, never parsed from these words.
    assert.match(device, /step: syncingStep\(fresh\.setName, finalTracks\.length\), target: finalTracks\.length/)
  })
})

describe('wiring (source locks)', () => {
  const read = (p: string) => readFileSync(join(import.meta.dirname, '..', '..', p), 'utf-8')
  const util = read('renderer/utils/workoutIpodSync.ts')
  const ipc = read('main/workout-sync-ipc.ts')
  const one = read('main/ipod-one-sync.ts')

  it('the Device page has one Sync button, through the plan and the activity engine — no size, no sheet, no review', () => {
    assert.match(device, /planIpodSync\(/)
    assert.match(device, /onClick=\{\(\) => \{ void runOneSync\(\) \}\}/)
    assert.match(device, /origin: 'activity-click'/)
    assert.doesNotMatch(device, /ActivitySheet|SyncReviewSheet|buildWorkoutIpodSyncPayload|device-sync-size|quickTarget|requestPoolMode|Sync the Pool|profileName/)
    assert.doesNotMatch(device, />\{syncing \? 'Syncing…' : 'Activity Sync'\}</)
    // The progress strip and its Details / Dismiss lines stay.
    assert.match(device, /SYNC_STEPS\.map/)
    assert.match(device, /'Hide details' : 'Details'/)
  })

  it('the plan asks main for nothing but the library rows — never a size, a brief or a pool', () => {
    assert.match(util, /api\(allTracks\.map\(toPlanTrack\)\)/)
    assert.doesNotMatch(util, /buildWorkoutSyncSet|\btarget:|getPoolIds/)
  })

  it('main plans without Music Man: no Claude call, no vibe, no picker', () => {
    const handler = ipc.slice(ipc.indexOf("ipc.handle('plan-ipod-sync'"), ipc.indexOf("ipc.handle('build-workout-sync-set'"))
    assert.ok(handler.length > 0)
    assert.doesNotMatch(handler, /claudeCall|askActivityVibe|selectWorkoutSyncSet|brief/)
    assert.doesNotMatch(one, /claudeCall|askActivityVibe|selectWorkoutSyncSet|musicMan/i)
  })

  it('one Sync names songs with the song-id rule, so a blank id is never song 0', () => {
    const fill = read('main/activity-fill.ts')
    const engine = read('main/ipod-activity-engine.ts')
    assert.match(one, /toSongId\(/, 'one Sync still maps a blank library id onto song 0')
    assert.match(util, /toSongId\(/, 'planTracks still maps a blank library id onto song 0')
    assert.match(fill, /toSongId\(/, 'activity fill still maps a blank id onto song 0')
    assert.match(engine, /toSongId\(/, 'the activity engine still maps a blank id onto song 0')
    assert.doesNotMatch(util, /Number\(t\.id\)/, 'planTracks still turns a blank id into song 0')
  })

  it('the two sheets are gone', () => {
    assert.throws(() => read('renderer/components/ActivitySheet.tsx'))
    assert.throws(() => read('renderer/components/SyncReviewSheet.tsx'))
  })
})
