/**
 * An iPod Classic's song list is signed with the iPod's own id, or not written
 * (ipod-signing.ts, core/ipod_signed_db.py, 2026-12-09). The syncs here are the
 * real engine, the real writer and the real checker on a fake card in a temp
 * folder; nothing touches an iPod.
 */
import { describe, it, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'child_process'
import { mkdir, readFile, readdir, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { tempDir } from './temp-dirs.ts'
import { NO_IPOD_ID, OTHER_IPOD_ID, rememberSigningGuid, rememberedSigningGuid, signingArgs, signingForIpod, songListIsSigned } from '../ipod-signing.ts'
import { rememberArtworkFamily } from '../ipod-artwork.ts'
import { checkSignedCatalog } from '../ipod-catalog-order.ts'
import { runActivitySync } from '../ipod-activity-engine.ts'
import { REPO, addSong, assertCardWhole, cardFiles, emptyTemplate, makeRig, pathOf, range, type Rig } from './swap-engine-rig.ts'

const GUID = '000A27002138B0A8'
const DISK_MODE_GUID = '000A27002358B0A8'
const usbOf = (productId: number, serial: string | null = GUID) => async () => ({ vendor: 'Apple Inc.', productId, serial })
const CLASSIC = 0x1261

const dbOf = (mount: string) => join(mount, 'iPod_Control', 'iTunes', 'iTunesDB')
function verify(db: string, ...more: string[]): { ok: boolean; out: string } {
  const r = spawnSync('python3', [join(REPO, 'core/tools/itdb_verify.py'), db, ...more], { encoding: 'utf-8' })
  return { ok: r.status === 0, out: r.stdout + r.stderr }
}

async function ipod(sysInfo: string | null = '', db: Buffer = emptyTemplate()): Promise<{ mount: string; state: string }> {
  const root = await tempDir('jt-sign-')
  const mount = join(root, 'IPOD')
  await mkdir(join(mount, 'iPod_Control', 'iTunes'), { recursive: true })
  await mkdir(join(mount, 'iPod_Control', 'Device'), { recursive: true })
  if (sysInfo !== null) await writeFile(join(mount, 'iPod_Control', 'Device', 'SysInfo'), sysInfo)
  await writeFile(dbOf(mount), db)
  return { mount, state: join(root, 'state') }
}
const signedHead = () => { const b = Buffer.from(emptyTemplate()); b.writeUInt16LE(1, 0x30); return b }

describe('which iPods need a signed song list', () => {
  test('a Classic: its USB id, remembered', async () => {
    const p = await ipod()
    assert.deepEqual(await signingForIpod(p.mount, p.state, usbOf(CLASSIC, GUID.toLowerCase())), { ok: true, guid: GUID })
    assert.equal(await rememberedSigningGuid(p.state), GUID)
  })
  test('no other iPod: nothing signed, nothing remembered', async () => {
    for (const [sys, id] of [['', 0x1205], ['', 0x1209], ['', 0x1260], ['', 0x1262], [null, 0x1201], ['ModelNumStr: M9803\n', 0x1205]] as const) {
      const p = await ipod(sys)
      assert.deepEqual(await signingForIpod(p.mount, p.state, usbOf(id)), { ok: true, guid: null }, `${sys} ${id.toString(16)}`)
      assert.equal(await rememberedSigningGuid(p.state), null)
    }
  })
  test('an iPod that names itself isn’t asked over USB (that look takes seconds)', async () => {
    const p = await ipod('ModelNumStr: M9803\n')
    let asked = 0
    assert.deepEqual(await signingForIpod(p.mount, p.state, async () => { asked++; return null }), { ok: true, guid: null })
    assert.equal(asked, 0)
  })
  test('nothing says what it is: as before, not signed', async () => {
    const p = await ipod()
    assert.deepEqual(await signingForIpod(p.mount, p.state, async () => null), { ok: true, guid: null })
  })
})

describe('a Classic is never given an unsigned list', () => {
  test('its id can’t be read: refused', async () => {
    for (const bad of [null, 'C', '0'.repeat(16)]) {
      const p = await ipod()
      assert.deepEqual(await signingForIpod(p.mount, p.state, usbOf(CLASSIC, bad)), { ok: false, error: NO_IPOD_ID })
    }
  })
  test('USB doesn’t answer: the remembered id', async () => {
    const p = await ipod()
    await rememberSigningGuid(p.state, GUID)
    assert.deepEqual(await signingForIpod(p.mount, p.state, async () => null), { ok: true, guid: GUID })
    assert.deepEqual(await signingForIpod(p.mount, p.state, async () => { throw new Error('system_profiler') }), { ok: true, guid: GUID })
  })
  test('USB doesn’t answer and nothing is remembered, but the list on it is signed, or Jake said it’s a Classic: refused', async () => {
    const p = await ipod('', signedHead())
    assert.deepEqual(await signingForIpod(p.mount, p.state, async () => null), { ok: false, error: NO_IPOD_ID })
    const q = await ipod()
    await rememberArtworkFamily(q.state, 'classic', ['classic'])
    assert.deepEqual(await signingForIpod(q.mount, q.state, async () => null), { ok: false, error: NO_IPOD_ID })
  })
  test('another id than the remembered one (Disk Mode, or another iPod): refused, and not overwritten', async () => {
    const p = await ipod()
    await rememberSigningGuid(p.state, GUID)
    assert.deepEqual(await signingForIpod(p.mount, p.state, usbOf(CLASSIC, DISK_MODE_GUID)), { ok: false, error: OTHER_IPOD_ID })
    assert.equal(await rememberedSigningGuid(p.state), GUID)
  })
  test('its card moved into a mini: the plugged-in iPod decides', async () => {
    const p = await ipod('', signedHead())
    await rememberSigningGuid(p.state, GUID)
    assert.deepEqual(await signingForIpod(p.mount, p.state, usbOf(0x1205, 'MINI')), { ok: true, guid: null })
  })
  test('a hand-edited memory is no memory; an unwritable state folder refuses rather than throws', async () => {
    const p = await ipod()
    await mkdir(p.state, { recursive: true })
    await writeFile(join(p.state, 'ipod-signing.json'), '{"guid":"hello"}')
    assert.equal(await rememberedSigningGuid(p.state), null)
    const q = await ipod()
    await writeFile(q.state, 'a file, not a folder')
    assert.deepEqual(await signingForIpod(q.mount, q.state, usbOf(CLASSIC)), { ok: false, error: NO_IPOD_ID })
  })
  test('songListIsSigned reads the list itself', async () => {
    assert.equal(await songListIsSigned((await ipod('', signedHead())).mount), true)
    assert.equal(await songListIsSigned((await ipod()).mount), false)
    assert.equal(await songListIsSigned((await ipod('', Buffer.from('mhbd'))).mount), false)
    assert.equal(await songListIsSigned('/nonexistent'), false)
  })
  test('the writer is handed the id, or nothing', () => {
    assert.deepEqual(signingArgs(GUID), ['--sign-guid', GUID])
    for (const none of [null, undefined, '']) assert.deepEqual(signingArgs(none), [])
  })
})

describe('a Classic’s sync on a fake card', () => {
  const sync = (r: Rig, ids: number[], signGuid: string | null) => runActivitySync(r.host, {
    tracks: ids.map((id) => ({ ...r.library.get(id)! })), playlists: [{ name: 'Mine', trackIds: ids.slice(0, 3) }],
    requestedTarget: ids.length, listOnly: true, ipodName: 'TestPod', signGuid,
  })

  it('a first sync and a swap both leave a list signed for this iPod, with every song', async () => {
    const r = await makeRig()
    try {
      const first = await sync(r, range(0, 10), GUID)
      assert.equal(first.ok, true, first.error)
      const a = verify(dbOf(r.card), '--root', r.card, '--expect', '10', '--sign-guid', GUID)
      assert.equal(a.ok, true, a.out)
      assert.equal(verify(dbOf(r.card), '--sign-guid', DISK_MODE_GUID).ok, false, 'and for no other iPod')
      assert.equal((await checkSignedCatalog(dbOf(r.card))).ok, true)
      await assertCardWhole(r)

      const swap = await sync(r, range(2, 12), GUID)
      assert.equal(swap.ok, true, swap.error)
      assert.equal(swap.mode, 'swap')
      const b = verify(dbOf(r.card), '--root', r.card, '--expect', '10', '--sign-guid', GUID)
      assert.equal(b.ok, true, b.out)
      assert.deepEqual([...(await cardFiles(r.card)).keys()].sort(), range(2, 12).map(pathOf).sort())
      await assertCardWhole(r)
    } finally { await rm(r.root, { recursive: true, force: true }) }
  })

  it('the list on the card isn’t signed for it: the sync does not say it worked', async () => {
    const r = await makeRig()
    try {
      // The writer loses the id, as a regression there would.
      const real = r.host.coreScript
      const script = join(r.root, 'unsigned.py')
      await writeFile(script, `import subprocess,sys\na=sys.argv[1:]\ni=a.index('--sign-guid')\nsys.exit(subprocess.run([sys.executable,${JSON.stringify(join(REPO, 'core/db_reader.py'))},*a[:i],*a[i+2:]]).returncode)\n`)
      r.host.coreScript = (rel) => (rel === 'core/db_reader.py' ? script : real(rel))
      const before = await readFile(dbOf(r.card))
      const res = await sync(r, range(0, 5), GUID)
      assert.equal(res.ok, false)
      assert.deepEqual(await readFile(dbOf(r.card)), before, 'and it never reaches the iPod')
    } finally { await rm(r.root, { recursive: true, force: true }) }
  })

  it('a list signed for another iPod is caught on the card', async () => {
    const r = await makeRig()
    try {
      const real = r.host.coreScript
      const script = join(r.root, 'other.py')
      await writeFile(script, `import subprocess,sys\na=sys.argv[1:]\ni=a.index('--sign-guid')\na[i+1]=${JSON.stringify(DISK_MODE_GUID)}\nsys.exit(subprocess.run([sys.executable,${JSON.stringify(join(REPO, 'core/db_reader.py'))},*a]).returncode)\n`)
      r.host.coreScript = (rel) => (rel === 'core/db_reader.py' ? script : real(rel))
      const res = await sync(r, range(0, 5), GUID)
      assert.equal(res.ok, false)
      assert.match(String(res.error), /refused to claim success/)
    } finally { await rm(r.root, { recursive: true, force: true }) }
  })

  it('every other iPod: no id, no signature, and the list is still renumbered as before', async () => {
    const r = await makeRig()
    try {
      const res = await sync(r, range(0, 5), null)
      assert.equal(res.ok, true, res.error)
      assert.equal(await songListIsSigned(r.card), false)
      const v = verify(dbOf(r.card), '--root', r.card, '--expect', '5')
      assert.equal(v.ok, true, v.out)
      await assertCardWhole(r)
    } finally { await rm(r.root, { recursive: true, force: true }) }
  })
})

describe('core/tests/test_ipod_signed_db.py', () => {
  test('the signature, the whole list, bad ids, and every other iPod', () => {
    const r = spawnSync('python3', [join(REPO, 'core/tests/test_ipod_signed_db.py')], { encoding: 'utf8', timeout: 120_000 })
    if (r.error && (r.error as NodeJS.ErrnoException).code === 'ENOENT') return // no python3 on this runner
    assert.equal(r.status, 0, `${r.stdout.slice(-3000)}\n${r.stderr.slice(-2000)}`)
    assert.match(r.stdout, /ALL PASS/)
  })
})

describe('both syncs use it', () => {
  const src = (p: string) => readFile(join(import.meta.dirname, '..', p), 'utf-8')
  test('the whole-library sync and the one-button sync ask first, sign, check, and never renumber', async () => {
    const index = await src('sync-engine/index.ts')
    const ask = index.indexOf('await signingForIpod(gateMount, syncStateDir')
    assert.ok(ask > 0 && ask < index.indexOf('await securePlaysBeforeSync('), 'asked before anything on the card is touched')
    assert.match(index, /listOnly: listOnlyIpod, ipodName, ipodModel, signGuid \}/)
    for (const [name, text, id] of [['whole library', index, 'signGuid'], ['one button', await src('ipod-activity-engine.ts'), 'input.signGuid']] as const) {
      const e = id.replace('.', '\\.')
      assert.match(text, new RegExp(`--write'?.*[\\s\\S]{0,120}\\.\\.\\.signingArgs\\(${e}\\), \\.\\.\\.artArgs`), `${name}: written with the id`)
      assert.match(text, new RegExp(`'--expect', String\\(\\w+\\),\\s*\\.\\.\\.signingArgs\\(${e}\\)`), `${name}: checked with the id`)
      assert.match(text, new RegExp(`${e} \\? await checkSignedCatalog\\(localDb\\) : await conformCatalogIdOrder\\(localDb\\)`), `${name}: never renumbered`)
    }
  })
})
