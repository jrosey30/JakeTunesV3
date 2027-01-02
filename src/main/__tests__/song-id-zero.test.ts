/**
 * Song id 0 is a song (2026-12-18). Library ids start at 0: the first song ever
 * imported is 0. Every iPod check asked for "> 0", so the day homemini's daily
 * adds put that song on the Classic's list, this Mac refused the WHOLE list and
 * synced the old one for six days.
 *
 * Allowing 0 has a trap: Number(null), Number('') and Number([]) are all 0, so a
 * blank in a file must never become that song.
 */
import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isSongId, songIdsFrom, songIdsFromMixTracks, toSongId, tracksBySongId } from '../../common/song-id.ts'
import { parseIpodList } from '../../common/ipod-list-doc.ts'
import { parseDecisionQueue, parseProposalSet, queueDecision } from '../../common/ipod-list-proposals.ts'
import { parseListenTest, pickListenTestSongs } from '../../common/ipod-listen-test.ts'
import { parseAiMixtapes } from '../../common/ai-mixtapes.ts'
import { parseWeeklyPlaylist } from '../../common/listen-more-weekly.ts'
import { parsePlaysElsewhere } from '../../common/plays-elsewhere.ts'
import { parseQuizList } from '../../common/top1000-doc.ts'
import { cleanTrackIds } from '../../common/ipod-playlists-view.ts'
import { refreshIpodPool } from '../ipod-list-pool.ts'
import { createProposalsDesk } from '../ipod-list-proposals.ts'
import { buildKeepDoc, gateFor, keepsColon, parseKeepDoc } from '../ipod-keep-local.ts'
import { diffIpodTarget, readManifestIds } from '../ipod-sync-ready.ts'
import { parseShelfJoins } from '../ipod-shelf-joins.ts'

const ID = '0d8fc490-74d1-4232-9a35-1801a66f4fde'
const now = '2026-12-18T00:00:00.000Z'
const tmps: string[] = []
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'song-zero-')); tmps.push(d); return d }
after(() => { for (const d of tmps) rmSync(d, { recursive: true, force: true }) })

const listDoc = (over: Record<string, unknown> = {}) => ({
  id: ID, name: 'Everything', purpose: null, cap: 1000, ids: [2, 0, 1],
  adds: [{ id: 0, at: now, by: 'brain' }], removed: [{ id: 0, at: now, by: 'claude' }],
  updatedAt: now, brain: { enabled: true, perDay: 3 }, ...over,
})

describe('what a song id is', () => {
  it('0 and up, as a number or as its digits', () => {
    for (const v of [0, 1, 13408]) assert.equal(isSongId(v), true)
    assert.deepEqual(['0', '7', 0, 7].map(toSongId), [0, 7, 0, 7])
  })
  it('a blank is never song 0', () => {
    for (const v of [null, undefined, '', ' ', [], [0], false, true, {}, '0x0', '1e1', -1, '-1', 1.5, '1.5', NaN, Infinity, 2 ** 53]) {
      assert.equal(toSongId(v), null, `${JSON.stringify(v) ?? String(v)} is not a song`)
      assert.equal(isSongId(v), false)
    }
    assert.deepEqual(songIdsFrom([0, null, '3', '', 2.5, 4]), [0, 3, 4])
    for (const v of [null, undefined, {}, '123', 0]) assert.deepEqual(songIdsFrom(v), [])
  })
})

describe('an iPod’s list with song 0 on it', () => {
  it('is read whole, history included', () => {
    const l = parseIpodList(listDoc(), ID)
    assert.deepEqual(l?.ids, [2, 0, 1])
    assert.deepEqual(l?.adds.map((a) => a.id), [0])
    assert.deepEqual(l?.removed.map((a) => a.id), [0])
  })
  it('junk still refuses the list', () => {
    for (const ids of [[1, null], [1, -1], [0, 0], [1, '2'], [1.5]]) assert.equal(parseIpodList(listDoc({ ids })), null)
  })
  it('reaches this Mac’s copy, and is still there when homemini is away', async () => {
    const poolFile = join(tmp(), 'pool.json')
    const base = { deviceId: ID, deviceName: 'Everything', poolFile, nameOf: () => ({ t: 'Song', a: 'Band' }), formatTime: (s: string) => s }
    const on = await refreshIpodPool({ ...base, ask: async () => ({ kind: 'ok', list: parseIpodList(listDoc())! }) } as never)
    assert.deepEqual(on.listIds, [2, 0, 1])
    const off = await refreshIpodPool({ ...base, ask: async () => ({ kind: 'offline', error: 'x' }) } as never)
    assert.deepEqual(off.listIds, [2, 0, 1])
  })
  it('a blank in this Mac’s copy is not song 0', async () => {
    const poolFile = join(tmp(), 'pool.json')
    writeFileSync(poolFile, JSON.stringify({ ids: [1, null, ''], names: {}, updatedAt: now }))
    const off = await refreshIpodPool({ deviceId: ID, deviceName: 'Everything', poolFile, ask: async () => ({ kind: 'offline', error: 'x' }), formatTime: (s: string) => s } as never)
    assert.deepEqual(off.poolIds, [1])
  })
  it('is offered, approved and skipped like any other', async () => {
    const set = parseProposalSet({ id: ID, name: 'Everything', proposedAt: now, proposals: [{ id: 0, why: 'w', at: now }] }, ID)
    assert.deepEqual(set?.proposals.map((p) => p.id), [0])
    assert.deepEqual(queueDecision({}, ID, { approve: [0] }), { [ID]: { approve: [0], reject: [] } })
    assert.deepEqual(parseDecisionQueue({ [ID]: { approve: [], reject: [0, null] } }), { [ID]: { approve: [], reject: [0] } })
    const sent: unknown[] = []
    const desk = createProposalsDesk({
      stateDir: tmp(), log: () => {},
      get: async () => ({ kind: 'offline', error: 'x' }),
      send: async (_id: string, d: unknown) => { sent.push(d); return 'ok' },
    } as never)
    assert.equal((await desk.decide(ID, { approve: [0] })).ok, true)
    assert.deepEqual(sent, [{ approve: [0], reject: [] }])
  })
})

describe('the sync', () => {
  it('song 0 goes on when it is missing, and is the same when it is there', () => {
    assert.deepEqual(diffIpodTarget({ target: [0, 1], onIpod: [1] }), { kind: 'differs', in: [0], out: [] })
    assert.deepEqual(diffIpodTarget({ target: [0, 1], onIpod: [1, 0] }), { kind: 'same' })
  })
  it('song 0 is read back from the last sync; a row with no id is not it', async () => {
    const f = join(tmp(), 'last-sync-manifest.json')
    writeFileSync(f, JSON.stringify({ tracks: [{ id: 0 }, { id: 3 }, { id: null }, {}] }))
    assert.deepEqual(await readManifestIds(f), [0, 3])
  })
  it('song 0’s file stays on this Mac', () => {
    const doc = buildKeepDoc({ top1000: [5], lists: [{ id: ID, name: 'Everything', ids: [0, 5] }], registered: new Set([ID]), previous: null, now })
    assert.deepEqual(doc?.ids, [5, 0])
    const back = parseKeepDoc(JSON.parse(JSON.stringify({ ...doc, ids: [5, 0, null], top1000: [0, null, 5] })))
    assert.deepEqual(back?.ids, [5, 0])
    assert.deepEqual(back?.top1000, [0, 5])
    const songs = [{ id: 0, path: ':zero.m4a' }, { id: null, path: ':blank.m4a' }, { id: 9, path: ':nine.m4a' }]
    const onList = gateFor(true, back, songs)
    assert.deepEqual([':zero.m4a', ':blank.m4a', ':nine.m4a'].map((c) => keepsColon(onList, c)), [true, false, false])
    const without = { ...back!, ids: [9], top1000: [] }
    assert.equal(keepsColon(gateFor(true, without, songs), ':zero.m4a'), false)
    assert.equal(keepsColon(gateFor(true, without, songs, { extraIds: [0] }), ':zero.m4a'), true, 'a newer copy of the list keeps it too')
  })
  it('song 0 can be a listening-test song; a song with no id can’t', () => {
    const t = (id: unknown) => ({ id, path: ':a.m4a', fileSize: 1e6, duration: 1000 })
    assert.deepEqual(pickListenTestSongs([t(0), t(null), t('')] as never).map((x: { id: unknown }) => x.id), [0])
    assert.deepEqual(parseListenTest({ syncedAt: now, ids: [0, 1, null], codec: 'mp3', kbps: 320, answer: null })?.ids, [0, 1])
  })
  it('a shelf save of song 0 is kept', () => {
    const d = parseShelfJoins({ version: 1, joins: [{ opId: 'op-1', listId: ID, ids: [0, null], at: now }] })
    assert.deepEqual(d.joins.map((j) => j.ids), [[0]])
  })
})

describe('lists and plays from homemini', () => {
  it('a daily mix keeps song 0 and never turns a blank id into that song', () => {
    assert.deepEqual(songIdsFromMixTracks([{ id: 5 }, { id: null }, { id: '' }, { id: 0 }, { id: '12' }]), [5, 0, 12])
    assert.deepEqual(songIdsFromMixTracks(null), [])
  })
  it('a tape, the weekly playlist and plays elsewhere keep song 0 and drop blanks', () => {
    const tapes = parseAiMixtapes({ items: [{ id: 'ai-1', source: 'ai', sides: [{ tracks: [{ id: 0 }, { id: null }, { id: 4 }] }] }] })
    assert.deepEqual(tapes?.[0]?.trackIds, [0, 4])
    assert.deepEqual(parseWeeklyPlaylist({ name: 'W', trackIds: [0, null, 4] })?.trackIds, [0, 4])
    const p = parsePlaysElsewhere({ version: 1, counts: { '0': 2, '': 9 }, plays: [{ id: '0', ts: 5, from: 'phone' }, { id: '', ts: 6, from: 'phone' }] })
    assert.deepEqual(p?.counts, { '0': 2 })
    assert.deepEqual(p?.plays.map((x) => x.id), [0])
  })
})

describe('the Top 1000 and an iPod’s playlists', () => {
  it('the Top 1000 keeps song 0 and drops a row with a blank id', () => {
    const progress = { answered: 1, settled: 1, moving: 0 }
    const row = (id: unknown, rank: number) => ({ id, rank, pIn: 1 })
    const q = parseQuizList({ progress, list: [row(5, 1), row(null, 2), row('', 3), row([], 4), row(0, 5)] })
    assert.deepEqual(q?.list.map((e) => e.id), [5, 0])
  })
  it('a playlist takes song 0; a blank is not a list of songs', () => {
    assert.deepEqual(cleanTrackIds([5, 0, '7', 5]), [5, 0, 7])
    for (const v of [[5, null], [5, ''], [5, []]]) assert.equal(cleanTrackIds(v), null)
  })
})

describe('a season mixtape keeps song 0 when a blank library id arrives', () => {
  const song0 = { id: 0, title: 'Song Zero', artist: 'A' }
  const blank = { id: '', title: 'Blank', artist: 'B' }
  const none = { id: null, title: 'None', artist: 'C' }

  it('a later blank row does not overwrite song 0', () => {
    const byId = tracksBySongId([song0, blank, none])
    assert.equal(byId.get(0), song0)
    assert.equal(byId.size, 1)
  })

  it('plays of song 0 still name song 0 after a blank library id', () => {
    const byId = tracksBySongId([song0, blank])
    const ranked = [0].map((id) => byId.get(id)).filter((t): t is typeof song0 => !!t)
    assert.deepEqual(ranked, [song0])
  })
})

describe('one rule, in one place', () => {
  it('import analysis and a shelf save keep song 0, and a blank is not that song', () => {
    const src = join(import.meta.dirname, '..', '..')
    const idx = readFileSync(join(src, 'main/index.ts'), 'utf-8')
    const helper = idx.split('function enqueueAnalysisForImportedTrack')[1]?.split('\nfunction ')[0] ?? ''
    assert.match(helper, /toSongId\(t\.id\)/, 'the import analysis helper does not use the song-id rule')
    assert.doesNotMatch(helper, /trackId <= 0/, 'song 0 is still skipped for analysis after import')
    assert.doesNotMatch(idx, /trackId > 0/, 'an import road still asks for an id above 0')
    const store = readFileSync(join(src, 'main/streamrip-store/index.ts'), 'utf-8')
    const shelf = store.split('const shelfList = currentJob().forIpodList')[1]?.split('const dupes')[0] ?? ''
    assert.match(shelf, /songIdsFrom\(/, 'a shelf save does not use the song-id rule')
    assert.doesNotMatch(shelf, /n > 0/, 'a shelf save still drops song 0')
    const mixes = readFileSync(join(src, 'main/ipc/mobile-reads-ipc.ts'), 'utf-8')
    assert.match(mixes, /songIdsFromMixTracks\(/, 'daily mix hydration does not use the song-id rule')
    assert.doesNotMatch(mixes, /Number\(t\.id\)/, 'a daily mix still turns a blank id into song 0')
  })
  it('song 0 starting still reconnects the last external device', () => {
    const src = join(import.meta.dirname, '..', '..')
    const toolbar = readFileSync(join(src, 'renderer/components/playback/Toolbar.tsx'), 'utf-8')
    const reconnect = toolbar.split('On every track start, attempt to reconnect')[1]?.split('}, [pb.nowPlaying?.id, defaultDeviceId]')[0] ?? ''
    assert.ok(reconnect.includes('listAudioDevices'), 'the reconnect effect was found')
    assert.doesNotMatch(reconnect, /if \(!pb\.nowPlaying\?\.id\) return/, 'song 0 is treated as no song playing')
    assert.match(reconnect, /if \(pb\.nowPlaying\?\.id == null\) return/, 'reconnect still runs when song 0 starts')
  })
  it('a season mixtape looks songs up by the song-id rule', () => {
    const src = join(import.meta.dirname, '..', '..')
    const tapes = readFileSync(join(src, 'main/mixtapes.ts'), 'utf-8')
    assert.match(tapes, /tracksBySongId\(/, 'mixtapes still map library ids with Number')
    assert.doesNotMatch(tapes, /Number\(t\.id\)/, 'a mixtape still turns a blank library id into song 0')
    assert.doesNotMatch(tapes, /const id = Number\(v\)/, 'a tape sequence still turns a blank id into song 0')
  })
  it('no iPod file asks for an id above 0 by itself', () => {
    const src = join(import.meta.dirname, '..', '..')
    const files = ['common', 'main', 'main/ipc', 'renderer'].flatMap((d) => readdirSync(join(src, d)).filter((f) => /^(ipod|top1000)/i.test(f) && /\.tsx?$/.test(f)).map((f) => join(src, d, f)))
    assert.ok(files.length > 30, 'the iPod files were found')
    const bad = files.flatMap((f) => readFileSync(f, 'utf-8').split('\n').flatMap((line, i) =>
      !/^\s*(\/\/|\/?\*)/.test(line) && (/\b(id|trackId|songId)\)? *(> 0|<= 0|< 1|>= 1)\b/.test(line) || /ids?\b.*map\(Number\)\.filter\(.*(> 0|isInteger)/i.test(line)) ? [`${f.slice(src.length + 1)}:${i + 1}`] : []))
    assert.deepEqual(bad, [])
  })
})
