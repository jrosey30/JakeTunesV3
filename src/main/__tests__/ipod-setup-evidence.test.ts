/**
 * Set-up writes to an iPod only on evidence from the iPod itself (Brief 270).
 *
 * The real set-up handlers (ipc/ipod-onboarding-ipc.ts), registered as the app registers them,
 * against SIMULATED iPods: temp folders laid out like an iPod's disk (sim-ipod.ts), each with a
 * song list and a song on it. The Mac's own answers (drive id, USB) come from the test. No real
 * iPod is involved.
 *
 * A refusal is proven by a before-and-after comparison of every file on the simulated iPod
 * (size, sha256, mtime, inode), after EVERYTHING the app could send has been sent: the card
 * test, every covers answer, set-up with the confirmation typed, "This is my original iPod" and
 * the Original's re-adoption. The controls show the same comparison sees a real set-up's writes.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tempDir } from './temp-dirs.ts'
import { SYSINFO, makeSimIpod, treeChanges, treeSnapshot, type SimIpodOpts } from './sim-ipod.ts'
import { registerIpodOnboardingIpc, type IpodOnboardingHost } from '../ipc/ipod-onboarding-ipc.ts'
import type { IpcRegistrar } from '../ipc-register.ts'
import { registerIpod } from '../ipod-identity.ts'
import { UNNAMED_IPOD_LINE, type IpodHardware, type IpodSetupLook, type IpodUsbFacts } from '../../common/ipod-onboarding.ts'

const MODELS = resolve(import.meta.dirname, '../../../core/ipod_artwork_models.json')
// Made-up list ids standing in for the six iPods' lists.
const LIST = { punkPod: 'sim-list-punkpod', Y2KPod: 'sim-list-y2kpod', IndieSleaze: 'sim-list-indiesleaze', iBANDCAMP: 'sim-list-ibandcamp', 'Gen 1': 'sim-list-gen1', spare: 'sim-list-spare' } as const
const LISTS = Object.entries(LIST).map(([name, id]) => ({ id, name, purpose: null, cap: 1000, ids: [1, 2, 3], adds: [], removed: [], updatedAt: '2026-12-01T00:00:00.000Z', brain: { enabled: false, perDay: 0 } }))
const USB = (productId: number | null, serial: string | null = null): IpodUsbFacts => ({ vendor: 'Apple Inc.', productId, serial })
type Look = Extract<IpodSetupLook, { ok: true }>
interface RecordSeed { listId: string; name: string; hardware: IpodHardware; serial: string | null; usbSerial?: string | null }

async function rig(opts: { ipod: SimIpodOpts; usb: IpodUsbFacts | null; records?: RecordSeed[]; marker?: { id: string; name: string } | 'original'; original?: 'registered-elsewhere' }) {
  const root = await tempDir('jt-setup-evidence-')
  const mount = join(root, 'IPOD')
  const stateDir = join(root, 'state')
  await mkdir(stateDir)
  await makeSimIpod(mount, opts.ipod)
  if (opts.original === 'registered-elsewhere') {
    // An Original this Mac already knows, not plugged in.
    const other = await makeSimIpod(join(root, 'THE-ORIGINAL'), { sysInfo: SYSINFO.mini1g })
    assert.equal((await registerIpod(other, stateDir, { asOriginal: true })).ok, true)
  }
  if (opts.marker === 'original') assert.equal((await registerIpod(mount, stateDir, { asOriginal: true })).ok, true)
  else if (opts.marker) assert.equal((await registerIpod(mount, stateDir, { asOriginal: false, id: opts.marker.id, name: opts.marker.name })).ok, true)
  if (opts.records) {
    await writeFile(join(stateDir, 'ipod-onboarding.json'), JSON.stringify({ version: 1, devices: opts.records.map((r) => ({
      ...r, firmware: null, serialSource: r.serial ? 'card' : null, capacityBytes: null,
      onboardedAt: '2026-11-23T15:00:00.000Z', sealedAt: null, lastSyncedAt: null, lastSyncSongs: null, released: false, history: [],
    })) }))
  }
  const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
  const ipc = { handle: (ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => { handlers.set(ch, fn) } } as unknown as IpcRegistrar
  const host: IpodOnboardingHost = {
    stateDir,
    getMount: () => mount,
    followMount: () => undefined,
    isSyncInFlight: () => false,
    onDeviceChanged: () => undefined,
    baseUrl: () => 'http://homemini.test:3000',
    libraryTracks: async () => [1, 2, 3].map((id) => ({ id, fileSize: 3_000_000 })),
    isReplica: async () => false,
    sleep: async () => undefined,
    artworkModelsFile: MODELS,
    system: {
      mountTable: async () => `/dev/disk9s2 on ${mount} (msdos, local, nodev)\n`,
      driveId: async () => 'SIM00000-0000-0000-0000-000000000001|4000000000',
      usb: async () => opts.usb,
      otherIpods: async () => 0,
      renameVolume: async () => null,
    },
    fetchImpl: async (url, init) => {
      const method = String((init as { method?: string } | undefined)?.method ?? 'GET')
      if (method === 'PATCH') return { status: 200, json: async () => ({}) }
      if (String(url).endsWith('/api/ipod-lists')) return { status: 200, json: async () => ({ lists: LISTS }) }
      return { status: 404, json: async () => ({}) }
    },
  }
  registerIpodOnboardingIpc(ipc, host)
  const call = <T = { ok: boolean; error?: string }>(ch: string, arg?: unknown): Promise<T> => Promise.resolve(handlers.get(ch)!({}, arg)) as Promise<T>
  const look = async (arg?: unknown): Promise<Look> => {
    const r = await call<IpodSetupLook>('ipod-setup:look', arg)
    assert.equal(r.ok, true)
    return r as Look
  }
  /** Everything the set-up strip can do for a list, in order, answering whatever is asked. */
  const setUp = async (listId: string): Promise<{ ok: boolean; error?: string; step: Look['step'] }> => {
    let l = await look({ listId, recheck: true })
    if (l.step.step === 'checks') { await call('ipod-setup:test', { listId }); l = await look({ listId }) }
    if (l.step.step === 'checks' && l.step.checks.some((c) => c.id === 'covers')) { await call('ipod-setup:covers', { family: 'none' }); l = await look({ listId }) }
    const typed = l.step.step === 'confirm' ? l.step.phrase : null
    const done = await call('ipod-setup:prepare', { listId, name: null, color: null, typed, matchCover: false })
    return { ...done, step: l.step }
  }
  /** Every write the app could ask for, with every answer. Returns what each one said. */
  const tryEverything = async (listId: string): Promise<Record<string, { ok: boolean; error?: string }>> => {
    const out: Record<string, { ok: boolean; error?: string }> = {}
    out.test = await call('ipod-setup:test', { listId })
    for (const family of ['none', 'nano-2g', 'video', 'mini']) {
      await call('ipod-setup:covers', { family })
      out[`set-up, covers answered ${family}`] = await setUp(listId)
      for (const typed of ['replace IPOD', 'replace IndieSleaze', 'this is IndieSleaze', 'replace Stranger', 'yes']) {
        out[`prepare typed "${typed}" (${family})`] = await call('ipod-setup:prepare', { listId, name: 'Sim', color: null, typed, matchCover: false })
      }
    }
    out.original = await call('register-ipod-device', { asOriginal: true })
    out.readopt = await call('ipod-setup:readopt-original')
    return out
  }
  return { root, mount, stateDir, call, look, setUp, tryEverything }
}

const refusedEverything = (said: Record<string, { ok: boolean; error?: string }>): void => {
  for (const [what, r] of Object.entries(said)) assert.equal(r.ok, false, `${what} must be refused: ${JSON.stringify(r)}`)
}
const modelLine = (l: Look): string | undefined => (l.step.step === 'checks' ? l.step.checks.find((c) => c.id === 'model')?.line : undefined)

describe('set-up (simulated iPods): picking a list is not evidence of which iPod this is', () => {
  for (const name of ['IndieSleaze', 'iBANDCAMP'] as const) {
    test(`an unrelated iPod that names nothing, with ${name}’s list picked (its record names no model and no serial): refused, nothing written`, async () => {
      const t = await rig({ ipod: { sysInfo: null, fixture: 'punkpod' }, usb: null, records: [{ listId: LIST[name], name, hardware: 'unknown', serial: null }] })
      const before = await treeSnapshot(t.mount)
      const l = await t.look({ listId: LIST[name], recheck: true })
      assert.equal(l.step.step === 'checks' && l.step.blocked, true, JSON.stringify(l.step))
      assert.equal(modelLine(l), UNNAMED_IPOD_LINE)
      refusedEverything(await t.tryEverything(LIST[name]))
      assert.deepEqual(treeChanges(before, await treeSnapshot(t.mount)), [])
    })
  }

  test('an iPod that names nothing but carries an ID file this Mac has no record of: refused, nothing written', async () => {
    const t = await rig({ ipod: { sysInfo: null, fixture: 'punkpod' }, usb: null, marker: { id: 'sim-set-up-somewhere-else', name: 'Stranger' },
      records: [{ listId: LIST.IndieSleaze, name: 'IndieSleaze', hardware: 'unknown', serial: null }] })
    const before = await treeSnapshot(t.mount)
    const l = await t.look({ listId: LIST.IndieSleaze, recheck: true })
    assert.equal(l.step.step === 'checks' && l.step.blocked, true, JSON.stringify(l.step))
    refusedEverything(await t.tryEverything(LIST.IndieSleaze))
    assert.deepEqual(treeChanges(before, await treeSnapshot(t.mount)), [])
  })

  test('the same iPod with USB saying only "Apple": refused, nothing written', async () => {
    const t = await rig({ ipod: { sysInfo: null, fixture: 'punkpod' }, usb: USB(null), records: [{ listId: LIST.IndieSleaze, name: 'IndieSleaze', hardware: 'unknown', serial: null }] })
    const before = await treeSnapshot(t.mount)
    refusedEverything(await t.tryEverything(LIST.IndieSleaze))
    assert.deepEqual(treeChanges(before, await treeSnapshot(t.mount)), [])
  })
})

describe('"This is my original iPod" (simulated iPods): the same evidence rule', () => {
  const CASES: Array<[string, SimIpodOpts, IpodUsbFacts | null, RegExp]> = [
    ['an iPod that names nothing', { sysInfo: null }, null, /can’t tell which iPod/],
    ['an iPod Classic by USB', { sysInfo: null }, USB(0x1261), /iPod Classic/],
    ['an iPod Classic by its SysInfo', { sysInfo: SYSINFO.classic }, null, /iPod Classic/],
    ['a nano 3g by USB', { sysInfo: null }, USB(0x1262), /can’t sync this kind/],
    ['a 4th-generation iPod', { sysInfo: SYSINFO.fourth }, null, /hasn’t been tested/],
    ['an iPod photo', { sysInfo: SYSINFO.photo }, null, /hasn’t been tested/],
    ['a 1st-generation nano', { sysInfo: null }, USB(0x120a), /hasn’t been tested/],
  ]
  for (const [what, ipod, usb, line] of CASES) {
    test(`${what}: refused, nothing written`, async () => {
      const t = await rig({ ipod, usb })
      const before = await treeSnapshot(t.mount)
      const r = await t.call('register-ipod-device', { asOriginal: true })
      assert.equal(r.ok, false)
      assert.match(r.error ?? '', line)
      assert.deepEqual(treeChanges(before, await treeSnapshot(t.mount)), [])
    })
  }

  test('control: a mini that names itself, with no Original on this Mac yet, becomes the Original (its ID file is written)', async () => {
    const t = await rig({ ipod: { sysInfo: SYSINFO.mini1g }, usb: null })
    const before = await treeSnapshot(t.mount)
    const r = await t.call('register-ipod-device', { asOriginal: true })
    assert.equal(r.ok, true, r.error)
    assert.ok(treeChanges(before, await treeSnapshot(t.mount)).includes('created iPod_Control/jaketunes-device.json'))
  })
})

describe('set-up (simulated iPods): unsupported and untested kinds stop, with or without an ID file', () => {
  const KINDS: Array<[string, SimIpodOpts, IpodUsbFacts | null, RegExp]> = [
    ['an iPod Classic with blank SysInfo, named by USB', { sysInfo: null }, USB(0x1261), /iPod Classic/],
    ['a nano 3g (USB 0x1262)', { sysInfo: null }, USB(0x1262), /can’t sync this kind/],
    ['a 4th-generation iPod (board Q21)', { sysInfo: SYSINFO.fourth }, null, /hasn’t been tested/],
    ['an iPod photo (USB 0x1204)', { sysInfo: null }, USB(0x1204), /hasn’t been tested/],
    ['a 1st-generation nano (USB 0x120a)', { sysInfo: null }, USB(0x120a), /hasn’t been tested/],
  ]
  for (const [what, ipod, usb, line] of KINDS) {
    for (const marked of [false, true]) {
      test(`${what}${marked ? ', carrying an ID file' : ''}: refused, nothing written`, async () => {
        const t = await rig({ ipod, usb, marker: marked ? { id: LIST.spare, name: 'Marked' } : undefined })
        const before = await treeSnapshot(t.mount)
        const l = await t.look({ listId: LIST.spare, recheck: true })
        if (!marked) assert.match(modelLine(l) ?? '', line)
        refusedEverything(await t.tryEverything(LIST.spare))
        assert.deepEqual(treeChanges(before, await treeSnapshot(t.mount)), [])
      })
    }
  }

  for (const hardware of ['classic', 'other', '4g'] as const) {
    test(`recorded as ${hardware}, its ID file gone and a later read naming no model: still refused, nothing written`, async () => {
      // Its SysInfo names its serial (so the record is found) and no model.
      const t = await rig({ ipod: { sysInfo: 'pszSerialNumber: SIMRECORDED1\n' }, usb: null, records: [{ listId: LIST.spare, name: 'Big One', hardware, serial: 'SIMRECORDED1' }] })
      const before = await treeSnapshot(t.mount)
      const l = await t.look({ listId: LIST.spare, recheck: true })
      assert.equal(l.step.step === 'checks' && l.step.blocked, true, JSON.stringify(l.step))
      assert.doesNotMatch(modelLine(l) ?? '', /can’t tell which iPod/, 'refused for what it is, not for being unnamed')
      refusedEverything(await t.tryEverything(LIST.spare))
      assert.deepEqual(treeChanges(before, await treeSnapshot(t.mount)), [])
    })
  }
})

describe('set-up (simulated iPods): what is still let through', () => {
  test('the 1st-generation full-size iPod is set up (its ID file is written)', async () => {
    const t = await rig({ ipod: { sysInfo: SYSINFO.first, fixture: 'gen1' }, usb: null })
    const before = await treeSnapshot(t.mount)
    const r = await t.setUp(LIST['Gen 1'])
    assert.equal(r.ok, true, `${r.error} ${JSON.stringify(r.step)}`)
    assert.ok(treeChanges(before, await treeSnapshot(t.mount)).includes('created iPod_Control/jaketunes-device.json'))
  })

  test('a 2nd-generation nano whose SysInfo says MA477 is recognised with the USB lookup unavailable, and set up', async () => {
    const t = await rig({ ipod: { sysInfo: SYSINFO.nano2gNamed, fixture: 'indiesleaze' }, usb: null })
    const l = await t.look({ listId: LIST.IndieSleaze, recheck: true })
    assert.match(modelLine(l) ?? '', /nano/i)
    assert.equal(l.step.step === 'checks' && l.step.checks.find((c) => c.id === 'model')?.status, 'ok')
    const before = await treeSnapshot(t.mount)
    const r = await t.setUp(LIST.IndieSleaze)
    assert.equal(r.ok, true, `${r.error} ${JSON.stringify(r.step)}`)
    assert.ok(treeChanges(before, await treeSnapshot(t.mount)).includes('created iPod_Control/jaketunes-device.json'))
  })
})

describe('after a wipe (simulated iPods): what ties the iPod to its record', () => {
  // Record shapes as this Mac holds them: three name a model and a serial read from the card's
  // SysInfo; IndieSleaze and iBANDCAMP name neither. The USB lookup answers nothing today.
  const FIVE: Array<{ name: keyof typeof LIST; hardware: IpodHardware; sysInfo: string | null; serial: string | null; fixture: SimIpodOpts['fixture'] }> = [
    { name: 'punkPod', hardware: 'mini-2g', sysInfo: SYSINFO.mini2g, serial: '000A27001A2B3C4E', fixture: 'punkpod' },
    { name: 'Y2KPod', hardware: '3g', sysInfo: SYSINFO.third, serial: '000A27001A2B3C4F', fixture: 'y2kpod' },
    { name: 'Gen 1', hardware: '1g', sysInfo: SYSINFO.first, serial: '000A27001A2B3C50', fixture: 'gen1' },
    { name: 'IndieSleaze', hardware: 'unknown', sysInfo: null, serial: null, fixture: 'indiesleaze' },
    { name: 'iBANDCAMP', hardware: 'unknown', sysInfo: null, serial: null, fixture: 'ibandcamp' },
  ]
  for (const d of FIVE) {
    const records = [{ listId: LIST[d.name], name: d.name, hardware: d.hardware, serial: d.serial }]
    if (d.serial) {
      test(`${d.name}, ID file lost, SysInfo still on it: found by its serial and set up again`, async () => {
        const t = await rig({ ipod: { sysInfo: d.sysInfo, fixture: d.fixture }, usb: null, records, original: 'registered-elsewhere' })
        const before = await treeSnapshot(t.mount)
        const r = await t.setUp(LIST[d.name])
        assert.equal(r.ok, true, `${r.error} ${JSON.stringify(r.step)}`)
        assert.ok(treeChanges(before, await treeSnapshot(t.mount)).includes('created iPod_Control/jaketunes-device.json'))
      })
    }
    test(`${d.name}, wiped completely (no ID file, no song list, no SysInfo, USB answers nothing): STOPS, nothing written`, async () => {
      const t = await rig({ ipod: { sysInfo: undefined, fixture: null, files: {} }, usb: null, records, original: 'registered-elsewhere' })
      await rm(join(t.mount, 'iPod_Control', 'Device'), { recursive: true, force: true })
      const before = await treeSnapshot(t.mount)
      refusedEverything(await t.tryEverything(LIST[d.name]))
      assert.deepEqual(treeChanges(before, await treeSnapshot(t.mount)), [])
    })
  }

  test('the Original, ID file lost, SysInfo still on it: known by its serial and re-adopted', async () => {
    const t = await rig({ ipod: { sysInfo: SYSINFO.mini1g }, usb: null, marker: 'original' })
    await t.look({ recheck: true })   // the look records the Original's serial, as the app does on plug-in
    await rm(join(t.mount, 'iPod_Control', 'jaketunes-device.json'))
    const before = await treeSnapshot(t.mount)
    const l = await t.look({ recheck: true })
    assert.equal(l.step.step === 'refused' && l.step.why, 'looks-like-the-original', JSON.stringify(l.step))
    const r = await t.call('ipod-setup:readopt-original')
    assert.equal(r.ok, true, r.error)
    assert.deepEqual(treeChanges(before, await treeSnapshot(t.mount)).filter((c) => !c.startsWith('changed iPod_Control')), ['created iPod_Control/jaketunes-device.json'])
  })

  test('the Original, wiped completely: STOPS, nothing written', async () => {
    const t = await rig({ ipod: { sysInfo: SYSINFO.mini1g }, usb: null, marker: 'original' })
    await t.look({ recheck: true })
    await rm(join(t.mount, 'iPod_Control'), { recursive: true })
    await mkdir(join(t.mount, 'iPod_Control'))
    const before = await treeSnapshot(t.mount)
    refusedEverything(await t.tryEverything(LIST.spare))
    assert.deepEqual(treeChanges(before, await treeSnapshot(t.mount)), [])
  })
})

describe('after a complete wipe, with the Mac reading USB (simulated iPods; Brief 270 B)', () => {
  const INDIE = { listId: LIST.IndieSleaze, name: 'IndieSleaze', hardware: 'unknown' as const, serial: null }
  const wipe = async (mount: string): Promise<void> => {
    await rm(join(mount, 'iPod_Control'), { recursive: true })
    await mkdir(join(mount, 'iPod_Control'))
  }
  test('IndieSleaze’s shape: its body’s serial is noted at a plug-in, and after a complete wipe that serial brings it back', async () => {
    const t = await rig({ ipod: { sysInfo: null, fixture: 'indiesleaze' }, usb: USB(0x1209, '000A2700SIMB0001'), marker: { id: LIST.IndieSleaze, name: 'IndieSleaze' }, records: [INDIE] })
    await t.look({ recheck: true })
    const noted = JSON.parse(await readFile(join(t.stateDir, 'ipod-onboarding.json'), 'utf-8')).devices[0]
    assert.equal(noted.usbSerial, '000A2700SIMB0001')
    await wipe(t.mount)
    const l = await t.look({ recheck: true })
    assert.equal(l.step.step === 'choose-list' && l.step.suggestListId, LIST.IndieSleaze, JSON.stringify(l.step))
    const done = await t.setUp(LIST.IndieSleaze)
    assert.equal(done.ok, true, JSON.stringify(done))
    assert.ok((await readFile(join(t.mount, 'iPod_Control', 'jaketunes-device.json'), 'utf-8')).includes(LIST.IndieSleaze))
  })
  test('another iPod of the same kind, wiped, with IndieSleaze’s list picked: not taken for IndieSleaze; it must be confirmed by name', async () => {
    const t = await rig({ ipod: { sysInfo: null, fixture: null, files: {} }, usb: USB(0x1209, '000A2700SIMB0002'), records: [{ ...INDIE, usbSerial: '000A2700SIMB0001' }] })
    await wipe(t.mount)
    const first = await t.look({ recheck: true })
    assert.notEqual(first.step.step === 'choose-list' && first.step.suggestListId, LIST.IndieSleaze, 'not offered as IndieSleaze, erased')
    await t.call('ipod-setup:test', { listId: LIST.IndieSleaze })
    await t.call('ipod-setup:covers', { family: 'none' })
    const l = await t.look({ listId: LIST.IndieSleaze })
    assert.equal(l.step.step, 'confirm', JSON.stringify(l.step))
    assert.ok(l.step.step === 'confirm' && l.step.why.includes('IndieSleaze stops being IndieSleaze.'))
    for (const typed of [null, 'yes', 'replace IPOD']) {
      assert.equal((await t.call('ipod-setup:prepare', { listId: LIST.IndieSleaze, name: null, color: null, typed, matchCover: false })).ok, false, String(typed))
    }
    assert.equal(await readFile(join(t.mount, 'iPod_Control', 'jaketunes-device.json'), 'utf-8').catch(() => null), null, 'no ID file was written')
  })
})
