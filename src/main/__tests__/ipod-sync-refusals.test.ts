/**
 * What a sync refuses, and the two old write routes (Brief 270).
 *
 * The REAL sync engine (createSyncEngine → handleSyncToIpod, behind both Sync buttons), the real
 * 'restore-xml-apply' handler and the real library save, against SIMULATED iPods: temp folders
 * laid out like an iPod's disk (sim-ipod.ts). No real iPod is involved; the loader
 * (sync-engine-test-hooks.mjs) makes finding, remounting or ejecting a real one impossible.
 *
 * Every refusal is proven by a before-and-after comparison of every file on the simulated iPod
 * (size, sha256, mtime, inode). The "six working iPods" tests are the controls: the same entry
 * point on a supported shape does copy songs, and the same comparison sees it.
 */
import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { join } from 'node:path'
import { cp, mkdir, readFile, readdir, stat, writeFile, statfs } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tempDir } from './temp-dirs.ts'
import { SYSINFO, makeSimIpod, treeChanges, treeSnapshot, type SimIpodOpts } from './sim-ipod.ts'
import type { IpodHardware, IpodUsbFacts } from '../../common/ipod-onboarding.ts'
import { checkSongListSignature } from '../ipod-hash58.ts'
import { flushCardProof, resetCardProof } from '../ipod-card-proof.ts'

const userData = await tempDir('sync-refusals-')
process.env.JT_USER_DATA = userData
process.env.JT_APP_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
register('./sync-engine-test-hooks.mjs', import.meta.url)
const { createSyncEngine } = await import('../sync-engine/index.ts')
const { registerIpod, setIpodSyncHealthGate } = await import('../ipod-identity.ts')
const { registerIpodOnboardingIpc } = await import('../ipc/ipod-onboarding-ipc.ts')
const { registerIpodIpc } = await import('../ipc/ipod-ipc.ts')
const { createLibrarySaver } = await import('../library-save.ts')
const { createInProcessSaveWorker } = await import('../library-save-worker-client.ts')
const { createIpodDeleteMirror } = await import('../ipod-delete-mirror.ts')
const { libraryFileText } = await import('../../common/library-file.ts')

const lib = join(userData, 'lib')
const track = (i: number) => ({ id: i, title: `Sim Song ${i}`, artist: 'Sim Band', album: 'Sim Album', genre: 'Rock', codec: 'alac', path: `:iPod_Control:Music:F00:t${i}.m4a`, duration: 200000, fileSize: 23, audioFingerprint: `fp${i}`, playCount: 0, rating: 0 })
const TRACKS = [track(1), track(2), track(3)]
await mkdir(join(lib, 'iPod_Control', 'Music', 'F00'), { recursive: true })
await mkdir(join(userData, 'temp'), { recursive: true })
for (const t of TRACKS) await writeFile(join(lib, 'iPod_Control', 'Music', 'F00', `t${t.id}.m4a`), `simulated audio ${t.id}....`)

const USB = (productId: number | null): IpodUsbFacts => ({ vendor: 'Apple Inc.', productId, serial: null })
interface Sim { name: string; mount: string; usb: IpodUsbFacts | null }
const records: unknown[] = []
let n = 0
let originalSeed: string | null = null
/** A simulated iPod carrying an ID file (as if it had been set up), with its set-up record. */
async function marked(name: string, ipod: SimIpodOpts, usb: IpodUsbFacts | null, recorded: IpodHardware | 'original', serial: string | null = null,
  /** Its record says a sync has finished on it. Jake's two iPods that name no model have one (Brief 270: without it they'd get nothing). */
  syncedBefore = false): Promise<Sim> {
  const mount = join(userData, 'vol', `SIM${++n}`)
  const id = `sim-list-${n}`
  if (recorded === 'original') {
    // This Mac knows one Original: it is set up once, and each test gets a fresh copy of it.
    if (!originalSeed) {
      originalSeed = await makeSimIpod(join(userData, 'seed', 'original'), ipod)
      assert.equal((await registerIpod(originalSeed, userData, { asOriginal: true })).ok, true)
    }
    await cp(originalSeed, mount, { recursive: true })
    return { name, mount, usb }
  }
  await makeSimIpod(mount, ipod)
  const reg = await registerIpod(mount, userData, { asOriginal: false, id, name })
  assert.equal(reg.ok, true, JSON.stringify(reg))
  {
    records.push({ listId: id, name, hardware: recorded, firmware: null, serial, serialSource: serial ? 'card' : null, capacityBytes: null,
      onboardedAt: '2026-11-23T15:00:00.000Z', sealedAt: null, lastSyncedAt: syncedBefore ? '2026-11-20T15:00:00.000Z' : null, lastSyncSongs: null, released: false, history: [] })
    await writeFile(join(userData, 'ipod-onboarding.json'), JSON.stringify({ version: 1, devices: records }))
  }
  return { name, mount, usb }
}

function hostFor(sim: Sim, classicTrial?: () => Promise<string | null>) {
  let mount: string | null = sim.mount
  return new Proxy({
    LOSSLESS_EXTS: new Set(['.m4a']), LOSSLESS_CODECS: new Set(['alac']), codecByAbsPath: new Map<string, string>(),
    getMusicDir: () => join(lib, 'iPod_Control', 'Music'),
    getMount: () => mount, setMount: (m: string | null) => { mount = m },
    getConcertOwnedTrackIds: async () => new Set<number>(),
    getLibraryTracks: async () => ({ tracks: TRACKS }),
    isStreamedTrackFile: async () => false,
    buildAacMirror: async () => null, buildIpodSafeAlacMirror: async () => null,
    readIpodDatabase: async () => ({ tracks: [], playlists: [] }),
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
    ...(classicTrial ? { classicTrial } : {}),
  } as Record<string, unknown>, {
    get: (t, k: string) => k in t ? t[k] : () => { throw new Error(`host.${k} was not expected`) },
  })
}

const OPTS = { activity: { origin: 'activity-click', wipeFirst: true }, full: { origin: 'full-library-click' } } as const
const sync = (sim: Sim, mode: keyof typeof OPTS) =>
  createSyncEngine(hostFor(sim) as never).handleSyncToIpod(TRACKS, [], undefined, OPTS[mode] as never) as Promise<{ ok: boolean; error?: string }>

describe('sync (handleSyncToIpod, simulated iPods): a kind JakeTunes doesn’t sync is refused however it got its ID file', () => {
  const KINDS: Array<[string, SimIpodOpts, IpodUsbFacts | null, IpodHardware, RegExp]> = [
    ['an iPod Classic with blank SysInfo, named by USB', { sysInfo: null }, USB(0x1261), 'unknown', /iPod Classic/],
    ['an iPod Classic by its SysInfo, USB lookup unavailable', { sysInfo: SYSINFO.classic }, null, 'unknown', /iPod Classic/],
    ['recorded as a Classic, a later read naming nothing', { sysInfo: null }, null, 'classic', /iPod Classic/],
    ['recorded as an unsupported kind, a later read naming nothing', { sysInfo: null }, null, 'other', /can’t sync/],
    ['a nano 3g (USB 0x1262)', { sysInfo: null }, USB(0x1262), 'unknown', /can’t sync/],
    ['a nano 3g (USB 0x1262) recorded as a mini', { sysInfo: null }, USB(0x1262), 'mini-2g', /can’t sync/],
    ['a 4th-generation iPod (board Q21)', { sysInfo: SYSINFO.fourth }, null, 'unknown', /hasn’t been tested/],
    ['an iPod photo (USB 0x1204)', { sysInfo: null }, USB(0x1204), 'unknown', /hasn’t been tested/],
    ['a 1st-generation nano (USB 0x120a)', { sysInfo: null }, USB(0x120a), 'unknown', /hasn’t been tested/],
    ['a 1st-generation nano by its SysInfo (MA350)', { sysInfo: SYSINFO.nano1g }, null, 'unknown', /hasn’t been tested/],
  ]
  for (const [what, ipod, usb, recorded, line] of KINDS) {
    for (const mode of ['activity', 'full'] as const) {
      test(`${what}: ${mode === 'activity' ? 'Activity Sync' : 'Full Sync'} refused, nothing written`, async () => {
        const sim = await marked('Big One', ipod, usb, recorded)
        const before = await treeSnapshot(sim.mount)
        const r = await sync(sim, mode)
        assert.equal(r.ok, false)
        assert.match(r.error ?? '', line)
        assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
      })
    }
  }

  test('an iPod with no ID file: refused, nothing written (a sync never sets an iPod up)', async () => {
    const mount = await makeSimIpod(join(userData, 'vol', 'UNMARKED'), { sysInfo: SYSINFO.mini2g })
    for (const mode of ['activity', 'full'] as const) {
      const before = await treeSnapshot(mount)
      const r = await sync({ name: 'x', mount, usb: USB(0x1205) }, mode)
      assert.equal(r.ok, false)
      assert.deepEqual(treeChanges(before, await treeSnapshot(mount)), [])
    }
  })
})

describe('sync (handleSyncToIpod, simulated iPods): the six working iPods’ shapes are still synced', () => {
  // What each one's SysInfo says, what its set-up record holds, and what USB says today (nothing).
  const SIX: Array<{ name: string; ipod: SimIpodOpts; recorded: IpodHardware | 'original'; serial: string | null; usbLater: number | null }> = [
    { name: 'Original', ipod: { sysInfo: SYSINFO.mini1g, fixture: 'original' }, recorded: 'original', serial: null, usbLater: 0x1205 },
    { name: 'punkPod', ipod: { sysInfo: SYSINFO.mini2g, fixture: 'punkpod' }, recorded: 'mini-2g', serial: '000A27001A2B3C4E', usbLater: 0x1205 },
    { name: 'Y2KPod', ipod: { sysInfo: SYSINFO.third, fixture: 'y2kpod' }, recorded: '3g', serial: '000A27001A2B3C4F', usbLater: 0x1201 },
    { name: 'IndieSleaze', ipod: { sysInfo: null, fixture: 'indiesleaze' }, recorded: 'unknown', serial: null, usbLater: 0x1260 },
    { name: 'iBANDCAMP', ipod: { sysInfo: null, fixture: 'ibandcamp' }, recorded: 'unknown', serial: null, usbLater: 0x1209 },
    { name: 'Gen 1', ipod: { sysInfo: SYSINFO.first, fixture: 'gen1' }, recorded: '1g', serial: '000A27001A2B3C50', usbLater: null },
  ]
  for (const d of SIX) {
    for (const usb of [null, ...(d.usbLater === null ? [] : [USB(d.usbLater)])]) {
      test(`${d.name} (${usb ? 'USB lookup working' : 'USB lookup answering nothing, as today'}): Sync is not refused and copies its songs`, async () => {
        const sim = await marked(`Sim ${d.name}`, d.ipod, usb, d.recorded, d.serial, d.recorded === 'unknown')
        const before = await treeSnapshot(sim.mount)
        const r = await sync(sim, 'activity')
        const changes = treeChanges(before, await treeSnapshot(sim.mount))
        for (const t of TRACKS) assert.ok(changes.includes(`created iPod_Control/Music/F00/t${t.id}.m4a`), `song ${t.id} copied (${r.error}): ${changes.join('; ')}`)
        assert.doesNotMatch(r.error ?? '', /Classic|can’t sync|hasn’t been tested|can’t tell which iPod|isn’t the iPod JakeTunes checked|isn’t there any more/)
      })
    }
  }
})

describe('sync: an iPod nothing names gets an unsigned song list only on evidence (Brief 270)', () => {
  // Blank SysInfo, no USB answer, no kind on its record: IndieSleaze's shape, with an ID file.
  const UNNAMED: SimIpodOpts = { sysInfo: null, fixture: 'indiesleaze' }
  const listOn = (sim: Sim) => join(sim.mount, 'iPod_Control', 'iTunes', 'iTunesDB')
  const stateOf = async (sim: Sim) => join(userData, 'ipod-pools', (JSON.parse(await readFile(join(sim.mount, 'iPod_Control', 'jaketunes-device.json'), 'utf-8')) as { id: string }).id)

  for (const mode of ['activity', 'full'] as const) {
    test(`no finished sync on record (${mode}): refused, and nothing on the iPod is touched`, async () => {
      const sim = await marked('Sim Never Synced', UNNAMED, null, 'unknown', null, false)
      const before = await treeSnapshot(sim.mount)
      const r = await sync(sim, mode)
      assert.deepEqual([r.ok, r.error], [false, 'JakeTunes can’t tell which iPod this is, so it won’t put anything on it.'])
      assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
    })

    test(`synced before, but the song list on it now is a signed one (${mode}): refused, nothing touched`, async () => {
      const sim = await marked('Sim Signed List', UNNAMED, null, 'unknown', null, true)
      const db = await readFile(listOn(sim))
      db.writeUInt16LE(1, 0x30)
      await writeFile(listOn(sim), db)
      const before = await treeSnapshot(sim.mount)
      const r = await sync(sim, mode)
      assert.deepEqual([r.ok, r.error], [false, 'JakeTunes can’t sync this kind of iPod yet.'])
      assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
    })
  }

  test('nothing on its record, but its last sync on this Mac is sealed (the Original has no set-up record): not stopped by this rule', async () => {
    const sim = await marked('Sim Sealed', UNNAMED, null, 'unknown', null, false)
    const dir = await stateOf(sim)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'last-sync-manifest.json'), JSON.stringify({ sealed: true, status: 'sealed', syncedAt: '2026-11-20T15:00:00.000Z', tracks: [{ id: 1 }] }))
    const r = await sync(sim, 'activity')
    assert.doesNotMatch(r.error ?? '', /can’t tell which iPod|can’t sync this kind/)
  })
  test('a Full Sync that ran to its end is evidence too (it marks its record "shipped", never sealed)', async () => {
    const sim = await marked('Sim Shipped', UNNAMED, null, 'unknown', null, false)
    const dir = await stateOf(sim)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'last-sync-manifest.json'), JSON.stringify({ sealed: false, status: 'shipped', syncedAt: '2026-11-20T15:00:00.000Z', tracks: [{ id: 1 }] }))
    const r = await sync(sim, 'activity')
    assert.doesNotMatch(r.error ?? '', /can’t tell which iPod|can’t sync this kind/)
  })
  test('moved here from another list, where it had finished a sync: not stopped by this rule', async () => {
    const sim = await marked('Sim Moved', UNNAMED, null, 'unknown', null, false)
    Object.assign(records.at(-1) as object, { provenAt: '2026-11-20T15:00:00.000Z' })
    await writeFile(join(userData, 'ipod-onboarding.json'), JSON.stringify({ version: 1, devices: records }))
    const r = await sync(sim, 'activity')
    assert.doesNotMatch(r.error ?? '', /can’t tell which iPod|can’t sync this kind/)
  })
  for (const mode of ['activity', 'full'] as const) {
    test(`its record’s finished sync was on another body (${mode}): refused, nothing touched`, async () => {
      // The record noted one body's USB number; the iPod plugged in answers with another, and names no model.
      const sim = await marked('Sim Other Body', UNNAMED, { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: null, serial: '000A2700AAAA0002' }, 'unknown', null, true)
      Object.assign(records.at(-1) as object, { usbSerial: '000A2700AAAA0001' })
      await writeFile(join(userData, 'ipod-onboarding.json'), JSON.stringify({ version: 1, devices: records }))
      const before = await treeSnapshot(sim.mount)
      const r = await sync(sim, mode)
      assert.equal(r.ok, false)
      assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
    })
  }
  test('…and one that was never sealed is not evidence', async () => {
    const sim = await marked('Sim Unsealed', UNNAMED, null, 'unknown', null, false)
    const dir = await stateOf(sim)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'last-sync-manifest.json'), JSON.stringify({ sealed: false, status: 'in-flight', tracks: [{ id: 1 }] }))
    const before = await treeSnapshot(sim.mount)
    const r = await sync(sim, 'activity')
    assert.match(r.error ?? '', /can’t tell which iPod/)
    assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
  })
})

describe('sync: the one iPod Classic being tried (Brief 270 F)', () => {
  // Made-up ids.
  const GUID = '00A1B2C3D4E5F607'
  const OTHER = '00A1B2C3D4E5F608'
  const BY_USB = (serial: string | null): IpodUsbFacts => ({ vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1261, serial })
  const CLASSIC_LINE = /is an iPod Classic\. JakeTunes can’t sync one yet\./
  /** A Classic that has been set up: blank SysInfo, named over USB, an ID file, 'classic' on its record. */
  const classic = (usb: IpodUsbFacts | null = BY_USB(GUID)) => marked('Sim Classic', { sysInfo: null }, usb, 'classic')
  const trialSync = (sim: Sim, mode: keyof typeof OPTS, trial: (() => Promise<string | null>) | undefined) =>
    createSyncEngine(hostFor(sim, trial) as never).handleSyncToIpod(TRACKS, [], undefined, OPTS[mode] as never) as Promise<{ ok: boolean; error?: string }>

  const OFF: Array<[string, (() => Promise<string | null>) | undefined, IpodUsbFacts | null]> = [
    ['no reader in this build', undefined, BY_USB(GUID)],
    ['no file on this Mac', async () => null, BY_USB(GUID)],
    ['the file names another Classic', async () => OTHER, BY_USB(GUID)],
    ['the file is not an ID number', async () => 'on', BY_USB(GUID)],
    ['the reader fails', async () => { throw new Error('made-up failure') }, BY_USB(GUID)],
    ['the file names it, but the Mac reads no USB answer today', async () => GUID, null],
    ['the file names it, but USB gives no ID number', async () => GUID, BY_USB(null)],
  ]
  for (const [name, trial, usb] of OFF) {
    for (const mode of ['activity', 'full'] as const) {
      test(`${name} (${mode}): refused as a Classic, nothing written`, async () => {
        const sim = await classic(usb)
        const before = await treeSnapshot(sim.mount)
        const r = await trialSync(sim, mode, trial)
        assert.equal(r.ok, false)
        assert.match(r.error ?? '', CLASSIC_LINE)
        assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
      })
    }
  }

  test('the file names this Classic, the everyday Sync: its songs go on and its song list is signed under its ID number', async () => {
    const sim = await classic()
    const before = await treeSnapshot(sim.mount)
    const r = await trialSync(sim, 'activity', async () => GUID)
    const changes = treeChanges(before, await treeSnapshot(sim.mount))
    for (const t of TRACKS) assert.ok(changes.includes(`created iPod_Control/Music/F00/t${t.id}.m4a`), `song ${t.id} copied (${r.error}): ${changes.join('; ')}`)
    const db = await readFile(join(sim.mount, 'iPod_Control', 'iTunes', 'iTunesDB'))
    assert.deepEqual(checkSongListSignature(db, GUID), { ok: true })
    assert.equal(checkSongListSignature(db, OTHER).ok, false)
  })

  // The whole way through the real engine, the real cover writer and the real signer (2026-12-11:
  // the cover writer was ready and a switch here still gave a Classic no covers; only a sync
  // could show it). The Classic's covers land, its song list carries their numbers and is still
  // its own signature.
  test('the Classic being tried, the everyday Sync: its covers go on with its songs', async (t) => {
    const cover = join(userData, 'temp', 'made-up-cover.png')
    const made = spawnSync('python3', ['-c', 'import sys\nfrom PIL import Image\nImage.new("RGB", (64, 64), (200, 30, 30)).save(sys.argv[1])', cover])
    if (made.status !== 0) return t.skip('no python3 with Pillow on this runner')
    const lines: string[] = []
    const log = console.log
    console.log = (...a: unknown[]) => { lines.push(a.join(' ')) }
    const sim = await classic()
    // The app's own reader of the iPod's song list (index.ts readIpodDatabase), so the sync can
    // prove the list it put on: the covers only go on after that.
    const host = hostFor(sim, async () => GUID)
    host.readIpodDatabase = async () => {
      const read = spawnSync('python3', [join(import.meta.dirname, '..', '..', '..', 'core', 'db_reader.py'), '--json', join(sim.mount, 'iPod_Control', 'iTunes', 'iTunesDB')], { encoding: 'utf8' })
      if (read.status !== 0) throw new Error(read.stderr)
      return JSON.parse(read.stdout)
    }
    let r: { ok: boolean; error?: string }
    try {
      r = await (createSyncEngine(host as never, { resolveArtworkFile: async () => cover })
        .handleSyncToIpod(TRACKS, [], undefined, OPTS.activity as never) as Promise<{ ok: boolean; error?: string }>)
    } finally { console.log = log }
    const said = lines.filter((l) => /artwork|cover/i.test(l)).join(' | ')
    assert.equal(lines.filter((l) => /have a cover in the app/.test(l)).length, 1, said)
    const art = await readdir(join(sim.mount, 'iPod_Control', 'Artwork')).catch(() => [] as string[])
    assert.deepEqual(art.sort(), ['ArtworkDB', 'F1055_1.ithmb', 'F1060_1.ithmb', 'F1061_1.ithmb', 'F1068_1.ithmb'], `${r.error} | ${said}`)
    const db = await readFile(join(sim.mount, 'iPod_Control', 'iTunes', 'iTunesDB'))
    assert.deepEqual(checkSongListSignature(db, GUID), { ok: true }, 'signed after the covers went into the list')
    // Every song's record is long enough to carry its cover's number, and carries one.
    let pos = db.indexOf('mhlt')
    const songs = db.readUInt32LE(pos + 8)
    pos += db.readUInt32LE(pos + 4)
    const links: number[] = []
    for (let i = 0; i < songs; i++) {
      assert.equal(db.toString('latin1', pos, pos + 4), 'mhit')
      assert.equal(db.readUInt32LE(pos + 4), 0x184)
      links.push(db.readUInt32LE(pos + 0x160))
      pos += db.readUInt32LE(pos + 8)
    }
    assert.equal(songs, TRACKS.length)
    assert.ok(links.every((l) => l >= 0x64), `every song names a cover: ${links.join(',')}`)
    // The old index came off before the list went on, and the covers went on after it was proven.
    const at = (re: RegExp) => lines.findIndex((l) => re.test(l))
    assert.ok(at(/no cover index on the iPod yet|old cover index taken off/) >= 0 && at(/artwork: .*ArtworkDB.* on the iPod/) > at(/no cover index on the iPod yet|old cover index taken off/), said)
  })

  test('an iPod that is not a Classic still has its covers prepared', async () => {
    const lines: string[] = []
    const log = console.log
    console.log = (...a: unknown[]) => { lines.push(a.join(' ')) }
    const mini = await marked('Sim Mini', { sysInfo: SYSINFO.mini2g }, null, 'mini-2g', '000A27001A2B3C4D')
    try { await trialSync(mini, 'activity', async () => GUID) } finally { console.log = log }
    assert.equal(lines.filter((l) => /have a cover in the app/.test(l)).length, 1)
  })

  test('the file names this Classic, Full Sync: kept from it, nothing written', async () => {
    const sim = await classic()
    const before = await treeSnapshot(sim.mount)
    const r = await trialSync(sim, 'full', async () => GUID)
    assert.deepEqual([r.ok, r.error], [false, 'Full Sync isn’t ready for an iPod Classic yet. Use the Sync button instead.'])
    assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
  })

  test('a trial for a Classic changes nothing for an iPod that is not one', async () => {
    const sim = await marked('Sim Mini', { sysInfo: SYSINFO.mini2g }, null, 'mini-2g', '000A27001A2B3C4D')
    const r = await trialSync(sim, 'activity', async () => GUID)
    const db = await readFile(join(sim.mount, 'iPod_Control', 'iTunes', 'iTunesDB'))
    assert.equal(db.readUInt16LE(0x30), 0, `its list is not signed (${r.error})`)
  })
})

describe('the six shapes through the real health gate and the real sync gate, with the Mac reading USB (Brief 270 B)', () => {
  // The health gate the app installs (registerIpodOnboardingIpc), on a made-up system whose USB
  // answers for whichever simulated iPod is being synced. Each record is as it stands after a
  // sync on a build that reads USB: a last sync, and the body's USB serial noted.
  const SIX: Array<{ name: string; ipod: SimIpodOpts; recorded: IpodHardware | 'original'; serial: string | null; product: number | null }> = [
    { name: 'Original', ipod: { sysInfo: SYSINFO.mini1g, fixture: 'original' }, recorded: 'original', serial: null, product: 0x1205 },
    { name: 'punkPod', ipod: { sysInfo: SYSINFO.mini2g, fixture: 'punkpod' }, recorded: 'mini-2g', serial: '000A27001A2B3C4E', product: 0x1205 },
    { name: 'Y2KPod', ipod: { sysInfo: SYSINFO.third, fixture: 'y2kpod' }, recorded: '3g', serial: '000A27001A2B3C4F', product: 0x1201 },
    { name: 'IndieSleaze', ipod: { sysInfo: null, fixture: 'indiesleaze' }, recorded: 'unknown', serial: null, product: 0x1260 },
    { name: 'iBANDCAMP', ipod: { sysInfo: null, fixture: 'ibandcamp' }, recorded: 'unknown', serial: null, product: 0x1209 },
    { name: 'Gen 1', ipod: { sysInfo: SYSINFO.first, fixture: 'gen1' }, recorded: '1g', serial: '000A27001A2B3C50', product: null },
  ]
  // The health gate also turns the card check on, and that saves its notes in userData 3 s after
  // a copy: on CI just as the folder was being removed (ENOTEMPTY, 2026-12-17 and 12-19).
  after(async () => { await flushCardProof(); resetCardProof() })
  let now: Sim | null = null
  const gateOn = () => registerIpodOnboardingIpc({ handle: () => undefined } as never, {
    stateDir: userData, getMount: () => now?.mount ?? null, followMount: () => undefined, isSyncInFlight: () => false, onDeviceChanged: () => undefined,
    baseUrl: () => 'http://homemini.test:3000', libraryTracks: async () => TRACKS, isReplica: async () => false, sleep: async () => undefined,
    system: {
      mountTable: async () => `/dev/disk9s2 on ${now?.mount} (msdos, local, nodev)\n`,
      driveId: async (m: string) => `SIM-DRIVE|${m}`, usb: async () => now?.usb ?? null, otherIpods: async () => 0, renameVolume: async () => null,
    },
  } as never)
  /** The record as a USB-reading build leaves it after a sync. */
  async function synced(sim: Sim, body: string | null, more: Record<string, unknown> = {}) {
    const file = join(userData, 'ipod-onboarding.json')
    const doc = JSON.parse(await readFile(file, 'utf-8').catch(() => '{"version":1,"devices":[]}')) as { devices: Array<Record<string, unknown>> }
    const marker = JSON.parse(await readFile(join(sim.mount, 'iPod_Control', 'jaketunes-device.json'), 'utf-8')) as { id?: string }
    const rec = doc.devices.find((d) => d.listId === marker.id)
    if (!rec) return false
    { rec.lastSyncedAt = '2026-11-24T15:00:00.000Z'; rec.lastSyncSongs = 3; if (body) rec.usbSerial = body; Object.assign(rec, more) }
    await writeFile(file, JSON.stringify(doc))
    return true
  }
  const NOT_A_REFUSAL = /Classic|can’t sync|hasn’t been tested|can’t tell which iPod|isn’t the iPod|isn’t there any more|Couldn’t confirm|different iPod|changed/
  const body = (product: number | null, serial: string): IpodUsbFacts | null => product === null ? null : { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: product, serial }

  for (const d of SIX) {
    test(`${d.name}: the health gate and the sync gate let it through and its songs are copied`, async () => {
      gateOn()
      try {
        const sim = await marked(`Usb ${d.name}`, d.ipod, body(d.product, `SIMBODY${d.name}`), d.recorded, d.serial)
        await synced(sim, d.product === null ? null : `SIMBODY${d.name}`.toUpperCase())
        now = sim
        const before = await treeSnapshot(sim.mount)
        const r = await sync(sim, 'activity')
        const changes = treeChanges(before, await treeSnapshot(sim.mount))
        for (const t of TRACKS) assert.ok(changes.includes(`created iPod_Control/Music/F00/t${t.id}.m4a`), `song ${t.id} copied (${r.error}): ${changes.join('; ')}`)
        assert.doesNotMatch(r.error ?? '', NOT_A_REFUSAL)
      } finally { setIpodSyncHealthGate(null); now = null }
    })
    if (d.product === null) continue
    // The Original is stopped by a different body the Mac reads, never by a lookup that says
    // nothing: its everyday sync must not depend on the USB lookup answering (Brief 270, #573).
    test(`${d.name}: its body serial is on record and the USB lookup fails: ${d.name === 'Original' ? 'it syncs as it always did' : 'stopped with one plain line, nothing written'}`, async () => {
      gateOn()
      try {
        const sim = await marked(`Quiet ${d.name}`, d.ipod, null, d.recorded, d.serial)
        const noted = await synced(sim, `SIMBODY${d.name}`.toUpperCase())
        now = sim
        const before = await treeSnapshot(sim.mount)
        const r = await sync(sim, 'activity')
        const changes = treeChanges(before, await treeSnapshot(sim.mount))
        if (!noted || d.name === 'Original') {
          for (const t of TRACKS) assert.ok(changes.includes(`created iPod_Control/Music/F00/t${t.id}.m4a`), `song ${t.id} copied (${r.error})`)
          assert.doesNotMatch(r.error ?? '', NOT_A_REFUSAL)
        } else {
          assert.equal(r.error, 'Couldn’t confirm which iPod this is. Unplug it, plug it back in, and sync again.')
          assert.deepEqual(changes, [])
        }
      } finally { setIpodSyncHealthGate(null); now = null }
    })
    // 2027-01-01, a real iPod: macOS saw it and its disk on one plug-in and never got its serial.
    // Both presses of Sync were refused until it was unplugged and plugged back in.
    if (d.name !== 'Original') for (const [what, volumeId, product, goes] of [
      ['its own drive and kind answer', 'SIM-DRIVE', d.product, true],
      ['another drive', 'OTHER-DRIVE', d.product, false],
      ['its drive in another kind of iPod', 'SIM-DRIVE', d.product + 1, false],
    ] as const) {
      test(`${d.name}: the serial can’t be read, ${what}: ${goes ? 'it syncs' : 'stopped, nothing written'}`, async () => {
        gateOn()
        try {
          const sim = await marked(`Drive ${d.name} ${what}`, d.ipod, { ...body(product, '')!, serial: null }, d.recorded, d.serial)
          const { blocks, bsize } = await statfs(sim.mount)
          await synced(sim, `SIMBODY${d.name}`.toUpperCase(), { volumeId, usbProductId: d.product, capacityBytes: Number(blocks) * Number(bsize) })
          now = sim
          const before = await treeSnapshot(sim.mount)
          const r = await sync(sim, 'activity')
          const changes = treeChanges(before, await treeSnapshot(sim.mount))
          if (goes) {
            for (const t of TRACKS) assert.ok(changes.includes(`created iPod_Control/Music/F00/t${t.id}.m4a`), `song ${t.id} copied (${r.error})`)
            assert.doesNotMatch(r.error ?? '', NOT_A_REFUSAL)
          } else {
            assert.equal(r.error, 'Couldn’t confirm which iPod this is. Unplug it, plug it back in, and sync again.')
            assert.deepEqual(changes, [])
          }
        } finally { setIpodSyncHealthGate(null); now = null }
      })
    }
    if (d.name === 'IndieSleaze') test('the serial missing for the checks, then another body’s as the sync starts: stopped, nothing written', async () => {
      gateOn()
      try {
        const sim = await marked('Late body', d.ipod, body(d.product, 'ANOTHERBODY'), d.recorded, d.serial)
        const { blocks, bsize } = await statfs(sim.mount)
        await synced(sim, 'SIMBODYLATE', { volumeId: 'SIM-DRIVE', usbProductId: d.product, capacityBytes: Number(blocks) * Number(bsize) })
        now = { ...sim, usb: { ...body(d.product!, '')!, serial: null } }
        const before = await treeSnapshot(sim.mount)
        const r = await sync(sim, 'activity')
        assert.equal(r.error, 'This isn’t the iPod JakeTunes checked. Nothing was changed.')
        assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
      } finally { setIpodSyncHealthGate(null); now = null }
    })
    test(`${d.name}: another body under its ID file is stopped, nothing written`, async () => {
      gateOn()
      try {
        const sim = await marked(`Other ${d.name}`, d.ipod, body(d.product, 'ANOTHERBODY'), d.recorded, d.serial)
        const noted = await synced(sim, `SIMBODY${d.name}`.toUpperCase())
        now = sim
        const before = await treeSnapshot(sim.mount)
        const r = await sync(sim, 'activity')
        if (!noted) return // the Original keeps no set-up record in this rig: nothing to hold it to
        assert.equal(r.ok, false, r.error)
        assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
      } finally { setIpodSyncHealthGate(null); now = null }
    })
  }
})

describe('a kind allowed only because JakeTunes has synced this very iPod, on a plug-in with no serial', () => {
  test('its own drive answers: let through; another drive, or none: refused as an untested kind', async () => {
    const { ipodModelRefusal } = await import('../ipod-onboarding.ts')
    const sim = await marked('Sim Photo', { sysInfo: null }, null, 'unknown', null, true)
    const { blocks, bsize } = await statfs(sim.mount)
    const record = { listId: `sim-list-${n}`, released: false, hardware: 'unknown' as const, lastSyncedAt: '2026-12-01T00:00:00.000Z', serial: null, serialSource: null,
      usbSerial: 'BODY1', usbProductId: 0x1204, volumeId: 'SIM-DRIVE', capacityBytes: Number(blocks) * Number(bsize) }
    const usb = async () => ({ vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1204, serial: null })
    assert.equal(await ipodModelRefusal(sim.mount, record, 'Sim Photo', usb, async () => 'SIM-DRIVE|1'), null)
    for (const drive of [async () => 'OTHER|1', async () => null, null]) assert.match(await ipodModelRefusal(sim.mount, record, 'Sim Photo', usb, drive) ?? '', /hasn’t been tested|can’t sync/)
  })
})

describe('the two old write routes are closed (simulated iPod)', () => {
  test('"restore from XML, apply": refused, the restore tool is never run, nothing written', async () => {
    const sim = await marked('Sim Restore', { sysInfo: SYSINFO.mini2g }, null, 'mini-2g')
    const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    let ran = 0
    registerIpodIpc({ handle: (ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => { handlers.set(ch, fn) } } as never, {
      getMount: () => ({ mount: sim.mount, volume: 'SIM', missStreak: 0 }),
      setMount: () => undefined,
      // A stand-in for the restore tool that WOULD rewrite the song list if it were ever called.
      runPythonRestore: async () => { ran++; await writeFile(join(sim.mount, 'iPod_Control', 'iTunes', 'iTunesDB'), 'rewritten'); return { ok: true } },
    } as never)
    const xml = join(userData, 'Library.xml')
    await writeFile(xml, '<plist></plist>')
    const before = await treeSnapshot(sim.mount)
    const r = await handlers.get('restore-xml-apply')!({}, xml, [1, 2, 3]) as { ok: boolean; error?: string }
    assert.equal(r.ok, false)
    assert.equal(ran, 0)
    assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
  })

  test('deleting a library song leaves the plugged-in iPod untouched, even with an old settings file saying autoRemoveDeletedFromIpod: true', async () => {
    // The simulated iPod holds the song that is about to be deleted from the library.
    const sim = await marked('Sim Delete', { sysInfo: SYSINFO.mini2g, files: { 'iPod_Control/Music/F00/t2.m4a': 'simulated audio 2....', 'iPod_Control/Music/F00/t1.m4a': 'simulated audio 1....' } }, null, 'mini-2g')
    // The old settings file, where the app keeps it.
    await writeFile(join(userData, 'app-settings.json'), JSON.stringify({ sync: { autoSyncOnConnect: true, autoRemoveDeletedFromIpod: true } }))
    // The real library save, wired to the iPod the way the app wires it: the deleted paths go
    // to the delete mirror (index.ts: commitDeletions → scheduleDbRebuild → ipodDeleteMirror).
    const dir = await tempDir('delete-mirror-')
    const libraryPath = join(dir, 'library.json')
    await writeFile(libraryPath, libraryFileText(TRACKS, []))
    const said: string[] = []
    const mirror = createIpodDeleteMirror({ getMount: () => sim.mount, log: (l) => { said.push(l) } })
    const deleted: string[][] = []
    let lastSelf = 0
    const saver = createLibrarySaver({
      libraryPath, worker: createInProcessSaveWorker(),
      isSaveLocked: () => null,
      saveBase: { isStale: () => false, noteSelfWrite: () => 1 },
      mtimes: { lastLoaded: () => 0, lastSelfWrite: () => lastSelf, setLastSelfWrite: (ms: number) => { lastSelf = ms } },
      diskMtime: async () => { try { return Math.round((await stat(libraryPath)).mtimeMs) } catch { return null } },
      invalidateCache: () => undefined, externalChange: () => undefined, setDigest: () => undefined,
      afterSave: async () => undefined, mirrorTarget: async () => null, nasStillAvailable: async () => false,
      claimSnapshot: () => null, clearImportedFingerprints: () => undefined,
      commitDeletions: async (paths: string[], ctx: { adoption: boolean }) => { deleted.push(paths); if (!ctx.adoption) mirror.schedule(paths); return 0 },
      triggerSync: () => undefined, ipcError: (e: unknown) => String(e), log: () => undefined, warn: () => undefined, error: () => undefined,
    } as never)
    const before = await treeSnapshot(sim.mount)
    const r = await saver.saveObjects(TRACKS.filter((t) => t.id !== 2), [])
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.deepEqual(deleted, [[':iPod_Control:Music:F00:t2.m4a']], 'the save did delete the song from the library')
    // The old writer acted 1.5 s after the delete.
    await new Promise((res) => setTimeout(res, 2200))
    assert.deepEqual(treeChanges(before, await treeSnapshot(sim.mount)), [])
    assert.equal(said.length, 1)
  })

  test('the delete mirror can’t write, and the app’s delete path leads only to it', async () => {
    const mirrorSrc = await readFile(new URL('../ipod-delete-mirror.ts', import.meta.url), 'utf-8')
    assert.doesNotMatch(mirrorSrc, /^\s*import /m, 'ipod-delete-mirror.ts imports nothing')
    const code = mirrorSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    assert.doesNotMatch(code, /\b(process|globalThis|require|eval|Function|import)\b|child_process|unlink|writeFile|rmSync|spawn/, 'no way to reach the file system')
    const mainDir = new URL('../', import.meta.url)
    const mainFile = (await readdir(mainDir)).find((f) => /^index\.ts$/.test(f))!
    const main = await readFile(new URL(mainFile, mainDir), 'utf-8')
    assert.match(main, /const scheduleDbRebuild = \(deletedPaths: string\[\]\): void => ipodDeleteMirror\.schedule\(deletedPaths\)/)
    assert.equal(main.match(/scheduleDbRebuild\s*=|function scheduleDbRebuild/g)?.length, 1, 'one definition')
    assert.doesNotMatch(main, /sync\?\.autoRemoveDeletedFromIpod/, 'nothing in main reads the old setting')
    assert.doesNotMatch(main, /\[delete-sync\] removed/)
  })
})
