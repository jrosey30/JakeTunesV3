/**
 * The song-list preflight inside a sync (Brief 270 D, slice 3).
 *
 * The REAL sync engine (createSyncEngine → handleSyncToIpod, behind both Sync buttons), the real
 * song-list writer and the real preflight, against SIMULATED iPods: temp folders laid out like
 * an iPod's disk (sim-ipod.ts, sync-engine-test-hooks.mjs). No real iPod is involved, and
 * nothing here says a real one works. The preflight on its own is ipod-song-list-preflight.test.ts.
 *
 * Why it exists: the finishing step's refusals (slice 2) arrive after a sync has already taken
 * songs off the iPod or copied new ones on. Here the same refusals are shown to arrive first.
 * A Classic never gets this far in production (the model check stops it), so each test opens
 * that first lock on purpose (`modelLook`, a test-only stand-in) and looks at what is behind it:
 *
 *   1. the table as it ships: stopped with the Classic's line, the simulated iPod untouched.
 *   2. a test row that says the signature is written: no readable key, two keys, a key that is
 *      not the bound iPod's, too many songs, a file too big. Each stopped with its line, the
 *      simulated iPod untouched (every file and folder: size, sha256, mtime, inode).
 *   3. the control: the same simulated Classic, the same row, nothing wrong. The sync goes on
 *      and the list that lands is signed for its key. Without this, (2) could pass because a
 *      Classic-shaped sync stops for some other reason.
 *   4. the six working iPods' shapes sync as before, even with limits on their rows that no
 *      sync could meet.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { join } from 'node:path'
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { tempDir } from './temp-dirs.ts'
import { SYSINFO, makeSimIpod, treeChanges, treeSnapshot, type SimIpodOpts } from './sim-ipod.ts'
import { IPOD_CAPABILITIES, type IpodCapabilities } from '../../common/ipod-capabilities.ts'
import type { IpodHardware, IpodUsbFacts } from '../../common/ipod-onboarding.ts'
import { checkSongListSignature } from '../ipod-hash58.ts'
import type { FinishSongListInput, FinishSongListResult } from '../ipod-song-list-finish.ts'

const userData = await tempDir('sync-song-list-preflight-')
process.env.JT_USER_DATA = userData
process.env.JT_APP_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
register('./sync-engine-test-hooks.mjs', import.meta.url)
const { createSyncEngine } = await import('../sync-engine/index.ts')
const { registerIpod } = await import('../ipod-identity.ts')
const { ipodModelLook } = await import('../ipod-onboarding.ts')
const { finishSongList } = await import('../ipod-song-list-finish.ts')

const lib = join(userData, 'lib')
const stagedDir = join(userData, 'temp')
// Three made-up songs. The third is the big one: 64 bytes, the other two 23.
const AUDIO: Record<number, string> = { 1: 'simulated audio 1......', 2: 'simulated audio 2......', 3: 'simulated audio 3'.padEnd(64, '.') }
const track = (i: number) => ({ id: i, title: `Sim Song ${i}`, artist: 'Sim Band', album: 'Sim Album', genre: 'Rock', codec: 'alac', path: `:iPod_Control:Music:F00:t${i}.m4a`, duration: 200000, fileSize: AUDIO[i].length, audioFingerprint: `fp${i}`, playCount: 0, rating: 0 })
const TRACKS = [track(1), track(2), track(3)]
await mkdir(join(lib, 'iPod_Control', 'Music', 'F00'), { recursive: true })
await mkdir(stagedDir, { recursive: true })
for (const t of TRACKS) await writeFile(join(lib, 'iPod_Control', 'Music', 'F00', `t${t.id}.m4a`), AUDIO[t.id])

interface Sim { mount: string; usb: IpodUsbFacts | null; asked: { plays: number; playlists: number; database: number } }
const records: unknown[] = []
let n = 0
let originalSeed: string | null = null
/** A simulated iPod carrying an ID file (as if it had been set up), with its set-up record. */
async function marked(ipod: SimIpodOpts, usb: IpodUsbFacts | null, recorded: IpodHardware | 'original', serial: string | null = null,
  /** Its record says a sync has finished on it. Jake's two iPods that name no model have one (Brief 270: without it they'd get nothing). */
  syncedBefore = false): Promise<Sim> {
  const mount = join(userData, 'vol', `SIM${++n}`)
  const asked = { plays: 0, playlists: 0, database: 0 }
  if (recorded === 'original') {
    if (!originalSeed) {
      originalSeed = await makeSimIpod(join(userData, 'seed', 'original'), ipod)
      assert.equal((await registerIpod(originalSeed, userData, { asOriginal: true })).ok, true)
    }
    await cp(originalSeed, mount, { recursive: true })
    return { mount, usb, asked }
  }
  await makeSimIpod(mount, ipod)
  const id = `sim-list-${n}`
  assert.equal((await registerIpod(mount, userData, { asOriginal: false, id, name: `Sim ${n}` })).ok, true)
  records.push({ listId: id, name: `Sim ${n}`, hardware: recorded, firmware: null, serial, serialSource: serial ? 'card' : null, capacityBytes: null,
    onboardedAt: '2026-11-23T15:00:00.000Z', sealedAt: null, lastSyncedAt: syncedBefore ? '2026-11-20T15:00:00.000Z' : null, lastSyncSongs: null, released: false, history: [] })
  await writeFile(join(userData, 'ipod-onboarding.json'), JSON.stringify({ version: 1, devices: records }))
  return { mount, usb, asked }
}

function hostFor(sim: Sim) {
  let mount: string | null = sim.mount
  return new Proxy({
    LOSSLESS_EXTS: new Set(['.m4a']), LOSSLESS_CODECS: new Set(['alac']), codecByAbsPath: new Map<string, string>(),
    getMusicDir: () => join(lib, 'iPod_Control', 'Music'),
    getMount: () => mount, setMount: (m: string | null) => { mount = m },
    getConcertOwnedTrackIds: async () => new Set<number>(),
    getLibraryTracks: async () => ({ tracks: TRACKS }),
    isStreamedTrackFile: async () => false,
    buildAacMirror: async () => null, buildIpodSafeAlacMirror: async () => null,
    readIpodDatabase: async () => { sim.asked.database++; return { tracks: TRACKS, playlists: [] } },
    probeHomeminiTrack: async () => ({ ok: false, error: '404' }),
    stageLibraryTrack: async () => ({ ok: false, error: 'not staged', reason: 'other' }),
    freeBytes: async () => 500 * 1024 ** 3,
    candidateMusicMounts: async () => [lib],
    resolveTrackAbsPath: async (colon: string) => join(lib, colon.replace(/^:/, '').replace(/:/g, '/')),
    verifyAndHealTracks: async () => [],
    walkAudioFilesUnder: async () => [],
    computeAudioFingerprint: async () => null,
    cleanOrphansOnMusicRoot: async () => ({ deleted: 0, bytesFreed: 0, protected: 0 }),
    scheduleDbRebuild: () => {},
    sendToRenderer: () => {},
    // The two steps a sync takes after its checks and before either engine: the plays on the
    // iPod are kept, and its playlists are worked out. A count of each says how far a sync got.
    roundTripHost: (stateDir: string) => { sim.asked.plays++; return { stateDir } },
    devicePlaylists: async () => { sim.asked.playlists++; return { playlists: [], notes: [], removed: [] } },
    deviceProbe: { driveId: async () => `SIM-DRIVE|${sim.mount}`, usb: async () => sim.usb },
  } as Record<string, unknown>, {
    get: (t, k: string) => k in t ? t[k] : () => { throw new Error(`host.${k} was not expected`) },
  })
}

const MODES = { activity: { origin: 'activity-click', wipeFirst: true }, full: { origin: 'full-library-click' } } as const
type Mode = keyof typeof MODES
const NAME: Record<Mode, string> = { activity: 'Activity Sync', full: 'Full Sync' }
const BOTH = ['activity', 'full'] as const
type Look = typeof ipodModelLook
/** The model check's own look at the iPod, with its refusal taken out: the first lock, opened. */
const firstLockOpen: Look = async (...a) => ({ ...(await ipodModelLook(...a)), refusal: null })

interface Rig { modelLook?: Look; row?: IpodCapabilities; rowFor?: (kind: IpodHardware) => IpodCapabilities | undefined }
/** A sync, and how often it reached the finishing step. */
async function sync(sim: Sim, mode: Mode, rig: Rig = {}): Promise<{ r: { ok: boolean; error?: string; copied?: number }; finished: FinishSongListResult[] }> {
  const finished: FinishSongListResult[] = []
  const engine = createSyncEngine(hostFor(sim) as never, {
    ...(rig.modelLook ? { modelLook: rig.modelLook } : {}),
    ...(rig.row || rig.rowFor ? { capabilitiesFor: rig.rowFor ?? (() => rig.row) } : {}),
    // The engine's own step, watched: the row it is handed is the one the engine passes.
    finishSongList: async (input: FinishSongListInput) => { const out = await finishSongList(input); finished.push(out); return out },
  })
  const r = await engine.handleSyncToIpod(TRACKS, [], undefined, MODES[mode] as never) as { ok: boolean; error?: string; copied?: number }
  return { r, finished }
}

// Made-up GUIDs.
const GUID = '00A1B2C3D4E5F607'
const OTHER_GUID = 'FEDCBA9876543210'
const USB = (productId: number | null, serial: string | null = null): IpodUsbFacts => ({ vendor: 'Apple Inc.', vendorId: 0x05ac, productId, serial })
const listOn = (sim: Sim): string => join(sim.mount, 'iPod_Control', 'iTunes', 'iTunesDB')

/** The Classic's row, saying the signature is written. No kind in the shipped table says this. */
const { fullSync: _fullSyncBar, ...CLASSIC_WITHOUT_BAR } = IPOD_CAPABILITIES.classic
const SIGNING: IpodCapabilities = { ...CLASSIC_WITHOUT_BAR, database: { songListSignature: { scheme: 'hash58', implemented: true } } }
/** The Classic's row as it ships, with only the signature said to be written: Full Sync is kept from it. */
const CLASSIC_SIGNING: IpodCapabilities = { ...IPOD_CAPABILITIES.classic, database: { songListSignature: { scheme: 'hash58', implemented: true } } }
/** The same, with limits these three songs sit exactly within: 3 songs, and the 64-byte file one byte under. */
const JUST_FITS: IpodCapabilities = { ...SIGNING, limits: { maxSongs: 3, maxFileGb: 65 / 1e9 } }

/**
 * A simulated iPod the model check names a Classic: an empty SysInfo and the Classic's USB id,
 * as the one on record reads. It carries a song list and one song file from an earlier sync,
 * so a sync that started work would show: Activity Sync takes that file off, Full Sync copies
 * new ones on.
 */
const classic = (usb: IpodUsbFacts = USB(0x1261, GUID), sysInfo: string | null = null): Promise<Sim> =>
  marked({ sysInfo, fixture: 'punkpod' }, usb, 'unknown')

const KEY_LINE = 'Couldn’t read this iPod’s ID number, so the new song list wasn’t put on it.'
const TWO_KEYS_LINE = 'This iPod gives two different ID numbers, so the new song list wasn’t put on it.'

/** Everything on the simulated iPod, and what is in the folder a sync builds its song list in on this Mac. */
interface Before { ipod: Awaited<ReturnType<typeof treeSnapshot>>; staged: string[] }
const look = async (sim: Sim): Promise<Before> => ({ ipod: await treeSnapshot(sim.mount), staged: (await readdir(stagedDir)).sort() })

/** The sync stopped with exactly this line, before it did anything: the iPod, the Mac's staged list, the plays and the playlists. */
async function assertStoppedBeforeAnything(sim: Sim, before: Before, out: Awaited<ReturnType<typeof sync>>, line: string, opts: { afterPrepare?: boolean } = {}): Promise<void> {
  assert.equal(out.r.ok, false)
  // The line alone: nothing was copied, so nothing is said about taking songs off again.
  assert.equal(out.r.error, line)
  assert.deepEqual(treeChanges(before.ipod, await treeSnapshot(sim.mount)), [], 'the simulated iPod was touched')
  assert.deepEqual(out.finished, [], 'the sync got as far as the finishing step')
  assert.deepEqual((await readdir(stagedDir)).sort(), before.staged, 'a song list was built on this Mac')
  assert.equal(sim.asked.database, 0, 'the sync went on to read the song list back')
  // Stopped at the sync's own checks: before the plays on the iPod are kept and its playlists
  // worked out. (A file's size is known only once Activity Sync has prepared its copies, which
  // is after those two and still before the iPod is touched.)
  if (!opts.afterPrepare) assert.deepEqual([sim.asked.plays, sim.asked.playlists], [0, 0], 'the sync went past its checks')
}

describe('the rig: a simulated Classic is stopped by the model check, and a sync that starts work on one shows', () => {
  test('with nothing opened, both syncs refuse it at the model check (production today)', async () => {
    for (const mode of BOTH) {
      const sim = await classic()
      const before = await treeSnapshot(sim.mount)
      const out = await sync(sim, mode)
      assert.equal(out.r.ok, false)
      assert.match(out.r.error ?? '', /iPod Classic/)
      assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
      assert.deepEqual(out.finished, [])
    }
  })
})

describe('the table as it ships, the first lock forced open: stopped before the iPod is touched', () => {
  for (const mode of BOTH) {
    test(`${NAME[mode]}: the Classic’s line, every file on the simulated iPod as it was`, async () => {
      const sim = await classic()
      const before = await look(sim)
      const out = await sync(sim, mode, { modelLook: firstLockOpen })
      await assertStoppedBeforeAnything(sim, before, out, 'JakeTunes can’t sync an iPod Classic yet.')
    })
  }
})

describe('a row that says the signature is written (tests only), the first lock forced open: each refusal arrives before the iPod is touched', () => {
  /** A look that says the iPod's USB serial is another one than the sync bound to. */
  const anotherIpodsKey: Look = async (...a) => { const look = await firstLockOpen(...a); return { ...look, usb: look.usb ? { ...look.usb, serial: OTHER_GUID } : look.usb } }
  const CASES: Array<{ what: string; sim: () => Promise<Sim>; rig: Rig; line: string }> = [
    { what: 'no readable key (USB states no serial, SysInfo is empty)', sim: () => classic(USB(0x1261, null)), rig: { row: SIGNING }, line: KEY_LINE },
    { what: 'a key that is not 16 hex digits', sim: () => classic(USB(0x1261, GUID.slice(1))), rig: { row: SIGNING }, line: KEY_LINE },
    { what: 'SysInfo and USB state different keys', sim: () => classic(USB(0x1261, GUID), `${SYSINFO.classic}FirewireGuid: 0x${OTHER_GUID}\n`), rig: { row: SIGNING }, line: TWO_KEYS_LINE },
    { what: 'a key that is not the bound iPod’s', sim: () => classic(), rig: { row: SIGNING, modelLook: anotherIpodsKey }, line: TWO_KEYS_LINE },
    { what: 'more songs than the iPod says it holds (3, and it holds 2)', sim: () => classic(), rig: { row: { ...JUST_FITS, limits: { ...JUST_FITS.limits!, maxSongs: 2 } } },
      line: 'This iPod holds at most 2 songs, and this sync would put 3 on it.' },
  ]
  for (const c of CASES) {
    for (const mode of BOTH) {
      test(`${NAME[mode]}, ${c.what}: stopped with its line, every file on the simulated iPod as it was`, async () => {
        const sim = await c.sim()
        const before = await look(sim)
        const out = await sync(sim, mode, { modelLook: firstLockOpen, ...c.rig })
        await assertStoppedBeforeAnything(sim, before, out, c.line)
      })
    }
  }

  for (const mode of BOTH) {
    test(`${NAME[mode]}, a file at the size the iPod says it won’t take (64 bytes, and the limit is 64): one line saying how many, every file as it was`, async () => {
      const sim = await classic()
      const before = await look(sim)
      const out = await sync(sim, mode, { modelLook: firstLockOpen, row: { ...JUST_FITS, limits: { ...JUST_FITS.limits!, maxFileGb: 64 / 1e9 } } })
      await assertStoppedBeforeAnything(sim, before, out, '1 song is too big for this iPod, so nothing was put on it.', { afterPrepare: mode === 'activity' })
      assert.doesNotMatch(out.r.error ?? '', /Sim Song|t3|\b3\b/, 'the line names no song')
    })

    test(`${NAME[mode]}, every file too big: the count is in the line`, async () => {
      const sim = await classic()
      const before = await look(sim)
      const out = await sync(sim, mode, { modelLook: firstLockOpen, row: { ...JUST_FITS, limits: { ...JUST_FITS.limits!, maxFileGb: 10 / 1e9 } } })
      await assertStoppedBeforeAnything(sim, before, out, '3 songs are too big for this iPod, so nothing was put on it.', { afterPrepare: mode === 'activity' })
    })
  }
})

describe('the control: the same simulated Classic and row with nothing wrong is synced, so the refusals above are the preflight’s', () => {
  for (const mode of BOTH) {
    test(`${NAME[mode]}: three songs and a 64-byte file exactly within the limits go on, and the list that lands is signed for its key`, async () => {
      const sim = await classic()
      assert.deepEqual(checkSongListSignature(await readFile(listOn(sim)), GUID), { ok: false, why: 'not-signed' }, 'the fixture starts unsigned')
      const before = await treeSnapshot(sim.mount)
      const out = await sync(sim, mode, { modelLook: firstLockOpen, row: JUST_FITS })
      const changes = treeChanges(before, await treeSnapshot(sim.mount))
      assert.equal(out.finished.length, 1, `the finishing step ran once (${out.r.error})`)
      assert.deepEqual(out.finished[0].ok && out.finished[0].did, 'signed', JSON.stringify(out.finished[0]))
      for (const t of TRACKS) assert.ok(changes.includes(`created iPod_Control/Music/F00/t${t.id}.m4a`), `song ${t.id} copied (${out.r.error}): ${changes.join('; ')}`)
      assert.ok(changes.includes('changed iPod_Control/iTunes/iTunesDB'), changes.join('; '))
      assert.deepEqual(checkSongListSignature(await readFile(listOn(sim)), GUID), { ok: true })
      assert.deepEqual([sim.asked.plays > 0, sim.asked.playlists > 0], [true, true])
      assert.doesNotMatch(out.r.error ?? '', /too big|holds at most|ID number|Classic|never committed/)
    })
  }
})

describe('the six working iPods’ shapes sync as before', () => {
  const SIX: Array<{ name: string; ipod: SimIpodOpts; recorded: IpodHardware | 'original'; serial: string | null; usbLater: number | null; kinds: [IpodHardware, IpodHardware] }> = [
    { name: 'Original', ipod: { sysInfo: SYSINFO.mini1g, fixture: 'original' }, recorded: 'original', serial: null, usbLater: 0x1205, kinds: ['mini-1g', 'mini-1g'] },
    { name: 'punkPod', ipod: { sysInfo: SYSINFO.mini2g, fixture: 'punkpod' }, recorded: 'mini-2g', serial: '000A27001A2B3C4E', usbLater: 0x1205, kinds: ['mini-2g', 'mini-2g'] },
    { name: 'Y2KPod', ipod: { sysInfo: SYSINFO.third, fixture: 'y2kpod' }, recorded: '3g', serial: '000A27001A2B3C4F', usbLater: 0x1201, kinds: ['3g', '3g'] },
    // The two that name no kind but over USB: 'unknown' while the lookup answers nothing.
    { name: 'IndieSleaze', ipod: { sysInfo: null, fixture: 'indiesleaze' }, recorded: 'unknown', serial: null, usbLater: 0x1260, kinds: ['unknown', 'nano-2g'] },
    { name: 'iBANDCAMP', ipod: { sysInfo: null, fixture: 'ibandcamp' }, recorded: 'unknown', serial: null, usbLater: 0x1209, kinds: ['unknown', 'video'] },
    { name: 'Gen 1', ipod: { sysInfo: SYSINFO.first, fixture: 'gen1' }, recorded: '1g', serial: '000A27001A2B3C50', usbLater: null, kinds: ['1g', '1g'] },
  ]
  const NOT_A_PREFLIGHT_LINE = /too big|holds at most|ID number|Couldn’t check the songs|Classic|can’t sync|never committed/
  for (const d of SIX) {
    for (const usb of [null, ...(d.usbLater === null ? [] : [USB(d.usbLater)])]) {
      for (const mode of BOTH) {
        const how = usb ? 'USB lookup working' : 'USB lookup answering nothing'
        test(`${d.name}, ${NAME[mode]} (${how}): production’s own wiring, its three songs and its list go on`, async () => {
          const sim = await marked(d.ipod, usb, d.recorded, d.serial, d.recorded === 'unknown')
          const before = await treeSnapshot(sim.mount)
          const out = await sync(sim, mode)
          const changes = treeChanges(before, await treeSnapshot(sim.mount))
          for (const t of TRACKS) assert.ok(changes.includes(`created iPod_Control/Music/F00/t${t.id}.m4a`), `song ${t.id} copied (${out.r.error}): ${changes.join('; ')}`)
          assert.ok(changes.includes('changed iPod_Control/iTunes/iTunesDB'), `the new list went on (${out.r.error}): ${changes.join('; ')}`)
          assert.deepEqual(out.finished.map((f) => f.ok && f.did), ['nothing'])
          assert.doesNotMatch(out.r.error ?? '', NOT_A_PREFLIGHT_LINE)
        })

        // The kind is asked first. Were it not, this row would stop every one of these syncs:
        // no song fits "at most 0 songs" and no file is under 0 bytes.
        test(`${d.name}, ${NAME[mode]} (${how}): the same with limits on its row that nothing could meet`, async () => {
          const sim = await marked(d.ipod, usb, d.recorded, d.serial, d.recorded === 'unknown')
          const before = await treeSnapshot(sim.mount)
          const seen: IpodHardware[] = []
          const out = await sync(sim, mode, { rowFor: (kind) => { seen.push(kind); return { ...IPOD_CAPABILITIES[kind], limits: { maxSongs: 0, maxFileGb: 0 } } } })
          assert.deepEqual(seen, [d.kinds[usb ? 1 : 0]], 'the row is asked for once, for the kind the model check let through')
          const changes = treeChanges(before, await treeSnapshot(sim.mount))
          for (const t of TRACKS) assert.ok(changes.includes(`created iPod_Control/Music/F00/t${t.id}.m4a`), `song ${t.id} copied (${out.r.error}): ${changes.join('; ')}`)
          assert.ok(changes.includes('changed iPod_Control/iTunes/iTunesDB'), `the new list went on (${out.r.error}): ${changes.join('; ')}`)
          assert.doesNotMatch(out.r.error ?? '', NOT_A_PREFLIGHT_LINE)
        })
      }
    }
  }
})

describe('where the preflight sits in each engine', () => {
  const at = (src: string, needle: string): number => { const i = src.indexOf(needle); assert.ok(i > 0, `not found: ${needle}`); return i }
  const once = (src: string, needle: string): number => { assert.equal(src.split(needle).length - 1, 1, `one ${needle}`); return at(src, needle) }

  test('the sync engine: after the model check and the test songs are chosen, before any record of this iPod is changed and before either engine starts', async () => {
    const src = await readFile(new URL('../sync-engine/index.ts', import.meta.url), 'utf-8')
    const from = at(src, 'async function runSyncToIpod(')
    const body = src.slice(from)
    const call = once(body, 'await preflightThisSongList({')
    for (const earlier of ['await bindIpod(gateMount, deviceProbe)', '(testing.modelLook ?? ipodModelLook)(', 'preflightThisSongList = songListPreflightForSync(songListIpod)', 'tracks = pickListenTestSongs(tracks)']) {
      assert.ok(at(body, earlier) < call, `${earlier} comes first`)
    }
    for (const later of [
      'await deleteLandedRecord(syncStateDir)', 'await securePlaysBeforeSync(', 'await applyDevicePlaylists(', 'await writeListenTest(syncStateDir',
      'await runActivitySync(', 'await writeSyncJournal(', 'await writeLastSyncManifest(', 'await copyFile(', 'await unlink(', 'await retireScratch(', 'await mkdir(',
    ]) assert.ok(at(body, later) > call, `${later} comes after`)
    // The step and the preflight are bound to one description of the iPod, and Activity Sync is given both.
    assert.match(src, /finishSongList\)\(\{\s*path, songCount, \.\.\.songListIpod,/)
    assert.match(src, /preflightSongList: preflightThisSongList \?\? undefined,/)
    // A refusal is the sync's plain "nothing was done" answer.
    assert.match(body.slice(call, call + 400), /return \{ ok: false, copied: 0, error: pre\.error \}/)
  })

  test('Activity Sync: once its copies are sized, before the first thing it does to the iPod', async () => {
    const src = await readFile(new URL('../ipod-activity-engine.ts', import.meta.url), 'utf-8')
    const call = once(src, 'await host.preflightSongList({')
    assert.ok(at(src, 'const candidates: SwapCandidate[] = []') < call, 'the copies are sized first')
    // Everything this engine does to an iPod, by the first place each is written in the file.
    for (const later of [
      'await recoverFromJournal(IPOD_MOUNT', 'await retireScratch(IPOD_MOUNT', 'await copyToCard(', 'await restoreItunesDbBackup(', 'await host.clearSeal()',
      '// ── 3. Remove (swap) or wipe (full) ──', 'await backupItunesDb(', 'await host.finishSongList(localDb',
    ]) assert.ok(at(src, later) > call, `${later} comes after`)
    const before = src.slice(at(src, 'async function runActivitySyncHolding('), call).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    // Up to the preflight the engine awaits no write at all but its ledger line, appended on this Mac.
    assert.doesNotMatch(before, /await (unlink|rename|copyFile|copyToCard|writeFile|mkdir|rm|rmdir|utimes|truncate)\(/)
    assert.equal(before.split('await appendFile(ledgerPath').length - 1, 1)
    assert.equal(before.match(/await appendFile\(/g)?.length, 1)
    assert.match(src.slice(call, call + 900), /await host\.writeJournal\(null\)\s*\n\s*return fail\(\{ copied: 0, error: pre\.error, target \}\)/)
  })
})

describe('the Classic’s own row (Brief 270 D, slice 4): the everyday Sync only, never Full Sync', () => {
  const FULL_SYNC_LINE = 'Full Sync isn’t ready for an iPod Classic yet. Use the Sync button instead.'
  test('the table says so for the Classic and for no other kind', () => {
    assert.equal(IPOD_CAPABILITIES.classic.fullSync, false)
    for (const [kind, row] of Object.entries(IPOD_CAPABILITIES)) if (kind !== 'classic') assert.equal(row.fullSync, undefined, kind)
  })
  test('Full Sync: stopped with its line before the simulated iPod is touched, though the key, the count and every size are fine', async () => {
    const sim = await classic()
    const before = await look(sim)
    const out = await sync(sim, 'full', { modelLook: firstLockOpen, row: CLASSIC_SIGNING })
    await assertStoppedBeforeAnything(sim, before, out, FULL_SYNC_LINE)
  })
  test('the everyday Sync on the same iPod and row goes on, and the list that lands is signed for its key', async () => {
    const sim = await classic()
    const before = await treeSnapshot(sim.mount)
    const out = await sync(sim, 'activity', { modelLook: firstLockOpen, row: CLASSIC_SIGNING })
    const changes = treeChanges(before, await treeSnapshot(sim.mount))
    assert.equal(out.finished.length, 1, `the finishing step ran once (${out.r.error})`)
    assert.deepEqual(out.finished[0].ok && out.finished[0].did, 'signed', JSON.stringify(out.finished[0]))
    assert.ok(changes.includes('changed iPod_Control/iTunes/iTunesDB'), changes.join('; '))
    assert.deepEqual(checkSongListSignature(await readFile(listOn(sim)), GUID), { ok: true })
    assert.doesNotMatch(out.r.error ?? '', /Full Sync|too big|size of/)
  })
  test('the table as it ships: Full Sync on a Classic still gets the Classic’s first line, not this one', async () => {
    const sim = await classic()
    const before = await look(sim)
    const out = await sync(sim, 'full', { modelLook: firstLockOpen })
    await assertStoppedBeforeAnything(sim, before, out, 'JakeTunes can’t sync an iPod Classic yet.')
  })
})
