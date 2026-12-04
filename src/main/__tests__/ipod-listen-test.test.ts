/**
 * Five test songs before the rest, and the size a list takes in an iPod's own format
 * (common/ipod-listen-test.ts, Gen 1, 2026-12-04). The road through the set-up handlers is in
 * ipod-onboarding-ipc.test.ts.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LISTEN_TEST_SONGS, isTestSync, listBytesOnIpod, listenTestState, listenTestSyncRefusal, parseListenTest, pickListenTestSongs, songBytesOnIpod,
  type ListenTestRecord,
} from '../../common/ipod-listen-test.ts'
import type { IpodAudioProfile } from '../../common/ipod-audio-format.ts'

const MP3: IpodAudioProfile = { codec: 'mp3', kbps: 320, enabled: true }
const AAC: IpodAudioProfile = { codec: 'aac', kbps: 256, enabled: true }
const ALAC: IpodAudioProfile = { codec: 'alac', enabled: true }
const AT = '2026-12-04T20:00:00.000Z'
const test1: ListenTestRecord = { syncedAt: AT, ids: [1, 2, 3, 4, 5], codec: 'mp3', kbps: 320, answer: null }
const sealed = (songs: number, at = AT) => ({ sealed: true, songs, at })

describe('where the test stands', () => {
  test('no test: ALAC, no profile, a profile switched off, the Original', () => {
    for (const profile of [ALAC, null, { ...MP3, enabled: false }]) {
      assert.deepEqual(listenTestState({ profile, primary: false, last: null, test: null }), { kind: 'none' })
    }
    assert.deepEqual(listenTestState({ profile: MP3, primary: true, last: null, test: null }), { kind: 'none' })
  })

  test('a new iPod that gets MP3s or AACs: the next Sync puts the test songs on', () => {
    assert.deepEqual(listenTestState({ profile: MP3, primary: false, last: null, test: null }), { kind: 'before', format: '320k MP3' })
    assert.deepEqual(listenTestState({ profile: AAC, primary: false, last: { sealed: false, songs: 0, at: '' }, test: null }), { kind: 'before', format: '256k AAC' })
  })

  test('already synced in its format before this rule (IndieSleaze, 206 songs heard): no test', () => {
    assert.deepEqual(listenTestState({ profile: AAC, primary: false, last: sealed(206), test: null }), { kind: 'none' })
  })

  test('the test songs are on: listen; "wrong": off; "right": done', () => {
    assert.deepEqual(listenTestState({ profile: MP3, primary: false, last: sealed(5), test: test1 }), { kind: 'listen', songs: 5, format: '320k MP3' })
    assert.deepEqual(listenTestState({ profile: MP3, primary: false, last: sealed(5), test: { ...test1, answer: 'off' } }), { kind: 'off', format: '320k MP3' })
    assert.deepEqual(listenTestState({ profile: MP3, primary: false, last: sealed(5), test: { ...test1, answer: 'clean' } }), { kind: 'none' })
  })

  test('heard clean on this iPod (verifiedFormats): never again for that format', () => {
    assert.deepEqual(listenTestState({ profile: { ...MP3, verifiedFormats: ['mp3'] }, primary: false, last: null, test: null }), { kind: 'none' })
    // A different format than the one heard still gets its own test.
    assert.equal(listenTestState({ profile: { ...AAC, verifiedFormats: ['mp3'] }, primary: false, last: null, test: null }).kind, 'before')
  })

  test('a test record for another format, or for a sync that is not the last one, does not count', () => {
    // The format changed to AAC after an MP3 test: the AAC needs its own.
    assert.equal(listenTestState({ profile: AAC, primary: false, last: sealed(5), test: test1 }).kind, 'none', 'synced since by something else: already on the iPod')
    assert.equal(listenTestState({ profile: AAC, primary: false, last: null, test: test1 }).kind, 'before')
    // A later sealed sync that isn't the test (synced before the rule existed on this Mac).
    assert.equal(listenTestState({ profile: MP3, primary: false, last: sealed(631, '2026-12-05T00:00:00.000Z'), test: test1 }).kind, 'none')
  })

  test('a test whose record could not be tied to its sync (still pending) still counts as the test', () => {
    const pending = { ...test1, syncedAt: 'pending:2026-12-04T19:59:00.000Z' }
    assert.equal(listenTestState({ profile: MP3, primary: false, last: sealed(5), test: pending }).kind, 'listen', 'never "already synced": the list does not go on unheard')
    assert.equal(listenTestState({ profile: MP3, primary: false, last: sealed(5), test: { ...pending, answer: 'off' } }).kind, 'off')
    assert.equal(isTestSync(sealed(5), pending), true)
    assert.equal(isTestSync(sealed(631, '2026-12-05T00:00:00.000Z'), { ...pending, answer: 'clean' }), false, 'answered right: a later sync is the list')
    assert.equal(isTestSync({ sealed: false, songs: 0, at: '' }, pending), false, 'a test that never sealed is no test: the next Sync tries again')
    assert.equal(listenTestState({ profile: MP3, primary: false, last: null, test: pending }).kind, 'before')
  })

  test('Sync waits while Jake listens, and stays shut after "wrong"; never otherwise', () => {
    assert.match(listenTestSyncRefusal({ kind: 'listen', songs: 5, format: '320k MP3' }, 'Gen 1') ?? '', /^Listen to the 5 test songs on Gen 1 first/)
    assert.match(listenTestSyncRefusal({ kind: 'off', format: '320k MP3' }, 'Gen 1') ?? '', /Nothing more goes on until that’s fixed\.$/)
    assert.equal(listenTestSyncRefusal({ kind: 'before', format: '320k MP3' }, 'Gen 1'), null)
    assert.equal(listenTestSyncRefusal({ kind: 'none' }, 'Gen 1'), null)
  })

  test('the record file: anything torn or odd is no record', () => {
    assert.deepEqual(parseListenTest(test1), test1)
    for (const bad of [null, [], 'x', { ...test1, syncedAt: '' }, { ...test1, codec: 'alac' }]) assert.equal(parseListenTest(bad), null)
    assert.equal(parseListenTest({ ...test1, answer: 'maybe' })?.answer, null)
  })
})

describe('the five test songs', () => {
  const song = (id: number, ext: string, kbps: number, minutes = 4) => {
    const ms = minutes * 60_000
    return { id, path: `:iPod_Control:Music:F00:S${id}${ext}`, duration: ms, fileSize: Math.round((kbps * 1000 / 8) * (ms / 1000)) }
  }

  test('one of each kind of file the iPod will get: the hi-res master, an MP3, an AAC, then CD lossless', () => {
    const list = [song(1, '.m4a', 900), song(2, '.m4a', 256), song(3, '.m4a', 850), song(4, '.mp3', 192), song(5, '.m4a', 4600), song(6, '.m4a', 880), song(7, '.m4a', 910)]
    assert.deepEqual(pickListenTestSongs(list).map((t) => t.id), [5, 4, 2, 1, 3])
  })

  test('a list with only lossless songs (Gen 1 today): the highest bitrate, then list order', () => {
    const list = [song(1, '.m4a', 900), song(2, '.m4a', 6300), song(3, '.m4a', 850), song(4, '.m4a', 1000), song(5, '.m4a', 870), song(6, '.m4a', 880)]
    assert.deepEqual(pickListenTestSongs(list).map((t) => t.id), [2, 1, 3, 4, 5])
  })

  test('never more than five, never the same song twice, fewer when the list is shorter', () => {
    const list = Array.from({ length: 40 }, (_, i) => song(i + 1, i % 3 ? '.m4a' : '.mp3', 300 + i * 50))
    const five = pickListenTestSongs(list)
    assert.equal(five.length, LISTEN_TEST_SONGS)
    assert.equal(new Set(five).size, LISTEN_TEST_SONGS)
    assert.deepEqual(pickListenTestSongs([song(1, '.m4a', 900), song(2, '.mp3', 320)]).map((t) => t.id), [1, 2])
    assert.deepEqual(pickListenTestSongs([]), [])
  })

  test('a song with no size or length still fills a seat (list order)', () => {
    assert.deepEqual(pickListenTestSongs([{ id: 9, path: ':a.m4a' }, { id: 8, path: ':b.m4a' }]).map((t) => t.id), [9, 8])
  })
})

describe('what a list takes on the iPod', () => {
  const flac = { id: 1, path: ':x.m4a', duration: 240_000, fileSize: 30_000_000 }
  const mp3 = { id: 2, path: ':y.mp3', duration: 240_000, fileSize: 5_000_000 }
  const aac = { id: 3, path: ':z.m4a', duration: 240_000, fileSize: 7_700_000 }

  test('MP3 320: every song that isn’t an MP3 at 320k; an MP3 as it is', () => {
    const at320 = 240 * 320 * 125 + 32 * 1024
    assert.equal(songBytesOnIpod(flac, MP3), at320)
    assert.equal(songBytesOnIpod(aac, MP3), at320, 'an AAC becomes a 320k MP3, bigger than itself')
    assert.equal(songBytesOnIpod(mp3, MP3), 5_000_000)
  })

  test('AAC 256: lossless shrinks, a lossy song is never counted bigger than itself', () => {
    assert.equal(songBytesOnIpod(flac, AAC), 240 * 256 * 125 + 32 * 1024)
    assert.equal(songBytesOnIpod(mp3, AAC), 5_000_000)
  })

  test('ALAC, or no profile: the originals, as before', () => {
    assert.equal(listBytesOnIpod([flac, mp3, aac], ALAC), 42_700_000)
    assert.equal(listBytesOnIpod([flac, mp3, aac], null), 42_700_000)
  })

  test('nothing known: null (the check says it can’t tell)', () => {
    assert.equal(listBytesOnIpod([], MP3), null)
    assert.equal(listBytesOnIpod([{ id: 1, path: ':x.m4a' }], MP3), null)
  })

  test('Gen 1’s list (631 songs, 16.96 GB as originals) comes to about 6.6 GB at 320k', () => {
    // Its shape: 631 lossless songs averaging ~4 min 10 s at ~860 kbps.
    const list = Array.from({ length: 631 }, (_, i) => ({ id: i + 1, path: `:s${i}.m4a`, duration: 250_000 + (i % 7) * 1000, fileSize: 26_880_000 }))
    const bytes = listBytesOnIpod(list, MP3)!
    assert.ok(bytes > 6.3e9 && bytes < 6.8e9, String(bytes))
    assert.ok(listBytesOnIpod(list, null)! > 16.9e9)
  })
})
