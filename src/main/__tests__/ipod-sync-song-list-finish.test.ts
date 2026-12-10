/**
 * The song-list finishing step inside a sync (Brief 270 D, slice 2).
 *
 * The REAL sync engine (createSyncEngine → handleSyncToIpod, behind both Sync buttons) and the
 * real song-list writer, against SIMULATED iPods: temp folders laid out like an iPod's disk
 * (sim-ipod.ts, sync-engine-test-hooks.mjs). No real iPod is involved, and nothing here says a
 * real one works. The step on its own is ipod-song-list-finish.test.ts.
 *
 * What is held:
 *   1. Both syncs hand the step the list the writer built on this Mac, once, before anything
 *      of it is on the iPod, as the kind the model check let through.
 *   2. For each of the six working iPods' shapes the real step leaves that file exactly as the
 *      writer made it (bytes, mtime, inode).
 *   3. A refusal stops the sync with the step's own line, and the iPod keeps the list it had.
 *   4. With a row that says the signature is written (tests only), the list that lands on the
 *      simulated iPod is signed for its key, and it is the list the sync went on to prove.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { join } from 'node:path'
import { cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { tempDir } from './temp-dirs.ts'
import { SYSINFO, makeSimIpod, treeChanges, treeSnapshot, type SimIpodOpts } from './sim-ipod.ts'
import { IPOD_CAPABILITIES, type IpodCapabilities } from '../../common/ipod-capabilities.ts'
import type { IpodHardware, IpodUsbFacts } from '../../common/ipod-onboarding.ts'
import { checkSongListSignature } from '../ipod-hash58.ts'
import type { FinishSongListInput, FinishSongListResult } from '../ipod-song-list-finish.ts'

const userData = await tempDir('sync-song-list-finish-')
process.env.JT_USER_DATA = userData
process.env.JT_APP_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
register('./sync-engine-test-hooks.mjs', import.meta.url)
const { createSyncEngine } = await import('../sync-engine/index.ts')
const { registerIpod } = await import('../ipod-identity.ts')
const { finishSongList } = await import('../ipod-song-list-finish.ts')

const lib = join(userData, 'lib')
const stagedDir = join(userData, 'temp')
const track = (i: number) => ({ id: i, title: `Sim Song ${i}`, artist: 'Sim Band', album: 'Sim Album', genre: 'Rock', codec: 'alac', path: `:iPod_Control:Music:F00:t${i}.m4a`, duration: 200000, fileSize: 23, audioFingerprint: `fp${i}`, playCount: 0, rating: 0 })
const TRACKS = [track(1), track(2), track(3)]
await mkdir(join(lib, 'iPod_Control', 'Music', 'F00'), { recursive: true })
await mkdir(stagedDir, { recursive: true })
for (const t of TRACKS) await writeFile(join(lib, 'iPod_Control', 'Music', 'F00', `t${t.id}.m4a`), `simulated audio ${t.id}....`)

interface Sim { mount: string; usb: IpodUsbFacts | null }
const records: unknown[] = []
let n = 0
let originalSeed: string | null = null
/** A simulated iPod carrying an ID file (as if it had been set up), with its set-up record. */
async function marked(ipod: SimIpodOpts, usb: IpodUsbFacts | null, recorded: IpodHardware | 'original', serial: string | null = null,
  /** Its record says a sync has finished on it. Jake's two iPods that name no model have one (Brief 270: without it they'd get nothing). */
  syncedBefore = false): Promise<Sim> {
  const mount = join(userData, 'vol', `SIM${++n}`)
  if (recorded === 'original') {
    if (!originalSeed) {
      originalSeed = await makeSimIpod(join(userData, 'seed', 'original'), ipod)
      assert.equal((await registerIpod(originalSeed, userData, { asOriginal: true })).ok, true)
    }
    await cp(originalSeed, mount, { recursive: true })
    return { mount, usb }
  }
  await makeSimIpod(mount, ipod)
  const id = `sim-list-${n}`
  assert.equal((await registerIpod(mount, userData, { asOriginal: false, id, name: `Sim ${n}` })).ok, true)
  records.push({ listId: id, name: `Sim ${n}`, hardware: recorded, firmware: null, serial, serialSource: serial ? 'card' : null, capacityBytes: null,
    onboardedAt: '2026-11-23T15:00:00.000Z', sealedAt: null, lastSyncedAt: syncedBefore ? '2026-11-20T15:00:00.000Z' : null, lastSyncSongs: null, released: false, history: [] })
  await writeFile(join(userData, 'ipod-onboarding.json'), JSON.stringify({ version: 1, devices: records }))
  return { mount, usb }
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
    // The read-back names the three songs, so the sync goes on past its bytes-and-md5 proof of
    // the list on the iPod.
    readIpodDatabase: async () => ({ tracks: TRACKS, playlists: [] }),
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
    roundTripHost: (stateDir: string) => ({ stateDir }),
    devicePlaylists: async () => ({ playlists: [], notes: [], removed: [] }),
    deviceProbe: { driveId: async () => `SIM-DRIVE|${sim.mount}`, usb: async () => sim.usb },
  } as Record<string, unknown>, {
    get: (t, k: string) => k in t ? t[k] : () => { throw new Error(`host.${k} was not expected`) },
  })
}

type Step = (input: FinishSongListInput) => Promise<FinishSongListResult>
const MODES = { activity: { origin: 'activity-click', wipeFirst: true }, full: { origin: 'full-library-click' } } as const
type Mode = keyof typeof MODES
const NAME: Record<Mode, string> = { activity: 'Activity Sync', full: 'Full Sync' }
/** A sync with `step` in place of the real finishing step; with none, the engine's own (the real one). */
const sync = (sim: Sim, mode: Mode, step?: Step) =>
  createSyncEngine(hostFor(sim) as never, step ? { finishSongList: step } : {}).handleSyncToIpod(TRACKS, [], undefined, MODES[mode] as never) as Promise<{ ok: boolean; error?: string }>

/**
 * What each sync says after a line that stopped it at the song list. Activity Sync takes the
 * songs it copied off again and says so (its own rule for any stop there); Full Sync adds nothing.
 */
const AFTER: Record<Mode, string> = { activity: ' The songs copied this run were taken off the card again.', full: '' }
const listOn = (sim: Sim): string => join(sim.mount, 'iPod_Control', 'iTunes', 'iTunesDB')
const fingerprint = async (path: string) => { const s = await stat(path, { bigint: true }); return { bytes: (await readFile(path)).toString('hex'), mtimeNs: s.mtimeNs, ino: s.ino } }
const USB = (productId: number | null, serial: string | null = null): IpodUsbFacts => ({ vendor: 'Apple Inc.', vendorId: 0x05ac, productId, serial })

describe('both syncs hand the step the list built on this Mac, before any of it is on the iPod', () => {
  for (const mode of ['activity', 'full'] as const) {
    test(`${NAME[mode]}: once, the staged file, the kind and the facts the model check saw, the sync’s song count`, async () => {
      const sim = await marked({ sysInfo: SYSINFO.mini2g, fixture: 'punkpod' }, USB(0x1205), 'mini-2g')
      const listBefore = await fingerprint(listOn(sim))
      const calls: FinishSongListInput[] = []
      await sync(sim, mode, async (input) => {
        calls.push(input)
        // At this moment: the new list is a song list on this Mac, and the iPod's is the old one.
        assert.equal((await readFile(input.path)).toString('latin1', 0, 4), 'mhbd')
        assert.deepEqual(await fingerprint(listOn(sim)), listBefore, 'the iPod’s song list was replaced before the step ran')
        assert.deepEqual((await readdir(join(sim.mount, 'iPod_Control', 'iTunes'))).filter((f) => /jaketunes-new/.test(f)), [])
        return finishSongList(input)
      })
      assert.equal(calls.length, 1)
      const [c] = calls
      assert.equal(join(c.path, '..'), stagedDir, 'the staged file in this Mac’s temp folder')
      assert.ok(!c.path.startsWith(sim.mount), 'never a path on the iPod')
      assert.equal(c.kind, 'mini-2g')
      assert.equal(c.songCount, 3)
      assert.equal(c.facts.sysInfo?.boardHwName, 'iPod Q22B')
      assert.equal(c.facts.usb?.productId, 0x1205)
      assert.equal(c.capabilities, undefined, 'production reads the table; only a test passes a row')
      assert.match(c.signerScript ?? '', /core\/ipod_hash58\.py$/)
    })
  }

  test('the call sits after the ids are put in order and before the layout pass, in both engines', async () => {
    for (const [file, call] of [['../ipod-activity-engine.ts', 'host.finishSongList(localDb'], ['../sync-engine/index.ts', 'finishThisSongList(localDb']] as const) {
      const src = await readFile(new URL(file, import.meta.url), 'utf-8')
      const conform = src.indexOf('await conformCatalogIdOrder(localDb)')
      const finish = src.indexOf(call)
      const layout = src.indexOf('await ensureContiguousDb(localDb')
      assert.ok(conform > 0 && finish > conform && layout > finish, `${file}: conform ${conform}, finish ${finish}, layout ${layout}`)
      assert.equal(src.split(call).length - 1, 1, `${file}: one call`)
    }
    const engine = await readFile(new URL('../sync-engine/index.ts', import.meta.url), 'utf-8')
    assert.match(engine, /finishSongList: finishThisSongList \?\? undefined,/, 'Activity Sync is given the step')
  })
})

describe('the six working iPods’ shapes: the real step leaves the writer’s file exactly as it was', () => {
  const SIX: Array<{ name: string; ipod: SimIpodOpts; recorded: IpodHardware | 'original'; serial: string | null; usbLater: number | null; kinds: [IpodHardware, IpodHardware] }> = [
    { name: 'Original', ipod: { sysInfo: SYSINFO.mini1g, fixture: 'original' }, recorded: 'original', serial: null, usbLater: 0x1205, kinds: ['mini-1g', 'mini-1g'] },
    { name: 'punkPod', ipod: { sysInfo: SYSINFO.mini2g, fixture: 'punkpod' }, recorded: 'mini-2g', serial: '000A27001A2B3C4E', usbLater: 0x1205, kinds: ['mini-2g', 'mini-2g'] },
    { name: 'Y2KPod', ipod: { sysInfo: SYSINFO.third, fixture: 'y2kpod' }, recorded: '3g', serial: '000A27001A2B3C4F', usbLater: 0x1201, kinds: ['3g', '3g'] },
    // The two that name no kind but over USB: 'unknown' while the lookup answers nothing.
    { name: 'IndieSleaze', ipod: { sysInfo: null, fixture: 'indiesleaze' }, recorded: 'unknown', serial: null, usbLater: 0x1260, kinds: ['unknown', 'nano-2g'] },
    { name: 'iBANDCAMP', ipod: { sysInfo: null, fixture: 'ibandcamp' }, recorded: 'unknown', serial: null, usbLater: 0x1209, kinds: ['unknown', 'video'] },
    { name: 'Gen 1', ipod: { sysInfo: SYSINFO.first, fixture: 'gen1' }, recorded: '1g', serial: '000A27001A2B3C50', usbLater: null, kinds: ['1g', '1g'] },
  ]
  for (const d of SIX) {
    for (const usb of [null, ...(d.usbLater === null ? [] : [USB(d.usbLater)])]) {
      for (const mode of ['activity', 'full'] as const) {
        test(`${d.name}, ${NAME[mode]} (${usb ? 'USB lookup working' : 'USB lookup answering nothing'}): same bytes, mtime and inode; the list goes on`, async () => {
          const sim = await marked(d.ipod, usb, d.recorded, d.serial, d.recorded === 'unknown')
          const before = await treeSnapshot(sim.mount)
          let seen = 0
          // No stand-in: the engine's own step, watched from outside.
          const r = await sync(sim, mode, async (input) => {
            seen++
            assert.equal(input.kind, d.kinds[usb ? 1 : 0])
            const was = await fingerprint(input.path)
            const beside = await readdir(stagedDir)
            const out = await finishSongList(input)
            assert.deepEqual(out.ok && out.did, 'nothing')
            assert.deepEqual(await fingerprint(input.path), was, 'the step changed the writer’s file')
            assert.deepEqual(await readdir(stagedDir), beside, 'the step left something beside it')
            return out
          })
          assert.equal(seen, 1)
          const changes = treeChanges(before, await treeSnapshot(sim.mount))
          assert.ok(changes.includes('changed iPod_Control/iTunes/iTunesDB'), `the new list went on (${r.error}): ${changes.join('; ')}`)
          assert.doesNotMatch(r.error ?? '', /song list wasn’t put on|ID number|Classic|can’t sync|never committed/)
        })
      }
    }
  }

  test('with no stand-in at all (production’s own wiring), a mini’s list goes on as before', async () => {
    for (const mode of ['activity', 'full'] as const) {
      const sim = await marked({ sysInfo: SYSINFO.mini2g, fixture: 'punkpod' }, null, 'mini-2g')
      const before = await treeSnapshot(sim.mount)
      const r = await sync(sim, mode)
      const changes = treeChanges(before, await treeSnapshot(sim.mount))
      assert.ok(changes.includes('changed iPod_Control/iTunes/iTunesDB'), `${mode}: ${r.error}`)
      assert.doesNotMatch(r.error ?? '', /song list wasn’t put on|ID number|never committed/)
    }
  })
})

describe('a refusal stops the sync before the song list goes on', () => {
  const LINE = 'A made-up refusal line.'
  for (const mode of ['activity', 'full'] as const) {
    test(`${NAME[mode]}: the step’s line is the sync’s error, the iPod keeps its list, the staged file is removed`, async () => {
      const sim = await marked({ sysInfo: SYSINFO.mini2g, fixture: 'punkpod' }, null, 'mini-2g')
      const listBefore = await fingerprint(listOn(sim))
      const r = await sync(sim, mode, async () => ({ ok: false, why: 'not-verified', error: LINE, detail: 'made up' }))
      assert.equal(r.ok, false)
      assert.equal(r.error, LINE + AFTER[mode])
      assert.deepEqual(await fingerprint(listOn(sim)), listBefore, 'the iPod’s song list was touched')
      assert.deepEqual((await readdir(join(sim.mount, 'iPod_Control', 'iTunes'))).filter((f) => /jaketunes-new/.test(f)), [])
      assert.ok(!(await readdir(stagedDir)).includes(`jaketunes-itunesdb-${process.pid}`), 'the staged song list was left behind')
    })
  }

  test('a Classic never gets as far as the step: the model check refuses it first, and nothing is written', async () => {
    for (const mode of ['activity', 'full'] as const) {
      const sim = await marked({ sysInfo: null }, USB(0x1261, '00A1B2C3D4E5F607'), 'unknown')
      const before = await treeSnapshot(sim.mount)
      let seen = 0
      const r = await sync(sim, mode, async (input) => { seen++; return finishSongList(input) })
      assert.equal(r.ok, false)
      assert.match(r.error ?? '', /iPod Classic/)
      assert.equal(seen, 0)
      assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
    }
  })
})

describe('with a row that says the signature is written (tests only): the list that lands on the simulated iPod is signed', () => {
  // Made up. The simulated iPod is a mini's shape, because the model check stops a Classic's;
  // only the step is told, by the row, to sign.
  const GUID = '00A1B2C3D4E5F607'
  // Both syncs are tried, so this row is the Classic's with its Full Sync bar taken off.
  const { fullSync: _fullSyncBar, ...CLASSIC_WITHOUT_BAR } = IPOD_CAPABILITIES.classic
  const SIGNING: IpodCapabilities = { ...CLASSIC_WITHOUT_BAR, database: { songListSignature: { scheme: 'hash58', implemented: true } } }
  for (const mode of ['activity', 'full'] as const) {
    test(`${NAME[mode]}: the list on the iPod verifies under its key, and it is the list the sync proved there`, async () => {
      const sim = await marked({ sysInfo: SYSINFO.mini2g.replace(/FirewireGuid:.*\n/, ''), fixture: 'punkpod' }, USB(0x1205, GUID), 'mini-2g')
      assert.deepEqual(checkSongListSignature(await readFile(listOn(sim)), GUID), { ok: false, why: 'not-signed' }, 'the fixture starts unsigned')
      let out: FinishSongListResult | null = null
      const r = await sync(sim, mode, async (input) => (out = await finishSongList({ ...input, capabilities: SIGNING })))
      assert.deepEqual(out!.ok && out!.did, 'signed', JSON.stringify(out))
      const onIpod = await readFile(listOn(sim))
      assert.deepEqual(checkSongListSignature(onIpod, GUID), { ok: true })
      assert.deepEqual(checkSongListSignature(onIpod, 'FEDCBA9876543210'), { ok: false, why: 'wrong-signature' })
      // The sync's own proof compares the iPod's bytes with the staged file's md5. It passed, so
      // the md5 was taken of the signed file: a step run after the layout pass fails here.
      assert.doesNotMatch(r.error ?? '', /never committed|never made it/)
      assert.deepEqual((await readdir(stagedDir)).filter((f) => /signed/.test(f)), [], 'no signed copy left in the temp folder')
    })

    test(`${NAME[mode]}: the same iPod with no readable key is stopped, and keeps the list it had`, async () => {
      const sim = await marked({ sysInfo: SYSINFO.mini2g.replace(/FirewireGuid:.*\n/, ''), fixture: 'punkpod' }, USB(0x1205, null), 'mini-2g')
      const listBefore = await fingerprint(listOn(sim))
      const r = await sync(sim, mode, (input) => finishSongList({ ...input, capabilities: SIGNING }))
      assert.equal(r.ok, false)
      assert.equal(r.error, 'Couldn’t read this iPod’s ID number, so the new song list wasn’t put on it.' + AFTER[mode])
      assert.deepEqual(await fingerprint(listOn(sim)), listBefore)
    })
  }
})
