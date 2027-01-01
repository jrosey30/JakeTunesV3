/**
 * A sync writes only to the iPod that passed its checks (Brief 270, ipod-sync-binding.ts).
 *
 * These run the REAL sync engine (createSyncEngine → handleSyncToIpod, the function behind both
 * Sync buttons) through both of its paths, Activity Sync and Full Sync, against SIMULATED iPods:
 * temp folders laid out like an iPod's disk (sim-ipod.ts). No real iPod is involved, and the
 * loader (sync-engine-test-hooks.mjs) makes finding, remounting or ejecting a real one impossible.
 *
 * Each refusal is proven by a before-and-after comparison of every file on BOTH simulated iPods
 * (size, sha256, mtime, inode: a create, an overwrite or a delete all show). The two controls at
 * the end run the same syncs with no swap and show the same comparison does see writes.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { join } from 'node:path'
import { cp, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { lstatSync, mkdirSync, renameSync } from 'node:fs'
import { tempDir } from './temp-dirs.ts'
import { SYSINFO, makeSimIpod, treeChanges, treeSnapshot } from './sim-ipod.ts'

const userData = await tempDir('sync-binding-')
process.env.JT_USER_DATA = userData
process.env.JT_APP_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
register('./sync-engine-test-hooks.mjs', import.meta.url)
const { createSyncEngine } = await import('../sync-engine/index.ts')
const { registerIpod } = await import('../ipod-identity.ts')
const { IPOD_GONE_LINE, IPOD_CHANGED_LINE, IPOD_SWAPPED_LINE, IPOD_UNSURE_LINE } = await import('../ipod-sync-binding.ts')

const MARKER = join('iPod_Control', 'jaketunes-device.json')
const lib = join(userData, 'lib')
const A = join(userData, 'vol', 'IPOD')            // where the checked iPod is mounted
const A_ASIDE = join(userData, 'unplugged', 'IPOD') // where it "goes" when unplugged
const B_PARKED = join(userData, 'parked', 'OTHER')  // the other iPod, not plugged in yet
const B_ELSEWHERE = join(userData, 'vol', 'IPOD 1') // the other iPod at another mount path
const track = (i: number) => ({ id: i, title: `Sim Song ${i}`, artist: 'Sim Band', album: 'Sim Album', genre: 'Rock', codec: 'alac', path: `:iPod_Control:Music:F00:t${i}.m4a`, duration: 200000, fileSize: 23, audioFingerprint: `fp${i}` })
const TRACKS = [track(1), track(2), track(3)]

await mkdir(join(lib, 'iPod_Control', 'Music', 'F00'), { recursive: true })
await mkdir(join(userData, 'temp'), { recursive: true })
for (const t of TRACKS) await writeFile(join(lib, 'iPod_Control', 'Music', 'F00', `t${t.id}.m4a`), `simulated audio ${t.id}....`)

// The two simulated iPods are set up once; each test starts from fresh copies of them.
const seedA = await makeSimIpod(join(userData, 'seed', 'a'), { sysInfo: SYSINFO.mini1g })
const seedB = await makeSimIpod(join(userData, 'seed', 'b'), { sysInfo: SYSINFO.mini2g, fixture: 'punkpod', files: { 'iPod_Control/Music/F00/OTHER1.m4a': 'the other iPod’s song' } })
assert.equal((await registerIpod(seedA, userData, { asOriginal: true })).ok, true)
assert.equal((await registerIpod(seedB, userData, { asOriginal: false, id: 'sim-list-b', name: 'Sim Other' })).ok, true)

type Mode = 'activity' | 'full'
const OPTS: Record<Mode, unknown> = { activity: { origin: 'activity-click', wipeFirst: true }, full: { origin: 'full-library-click' } }

async function world(full: boolean) {
  for (const d of [A, A_ASIDE, B_PARKED, B_ELSEWHERE]) await rm(d, { recursive: true, force: true })
  for (const d of [A, A_ASIDE, B_PARKED, B_ELSEWHERE]) await mkdir(join(d, '..'), { recursive: true })
  await cp(seedA, A, { recursive: true })
  await cp(seedB, B_PARKED, { recursive: true })
  // A drive's id belongs to the physical drive, not to its path: keyed by the folder's inode,
  // which a rename keeps.
  const drive = new Map<number, string>([[(await lstat(A)).ino, 'SIM-DRIVE-A|1000'], [(await lstat(B_PARKED)).ino, 'SIM-DRIVE-B|1000']])
  // The body's USB serial, by the same key. Empty = the Mac reads no USB, as the other tests assume.
  const body = new Map<number, string>()
  // How many times the sync asked the Mac about the drive and about USB.
  const lookups = { driveId: 0, usb: 0 }
  let mount: string | null = A
  const fired: string[] = []
  const hooks: { atPlaylists?: () => Promise<void>; whilePreparing?: true; beforeTheWipe?: true; late?: (p: { phase?: string; title?: string }) => boolean } = {}
  const seen: string[] = []
  // Inside a sync there is nothing to await at these points: the swap is done with sync renames.
  const swapNow = (name: 'whilePreparing' | 'beforeTheWipe'): void => {
    if (!hooks[name]) return
    hooks[name] = undefined
    fired.push(name)
    renameSync(A, A_ASIDE)
    renameSync(B_PARKED, A)
  }
  const once = async (name: 'atPlaylists'): Promise<void> => {
    const f = hooks[name]
    if (!f) return
    hooks[name] = undefined
    fired.push(name)
    await f()
  }
  const host = new Proxy({
    LOSSLESS_EXTS: new Set(['.m4a']), LOSSLESS_CODECS: new Set(['alac']), codecByAbsPath: new Map<string, string>(),
    // Full Sync asks for the library folder right after its "still the checked iPod?" look,
    // before it works out what to copy.
    getMusicDir: () => { if (full) swapNow('whilePreparing'); return join(lib, 'iPod_Control', 'Music') },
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
    // The real one deletes every song file the list doesn't name. Here it only says it was asked.
    cleanOrphansOnMusicRoot: async (root: string) => { self.cleanUps.push(root); return { deleted: 0, bytesFreed: 0, protected: 0 } },
    scheduleDbRebuild: () => {},
    // Activity Sync says "Preparing: <song>" while it resolves each song, then names its plan
    // ("Full copy: …") once everything is ready and the wipe is next.
    sendToRenderer: (ch: string, p: { phase?: string; title?: string }) => {
      if (ch === 'sync-progress') seen.push(`${p?.phase}: ${p?.title ?? ''}`)
      // Once the sync is writing: the swap happens as a step is announced, before its write.
      if (ch === 'sync-progress' && hooks.late?.(p ?? {})) {
        hooks.late = undefined
        fired.push('late')
        renameSync(A, A_ASIDE)
        if (self.plainDrive) mkdirSync(A)
        else renameSync(B_PARKED, A)
        return
      }
      if (ch !== 'sync-progress' || p?.phase !== 'preflight') return
      swapNow(/^Preparing: /.test(p.title ?? '') ? 'whilePreparing' : 'beforeTheWipe')
    },
    roundTripHost: (stateDir: string) => ({ stateDir }),
    devicePlaylists: async () => { await once('atPlaylists'); return { playlists: [], notes: [], removed: [] } },
    deviceProbe: { driveId: async (m: string) => { lookups.driveId++; if (self.driveMisses > 0) { self.driveMisses--; return null } return drive.get(await lstat(m).then((s) => s.ino, () => -1)) ?? null }, usb: async (m: string) => { lookups.usb++; const sn = body.get(await lstat(m).then((x) => x.ino, () => -1)); return sn ? { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1205, serial: sn } : null } },
  } as Record<string, unknown>, {
    get: (t, k: string) => k in t ? t[k] : () => { throw new Error(`host.${k} was not expected`) },
  })
  const self = { host, hooks, fired, seen, drive, body, lookups, plainDrive: false, driveMisses: 0, cleanUps: [] as string[], setMount: (m: string | null) => { mount = m } }
  return self
}

/** Unplug the checked iPod; the other one mounts at the SAME path. */
async function swapAtSamePath(): Promise<void> {
  await rename(A, A_ASIDE)
  await rename(B_PARKED, A)
}

async function run(mode: Mode, arrange: (w: Awaited<ReturnType<typeof world>>) => void) {
  const w = await world(mode === 'full')
  arrange(w)
  const beforeA = await treeSnapshot(A)
  const beforeB = await treeSnapshot(B_PARKED)
  const finds = (globalThis as { __JT_FIND_IPOD_CALLS?: number }).__JT_FIND_IPOD_CALLS ?? 0
  const result = await createSyncEngine(w.host as never).handleSyncToIpod(TRACKS, [], undefined, OPTS[mode] as never) as { ok: boolean; error?: string }
  return {
    w, result, beforeA, beforeB,
    lookedForAnotherIpod: ((globalThis as { __JT_FIND_IPOD_CALLS?: number }).__JT_FIND_IPOD_CALLS ?? 0) - finds,
  }
}

for (const mode of ['activity', 'full'] as const) {
  const name = mode === 'activity' ? 'Activity Sync' : 'Full Sync'
  describe(`${name} (handleSyncToIpod, simulated iPods): only the iPod that was checked`, () => {
    test('another iPod at the same path after the checks: neither one is touched', async () => {
      const r = await run(mode, (w) => { w.hooks.atPlaylists = swapAtSamePath })
      assert.deepEqual(r.w.fired, ['atPlaylists'], 'the swap happened after the checks')
      assert.equal(r.result.ok, false)
      assert.equal(r.result.error, IPOD_SWAPPED_LINE)
      assert.deepEqual(treeChanges(r.beforeA, await treeSnapshot(A_ASIDE)), [], 'the checked iPod, now unplugged')
      assert.deepEqual(treeChanges(r.beforeB, await treeSnapshot(A)), [], 'the iPod that took its place')
      assert.equal(r.lookedForAnotherIpod, 0)
    })

    test('another iPod at the same path while the songs are being prepared: neither one is touched', async () => {
      const r = await run(mode, (w) => { w.hooks.whilePreparing = true })
      assert.deepEqual(r.w.fired, ['whilePreparing'], 'the swap happened during preparation')
      assert.equal(r.result.ok, false)
      assert.equal(r.result.error, IPOD_SWAPPED_LINE)
      assert.deepEqual(treeChanges(r.beforeA, await treeSnapshot(A_ASIDE)), [], 'the checked iPod, now unplugged')
      assert.deepEqual(treeChanges(r.beforeB, await treeSnapshot(A)), [], 'the iPod that took its place')
      assert.equal(r.lookedForAnotherIpod, 0)
    })

    if (mode === 'activity') test('another iPod at the same path once everything is ready, right before the wipe: neither one is touched', async () => {
      const r = await run(mode, (w) => { w.hooks.beforeTheWipe = true })
      assert.deepEqual(r.w.fired, ['beforeTheWipe'])
      assert.equal(r.result.ok, false)
      assert.equal(r.result.error, IPOD_SWAPPED_LINE)
      assert.deepEqual(treeChanges(r.beforeA, await treeSnapshot(A_ASIDE)), [], 'the checked iPod, now unplugged')
      assert.deepEqual(treeChanges(r.beforeB, await treeSnapshot(A)), [], 'the iPod that took its place')
    })

    test('the checked iPod is gone and another one is plugged in at another path: neither one is touched', async () => {
      const r = await run(mode, (w) => {
        w.hooks.atPlaylists = async () => {
          await rename(A, A_ASIDE)
          await rename(B_PARKED, B_ELSEWHERE)
          w.setMount(B_ELSEWHERE)   // what the app's own detector would now say
        }
      })
      assert.deepEqual(r.w.fired, ['atPlaylists'])
      assert.equal(r.result.ok, false)
      assert.equal(r.result.error, IPOD_GONE_LINE)
      assert.deepEqual(treeChanges(r.beforeA, await treeSnapshot(A_ASIDE)), [], 'the checked iPod, now unplugged')
      assert.deepEqual(treeChanges(r.beforeB, await treeSnapshot(B_ELSEWHERE)), [], 'the iPod that was plugged in instead')
      assert.equal(r.lookedForAnotherIpod, 0)
    })

    test('a copy of its card on another drive, same ID file, same path: neither one is touched', async () => {
      const CLONE = join(userData, 'parked', 'CLONE')
      await rm(CLONE, { recursive: true, force: true })
      const r = await run(mode, (w) => {
        w.hooks.atPlaylists = async () => {
          await cp(A, CLONE, { recursive: true, preserveTimestamps: true })
          w.drive.set((await lstat(CLONE)).ino, 'SIM-DRIVE-CLONE|1000')
          await rename(A, A_ASIDE)
          await rename(CLONE, A)
        }
      })
      assert.equal(await readFile(join(A, MARKER), 'utf-8'), await readFile(join(A_ASIDE, MARKER), 'utf-8'), 'the same ID file on both')
      const cloneBefore = await treeSnapshot(A_ASIDE)   // byte-identical content; compare what matters: nothing new, nothing gone
      assert.equal(r.result.ok, false)
      assert.equal(r.result.error, IPOD_SWAPPED_LINE)
      assert.deepEqual(treeChanges(r.beforeA, await treeSnapshot(A_ASIDE)), [], 'the checked iPod, now unplugged')
      const strip = (s: Record<string, string>) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.replace(/ mtime=\S+ ino=\S+/, '')]))
      assert.deepEqual(strip(await treeSnapshot(A)), strip(cloneBefore), 'the copy holds exactly what was copied')
    })
  })
}

describe('another iPod turns up after the sync has begun writing (simulated): it is never written to', () => {
  // The checked iPod has been written to by then, as a sync does. The question is the OTHER one.
  const LATE: Array<[string, (p: { phase?: string; title?: string }) => boolean]> = [
    ['as the first song is about to be copied', (p) => p.phase === 'copy' && /Sim Song/.test(p.title ?? '')],
    ['as the first "copy" step is announced', (p) => p.phase === 'copy'],
    ['as the song list is about to be written', (p) => p.phase === 'db'],
    ['as the check of the copied songs starts', (p) => p.phase === 'verify'],
  ]
  for (const mode of ['activity', 'full'] as const) for (const [when, at] of LATE) {
    test(`${mode === 'activity' ? 'Activity Sync' : 'Full Sync'}, ${when}: the other iPod is untouched`, async (t) => {
      const r = await run(mode, (w) => { w.hooks.late = at })
      if (!r.w.fired.includes('late')) { t.skip(`this sync never reached that step (${[...new Set(r.w.seen.map((x: string) => x.split(':')[0]))].join(', ')})`); return }
      assert.equal(r.result.ok, false)
      assert.deepEqual(treeChanges(r.beforeB, await treeSnapshot(A)), [], 'the iPod that took its place')
      // Either this check's own line, or the drop handling's when it saw the change first.
      assert.match(r.result.error ?? '', new RegExp(`^${IPOD_CHANGED_LINE.replace(/[.]/g, '\\.')}|a different iPod came back\\. Nothing was written to it\\.`))
      assert.equal(r.lookedForAnotherIpod, 0)
    })
  }
})

describe('a drive that is not an iPod takes its place mid-sync (simulated): nothing is written to it', () => {
  for (const mode of ['activity', 'full'] as const) {
    test(`${mode === 'activity' ? 'Activity Sync' : 'Full Sync'}, as the first song is about to be copied`, async () => {
      const r = await run(mode, (w) => { w.hooks.late = (p) => p.phase === 'copy' && /Sim Song/.test(p.title ?? ''); w.plainDrive = true })
      assert.deepEqual(r.w.fired, ['late'])
      assert.equal(r.result.ok, false)
      assert.deepEqual(await readdir(A), [], 'the drive that took its place is still empty')
    })
  }
})

describe('Full Sync’s clean-up of songs the list doesn’t name (simulated): never on another iPod', () => {
  const written = (p: { phase?: string; title?: string }): boolean => p.phase === 'db' && p.title === 'iTunesDB written'
  test('another iPod at the path as the clean-up is due: the clean-up is not run, the other iPod is untouched', async () => {
    const r = await run('full', (w) => { w.hooks.late = written })
    assert.deepEqual(r.w.fired, ['late'])
    assert.deepEqual(r.w.cleanUps, [])
    assert.deepEqual(treeChanges(r.beforeB, await treeSnapshot(A)), [])
    assert.equal(r.result.ok, false)
  })
  test('control: with no swap the same sync does run the clean-up', async () => {
    const r = await run('full', () => {})
    assert.equal(r.w.cleanUps.length, 1)
  })
})

describe('the size macOS states beside a drive’s id is not the drive', () => {
  test('the same drive with another size stated mid-sync (seen once on a real iPod): the sync goes on', async () => {
    const r = await run('activity', (w) => {
      w.hooks.atPlaylists = async () => { w.drive.set(lstatSync(A).ino, 'SIM-DRIVE-A|999') }
    })
    assert.notEqual(r.result.error, IPOD_SWAPPED_LINE)
    assert.ok(treeChanges(r.beforeA, await treeSnapshot(A)).some((c) => /Music\/F00/.test(c)))
  })
})

describe('the drive’s id not answered once mid-sync', () => {
  test('is asked again, and the sync goes on', async () => {
    const r = await run('activity', (w) => { w.hooks.atPlaylists = async () => { w.driveMisses = 1 } })
    assert.notEqual(r.result.error, IPOD_SWAPPED_LINE)
    assert.ok(treeChanges(r.beforeA, await treeSnapshot(A)).some((c) => /Music\/F00/.test(c)))
  })
})

describe('a hardware lookup that fails mid-sync is never taken as "still the same iPod" (simulated)', () => {
  for (const mode of ['activity', 'full'] as const) {
    test(`${mode === 'activity' ? 'Activity Sync' : 'Full Sync'}: no drive id, and the body’s serial stops answering: the sync stops, nothing more is written`, async () => {
      const r = await run(mode, (w) => {
        w.drive.clear()
        w.body.set(lstatSync(A).ino, 'SIMBODY0001')
        w.hooks.atPlaylists = async () => { w.body.clear() }   // the lookup now answers nothing
      })
      assert.equal(r.result.ok, false)
      assert.equal(r.result.error, IPOD_UNSURE_LINE)
      const changes = treeChanges(r.beforeA, await treeSnapshot(A))
      assert.equal(changes.filter((c) => /Music\/F00/.test(c)).length, 0, `no song was copied: ${changes.join('; ')}`)
    })
    test(`${mode === 'activity' ? 'Activity Sync' : 'Full Sync'}: the drive id still answers and matches, the USB lookup fails: the sync goes on`, async () => {
      const r = await run(mode, (w) => {
        w.body.set(lstatSync(A).ino, 'SIMBODY0001')
        w.hooks.atPlaylists = async () => { w.body.clear() }
      })
      assert.notEqual(r.result.error, IPOD_UNSURE_LINE)
      assert.notEqual(r.result.error, IPOD_SWAPPED_LINE)
    })
  }
})

describe('a cloned card in another iPod body, on a card macOS gives no drive id (simulated): caught by the body’s USB serial', () => {
  for (const mode of ['activity', 'full'] as const) {
    test(`${mode === 'activity' ? 'Activity Sync' : 'Full Sync'}: neither one is touched`, async () => {
      const CLONE = join(userData, 'parked', 'CLONE2')
      await rm(CLONE, { recursive: true, force: true })
      const r = await run(mode, (w) => {
        w.drive.clear()                                   // no drive id for any card
        w.body.set(lstatSync(A).ino, 'SIMBODY0001')
        w.hooks.atPlaylists = async () => {
          await cp(A, CLONE, { recursive: true, preserveTimestamps: true })
          w.body.set((await lstat(CLONE)).ino, 'SIMBODY0002')
          await rename(A, A_ASIDE)
          await rename(CLONE, A)
        }
      })
      assert.deepEqual(r.w.fired, ['atPlaylists'])
      assert.equal(r.result.ok, false)
      assert.equal(r.result.error, IPOD_SWAPPED_LINE)
      assert.deepEqual(treeChanges(r.beforeA, await treeSnapshot(A_ASIDE)), [], 'the checked iPod')
      const strip = (t: Record<string, string>) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.replace(/ mtime=\S+ ino=\S+/, '')]))
      assert.deepEqual(strip(await treeSnapshot(A)), strip(r.beforeA), 'the clone holds exactly what was copied')
    })
  }
  test('control: the same clone with no USB serial to read is not told apart (the limit this closes)', async () => {
    const CLONE = join(userData, 'parked', 'CLONE3')
    await rm(CLONE, { recursive: true, force: true })
    const r = await run('full', (w) => {
      w.drive.clear()
      w.hooks.atPlaylists = async () => { await cp(A, CLONE, { recursive: true, preserveTimestamps: true }); await rename(A, A_ASIDE); await rename(CLONE, A) }
    })
    assert.notEqual(r.result.error, IPOD_SWAPPED_LINE)
  })
})

describe('controls: the same syncs with no swap do write to the simulated iPod', () => {
  for (const mode of ['full', 'activity'] as const) {
    test(`${mode === 'activity' ? 'Activity Sync' : 'Full Sync'} copies the songs onto it`, async () => {
      const r = await run(mode, () => {})
      const changes = treeChanges(r.beforeA, await treeSnapshot(A))
      for (const t of TRACKS) assert.ok(changes.includes(`created iPod_Control/Music/F00/t${t.id}.m4a`), `song ${t.id} was copied: ${changes.join('; ')}`)
      assert.notEqual(r.result.error, IPOD_SWAPPED_LINE)
      assert.notEqual(r.result.error, IPOD_GONE_LINE)
      assert.deepEqual(treeChanges(r.beforeB, await treeSnapshot(B_PARKED)), [], 'the other iPod was never plugged in')
      // One look at the drive and one at USB per boundary, not per song (3 songs here).
      assert.ok(r.w.lookups.driveId <= 12 && r.w.lookups.usb <= 14, JSON.stringify(r.w.lookups))
    })
  }
})
