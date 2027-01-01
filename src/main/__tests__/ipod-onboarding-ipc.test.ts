/**
 * Setting up a new iPod — the HANDLERS (ipc/ipod-onboarding-ipc.ts), driven the
 * way the app drives them, against folders in the temp dir standing in for
 * iPods. The Mac's own answers (which drive is this, what's on USB, is another
 * iPod plugged in) come from the test, so a drive can be swapped under a path.
 *
 * Every test here failed before the fix it pins (review of PR 414, 2026-11-14).
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'child_process'
import { mkdir, readFile, readdir, rename, stat, symlink, writeFile } from 'fs/promises'
import { tempDir } from './temp-dirs.ts'
import { dirname, join, resolve } from 'path'
import { registerIpodOnboardingIpc, type IpodOnboardingHost } from '../ipc/ipod-onboarding-ipc.ts'
import type { IpcRegistrar } from '../ipc-register.ts'
import { identifyIpod, ipodStateDirFor, registerIpod, resolveIpodState, setIpodSyncHealthGate } from '../ipod-identity.ts'
import { rememberedArtworkFamily } from '../ipod-artwork.ts'
import { CARD_TEST_DIR, readOnboardingRecords } from '../ipod-onboarding.ts'
import { buildBlankCatalog } from '../ipod-blank-catalog.ts'
import { driveIdFromDiskutil } from '../ipod-onboarding-system.ts'
import { cardPlugged, flushCardProof, resetCardProof } from '../ipod-card-proof.ts'
import { confirmWriteOnCard } from '../ipod-sync-card.ts'
import type { IpodSetupLook, IpodUsbFacts } from '../../common/ipod-onboarding.ts'
import { readListenTest, writeListenTest } from '../ipod-listen-test-store.ts'
import { checkSongListSignature } from '../ipod-hash58.ts'
import { profileStorePath, readProfileStore } from '../ipod-audio-profiles.ts'
import { LAST_SYNC_MANIFEST_FILE } from '../ipod-swap-sync.ts'

const CORE = resolve(import.meta.dirname, '../../../core')
const EIGHTIES = '5e7f7a64-f770-48bd-a3dc-58bca2a6b716'
const Y2K = '842f4c4f-14f2-45b4-9c5d-32c1295604da'
const SYS_MINI = 'BoardHwName: iPod Q22B\nModelNumStr: M9803\nvisibleBuildID: 0x01418000 (1.4.1)\niPodFamily: 3\n'
const LISTS = [
  { id: EIGHTIES, name: "1980's", purpose: 'VH1 best of the 80s', cap: 1000, ids: [1, 2, 3], adds: [], removed: [], updatedAt: '2026-11-13T00:00:00.000Z', brain: { enabled: false, perDay: 0 }, model: '3g' },
  { id: Y2K, name: 'Y2K', purpose: null, cap: 1000, ids: [4, 5], adds: [], removed: [], updatedAt: '2026-11-13T00:00:00.000Z', brain: { enabled: false, perDay: 0 }, model: 'mini' },
]

interface Drive { id: string | null; usb: IpodUsbFacts | null; fs: string }
type Look = Extract<IpodSetupLook, { ok: true }>

/** A formatted card that has started up once in an iPod. */
async function card(dir: string, sysInfo: string | null = SYS_MINI): Promise<void> {
  await mkdir(join(dir, 'iPod_Control', 'iTunes'), { recursive: true })
  await writeFile(join(dir, 'iPod_Control', 'iTunes', 'iTunesPrefs'), Buffer.alloc(64))
  if (sysInfo !== null) {
    await mkdir(join(dir, 'iPod_Control', 'Device'), { recursive: true })
    await writeFile(join(dir, 'iPod_Control', 'Device', 'SysInfo'), sysInfo)
  }
}

async function snapshot(dir: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  const walk = async (d: string, rel: string) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) { out[`${r}/`] = 0; await walk(join(d, e.name), r) } else out[r] = e.isSymbolicLink() ? -1 : (await stat(join(d, e.name))).size
    }
  }
  await walk(dir, '')
  return out
}

/** The handlers, registered for real, with the Mac's answers supplied here. */
async function rig(over: { replica?: () => Promise<boolean>; artworkModelsFile?: string; lists?: unknown[]; tracks?: () => Promise<unknown[]>; classicTrial?: () => Promise<string | null>; songListSigning?: IpodOnboardingHost['songListSigning'] } = {}) {
  const root = await tempDir('jt-ipod-ipc-')
  const mount = join(root, 'IPOD')
  const stateDir = join(root, 'state')
  await mkdir(stateDir)
  await card(mount)
  const drive: Drive = { id: 'AAAA1111-0000-0000-0000-000000000001|249500000000', usb: { vendor: 'Apple Inc.', productId: 0x1205, serial: '000A27001234ABCD' }, fs: 'msdos' }
  const state = { mounted: true as boolean, others: 0, sync: false, noTable: false, diskFormat: null as string | null, tableAsked: null as (() => void) | null, usbAnswers: [] as IpodUsbFacts[], driveIdCalls: 0, driveIdAfter: null as { calls: number; id: string } | null, patches: [] as unknown[], changed: 0 }
  const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
  const ipc = { handle: (ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => { handlers.set(ch, fn) } } as unknown as IpcRegistrar
  const host: IpodOnboardingHost = {
    stateDir,
    getMount: () => (state.mounted ? mount : null),
    followMount: () => undefined,
    isSyncInFlight: () => state.sync,
    onDeviceChanged: () => { state.changed++ },
    baseUrl: () => 'http://homemini.test:3000',
    libraryTracks: over.tracks ?? (async () => [1, 2, 3, 4, 5].map((id) => ({ id, fileSize: 30_000_000 }))),
    isReplica: over.replica ?? (async () => false),
    sleep: async () => undefined,
    ...(over.artworkModelsFile ? { artworkModelsFile: over.artworkModelsFile } : {}),
    ...(over.classicTrial ? { classicTrial: over.classicTrial } : {}),
    ...(over.songListSigning ? { songListSigning: over.songListSigning } : {}),
    system: {
      mountTable: async () => { const silent = state.noTable; state.tableAsked?.(); return silent ? '' : `/dev/disk9s2 on ${mount} (${drive.fs}, local, nodev)\n` },
      fsType: async () => state.diskFormat,
      driveId: async () => {
        state.driveIdCalls++
        if (state.driveIdAfter && state.driveIdCalls > state.driveIdAfter.calls) return state.driveIdAfter.id
        return drive.id
      },
      usb: async () => (state.usbAnswers.length ? state.usbAnswers.shift()! : drive.usb),
      otherIpods: async () => state.others,
      renameVolume: async () => null,
    },
    fetchImpl: async (url, init) => {
      const u = String(url)
      const method = String((init as { method?: string } | undefined)?.method ?? 'GET')
      if (method === 'PATCH') { state.patches.push(JSON.parse(String((init as { body?: string }).body))); return { status: 200, json: async () => ({}) } }
      if (u.endsWith('/api/ipod-lists')) return { status: 200, json: async () => ({ lists: over.lists ?? LISTS }) }
      return { status: 404, json: async () => ({}) }
    },
  }
  registerIpodOnboardingIpc(ipc, host)
  const call = <T = Record<string, unknown>>(ch: string, arg?: unknown): Promise<T> => Promise.resolve(handlers.get(ch)!({}, arg)) as Promise<T>
  const look = async (arg?: unknown): Promise<Look> => {
    const r = await call<IpodSetupLook>('ipod-setup:look', arg)
    assert.equal(r.ok, true, r.ok ? '' : r.error)
    return r as Look
  }
  /** What the strip does when Jake picks a list: look, the test file (its own step), look again. */
  const pick = async (listId: string): Promise<Look> => {
    const first = await look({ listId })
    if (first.step.step === 'checks' && !first.step.blocked) await call('ipod-setup:test', { listId })
    return look({ listId })
  }
  /** Unplug, and plug a different blank card in at the same path, with the same name. */
  const swapCard = async (id: string, serial: string) => {
    await rename(mount, join(root, `OLD-${Date.now()}-${Math.random()}`))
    await card(mount)
    drive.id = id
    drive.usb = { vendor: 'Apple Inc.', productId: 0x1205, serial }
  }
  return { root, mount, stateDir, drive, state, call, look, pick, swapCard, handlers }
}

/** A real song database on the card, written by the app's own catalog writer. */
async function writeSongs(mount: string, name: string, songs: Array<{ artist: string; path: string }>): Promise<void> {
  const db = join(mount, 'iPod_Control', 'iTunes', 'iTunesDB')
  await writeFile(db, buildBlankCatalog(name))
  const tracks = songs.map((s, i) => ({ id: 500 + i, title: `Song ${i}`, artist: s.artist, album: 'A', genre: 'Rock', path: s.path, duration: 200000, year: 1999, trackNumber: 1, trackCount: 1, discNumber: 1, playCount: 0, fileSize: 10 }))
  for (const s of songs) {
    const file = join(mount, ...s.path.split(':').filter(Boolean))
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, 'audio')
  }
  const r = spawnSync('python3', [join(CORE, 'db_reader.py'), '--write', db, '--template', db, '--ipod-root', mount], { input: JSON.stringify({ tracks, playlists: [], masterName: name }), encoding: 'utf-8' })
  assert.equal(r.status, 0, r.stderr)
}
/** What the handlers send to the log (console.warn) while `fn` runs: the detail the plain line leaves out. */
async function warnings<T>(fn: () => Promise<T>): Promise<{ value: T; logged: string }> {
  const lines: string[] = []
  const was = console.warn
  console.warn = (...a: unknown[]) => { lines.push(a.map(String).join(' ')) }
  try {
    return { value: await fn(), logged: lines.join('\n') }
  } finally {
    console.warn = was
  }
}
const paths = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `:iPod_Control:Music:F${String(i % 50).padStart(2, '0')}:${tag}${i}.m4a`)

describe('the road, through the handlers', () => {
  test('pick the list → the checks and the test file run by themselves → set up → first sync', async () => {
    const t = await rig()
    assert.equal((await t.look()).step.step, 'choose-list')
    const picked = await t.pick(EIGHTIES)
    assert.equal(picked.step.step, 'prepare', JSON.stringify(picked.step))
    assert.equal(picked.step.step === 'prepare' && picked.step.name, '80sPod')
    assert.equal(picked.cover?.model, 'mini', 'the list is drawn as a 3rd generation; this is a mini')
    assert.equal(await stat(join(t.mount, CARD_TEST_DIR)).then(() => true, () => false), false, 'the test file is gone again')
    const done = await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: 'purple', typed: null, matchCover: true })
    assert.equal(done.ok, true, String(done.error))
    assert.deepEqual(t.state.patches, [{ color: 'purple', model: 'mini' }])
    const id = await identifyIpod(t.mount, t.stateDir)
    assert.equal(id.status === 'known' && id.device.id, EIGHTIES)
    assert.equal(id.status === 'known' && id.device.name, '80sPod')
    assert.equal((await t.look()).step.step, 'first-sync')
  })
})

describe('finding 1 + 7 + 9: one gate, and only the MacBook', () => {
  for (const [what, replica] of [['a replica', async () => true], ['a Mac that can’t say whether it is one', async () => { throw new Error('settings unreadable') }]] as const) {
    test(`${what}: every handler is refused, nothing is written to the iPod or to this Mac`, async () => {
      const t = await rig({ replica })
      const before = await snapshot(t.root)
      const seenStep = await t.look({ listId: EIGHTIES })
      assert.equal(seenStep.step.step === 'refused' && seenStep.step.why, 'not-the-hub')
      for (const [ch, arg] of [
        ['ipod-setup:test', { listId: EIGHTIES }], ['ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false }],
        ['ipod-setup:card-proof', undefined], ['ipod-setup:readopt-original', undefined], ['register-ipod-device', { asOriginal: true }],
      ] as const) {
        const r = await t.call(ch, arg)
        assert.equal(r.ok, false, ch)
        // The step's own line ("Sync iPods on the MacBook.") or the handlers' NOT_THE_HUB ("Only the MacBook …").
        assert.match(String(r.error), /MacBook/, ch)
      }
      assert.deepEqual(await snapshot(t.root), before)
    })
  }
  test('a replica looking at an iPod that is already set up writes no record on its own disk', async () => {
    const t = await rig({ replica: async () => true })
    assert.equal((await registerIpod(t.mount, t.stateDir, { asOriginal: false, name: 'punkPod', id: '0d8fc490-74d1-4232-9a35-1801a66f4fde' })).ok, true)
    await t.look()
    assert.deepEqual(await readOnboardingRecords(t.stateDir), [])
  })
  test('the test file is not written before the format and is-this-an-iPod checks pass', async () => {
    const wrongFormat = await rig()
    wrongFormat.drive.fs = 'exfat'
    const notAnIpod = await rig()
    await rename(join(notAnIpod.mount, 'iPod_Control'), join(notAnIpod.root, 'gone'))
    await mkdir(join(notAnIpod.mount, 'iPod_Control'))
    notAnIpod.drive.usb = null
    const noFormat = await rig()
    noFormat.state.noTable = true
    for (const [t, why] of [[wrongFormat, /^Fix the problems above first\.$/], [notAnIpod, /doesn’t look like an iPod/], [noFormat, /^Fix the problems above first\.$/]] as const) {
      const before = await snapshot(t.mount)
      const looked = await t.look({ listId: EIGHTIES })
      assert.notEqual(looked.step.step, 'prepare')
      const r = await t.call('ipod-setup:test', { listId: EIGHTIES })
      assert.equal(r.ok, false)
      assert.match(String(r.error), why)
      assert.deepEqual(await snapshot(t.mount), before)
    }
  })
  test('the test file is not written with no list picked, or once the iPod is past its checks', async () => {
    const t = await rig()
    const before = await snapshot(t.mount)
    assert.equal((await t.call('ipod-setup:test', {})).error, 'This iPod isn’t being set up.')
    assert.deepEqual(await snapshot(t.mount), before)
  })
  test('the old register handler no longer sets up an iPod without the checks', async () => {
    const t = await rig()
    const before = await snapshot(t.root)
    const r = await t.call('register-ipod-device', { asOriginal: false, name: 'Sneaky', color: 'red' })
    assert.deepEqual(r, { ok: false, error: 'Use “Set up this iPod”.' })
    assert.deepEqual(await snapshot(t.root), before)
    t.state.others = 1
    assert.match(String((await t.call('register-ipod-device', { asOriginal: true })).error), /Two iPods are plugged in/)
    assert.deepEqual(await snapshot(t.root), before)
  })
})

describe('finding 2 + 3: which drive', () => {
  test('a different blank drive at the same path, same name, after the checks: set-up does not write to it', async () => {
    const t = await rig()
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    await t.swapCard('BBBB2222-0000-0000-0000-000000000002|249500000000', '000A2700FFFF0002')
    // The second card can't pass its own test file: with the first card's results it would be set up.
    await symlink(t.root, join(t.mount, CARD_TEST_DIR))
    const before = await snapshot(t.mount)
    const r = await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })
    assert.equal(r.ok, false)
    assert.deepEqual(await snapshot(t.mount), before)
    const again = await t.pick(EIGHTIES)
    assert.equal(again.step.step, 'checks')
    assert.ok(again.step.step === 'checks' && again.step.checks.some((c) => c.id === 'write-test' && c.status === 'stop'), 'the first card’s passed test is not this card’s')
  })
  test('unplugged, then another new iPod with the same drive name: it starts from nothing', async () => {
    const t = await rig()
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    t.state.mounted = false
    assert.equal((await t.look()).step.step, 'refused')
    await t.swapCard(t.drive.id!, '000A27001234ABCD')   // even a drive that reports the SAME id: unplugging forgets
    await symlink(t.root, join(t.mount, CARD_TEST_DIR))
    t.state.mounted = true
    const fresh = await t.look({ listId: EIGHTIES })
    assert.ok(fresh.step.step === 'checks' && fresh.step.checks.some((c) => c.id === 'write-test' && c.status === 'unknown'), 'the first iPod’s passed test is forgotten')
    const next = await t.pick(EIGHTIES)
    assert.ok(next.step.step === 'checks' && next.step.blocked)
  })
  test('the drive changes between the look and the first write: refused, untouched', async () => {
    const t = await rig()
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    const before = await snapshot(t.mount)
    // The handler's own look still sees the first drive; the question asked right before writing does not.
    t.state.driveIdAfter = { calls: t.state.driveIdCalls + 1, id: 'CCCC3333-0000-0000-0000-000000000003|249500000000' }
    const r = await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })
    assert.equal(r.ok, false)
    assert.equal(r.error, 'The iPod changed. Start again.')
    assert.deepEqual(await snapshot(t.mount), before)
    assert.deepEqual(await readOnboardingRecords(t.stateDir), [])
  })
  test('the drive changes between two of set-up’s writes: the ID file is never written to the second drive', async () => {
    const t = await rig()
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    t.state.driveIdAfter = { calls: t.state.driveIdCalls + 2, id: 'CCCC3333-0000-0000-0000-000000000003|249500000000' }
    const { value: r, logged } = await warnings(() => t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false }))
    assert.equal(r.ok, false)
    // One plain line for Jake; what was already done goes to the log.
    assert.equal(r.error, 'The iPod changed. Start again.')
    assert.match(logged, /Already done: the folders are there/)
    assert.doesNotMatch(String(r.error), /Already done/)
    assert.equal(await stat(join(t.mount, 'iPod_Control', 'jaketunes-device.json')).then(() => true, () => false), false)
    assert.equal(await stat(join(t.mount, 'iPod_Control', 'iTunes', 'iTunesDB')).then(() => true, () => false), false)
  })
  test('the drive changes right before the ID file (the card already has an empty database): no ID file is written', async () => {
    const t = await rig()
    await writeFile(join(t.mount, 'iPod_Control', 'iTunes', 'iTunesDB'), buildBlankCatalog('iPod'))
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    t.state.driveIdAfter = { calls: t.state.driveIdCalls + 2, id: 'CCCC3333-0000-0000-0000-000000000003|249500000000' }
    const { value: r, logged } = await warnings(() => t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false }))
    assert.equal(r.ok, false)
    assert.equal(r.error, 'The iPod changed. Start again.')
    assert.match(logged, /The iPod changed\. Start again\. Already done: the folders are there/)
    assert.equal(await stat(join(t.mount, 'iPod_Control', 'jaketunes-device.json')).then(() => true, () => false), false)
    assert.deepEqual(await readOnboardingRecords(t.stateDir), [])
  })
  test('a drive the Mac won’t identify is never written to', async () => {
    const t = await rig()
    t.drive.id = null
    t.drive.usb = null
    const before = await snapshot(t.mount)
    const looked = await t.look({ listId: EIGHTIES })
    assert.ok(looked.step.step === 'checks' && looked.step.checks.some((c) => c.id === 'drive' && c.status === 'stop'))
    assert.equal((await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })).ok, false)
    assert.deepEqual(await snapshot(t.mount), before)
  })
})

describe('finding 4: the Original without its ID file, and what a confirmation shows', () => {
  async function withOriginalOnRecord(opts: Parameters<typeof rig>[0] = {}) {
    const t = await rig(opts)
    const lastSync = paths(40, 'S')
    await writeFile(join(t.stateDir, 'ipod-devices.json'), JSON.stringify({ devices: [{ version: 1, id: 'original-1a2b3c4d', name: 'Original', color: null, purpose: 'My top 1000 songs', primary: true, createdAt: '2026-10-23T00:00:00.000Z' }] }))
    await writeFile(join(t.stateDir, 'last-sync-manifest.json'), JSON.stringify({ sealed: true, tracks: lastSync.map((destPath, id) => ({ id, destPath })) }))
    return { t, lastSync }
  }
  test('30 of its 40 songs are the last sync’s (too few for the automatic recognition): refused as a new iPod, re-adopted on its own button', async () => {
    const { t, lastSync } = await withOriginalOnRecord()
    await writeSongs(t.mount, 'JakeTunes', [...lastSync.slice(0, 30), ...paths(10, 'X')].map((path) => ({ artist: 'Geese', path })))
    assert.equal((await identifyIpod(t.mount, t.stateDir)).status, 'unknown')
    const before = await snapshot(t.mount)
    for (const arg of [undefined, { listId: EIGHTIES }, { listId: 'new', name: 'Mine' }]) {
      const l = await t.look(arg)
      assert.equal(l.step.step === 'refused' && l.step.why, 'looks-like-the-original')
      assert.equal(l.step.step === 'refused' ? l.step.line : '', 'This looks like your Original.')
    }
    const r = await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: 'replace JakeTunes', matchCover: false })
    assert.equal(r.ok, false)
    assert.equal(r.error, 'This looks like your Original.')
    assert.deepEqual(await snapshot(t.mount), before)
    // The separate, explicit path.
    assert.equal((await t.call('ipod-setup:readopt-original')).ok, true)
    const id = await identifyIpod(t.mount, t.stateDir)
    assert.equal(id.status === 'known' && id.device.id, 'original-1a2b3c4d')
    assert.equal(id.status === 'known' && id.device.primary, true)
  })
  test('a Classic that looks like the Original is never given the Original’s ID, on trial or not (Brief 270 F)', async () => {
    // Made-up id.
    const GUID = '00A1B2C3D4E5F607'
    for (const trial of [GUID, null]) {
      const { t, lastSync } = await withOriginalOnRecord({ classicTrial: async () => trial })
      await writeSongs(t.mount, 'JakeTunes', [...lastSync.slice(0, 30), ...paths(10, 'X')].map((path) => ({ artist: 'Geese', path })))
      await writeFile(join(t.mount, 'iPod_Control', 'Device', 'SysInfo'), '')
      t.drive.usb = { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1261, serial: GUID }
      const before = await snapshot(t.mount)
      const r = await t.call('ipod-setup:readopt-original')
      assert.equal(r.ok, false, `trial ${trial}`)
      assert.match(String(r.error), /iPod Classic/, `trial ${trial}`)
      assert.deepEqual(await snapshot(t.mount), before)
    }
  })
  test('an iPod that is not the Original can’t be given the Original’s ID', async () => {
    const { t } = await withOriginalOnRecord()
    const before = await snapshot(t.mount)
    const r = await t.call('ipod-setup:readopt-original')
    assert.deepEqual(r, { ok: false, error: 'This doesn’t look like your Original.' })
    assert.deepEqual(await snapshot(t.mount), before)
  })
  test('songs on a new iPod: the look shows the count, the artists and its old name, and the words to type name the OLD name', async () => {
    const t = await rig()
    await writeSongs(t.mount, 'Daves iPod', [
      ...paths(3, 'A').map((path) => ({ artist: 'Dave Matthews Band', path })), ...paths(2, 'B').map((path) => ({ artist: 'Phish', path })),
    ])
    const l = await t.pick(EIGHTIES)
    assert.equal(l.step.step, 'confirm', JSON.stringify(l.step))
    assert.equal(l.step.step === 'confirm' && l.step.phrase, 'replace Daves iPod')
    assert.deepEqual(l.step.step === 'confirm' && l.step.onIt, ['It’s called “Daves iPod”.', '5 songs on it.', 'Mostly: Dave Matthews Band, Phish.'])
    // 8a: set-up does not go ahead while the step is "confirm" — not with nothing typed, not with the NEW name typed.
    const before = await snapshot(t.mount)
    for (const typed of [null, 'replace 80sPod', "replace 1980's"]) {
      const r = await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed, matchCover: false })
      assert.equal(r.ok, false)
      assert.match(String(r.error), /Type “replace Daves iPod” to go on/)
    }
    assert.deepEqual(await snapshot(t.mount), before)
    assert.equal((await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: 'replace Daves iPod', matchCover: false })).ok, true)
    assert.equal(await readFile(join(t.mount, 'iPod_Control', 'Music', 'F00', 'A0.m4a'), 'utf-8'), 'audio', 'set-up itself deletes no song')
  })
  test('8d: an iPod that carries one list is not moved to another without the typed words', async () => {
    const t = await rig()
    assert.equal((await t.pick(Y2K)).step.step, 'prepare')
    assert.equal((await t.call('ipod-setup:prepare', { listId: Y2K, name: null, color: null, typed: null, matchCover: false })).ok, true)
    const r = await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })
    assert.equal(r.ok, false)
    assert.match(String(r.error), /Type “replace y2kPod” to go on/)
    const id = await identifyIpod(t.mount, t.stateDir)
    assert.equal(id.status === 'known' && id.device.id, Y2K)
  })
  test('8b: the Original is never checked off, set up or tested', async () => {
    const t = await rig()
    await writeFile(join(t.mount, 'iPod_Control', 'iTunes', 'iTunesDB'), buildBlankCatalog('Original'))
    assert.equal((await t.call('register-ipod-device', { asOriginal: true })).ok, true)
    await writeFile(join(t.stateDir, 'last-sync-manifest.json'), JSON.stringify({ sealed: true, syncedAt: '2026-11-10T00:00:00.000Z', tracks: [{ id: 1, destPath: ':x' }] }))
    const before = await snapshot(t.mount)
    for (const [ch, arg] of [['ipod-setup:test', { listId: EIGHTIES }], ['ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: 'replace Original', matchCover: false }]] as const) {
      const r = await t.call(ch, arg)
      assert.equal(r.ok, false, ch)
      assert.match(String(r.error), /your Original/, ch)
    }
    assert.deepEqual(await snapshot(t.mount), before)
    assert.equal((await readOnboardingRecords(t.stateDir)).every((r) => r.sealedAt === null), true)
  })
})

describe('finding 5: a health stop stops the sync', () => {
  async function setUp() {
    const t = await rig()
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    assert.equal((await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })).ok, true)
    return t
  }
  const forSync = (t: { mount: string; stateDir: string }) => resolveIpodState(t.mount, t.stateDir, { forSync: true })
  test('a healthy iPod syncs', async () => {
    const t = await setUp()
    assert.equal((await forSync(t)).refusal, null)
  })
  test('the card in a different iPod body: refused with the reason, and never re-bound', async () => {
    const t = await setUp()
    t.drive.usb = { vendor: 'Apple Inc.', productId: 0x1205, serial: 'FFFF0000EEEE1111' }
    const r = await forSync(t)
    assert.equal(r.refusal, 'The card for 80sPod is in a different iPod. Confirm below if that’s right.')
    assert.equal(r.device?.id, EIGHTIES)
    assert.equal((await readOnboardingRecords(t.stateDir))[0].serial, '000A27001234ABCD', 'the record still names the body it was set up in')
    // Asking where its state lives (not a sync) is not refused.
    assert.equal((await resolveIpodState(t.mount, t.stateDir)).refusal, null)
  })
  test('a different card, a drive that is no longer an iPod’s format, a database that can’t be read', async () => {
    const size = await setUp()
    const recs = await readOnboardingRecords(size.stateDir)
    await writeFile(join(size.stateDir, 'ipod-onboarding.json'), JSON.stringify({ version: 1, devices: [{ ...recs[0], capacityBytes: 1000 }] }))
    assert.equal((await forSync(size)).refusal, '80sPod has a different card now. Confirm below if that’s right.')

    const format = await setUp()
    format.drive.fs = 'exfat'
    assert.equal((await forSync(format)).refusal, '80sPod needs erasing. Restore it in Finder, then set it up again.')

  })
  test('a database that can’t be read is NOT a dead end: the sync goes ahead as the repair, and the look says why (the Original too)', async () => {
    const torn = await setUp()
    await writeFile(join(torn.mount, 'iPod_Control', 'iTunes', 'iTunesDB'), Buffer.from('not a song database at all'))
    assert.equal((await forSync(torn)).refusal, null)
    const said = (await torn.look()).health?.checks.find((c) => c.id === 'database')
    assert.equal(said?.status, 'warn')
    assert.equal(said?.line, '80sPod’s songs can’t be read. Sync to fix it.')

    const original = await rig()
    await writeFile(join(original.mount, 'iPod_Control', 'iTunes', 'iTunesDB'), buildBlankCatalog('Original'))
    assert.equal((await original.call('register-ipod-device', { asOriginal: true })).ok, true)
    await writeFile(join(original.mount, 'iPod_Control', 'iTunes', 'iTunesDB'), Buffer.from('torn'))
    assert.equal((await forSync(original)).refusal, null)
  })
  test('the Original is never stopped by a card size on record that no longer matches', async () => {
    const t = await rig()
    await writeFile(join(t.mount, 'iPod_Control', 'iTunes', 'iTunesDB'), buildBlankCatalog('Original'))
    assert.equal((await t.call('register-ipod-device', { asOriginal: true })).ok, true)
    await t.look()   // records the Original: serial and size
    const [rec] = await readOnboardingRecords(t.stateDir)
    assert.equal(rec.serial, '000A27001234ABCD')
    await writeFile(join(t.stateDir, 'ipod-onboarding.json'), JSON.stringify({ version: 1, devices: [{ ...rec, capacityBytes: 1000 }] }))
    assert.equal((await forSync(t)).refusal, null)
    assert.equal((await t.look()).sameIpod ?? null, null)
  })

  describe('the Original’s card in a different iPod (Brief 270): a copy of its card carries its ID file too', () => {
    const OTHER_BODY = { vendor: 'Apple Inc.', productId: 0x1205, serial: 'FFFF0000EEEE1111' }
    const STOP = 'The card for Original is in a different iPod. Confirm below if that’s right.'
    /** The Original as it is in real life: its ID file, and no set-up (nothing has looked at it). */
    async function original(usb: 'read' | 'silent' = 'read') {
      const t = await rig()
      if (usb === 'silent') t.drive.usb = null
      await writeFile(join(t.mount, 'iPod_Control', 'iTunes', 'iTunesDB'), buildBlankCatalog('Original'))
      assert.equal((await t.call('register-ipod-device', { asOriginal: true })).ok, true)
      assert.deepEqual(await readOnboardingRecords(t.stateDir), [], 'no record yet: the Original has no set-up')
      return t
    }

    test('its body is noted the first time it syncs, on this Mac only', async () => {
      const t = await original()
      const before = await snapshot(t.mount)
      assert.equal((await forSync(t)).refusal, null)
      const [rec, ...rest] = await readOnboardingRecords(t.stateDir)
      assert.deepEqual(rest, [])
      assert.match(rec.listId, /^original-/)
      assert.equal(rec.usbSerial, '000A27001234ABCD')
      assert.deepEqual(await snapshot(t.mount), before, 'nothing on the iPod is written')
      // And again: the same body is the same body.
      assert.equal((await forSync(t)).refusal, null)
      assert.equal((await t.look()).sameIpod ?? null, null)
    })

    test('a copy of its card in another iPod: the sync is refused, the record keeps the body it knew, and the iPod is not written', async () => {
      const t = await original()
      assert.equal((await forSync(t)).refusal, null)
      t.drive.usb = OTHER_BODY
      const before = await snapshot(t.mount)
      const recordBefore = await readFile(join(t.stateDir, 'ipod-onboarding.json'), 'utf-8')
      const r = await forSync(t)
      assert.equal(r.refusal, STOP)
      assert.equal(r.device?.primary, true)
      assert.equal(await readFile(join(t.stateDir, 'ipod-onboarding.json'), 'utf-8'), recordBefore, 'another body is never noted over the one on record')
      assert.deepEqual(await snapshot(t.mount), before)
      // Asking where its state lives (not a sync) is not refused.
      assert.equal((await resolveIpodState(t.mount, t.stateDir)).refusal, null)
      // Back in its own body: synced as ever.
      t.drive.usb = { vendor: 'Apple Inc.', productId: 0x1205, serial: '000A27001234ABCD' }
      assert.equal((await forSync(t)).refusal, null)
    })

    test('never a dead end: the look shows the stop and the words to type, and only those words move the record', async () => {
      const t = await original()
      assert.equal((await forSync(t)).refusal, null)
      t.drive.usb = OTHER_BODY
      const l = await t.look()
      assert.equal(l.step.step === 'refused' && l.step.why, 'the-original')
      assert.ok(l.health?.checks.some((c) => c.id === 'identity' && c.status === 'stop' && c.line === STOP), JSON.stringify(l.health?.checks))
      assert.deepEqual([l.sameIpod?.phrase, l.sameIpod?.lines], ['this is Original', ['Is this still Original, with a new body?']])
      const recordBefore = await readFile(join(t.stateDir, 'ipod-onboarding.json'), 'utf-8')
      for (const typed of [undefined, '', 'yes', 'this is 80sPod']) {
        const r = await t.call('ipod-setup:same-ipod', { typed })
        assert.equal(r.ok, false)
        assert.match(String(r.error), /Type “this is Original” to confirm/)
      }
      assert.equal(await readFile(join(t.stateDir, 'ipod-onboarding.json'), 'utf-8'), recordBefore)
      assert.equal((await forSync(t)).refusal, STOP, 'still stopped: nothing re-binds by itself')
      const cardBefore = await snapshot(t.mount)
      assert.equal((await t.call('ipod-setup:same-ipod', { typed: 'this is Original' })).ok, true)
      assert.deepEqual(await snapshot(t.mount), cardBefore, 'the iPod itself is not written')
      assert.equal((await forSync(t)).refusal, null)
      const [rec] = await readOnboardingRecords(t.stateDir)
      assert.equal(rec.usbSerial, 'FFFF0000EEEE1111')
      assert.equal(rec.history.at(-1)?.event, 'new-card-or-body')
      assert.equal((await t.look()).sameIpod ?? null, null)
      // The body it used to be in is now the different one.
      t.drive.usb = { vendor: 'Apple Inc.', productId: 0x1205, serial: '000A27001234ABCD' }
      assert.equal((await forSync(t)).refusal, STOP)
    })

    // The reviewer's finding: a USB lookup that stays silent left Jake's everyday iPod with no way
    // to sync and nothing to confirm. It is stopped by a different body the Mac reads, only.
    test('its body is on record and the Mac can’t read one today: it syncs as it always did, and the record keeps the body it knew', async () => {
      const t = await original()
      assert.equal((await forSync(t)).refusal, null)
      const recordBefore = await readFile(join(t.stateDir, 'ipod-onboarding.json'), 'utf-8')
      t.drive.usb = null
      assert.equal((await forSync(t)).refusal, null)
      assert.equal((await forSync(t)).refusal, null)
      assert.equal(await readFile(join(t.stateDir, 'ipod-onboarding.json'), 'utf-8'), recordBefore)
      // The day USB answers again with another body, it is stopped.
      t.drive.usb = OTHER_BODY
      assert.equal((await forSync(t)).refusal, STOP)
    })

    test('a read that names no kind JakeTunes syncs makes no record, so a bad day is never held against it', async () => {
      const t = await original('silent')
      await writeFile(join(t.mount, 'iPod_Control', 'Device', 'SysInfo'), 'made-up text that names nothing\n')
      const r = await forSync(t)
      assert.deepEqual(await readOnboardingRecords(t.stateDir), [], `no record from this read (${r.refusal})`)
    })

    test('a record that can’t be written never refuses its sync', async () => {
      const t = await original()
      // A folder where the records file goes: every write of it fails.
      await mkdir(join(t.stateDir, 'ipod-onboarding.json'))
      assert.equal((await forSync(t)).refusal, null)
    })

    test('a Mac that has never read its body over USB holds it to nothing: it syncs as before', async () => {
      const t = await original('silent')
      assert.equal((await forSync(t)).refusal, null)
      assert.equal((await readOnboardingRecords(t.stateDir))[0]?.usbSerial ?? null, null)
      assert.equal((await forSync(t)).refusal, null)
      // The first time USB answers, that body is the one noted.
      t.drive.usb = OTHER_BODY
      assert.equal((await forSync(t)).refusal, null)
      assert.equal((await readOnboardingRecords(t.stateDir))[0]?.usbSerial, 'FFFF0000EEEE1111')
    })

    test('the Device page shows the Original that question, and nothing else of set-up', async () => {
      const bar = await readFile(resolve(import.meta.dirname, '../../renderer/components/IpodIdentityBar.tsx'), 'utf-8')
      const sheet = await readFile(resolve(import.meta.dirname, '../../renderer/components/IpodSetupSheet.tsx'), 'utf-8')
      // The Original's strip is mounted (it used to return null, so the words to type had nowhere to show)…
      assert.doesNotMatch(bar, /if \(identity\.device\.primary\) return null/)
      assert.match(bar, /<IpodSetupSheet key=\{identity\.device\.id\} mode="tail" quiet=\{identity\.device\.primary === true\} \/>/)
      // …and says nothing unless there is a body to confirm: no errors, no checks, no "your Original" line.
      assert.match(sheet, /if \(!look\) return error && !quiet \? /)
      assert.match(sheet, /if \(\(original \|\| quiet\) && !look\.sameIpod\) return null/)
      assert.match(sheet, /step\.step === 'refused' && !original && <span/)
      // The words to type are drawn for the Original: its strip is not cut short as a list iPod's tail is.
      assert.match(sheet, /if \(mode === 'tail' && !original\) \{/)
      assert.ok(sheet.indexOf('if ((original || quiet) && !look.sameIpod) return null') < sheet.indexOf('<div className="ipod-setup"'), 'decided before anything is drawn')
    })

    test('the Original lost to a wipe keeps its own way back: the body rule adds no step there', async () => {
      // Its ID file gone, nothing ties the iPod to the record: the look is what it was.
      const t = await original()
      assert.equal((await forSync(t)).refusal, null)
      const { unlink } = await import('node:fs/promises')
      await unlink(join(t.mount, 'iPod_Control', 'jaketunes-device.json'))
      assert.equal((await t.look()).sameIpod ?? null, null)
    })
  })
  test('a health check that couldn’t see what it checks does not let the sync go', async () => {
    const usb = await setUp()
    usb.drive.usb = null
    // One plain line; what couldn't be read goes to the log.
    const blindUsb = await warnings(() => forSync(usb))
    assert.equal(blindUsb.value.refusal, 'Unplug the iPod, plug it back in, and sync again.')
    assert.match(blindUsb.logged, /couldn’t read which iPod body this is for 80sPod/)
    const table = await setUp()
    table.state.noTable = true
    const blindTable = await warnings(() => forSync(table))
    assert.equal(blindTable.value.refusal, 'Unplug the iPod, plug it back in, and sync again.')
    assert.match(blindTable.logged, /couldn’t read how the drive is formatted for 80sPod/)
  })
  test('the Mac’s mount list doesn’t name the drive’s format (2027-01-01, a real iPod refused): the disk tool is asked, then everything once more', async () => {
    const other = await setUp()
    other.state.noTable = true
    other.state.diskFormat = 'hfs'
    assert.equal((await forSync(other)).refusal, null, 'the disk tool named it')
    const wrong = await setUp()
    wrong.state.noTable = true
    wrong.state.diskFormat = 'apfs'
    assert.notEqual((await forSync(wrong)).refusal, null, 'a format an iPod can’t use is still a stop')
    const once = await setUp()
    once.state.noTable = true
    once.state.tableAsked = () => { once.state.noTable = false }   // silent once, then it answers
    assert.equal((await forSync(once)).refusal, null, 'one miss is asked again')
  })
  test('the serial missing once: the second answer is the one that counts, whoever it names', async () => {
    const mine = { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1205, serial: '000A27001234ABCD' }
    const quiet = { ...mine, serial: null }, other = { ...mine, serial: 'FFFF0000EEEE1111' }
    const t = await setUp()
    // A record from before the drive's id was kept, as every one of Jake's iPods has today.
    const [old] = await readOnboardingRecords(t.stateDir)
    await writeFile(join(t.stateDir, 'ipod-onboarding.json'), JSON.stringify({ version: 1, devices: [{ ...old, volumeId: undefined }] }))
    assert.equal((await forSync(t)).refusal, null)
    assert.ok((await readOnboardingRecords(t.stateDir))[0].volumeId, 'the drive’s id is on the record once a sync was let through')
    // gatherIpodFacts asks USB once itself; the gate asks again when no serial came.
    for (const [second, stopped] of [[mine, false], [quiet, false], [other, true]] as const) {
      t.state.usbAnswers = [quiet, second]
      const r = await forSync(t)
      assert.equal(r.refusal !== null, stopped, `${second.serial}: ${r.refusal}`)
      if (stopped) assert.equal(r.refusal, 'The card for 80sPod is in a different iPod. Confirm below if that’s right.')
      t.state.usbAnswers = []
    }
  })
  test('the same iPod with a new body or a new card: old and new shown, the typed words, then the record follows; never by itself', async () => {
    for (const change of ['body', 'card'] as const) {
      const t = await setUp()
      if (change === 'body') t.drive.usb = { vendor: 'Apple Inc.', productId: 0x1205, serial: 'FFFF0000EEEE1111' }
      else {
        const recs = await readOnboardingRecords(t.stateDir)
        await writeFile(join(t.stateDir, 'ipod-onboarding.json'), JSON.stringify({ version: 1, devices: [{ ...recs[0], capacityBytes: 128e9 }] }))
      }
      assert.notEqual((await forSync(t)).refusal, null)
      const offer = (await t.look()).sameIpod
      assert.equal(offer?.phrase, 'this is 80sPod')
      // The question names what changed; the serials and sizes are no longer shown.
      assert.deepEqual(offer?.lines, [`Is this still 80sPod, with a new ${change}?`])
      const before = await readFile(join(t.stateDir, 'ipod-onboarding.json'), 'utf-8')
      for (const typed of [undefined, '', 'yes', 'replace 80sPod', 'this is punkPod']) {
        const r = await t.call('ipod-setup:same-ipod', { typed })
        assert.equal(r.ok, false)
        assert.match(String(r.error), /Type “this is 80sPod” to confirm/)
      }
      assert.equal(await readFile(join(t.stateDir, 'ipod-onboarding.json'), 'utf-8'), before)
      assert.notEqual((await forSync(t)).refusal, null, 'still stopped: nothing re-binds by itself')
      const cardBefore = await snapshot(t.mount)
      assert.equal((await t.call('ipod-setup:same-ipod', { typed: 'this is 80sPod' })).ok, true)
      assert.deepEqual(await snapshot(t.mount), cardBefore, 'the iPod itself is not written')
      assert.equal((await forSync(t)).refusal, null)
      const [rec] = await readOnboardingRecords(t.stateDir)
      assert.equal(rec.history.at(-1)?.event, 'new-card-or-body')
      assert.equal(rec.listId, EIGHTIES)
      if (change === 'body') assert.equal(rec.serial, 'FFFF0000EEEE1111')
      // Nothing left to confirm.
      assert.equal((await t.call('ipod-setup:same-ipod', { typed: 'this is 80sPod' })).error, 'Nothing to confirm.')
    }
  })
  test('the sync itself asks with forSync (the one line in the sync engine), so the stop reaches it', async () => {
    const src = await readFile(resolve(import.meta.dirname, '../sync-engine/index.ts'), 'utf-8')
    const asks = src.match(/resolveIpodState\(gateMount, STATE_DIR[^)]*\)/g) ?? []
    assert.deepEqual(asks, ['resolveIpodState(gateMount, STATE_DIR, { forSync: true })'])
  })
  test('a check that itself fails refuses the sync and says so', async () => {
    const t = await setUp()
    setIpodSyncHealthGate(async () => { throw new Error('diskutil timed out') })
    try {
      assert.equal((await forSync(t)).refusal, 'JakeTunes couldn’t check 80sPod before syncing (diskutil timed out). The sync was not started.')
    } finally {
      setIpodSyncHealthGate(null)
    }
  })
})

describe('re-review: a look never writes; a drive with no ID of its own; the card check', () => {
  test('the look writes nothing to the iPod, even with a list picked and every check ready to run', async () => {
    const t = await rig()
    const before = await snapshot(t.mount)
    for (const arg of [undefined, { listId: EIGHTIES }, { listId: EIGHTIES, recheck: true }, { listId: 'new', name: 'Mine' }]) await t.look(arg)
    const l = await t.look({ listId: EIGHTIES })
    assert.ok(l.step.step === 'checks' && !l.step.blocked && l.step.checks.some((c) => c.id === 'write-test' && c.status === 'unknown'))
    assert.deepEqual(await snapshot(t.mount), before)
  })
  test('a volume with the all-zero ID: known by its USB serial and size instead; with neither, it stops', async () => {
    assert.equal(driveIdFromDiskutil('<key>VolumeUUID</key>\n<string>00000000-0000-0000-0000-000000000000</string><key>TotalSize</key><integer>249500000000</integer>'), null)
    assert.equal(driveIdFromDiskutil('<key>TotalSize</key><integer>249500000000</integer>'), null)
    assert.equal(driveIdFromDiskutil('<key>VolumeUUID</key>\n<string>0A1B0000-0000-0000-0000-000000000000</string><key>TotalSize</key><integer>5</integer>'), '0A1B0000-0000-0000-0000-000000000000|5')
    const t = await rig()
    t.drive.id = null   // what the system layer answers for an all-zero or missing UUID
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    // Another iPod body at the same path: not the drive that was checked.
    t.drive.usb = { vendor: 'Apple Inc.', productId: 0x1205, serial: 'FFFF0000EEEE1111' }
    const before = await snapshot(t.mount)
    assert.equal((await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })).ok, false)
    assert.deepEqual(await snapshot(t.mount), before)
    t.drive.usb = { vendor: 'Apple Inc.', productId: 0x1205, serial: '000A27001234ABCD' }
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    assert.equal((await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })).ok, true)
  })
  test('the card check: the first and last songs the first sync wrote are read back after a replug, and decide the seal', async () => {
    resetCardProof()
    const t = await rig()   // registering the handlers turns the collector on for unsealed iPods
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    assert.equal((await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })).ok, true)
    cardPlugged()
    // The "sync": 40 songs copied and confirmed the way every engine confirms them.
    const src = join(t.root, 'library')
    await mkdir(src)
    const dsts: string[] = []
    for (let i = 0; i < 40; i++) {
      const from = join(src, `song${i}.m4a`)
      const to = join(t.mount, 'iPod_Control', 'Music', `F${String(i % 50).padStart(2, '0')}`, `S${i}.m4a`)
      await writeFile(from, Buffer.from(`audio of song ${i} `.repeat(200)))
      await writeFile(to, await readFile(from))
      assert.equal((await confirmWriteOnCard(from, to)).ok, true)
      dsts.push(to)
    }
    await mkdir(join(t.stateDir, 'ipod-pools', EIGHTIES), { recursive: true })
    await writeFile(join(t.stateDir, 'ipod-pools', EIGHTIES, 'last-sync-manifest.json'), JSON.stringify({ sealed: true, syncedAt: '2026-11-20T16:30:00.000Z', tracks: dsts.map((_, id) => ({ id })) }))
    assert.equal((await t.look()).step.step, 'done', 'nothing to press')
    // Not replugged yet: the set-up can't be sealed on it.
    const waiting = await t.call<{ cardProof: { status: string; line: string } }>('ipod-setup:card-proof')
    assert.equal(waiting.cardProof.status, 'waiting')
    assert.equal((await readOnboardingRecords(t.stateDir))[0].sealedAt, null)
    cardPlugged()
    // A card that wrapped: an EARLY song now holds a late song's bytes (same length).
    const good = await readFile(dsts[2])
    await writeFile(dsts[2], Buffer.from(good.toString().replace(/song 2 /g, 'song 9 ')))
    const failed = await t.call<{ cardProof: { status: string; line: string; checked?: number; bad?: number } }>('ipod-setup:card-proof')
    assert.equal(failed.cardProof.status, 'fail')
    // The counts stay on the result (and in the log); the line says what to do.
    assert.equal(failed.cardProof.checked, 30)
    assert.equal(failed.cardProof.bad, 1)
    assert.equal(failed.cardProof.line, 'This iPod’s card didn’t keep the songs. Replace the card before you use it.')
    assert.equal((await readOnboardingRecords(t.stateDir))[0].sealedAt, null)
    // Sound again: it passes, and that alone seals the set-up.
    await writeFile(dsts[2], good)
    const passed = (await t.call<{ cardProof: { status: string; line: string } }>('ipod-setup:card-proof')).cardProof
    assert.equal(passed.status, 'pass')
    assert.equal(passed.line, '', 'a pass says nothing')
    assert.notEqual((await readOnboardingRecords(t.stateDir))[0].sealedAt, null)
    // Sealed: never read for it again.
    await writeFile(dsts[2], Buffer.from(good.toString().replace(/song 2 /g, 'song 9 ')))
    assert.equal((await t.call<{ cardProof: { status: string } }>('ipod-setup:card-proof')).cardProof.status, 'pass')
    resetCardProof()
  })
  test('no record of the copy: the card check can’t run, it does not pass, and the set-up stays unsealed', async () => {
    resetCardProof()
    const t = await rig()
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    assert.equal((await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })).ok, true)
    await mkdir(join(t.stateDir, 'ipod-pools', EIGHTIES), { recursive: true })
    await writeFile(join(t.stateDir, 'ipod-pools', EIGHTIES, 'last-sync-manifest.json'), JSON.stringify({ sealed: true, syncedAt: '2026-11-20T16:30:00.000Z', tracks: [{ id: 1 }] }))
    const r = await t.call<{ cardProof: { status: string; line: string } }>('ipod-setup:card-proof')
    assert.equal(r.cardProof.status, 'none')
    assert.equal((await readOnboardingRecords(t.stateDir))[0].sealedAt, null)
    resetCardProof()
  })
  test('a sealed iPod’s ordinary syncs are not sampled', async () => {
    resetCardProof()
    const t = await rig()
    assert.equal((await registerIpod(t.mount, t.stateDir, { asOriginal: false, name: 'punkPod', id: '0d8fc490-74d1-4232-9a35-1801a66f4fde' })).ok, true)
    const from = join(t.root, 'a.m4a')
    const to = join(t.mount, 'iPod_Control', 'Music', 'F00', 'A.m4a')
    await mkdir(dirname(to), { recursive: true })
    await writeFile(from, 'x'); await writeFile(to, 'x')
    assert.equal((await confirmWriteOnCard(from, to)).ok, true)
    await flushCardProof()
    assert.equal(await stat(join(t.stateDir, 'ipod-card-proof.json')).then(() => true, () => false), false)
    resetCardProof()
  })
})

describe('finding 6: the test folder', () => {
  test('a symlink named like the test folder: the look’s own test writes nothing outside the iPod, and the set-up stops', async () => {
    const t = await rig()
    const outside = join(t.root, 'OUTSIDE')
    await mkdir(outside)
    await symlink(outside, join(t.mount, CARD_TEST_DIR))
    const l = await t.pick(EIGHTIES)
    assert.ok(l.step.step === 'checks' && l.step.blocked)
    assert.deepEqual(await readdir(outside), [])
  })
  test('a test folder left by a kill mid-test is cleaned by the next test', async () => {
    const t = await rig()
    await mkdir(join(t.mount, CARD_TEST_DIR))
    await writeFile(join(t.mount, CARD_TEST_DIR, 'jt-test-00000.bin'), Buffer.alloc(5000))
    const l = await t.pick(EIGHTIES)
    assert.equal(l.step.step, 'prepare')
    assert.equal(await stat(join(t.mount, CARD_TEST_DIR)).then(() => true, () => false), false)
  })
})

// 2026-11-23: Indie Sleaze (a nano with a 0-byte SysInfo) was set up and synced with no covers,
// and the only place to say which iPod it was showed up after that sync.
describe('album covers: which iPod, before the first sync', () => {
  const MODELS = join(CORE, 'ipod_artwork_models.json')
  const blankSysInfo = (mount: string) => writeFile(join(mount, 'iPod_Control', 'Device', 'SysInfo'), '')

  // Brief 270: the question is only for an iPod JakeTunes set up itself (here: its set-up
  // record, after a wipe). Any other iPod that names no model is stopped, answer or not.
  const NO_MODEL = (serial: string) => ({ vendor: 'Apple Inc.', productId: null, serial })
  // On record with a finished sync, as Jake's two iPods that name no model are: one that never synced gets nothing (below).
  const onRecord = (stateDir: string, ...serials: string[]) => onRecordSynced(stateDir, '2026-11-20T15:00:00.000Z', ...serials)
  const onRecordSynced = (stateDir: string, lastSyncedAt: string | null, ...serials: string[]) => writeFile(join(stateDir, 'ipod-onboarding.json'), JSON.stringify({ version: 1, devices: serials.map((serial, i) => ({
    listId: i === 0 ? EIGHTIES : `another-list-${i}`, name: i === 0 ? 'Eighties' : `Other ${i}`, hardware: 'unknown', firmware: null, serial, serialSource: 'usb', capacityBytes: null,
    onboardedAt: '2026-11-23T15:00:00.000Z', sealedAt: null, lastSyncedAt, lastSyncSongs: null, released: false, history: [],
  })) }))

  test('an iPod on record that names no model: set-up stops on "Which iPod is this?"; the answer lets it go on and is kept with the iPod', async () => {
    const t = await rig({ artworkModelsFile: MODELS })
    await blankSysInfo(t.mount)
    t.drive.usb = NO_MODEL('000A2700AAAA0002')
    await onRecord(t.stateDir, '000A2700AAAA0002')
    const stopped = await t.pick(EIGHTIES)
    assert.equal(stopped.step.step, 'checks', JSON.stringify(stopped.step))
    assert.equal(stopped.step.step === 'checks' && stopped.step.blocked, true)
    assert.ok(stopped.step.step === 'checks' && stopped.step.checks.some((c) => c.id === 'covers' && c.status === 'stop' && c.line === 'Which iPod is this?'))
    const early = await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })
    assert.equal(early.ok, false, 'no set-up while the question is open')
    assert.equal((await t.call('ipod-setup:covers', { family: 'zune' })).ok, false, 'only a family the table knows')
    // The Classic is in the table but is never an answer: only an iPod's own USB id names one.
    assert.deepEqual(await t.call('ipod-setup:covers', { family: 'classic' }), { ok: false, error: 'Pick one of these.' })
    const answered = await t.call('ipod-setup:covers', { family: 'nano-2g' })
    assert.equal(answered.ok, true, String(answered.error))
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    const done = await t.call<{ ok: boolean; error?: string; device: { id: string } }>('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })
    assert.equal(done.ok, true, String(done.error))
    const id = await identifyIpod(t.mount, t.stateDir)
    assert.ok(id.status === 'known')
    assert.equal(await rememberedArtworkFamily(ipodStateDirFor(t.stateDir, id.status === 'known' ? id.device : null)), 'nano-2g')
  })

  test('the same iPod with no finished sync on record and no song list (freshly restored): set-up writes nothing to it', async () => {
    const t = await rig({ artworkModelsFile: MODELS })
    await blankSysInfo(t.mount)
    t.drive.usb = NO_MODEL('000A2700AAAA0009')
    await onRecordSynced(t.stateDir, null, '000A2700AAAA0009')
    await t.pick(EIGHTIES)
    assert.equal((await t.call('ipod-setup:covers', { family: 'nano-2g' })).ok, true)
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    const before = await snapshot(t.mount)
    const r = await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })
    assert.deepEqual([r.ok, r.error], [false, 'JakeTunes can’t tell which iPod this is, so it won’t put anything on it.'])
    assert.deepEqual(await snapshot(t.mount), before)
    assert.equal((await identifyIpod(t.mount, t.stateDir)).status, 'unknown')
  })

  test('"No colour screen" is an answer', async () => {
    const t = await rig({ artworkModelsFile: MODELS })
    await blankSysInfo(t.mount)
    t.drive.usb = NO_MODEL('000A2700AAAA0003')
    await onRecord(t.stateDir, '000A2700AAAA0003')
    assert.equal((await t.pick(EIGHTIES)).step.step, 'checks')
    assert.equal((await t.call('ipod-setup:covers', { family: 'none' })).ok, true)
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
  })

  test('the answer belongs to the drive it was given for: another iPod at the same path is asked again', async () => {
    const t = await rig({ artworkModelsFile: MODELS })
    await blankSysInfo(t.mount)
    t.drive.usb = NO_MODEL('000A2700AAAA0004')
    await onRecord(t.stateDir, '000A2700AAAA0004', '000A2700AAAA0005')
    await t.pick(EIGHTIES)
    assert.equal((await t.call('ipod-setup:covers', { family: 'video' })).ok, true)
    assert.equal((await t.pick(EIGHTIES)).step.step, 'prepare')
    await t.swapCard('BBBB2222-0000-0000-0000-000000000002|249500000000', '000A2700AAAA0005')
    await blankSysInfo(t.mount)
    t.drive.usb = NO_MODEL('000A2700AAAA0005')
    const again = await t.pick(EIGHTIES)
    assert.ok(again.step.step === 'checks' && again.step.checks.some((c) => c.id === 'covers' && c.status === 'stop'), JSON.stringify(again.step))
  })

  test('an iPod not on record that names no model, or names a kind never synced: nothing is written, whatever is answered', async () => {
    for (const usb of [NO_MODEL('000A2700AAAA0007'), { vendor: 'Apple Inc.', productId: 0x1262, serial: '000A2700AAAA0008' }]) {
      const t = await rig({ artworkModelsFile: MODELS })
      await blankSysInfo(t.mount)
      t.drive.usb = usb
      const before = (await readdir(join(t.mount, 'iPod_Control'), { recursive: true })).sort()
      const stopped = await t.pick(EIGHTIES)
      if (stopped.step.step === 'checks') {
        assert.equal(stopped.step.blocked, true)
        assert.equal(stopped.step.checks.some((c) => c.id === 'covers'), false, 'not asked')
        assert.equal(stopped.step.checks.find((c) => c.id === 'model')?.status, 'stop')
      } else assert.equal(stopped.step.step, 'refused', JSON.stringify(stopped.step))
      await t.call('ipod-setup:covers', { family: 'nano-2g' })
      assert.notEqual((await t.pick(EIGHTIES)).step.step, 'prepare')
      const tried = await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })
      assert.equal(tried.ok, false)
      assert.equal((await identifyIpod(t.mount, t.stateDir)).status, 'unknown', 'no ID file')
      const after = (await readdir(join(t.mount, 'iPod_Control'), { recursive: true })).sort()
      assert.deepEqual(after.filter((f) => !f.includes('jt-')), before.filter((f) => !f.includes('jt-')))
    }
  })

  test('known by its USB id (Jake’s nano, 0x1260): no question, and set-up remembers the family', async () => {
    const t = await rig({ artworkModelsFile: MODELS })
    await blankSysInfo(t.mount)
    t.drive.usb = { vendor: 'Apple Inc.', productId: 0x1260, serial: '000A2700AAAA0006' }
    const picked = await t.pick(EIGHTIES)
    assert.equal(picked.step.step, 'prepare', JSON.stringify(picked.step))
    const done = await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })
    assert.equal(done.ok, true, String(done.error))
    const id = await identifyIpod(t.mount, t.stateDir)
    assert.equal(await rememberedArtworkFamily(ipodStateDirFor(t.stateDir, id.status === 'known' ? id.device : null)), 'nano-2g')
  })
})

describe('Gen 1 (2026-12-04): sized in its own format, and five test songs before the rest', () => {
  const GEN1 = 'f8ff5c4e-f4d1-41a7-9c4c-57cca2f867ca'
  const GEN1_LIST = { id: GEN1, name: 'Gen 1', purpose: null, cap: 1000, ids: [1, 2, 3, 4, 5, 6, 7, 8], adds: [], removed: [], updatedAt: '2026-12-04T00:00:00.000Z', brain: { enabled: false, perDay: 0 } }
  // Lossless originals far bigger than any disk, four minutes each: at 320k MP3 they are ~9.6 MB.
  const HUGE = async () => [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ id, fileSize: 10_000_000_000_000, duration: 240_000, path: `:iPod_Control:Music:F0${id}:S${id}.m4a` }))
  const sealedManifest = async (stateDir: string, songs: number, at: string) => {
    const dir = ipodStateDirFor(stateDir, { id: GEN1, name: 'Gen 1', primary: false } as never)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, LAST_SYNC_MANIFEST_FILE), JSON.stringify({ sealed: true, syncedAt: at, tracks: Array.from({ length: songs }, (_, i) => ({ id: i + 1 })) }))
    return dir
  }

  test('the size check adds up the MP3s this iPod gets, not the lossless originals', async () => {
    const t = await rig({ lists: [GEN1_LIST], tracks: HUGE })
    const picked = await t.pick(GEN1)
    // Before: "Gen 1 needs 80 TB; this iPod holds …" stopped the set-up.
    assert.equal(picked.step.step, 'prepare', JSON.stringify(picked.step))
  })

  test('the road: set up → Sync puts five on → listen → wrong / again / right → the rest → the checklist', async () => {
    const t = await rig({ lists: [GEN1_LIST], tracks: HUGE })
    await t.pick(GEN1)
    const done = await t.call('ipod-setup:prepare', { listId: GEN1, name: null, color: null, typed: null, matchCover: false })
    assert.equal(done.ok, true, String(done.error))
    const before = await t.look()
    assert.equal(before.step.step, 'first-sync')
    assert.match(before.step.step === 'first-sync' ? before.step.line : '', /5 test songs go on first, so you can hear the 320k MP3 files before the rest/)
    assert.equal((await t.call('ipod-setup:listened', { sound: 'clean' })).ok, false, 'nothing to answer before the test sync')

    // The test sync (what the sync engine records once it is sealed).
    const dir = await sealedManifest(t.stateDir, 5, '2026-12-04T20:00:00.000Z')
    await writeListenTest(dir, { syncedAt: '2026-12-04T20:00:00.000Z', ids: [1, 2, 3, 4, 5], codec: 'mp3', kbps: 320, answer: null })
    const listen = await t.look()
    assert.equal(listen.step.step, 'listen', JSON.stringify(listen.step))
    assert.match(listen.step.step === 'listen' ? listen.step.line : '', /The 5 test songs \(320k MP3\) are on Gen 1\. Eject it and play all of them start to finish\. How do they sound\?/)

    assert.equal((await t.call('ipod-setup:listened', { sound: 'again' })).ok, false, '"listen again" only after "wrong"')
    assert.equal((await t.call('ipod-setup:listened', { sound: 'off' })).ok, true)
    const off = await t.look()
    assert.equal(off.step.step === 'listen' && off.step.off, true)
    assert.equal((await t.call('ipod-setup:listened', { sound: 'clean' })).ok, false, 'a "wrong" is taken back first, never overwritten')
    assert.equal((await readProfileStore(profileStorePath(t.stateDir))).ok && Object.keys((await readProfileStore(profileStorePath(t.stateDir)) as { store: object }).store).length, 0, 'nothing recorded as heard')

    assert.equal((await t.call('ipod-setup:listened', { sound: 'again' })).ok, true)
    assert.equal((await t.look()).step.step, 'listen')
    assert.equal((await t.call('ipod-setup:listened', { sound: 'clean' })).ok, true)

    // Heard clean: recorded on the physical iPod's profile, the format unchanged.
    const store = await readProfileStore(profileStorePath(t.stateDir))
    assert.equal(store.ok, true)
    const entries = Object.entries(store.ok ? store.store : {})
    assert.equal(entries.length, 1)
    assert.deepEqual(entries[0][1], { codec: 'mp3', kbps: 320, enabled: true, verifiedFormats: ['mp3'] })
    assert.equal((await readListenTest(dir))?.answer, 'clean')

    const rest = await t.look()
    assert.equal(rest.step.step, 'first-sync', 'the five test songs are not the first sync')
    assert.match(rest.step.step === 'first-sync' ? rest.step.line : '', /The test songs sound right\. Press Sync Gen 1 to put the rest on\./)

    // The whole list goes on: that is the whole set-up.
    await sealedManifest(t.stateDir, 8, '2026-12-04T21:00:00.000Z')
    assert.equal((await t.look()).step.step, 'done')
  })

  test('a pending record (the sync sealed, its tie did not save): asked as the test; "right" ties it, and the list goes on next', async () => {
    const t = await rig({ lists: [GEN1_LIST], tracks: HUGE })
    await t.pick(GEN1)
    await t.call('ipod-setup:prepare', { listId: GEN1, name: null, color: null, typed: null, matchCover: false })
    const dir = await sealedManifest(t.stateDir, 5, '2026-12-04T20:00:00.000Z')
    await writeListenTest(dir, { syncedAt: 'pending:2026-12-04T19:59:00.000Z', ids: [1, 2, 3, 4, 5], codec: 'mp3', kbps: 320, answer: null })
    assert.equal((await t.look()).step.step, 'listen')
    assert.equal((await t.call('ipod-setup:listened', { sound: 'clean' })).ok, true)
    assert.equal((await readListenTest(dir))?.syncedAt, '2026-12-04T20:00:00.000Z')
    assert.equal((await t.look()).step.step, 'first-sync')
    await sealedManifest(t.stateDir, 8, '2026-12-04T21:00:00.000Z')
    assert.equal((await t.look()).step.step, 'done')
  })

  test('the sync engine notes the test before the card is touched, and stops if it can’t', async () => {
    const src = await readFile(resolve(import.meta.dirname, '../sync-engine/index.ts'), 'utf-8')
    const pending = src.indexOf('syncedAt: `${LISTEN_TEST_PENDING}${new Date().toISOString()}`')
    assert.ok(pending > 0 && pending < src.indexOf('const result = await runActivitySync({'))
    assert.match(src.slice(pending, src.indexOf('const result = await runActivitySync({')), /return \{ ok: false, copied: 0, error: msg \}/)
  })

  test('after any sealed sync of a list iPod the set-up strip looks again (it stayed on "put the rest on")', async () => {
    const src = await readFile(resolve(import.meta.dirname, '../sync-engine/index.ts'), 'utf-8')
    const run = src.indexOf('const result = await runActivitySync({')
    const back = src.indexOf('return result', run)
    assert.ok(run > 0 && back > run)
    assert.match(src.slice(run, back), /if \(result\.ok && listOnlyIpod\) sendToRenderer\('ipod-device-changed', null\)\n\s+$/)
  })

  test('an iPod that keeps its songs as they are (ALAC) gets no test', async () => {
    const t = await rig()
    await t.pick(EIGHTIES)
    await t.call('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: 'purple', typed: null, matchCover: true })
    const s = await t.look()
    assert.equal(s.step.step === 'first-sync' && s.step.line, '80sPod is set up. Press Sync 80sPod.')
  })

  test('the sync engine asks before anything touches the card, and only for the one-button Sync', async () => {
    const src = await readFile(resolve(import.meta.dirname, '../sync-engine/index.ts'), 'utf-8')
    const gate = src.indexOf('listenTestSyncRefusal(test, ipod.device.name)')
    assert.ok(gate > 0)
    assert.ok(gate < src.indexOf('securePlaysBeforeSync('), 'before the plays are taken off the card')
    assert.ok(gate < src.indexOf('applyDevicePlaylists({'), 'before the playlists are worked out (they follow the test songs)')
    assert.ok(gate < src.indexOf('runActivitySync({'))
    assert.match(src, /listOnlyIpod && syncOpts\?\.origin === 'activity-click'\) \{\n\s+const test = listenTestState/)
  })
})

describe('the Original’s ID file is never written unasked to an iPod that hasn’t passed the checks (Brief 270)', () => {
  // Made-up id.
  const GUID = '00A1B2C3D4E5F607'
  const ID_FILE = join('iPod_Control', 'jaketunes-device.json')
  /** No Original on record, and a card whose song list is the last sync's: the one case that writes unasked. */
  async function matchesLastSync(over: Parameters<typeof rig>[0] = {}) {
    const t = await rig(over)
    const lastSync = paths(40, 'S')
    await writeFile(join(t.stateDir, 'last-sync-manifest.json'), JSON.stringify({ sealed: true, tracks: lastSync.map((destPath, id) => ({ id, destPath })) }))
    await writeSongs(t.mount, 'JakeTunes', lastSync.map((path) => ({ artist: 'Sim Band', path })))
    return t
  }
  const asClassic = async (t: Awaited<ReturnType<typeof rig>>) => {
    await writeFile(join(t.mount, 'iPod_Control', 'Device', 'SysInfo'), '')
    t.drive.usb = { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1261, serial: GUID }
  }
  async function assertNothingWritten(t: Awaited<ReturnType<typeof rig>>, before: Record<string, number>): Promise<void> {
    assert.deepEqual(await identifyIpod(t.mount, t.stateDir), { status: 'unknown', canBeOriginal: true })
    assert.deepEqual(await snapshot(t.mount), before, 'the iPod was written to')
    assert.equal((await readdir(t.stateDir)).includes('ipod-devices.json'), false, 'recorded on this Mac')
  }

  test('the control: a mini that names itself is recognised, as before', async () => {
    const t = await matchesLastSync()
    const id = await identifyIpod(t.mount, t.stateDir)
    assert.equal(id.status === 'known' && id.device.primary, true)
    assert.equal(JSON.parse(await readFile(join(t.mount, ID_FILE), 'utf-8')).primary, true)
  })
  test('an iPod Classic with the same song list: nothing is written', async () => {
    const t = await matchesLastSync()
    await asClassic(t)
    await assertNothingWritten(t, await snapshot(t.mount))
  })
  test('an iPod nothing names (empty SysInfo, the Mac reads no USB answer): nothing is written', async () => {
    const t = await matchesLastSync()
    await writeFile(join(t.mount, 'iPod_Control', 'Device', 'SysInfo'), '')
    t.drive.usb = null
    await assertNothingWritten(t, await snapshot(t.mount))
  })
  test('a Mac that isn’t the one that syncs iPods: nothing is written', async () => {
    const t = await matchesLastSync({ replica: async () => true })
    await assertNothingWritten(t, await snapshot(t.mount))
  })
  test('two iPods plugged in: nothing is written', async () => {
    const t = await matchesLastSync()
    t.state.others = 1
    await assertNothingWritten(t, await snapshot(t.mount))
  })
  test('a sync is running: nothing is written, and the iPod is looked at again after a while', async (ctx) => {
    const t = await matchesLastSync()
    t.state.sync = true
    const before = await snapshot(t.mount)
    await assertNothingWritten(t, before)
    t.state.sync = false
    // Straight away the earlier answer stands (the mount poll asks every few seconds).
    await assertNothingWritten(t, before)
    const realNow = Date.now
    ctx.after(() => { Date.now = realNow })
    Date.now = () => realNow() + 31_000
    const id = await identifyIpod(t.mount, t.stateDir)
    assert.equal(id.status === 'known' && id.device.primary, true)
  })
})

describe('the one iPod Classic being tried (Brief 270 F): set-up', () => {
  // Made-up ids.
  const GUID = '00A1B2C3D4E5F607'
  const OTHER = '00A1B2C3D4E5F608'
  const SIGNING = { python: 'python3', signerScript: join(CORE, 'ipod_hash58.py') }
  const list = (mount: string) => join(mount, 'iPod_Control', 'iTunes', 'iTunesDB')
  /** A freshly restored Classic: empty SysInfo, named over USB, a Mac-formatted disk. */
  async function classic(trial: string | null | 'no-reader', usbSerial = GUID) {
    const t = await rig({ songListSigning: SIGNING, artworkModelsFile: join(CORE, 'ipod_artwork_models.json'), ...(trial === 'no-reader' ? {} : { classicTrial: async () => trial }) })
    await writeFile(join(t.mount, 'iPod_Control', 'Device', 'SysInfo'), '')
    t.drive.usb = { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1261, serial: usbSerial }
    t.drive.fs = 'hfs'
    return t
  }
  const prepare = (t: Awaited<ReturnType<typeof rig>>) => t.call<{ ok: boolean; error?: string }>('ipod-setup:prepare', { listId: EIGHTIES, name: null, color: null, typed: null, matchCover: false })

  for (const [name, trial, serial] of [
    ['no file on this Mac', null, GUID],
    ['a build that reads no file', 'no-reader', GUID],
    ['the file names another Classic', OTHER, GUID],
    ['the file names this one in words that are not an ID number', 'my classic', GUID],
  ] as const) {
    test(`${name}: refused as a Classic, and nothing is written to it`, async () => {
      const t = await classic(trial, serial)
      const before = await snapshot(t.mount)
      const l = await t.pick(EIGHTIES)
      assert.equal(l.step.step, 'checks')
      assert.ok(l.step.step === 'checks' && l.step.blocked && l.step.checks.some((c) => c.id === 'model' && c.status === 'stop' && /iPod Classic/.test(c.line)), JSON.stringify(l.step))
      assert.equal((await prepare(t)).ok, false)
      assert.deepEqual(await snapshot(t.mount), before)
    })
  }

  test('the file names this Classic: set-up goes through, and its blank song list is signed under its ID number', async () => {
    const t = await classic(GUID)
    const l = await t.pick(EIGHTIES)
    assert.equal(l.step.step, 'prepare', JSON.stringify(l.step))
    const done = await prepare(t)
    assert.equal(done.ok, true, String(done.error))
    const db = await readFile(list(t.mount))
    assert.deepEqual(checkSongListSignature(db, GUID), { ok: true })
    assert.equal(db.readUInt16LE(0x30), 1)
    const id = await identifyIpod(t.mount, t.stateDir)
    assert.equal(id.status, 'known')
    const rec = (await readOnboardingRecords(t.stateDir)).find((r) => r.listId === EIGHTIES)
    assert.equal(rec?.hardware, 'classic')
  })

  test('the checks say what it is, in one line', async () => {
    const t = await classic(GUID)
    const first = await t.look({ listId: EIGHTIES })
    assert.equal(first.step.step, 'checks', JSON.stringify(first.step))
    assert.ok(first.step.step === 'checks' && !first.step.blocked && first.step.checks.some((c) => c.id === 'model' && c.status === 'warn' && c.line === 'This is an iPod Classic. JakeTunes is trying one for the first time.'), JSON.stringify(first.step))
  })

  test('no cover answer is taken for a Classic, on trial or not: its USB id names its covers', async () => {
    for (const trial of [GUID, null] as const) {
      const t = await classic(trial)
      await t.look({ listId: EIGHTIES })
      for (const family of ['nano-2g', 'none']) {
        assert.deepEqual(await t.call('ipod-setup:covers', { family }), { ok: false, error: 'An iPod Classic gets its own covers. There is nothing to pick.' }, `trial ${trial}, ${family}`)
      }
    }
  })

  test('set-up of the Classic being tried keeps the Classic’s own cover family for it', async () => {
    const t = await classic(GUID)
    await t.pick(EIGHTIES)
    assert.equal((await prepare(t)).ok, true)
    const id = await identifyIpod(t.mount, t.stateDir)
    assert.equal(await rememberedArtworkFamily(ipodStateDirFor(t.stateDir, id.status === 'known' ? id.device : null)), 'classic')
  })

  test('the Classic can never be taken for the Original, trial or not', async () => {
    const t = await classic(GUID)
    const r = await t.call('register-ipod-device', { asOriginal: true })
    assert.equal(r.ok, false)
    assert.match(String(r.error), /iPod Classic/)
  })
})
