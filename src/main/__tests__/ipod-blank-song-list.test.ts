/**
 * The blank song list set-up writes, for an iPod whose list must be signed (Brief 270 D, slice 5).
 *
 * SIMULATED iPods only: temp folders laid out like a card. No real iPod is involved, and nothing
 * here says a real Classic starts up from this list. What it shows:
 *   - for a kind that sets up today the list is the one set-up always wrote, and nothing is made
 *     on this Mac to produce it;
 *   - with the table as it ships, a Classic-shaped iPod gets no list and set-up makes nothing on it;
 *   - with a test row that says the signature is written, the list that lands is the blank list,
 *     signed for that iPod's key and for no other, by the app's own signer and checker.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readCatalogSummary } from '../ipod-blank-catalog.ts'
import { blankSongListFor } from '../ipod-blank-song-list.ts'
import { checkSongListSignature } from '../ipod-hash58.ts'
import { gatherIpodFacts, prepareIpod, type FactsDeps, type WriteGuard } from '../ipod-onboarding.ts'
import { IPOD_CAPABILITIES, type IpodCapabilities } from '../../common/ipod-capabilities.ts'
import { parseSysInfo, type IpodDeviceFacts, type IpodUsbFacts } from '../../common/ipod-onboarding.ts'
import { treeChanges, treeSnapshot } from './sim-ipod.ts'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const SIGNER = { python: process.env.JT_TEST_PYTHON ?? 'python3', signerScript: join(ROOT, 'core', 'ipod_hash58.py') }
// Made-up ids.
const GUID = '00A1B2C3D4E5F607'
const OTHER_GUID = 'FEDCBA9876543210'
const CLASSIC_USB: IpodUsbFacts = { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1261, serial: GUID }
const CLASSIC = { sysInfo: parseSysInfo(''), usb: CLASSIC_USB }
const MINI = { sysInfo: parseSysInfo('BoardHwName: iPod Q22B\nModelNumStr: M9803\nFirewireGuid: 0x000A27001234ABCD\niPodFamily: 3\n'), usb: null }
/** The Classic's row, saying the signature is written. No kind in the shipped table says this. */
const SIGNING: IpodCapabilities = { ...IPOD_CAPABILITIES.classic, database: { songListSignature: { scheme: 'hash58', implemented: true } } }

// Every temp folder this file's code makes goes under one folder of its own, so "nothing was made" can be looked at.
const scratch = await mkdtemp(join(tmpdir(), 'jt-blank-list-test-'))
const madeHere = join(scratch, 'made')
await mkdir(madeHere)
const made = async (): Promise<string[]> => readdir(madeHere)
async function withScratchTmp<T>(fn: () => Promise<T>): Promise<T> {
  const before = process.env.TMPDIR
  process.env.TMPDIR = madeHere
  try { return await fn() } finally { if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before }
}

describe('the blank song list, on its own', () => {
  test('a kind that sets up today: the list set-up always wrote, unsigned, and nothing made on this Mac', async () => {
    // With no temp folder to work in at all, it still answers: it never asks for one.
    const before = process.env.TMPDIR
    process.env.TMPDIR = join(scratch, 'there-is-no-such-folder')
    const r = await blankSongListFor('Sim Mini', MINI, { ...SIGNER, sign: () => { throw new Error('the signer was started') } })
      .finally(() => { if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before })
    assert.equal(r.ok && r.signed, false)
    assert.deepEqual(readCatalogSummary(r.ok ? r.bytes : Buffer.alloc(0)), { songs: 0, name: 'Sim Mini' })
    assert.deepEqual(checkSongListSignature(r.ok ? r.bytes : Buffer.alloc(0), GUID), { ok: false, why: 'not-signed' })
    assert.deepEqual(await made(), [])
  })
  test('an iPod nothing names: the same, unsigned', async () => {
    const r = await withScratchTmp(() => blankSongListFor('Sim', { sysInfo: null, usb: null }, SIGNER))
    assert.equal(r.ok && r.signed, false)
    assert.deepEqual(await made(), [])
  })
  test('the table as it ships: a Classic gets no list', async () => {
    const r = await withScratchTmp(() => blankSongListFor('Sim Classic', CLASSIC, SIGNER))
    assert.deepEqual([r.ok, !r.ok && r.error], [false, 'JakeTunes can’t sync an iPod Classic yet.'])
    assert.deepEqual(await made(), [], 'the folder it worked in is gone')
  })
  test('a row that says the signature is written (tests only): the blank list, signed for this iPod and no other', async () => {
    const r = await withScratchTmp(() => blankSongListFor('Sim Classic', CLASSIC, { ...SIGNER, capabilities: SIGNING }))
    assert.equal(r.ok, true, JSON.stringify(r))
    if (!r.ok) return
    assert.equal(r.signed, true)
    assert.deepEqual(readCatalogSummary(r.bytes), { songs: 0, name: 'Sim Classic' })
    assert.deepEqual(checkSongListSignature(r.bytes, GUID), { ok: true })
    assert.deepEqual(checkSongListSignature(r.bytes, OTHER_GUID), { ok: false, why: 'wrong-signature' })
    assert.deepEqual(await made(), [], 'the folder it worked in is gone')
  })
  const REFUSED: Array<[string, Parameters<typeof blankSongListFor>[1], Parameters<typeof blankSongListFor>[2]]> = [
    ['no readable key', { sysInfo: parseSysInfo(''), usb: { ...CLASSIC_USB, serial: null } }, { ...SIGNER, capabilities: SIGNING }],
    ['a key that is not 16 hex digits', { sysInfo: parseSysInfo(''), usb: { ...CLASSIC_USB, serial: GUID.slice(1) } }, { ...SIGNER, capabilities: SIGNING }],
    ['SysInfo and USB state different keys', { sysInfo: parseSysInfo(`FirewireGuid: 0x${OTHER_GUID}\n`), usb: CLASSIC_USB }, { ...SIGNER, capabilities: SIGNING }],
    ['no signer was handed over', CLASSIC, { capabilities: SIGNING }],
    ['a signer that fails', CLASSIC, { capabilities: SIGNING, sign: async () => ({ ok: false as const, detail: 'made-up failure' }) }],
    ['a signer that throws', CLASSIC, { capabilities: SIGNING, sign: () => { throw new Error('made-up failure') } }],
    ['a signer that leaves the list unsigned', CLASSIC, { capabilities: SIGNING, sign: async (j) => { await writeFile(j.outPath, await readFile(j.inPath)); return { ok: true as const } } }],
  ]
  for (const [name, facts, signing] of REFUSED) {
    test(`${name}: no list, one plain line, nothing left on this Mac`, async () => {
      const r = await withScratchTmp(() => blankSongListFor('Sim Classic', facts, signing))
      assert.equal(r.ok, false)
      assert.match(!r.ok ? r.error : '', /^[^\n]{10,120}\.$/)
      assert.deepEqual(await made(), [])
    })
  }
})

describe('set-up with it (prepareIpod), on a simulated card', () => {
  const deps = (mount: string): FactsDeps => ({
    mountTable: async () => `/dev/disk3s1 on / (apfs, sealed, local)\n/dev/disk9s2 on ${mount} (msdos, local, nodev, nosuid, noowners, noatime, fskit)\n`,
    otherIpods: async () => 0, driveId: async () => 'SIM-DRIVE|1', syncInFlight: () => false, role: 'hub',
  })
  const guardOf = (f: IpodDeviceFacts): WriteGuard => ({ markerAtChecks: f.marker, otherIpods: async () => 0, syncInFlight: () => false, sameDrive: async () => true })
  const passed = { stable: { tried: 8, ok: 8 }, writeTest: { ok: true, bytes: 1 } }
  /** A formatted card with an empty SysInfo, read as the Classic on record reads over USB. */
  async function classicCard(): Promise<{ mount: string; stateDir: string; facts: IpodDeviceFacts }> {
    const root = await mkdtemp(join(scratch, 'card-'))
    const mount = join(root, 'IPOD')
    const stateDir = join(root, 'state')
    await mkdir(join(mount, 'iPod_Control', 'Device'), { recursive: true })
    await mkdir(stateDir)
    await writeFile(join(mount, 'iPod_Control', 'Device', 'SysInfo'), '')
    const facts = { ...(await gatherIpodFacts(mount, deps(mount), passed)), usb: CLASSIC_USB }
    return { mount, stateDir, facts }
  }
  const input = (facts: IpodDeviceFacts, extra: object = {}) => ({ listId: null, name: 'Sim Classic', color: null, purpose: null, facts, now: '2026-12-10T15:00:00.000Z', ...extra })
  const list = (mount: string): string => join(mount, 'iPod_Control', 'iTunes', 'iTunesDB')

  test('the table as it ships: set-up stops with the Classic’s line and makes nothing on the card', async () => {
    const { mount, stateDir, facts } = await classicCard()
    const before = await treeSnapshot(mount)
    const r = await prepareIpod(mount, stateDir, guardOf(facts), input(facts, { songListSigning: SIGNER }))
    assert.deepEqual([r.ok, !r.ok && r.error, r.did], [false, 'JakeTunes can’t sync an iPod Classic yet.', []])
    assert.deepEqual(treeChanges(before, await treeSnapshot(mount)), [])
    assert.deepEqual(await readdir(stateDir), [])
  })
  test('a row that says the signature is written, and no signer handed over: the same, nothing on the card', async () => {
    const { mount, stateDir, facts } = await classicCard()
    const before = await treeSnapshot(mount)
    const r = await prepareIpod(mount, stateDir, guardOf(facts), input(facts, { songListSigning: { capabilities: SIGNING } }))
    assert.equal(r.ok, false)
    assert.deepEqual(treeChanges(before, await treeSnapshot(mount)), [])
  })
  test('a row that says the signature is written: the list on the card is the blank list, signed for its key', async () => {
    const { mount, stateDir, facts } = await classicCard()
    const r = await prepareIpod(mount, stateDir, guardOf(facts), input(facts, { songListSigning: { ...SIGNER, capabilities: SIGNING } }))
    assert.equal(r.ok, true, r.ok ? '' : r.error)
    assert.ok(r.did.includes('a blank song database was written'))
    const landed = await readFile(list(mount))
    assert.deepEqual(readCatalogSummary(landed), { songs: 0, name: 'Sim Classic' })
    assert.deepEqual(checkSongListSignature(landed, GUID), { ok: true })
    assert.deepEqual((await readdir(join(mount, 'iPod_Control', 'iTunes'))).filter((n) => n !== 'iTunesDB'), [], 'nothing left beside it')
  })
  test('a signed list that reads back with one byte changed is not a set-up iPod', async () => {
    const { mount, stateDir, facts } = await classicCard()
    const flipped = async (p: string): Promise<Buffer> => { const b = await readFile(p); b[0x60] ^= 0xff; return b }
    const r = await prepareIpod(mount, stateDir, guardOf(facts), input(facts, { songListSigning: { ...SIGNER, capabilities: SIGNING } }), { readBack: flipped })
    assert.deepEqual([r.ok, !r.ok && r.error], [false, 'Couldn’t set up the iPod. Try again.'])
    assert.deepEqual(await readdir(stateDir), [], 'no ID file, no record')
  })
  test('…and it is taken off again, so the next try writes a good one instead of finding it and going on', async () => {
    const { mount, stateDir, facts } = await classicCard()
    const flipped = async (p: string): Promise<Buffer> => { const b = await readFile(p); b[0x60] ^= 0xff; return b }
    const signing = { ...SIGNER, capabilities: SIGNING }
    assert.equal((await prepareIpod(mount, stateDir, guardOf(facts), input(facts, { songListSigning: signing }), { readBack: flipped })).ok, false)
    await assert.rejects(readFile(list(mount)), 'the list that read back wrong is still on the card')
    const again = await prepareIpod(mount, stateDir, guardOf(facts), input(facts, { songListSigning: signing }))
    assert.equal(again.ok, true, again.ok ? '' : again.error)
    assert.ok(again.did.includes('a blank song database was written'))
    assert.deepEqual(checkSongListSignature(await readFile(list(mount)), GUID), { ok: true })
  })
  test('the iPod changes while the list is being signed: set-up stops before it makes anything on it', async () => {
    const { mount, stateDir, facts } = await classicCard()
    let same = true
    const g: WriteGuard = { ...guardOf(facts), sameDrive: async () => same }
    const before = await treeSnapshot(mount)
    // The stand-in signer signs as the real one does, and the drive is swapped while it runs.
    const { execFileSync } = await import('node:child_process')
    const sign = async (j: { guid: string; inPath: string; outPath: string }) => {
      execFileSync(SIGNER.python, ['-B', SIGNER.signerScript, 'sign', '--guid', j.guid, '--in', j.inPath, '--out', j.outPath])
      same = false
      return { ok: true as const }
    }
    const r = await prepareIpod(mount, stateDir, g, input(facts, { songListSigning: { capabilities: SIGNING, sign } }))
    assert.deepEqual([r.ok, r.did], [false, []])
    assert.deepEqual(treeChanges(before, await treeSnapshot(mount)), [])
  })
  test('the control: for a mini the same changed byte is not looked at, as before this slice', async () => {
    const root = await mkdtemp(join(scratch, 'card-'))
    const mount = join(root, 'IPOD')
    const stateDir = join(root, 'state')
    await mkdir(join(mount, 'iPod_Control', 'Device'), { recursive: true })
    await mkdir(stateDir)
    await writeFile(join(mount, 'iPod_Control', 'Device', 'SysInfo'), 'BoardHwName: iPod Q22B\nModelNumStr: M9803\nFirewireGuid: 0x000A27001234ABCD\niPodFamily: 3\n')
    const facts = await gatherIpodFacts(mount, deps(mount), passed)
    const flipped = async (p: string): Promise<Buffer> => { const b = await readFile(p); b[0x60] ^= 0xff; return b }
    const r = await prepareIpod(mount, stateDir, guardOf(facts), input(facts, { name: 'Sim Mini', songListSigning: SIGNER }), { readBack: flipped })
    assert.equal(r.ok, true, r.ok ? '' : r.error)
    assert.deepEqual(checkSongListSignature(await readFile(list(mount)), GUID), { ok: false, why: 'not-signed' })
  })
})
