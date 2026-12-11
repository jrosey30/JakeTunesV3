/**
 * Album covers on colour iPods (2026-11-18): the Mac-side halves in
 * ipod-artwork.ts, and core/tests/test_ipod_artwork.py (the ArtworkDB itself,
 * the iPod Video formats, and a mini getting nothing) run from here so it
 * gates `npm test`.
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ARTWORK_CACHE_DIR, artworkFamilies, artworkFamilyByUsb, artworkOutcome, artworkPathsFor, coversFollowSongList, installArtworkOnIpod, prepareArtworkArgs, rememberArtworkFamily, rememberedArtworkFamily, retireCoversIndex } from '../ipod-artwork.ts'
import { USB_ONLY_COVER_FAMILIES } from '../../common/ipod-onboarding.ts'

describe('artworkPathsFor / prepareArtworkArgs', () => {
  test('album artist first, then the song artist; rows are not changed', async () => {
    const asked: string[] = []
    const covers: Record<string, string> = { 'Various|Comp': '/art/comp.jpg', 'Band|Solo': '/art/solo.jpg' }
    const resolve = async (artist: string, album: string): Promise<string | null> => {
      asked.push(`${artist}|${album}`)
      return covers[`${artist}|${album}`] ?? null
    }
    const rows = [
      { id: 1, artist: 'A', albumArtist: 'Various', album: 'Comp' },
      { id: 2, artist: 'B', albumArtist: 'Various', album: 'Comp' },
      { id: 3, artist: 'Band', albumArtist: 'Someone', album: 'Solo' },
      { id: 4, artist: 'Nobody', album: 'Nothing' },
      { id: 5, artist: 'X', album: '' },
    ]
    const before = JSON.stringify(rows)
    const out = await artworkPathsFor(rows, resolve)
    assert.deepEqual(out.paths, { 1: '/art/comp.jpg', 2: '/art/comp.jpg', 3: '/art/solo.jpg' })
    assert.equal(out.withArt, 3)
    assert.equal(JSON.stringify(rows), before, 'the caller\'s rows are untouched')
    assert.equal(asked.filter((a) => a === 'Various|Comp').length, 1, 'one look per album')
    assert.ok(!asked.some((a) => a.endsWith('|')), 'no look without an album')
  })

  test('a resolver that throws costs only that album', async () => {
    const out = await artworkPathsFor([{ id: 1, artist: 'A', album: 'B' }, { id: 2, artist: 'C', album: 'D' }],
      async (a) => { if (a === 'A') throw new Error('boom'); return '/art/d.jpg' })
    assert.deepEqual(out.paths, { 2: '/art/d.jpg' })
  })

  test('prepareArtworkArgs writes the map db_reader reads and names both flags', async () => {
    const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
    const local = join(root, 'art')
    const args = await prepareArtworkArgs([{ id: 7, artist: 'A', album: 'B' }], async () => '/art/b.jpg', local, () => {})
    assert.deepEqual(args, ['--artwork-out', local, '--artwork-map', local + '.map.json'])
    assert.deepEqual(JSON.parse(await readFile(local + '.map.json', 'utf8')), { 7: '/art/b.jpg' })
  })
})

describe('installArtworkOnIpod', () => {
  test('nothing built (a mini): the card is not touched', async () => {
    const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
    const mount = join(root, 'ipod')
    await mkdir(mount)
    const empty = join(root, 'empty')
    await mkdir(empty)
    for (const dir of [empty, join(root, 'missing')]) {
      const r = await installArtworkOnIpod(dir, mount)
      assert.equal(r.installed, false)
    }
    assert.equal(existsSync(join(mount, 'iPod_Control')), false, 'no Artwork folder created')
  })

  test('a set lands whole, with no temporary files left', async () => {
    const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
    const local = join(root, 'local')
    const mount = join(root, 'ipod')
    await mkdir(local)
    await mkdir(join(mount, 'iPod_Control', 'Artwork'), { recursive: true })
    await writeFile(join(mount, 'iPod_Control', 'Artwork', 'ArtworkDB'), 'old')
    await writeFile(join(local, 'F1028_1.ithmb'), Buffer.alloc(20000, 1))
    await writeFile(join(local, 'F1029_1.ithmb'), Buffer.alloc(80000, 2))
    await writeFile(join(local, 'ArtworkDB'), 'new')
    await writeFile(join(local, 'stray.txt'), 'not ours')
    const r = await installArtworkOnIpod(local, mount)
    assert.equal(r.installed, true, r.summary)
    assert.deepEqual(r.files, ['F1028_1.ithmb', 'F1029_1.ithmb', 'ArtworkDB'], 'thumbnails first, ArtworkDB last')
    const names = (await readdir(join(mount, 'iPod_Control', 'Artwork'))).sort()
    assert.deepEqual(names, ['ArtworkDB', 'F1028_1.ithmb', 'F1029_1.ithmb'])
    assert.equal(await readFile(join(mount, 'iPod_Control', 'Artwork', 'ArtworkDB'), 'utf8'), 'new')
    assert.equal((await readFile(join(mount, 'iPod_Control', 'Artwork', 'F1029_1.ithmb'))).length, 80000)
  })

  test('thumbnails without an ArtworkDB are never installed', async () => {
    const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
    const local = join(root, 'local')
    const mount = join(root, 'ipod')
    await mkdir(local)
    await mkdir(mount)
    await writeFile(join(local, 'F1028_1.ithmb'), Buffer.alloc(10))
    const r = await installArtworkOnIpod(local, mount)
    assert.equal(r.installed, false)
    assert.equal(existsSync(join(mount, 'iPod_Control')), false)
  })
})

describe('core/tests/test_ipod_artwork.py', () => {
  test('ArtworkDB round trip, iPod Video formats, a mini writes nothing', () => {
    const script = join(import.meta.dirname, '..', '..', '..', 'core', 'tests', 'test_ipod_artwork.py')
    const r = spawnSync('python3', [script], { encoding: 'utf8', timeout: 120_000 })
    if (r.error && (r.error as NodeJS.ErrnoException).code === 'ENOENT') return // no python3 on this runner
    assert.equal(r.status, 0, `${r.stdout.slice(-3000)}\n${r.stderr.slice(-2000)}`)
    assert.match(r.stdout, /all ok/)
  })
})

describe('artwork table: remembered model, outcome, cache folder (2026-11-19)', () => {
  test('prepareArtworkArgs adds the iPod\'s cache folder and its remembered model', async () => {
    const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
    const local = join(root, 'art')
    const ipod = join(root, 'ipod-pools', 'x')
    const plain = await prepareArtworkArgs([{ id: 7, artist: 'A', album: 'B' }], async () => '/art/b.jpg', local, () => {}, { ipodStateDir: ipod })
    assert.deepEqual(plain, ['--artwork-out', local, '--artwork-map', local + '.map.json', '--artwork-cache', join(ipod, ARTWORK_CACHE_DIR)])
    assert.equal(await rememberArtworkFamily(ipod, 'nano-2g', ['video', 'nano-2g']), true)
    assert.equal(await rememberedArtworkFamily(ipod), 'nano-2g')
    const withModel = await prepareArtworkArgs([{ id: 7, artist: 'A', album: 'B' }], async () => '/art/b.jpg', local, () => {}, { ipodStateDir: ipod })
    assert.deepEqual(withModel.slice(-2), ['--artwork-family', 'nano-2g'])
  })

  test('only a family the table knows, or "none", is remembered', async () => {
    const ipod = await mkdtemp(join(tmpdir(), 'jt-art-'))
    assert.equal(await rememberArtworkFamily(ipod, 'zune', ['video']), false)
    assert.equal(await rememberedArtworkFamily(ipod), null)
    assert.equal(await rememberArtworkFamily(ipod, 'none', ['video']), true)
    assert.equal(await rememberedArtworkFamily(ipod), 'none')
  })

  test('artworkOutcome reads db_reader\'s answer in plain words', () => {
    assert.deepEqual(artworkOutcome(JSON.stringify({ ok: true, artwork: { images: 12, familyName: 'iPod Video (5G / 5.5G)', ask: false } })),
      { images: 12, model: 'iPod Video (5G / 5.5G)', ask: false, skipped: null })
    assert.equal(artworkOutcome(JSON.stringify({ ok: true, artwork: { ask: true } }))?.ask, true)
    assert.match(artworkOutcome(JSON.stringify({ ok: true, artwork: { ask: true } }))?.skipped ?? '', /which iPod/)
    assert.match(artworkOutcome(JSON.stringify({ ok: true, artwork: { error: 'UnsupportedFormat: x' } }))?.skipped ?? '', /couldn’t be made/)
    assert.equal(artworkOutcome(JSON.stringify({ ok: true, artwork: { model: null, why: 'iPod mini has no colour screen' } }))?.skipped, null)
    assert.equal(artworkOutcome('not json'), null)
  })

  test('artworkFamilies lists the colour iPods Jake may name, and never the Classic', async () => {
    const file = join(import.meta.dirname, '..', '..', '..', 'core', 'ipod_artwork_models.json')
    const fams = (await artworkFamilies(file)).map((f) => f.family)
    assert.deepEqual(fams, ['video', 'nano-1g', 'nano-2g', 'photo'])
    // The Classic is in the table (it gets covers) but only its USB id may name it.
    const table = JSON.parse(readFileSync(file, 'utf-8')) as { families: Array<{ family: string; artwork: boolean; pickable?: boolean }> }
    const classic = table.families.find((f) => f.family === 'classic')
    assert.equal(classic?.artwork, true)
    assert.equal(classic?.pickable, false)
  })
})

describe('core/tests/test_ipod_artwork_table.py', () => {
  test('the table, every format\'s byte size, model detection, the cache', () => {
    const script = join(import.meta.dirname, '..', '..', '..', 'core', 'tests', 'test_ipod_artwork_table.py')
    const r = spawnSync('python3', [script], { encoding: 'utf8', timeout: 120_000 })
    if (r.error && (r.error as NodeJS.ErrnoException).code === 'ENOENT') return // no python3 on this runner
    assert.equal(r.status, 0, `${r.stdout.slice(-3000)}\n${r.stderr.slice(-2000)}`)
    assert.match(r.stdout, /all ok/)
  })
})

// 2026-11-23: an iPod set up before set-up settled its model (Indie Sleaze, 0-byte SysInfo):
// the sync asks its USB id, and keeps the answer.
describe('the sync path: the USB id when nothing is remembered', () => {
  const row = [{ id: 7, artist: 'A', album: 'B' }]
  const nanoUsb = async () => ({ vendor: 'Apple Inc.', productId: 0x1260, serial: 'S' })

  test('nothing remembered: the USB id names the family, it is used and remembered', async () => {
    const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
    const ipod = join(root, 'ipod-pools', 'indie')
    const lines: string[] = []
    const args = await prepareArtworkArgs(row, async () => '/art/b.jpg', join(root, 'art'), (l) => lines.push(l), { ipodStateDir: ipod, usbFamily: async () => 'nano-2g' })
    assert.deepEqual(args.slice(-2), ['--artwork-family', 'nano-2g'])
    assert.equal(await rememberedArtworkFamily(ipod), 'nano-2g')
    assert.ok(lines.some((l) => /USB id/.test(l)))
  })

  test('an answer already remembered wins, and the USB is not asked', async () => {
    const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
    const ipod = join(root, 'ipod-pools', 'x')
    await rememberArtworkFamily(ipod, 'video', ['video'])
    let asked = 0
    const args = await prepareArtworkArgs(row, async () => null, join(root, 'art'), () => {}, { ipodStateDir: ipod, usbFamily: async () => { asked++; return 'nano-2g' } })
    assert.deepEqual(args.slice(-2), ['--artwork-family', 'video'])
    assert.equal(asked, 0)
  })

  test('no USB answer, a failing one, or a family the table doesn’t know: no family, nothing remembered', async () => {
    for (const usbFamily of [async () => null, async () => { throw new Error('system_profiler timed out') }, async () => 'zune']) {
      const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
      const ipod = join(root, 'ipod-pools', 'x')
      const args = await prepareArtworkArgs(row, async () => null, join(root, 'art'), () => {}, { ipodStateDir: ipod, usbFamily })
      assert.equal(args.includes('--artwork-family'), false)
      assert.equal(await rememberedArtworkFamily(ipod), null)
    }
  })

  test('artworkFamilyByUsb: empty SysInfo + 0x1260 is the nano; a model in SysInfo means the USB is never asked', async () => {
    const mount = await mkdtemp(join(tmpdir(), 'jt-art-ipod-'))
    await mkdir(join(mount, 'iPod_Control', 'Device'), { recursive: true })
    await writeFile(join(mount, 'iPod_Control', 'Device', 'SysInfo'), '')
    assert.equal(await artworkFamilyByUsb(mount, nanoUsb), 'nano-2g')
    assert.equal(await artworkFamilyByUsb(mount, async () => ({ vendor: null, productId: 0x1205, serial: null })), 'none')
    assert.equal(await artworkFamilyByUsb(mount, async () => ({ vendor: null, productId: 0x1262, serial: null })), null)
    assert.equal(await artworkFamilyByUsb(mount, async () => { throw new Error('no') }), null)
    await writeFile(join(mount, 'iPod_Control', 'Device', 'SysInfo'), 'ModelNumStr: MA477\n')
    let asked = 0
    assert.equal(await artworkFamilyByUsb(mount, async () => { asked++; return null }), null)
    assert.equal(asked, 0)
  })

  test('both sync engines hand the iPod’s state folder and the USB fallback to prepareArtworkArgs', () => {
    const src = (rel: string) => readFileSync(join(import.meta.dirname, '..', rel), 'utf-8')
    assert.match(src('ipod-activity-engine.ts'), /\{ ipodStateDir: host\.stateDir, usbFamily: host\.artworkFamilyByUsb, usbDecides: host\.artworkUsbDecides === true \}/)
    assert.match(src('sync-engine/index.ts'), /\{ ipodStateDir: syncStateDir, usbFamily: \(\) => artworkFamilyByUsb\(IPOD_MOUNT, deviceProbe\.usb\) \}/)
    assert.match(src('sync-engine/index.ts'), /artworkFamilyByUsb: \(\) =>/)
  })
})

// 2026-12-10: covers on an iPod Classic. One picture per album, found by a number in each
// song's own record that is handed out afresh every sync. So: only the iPod's own USB id may
// call it a Classic, the song list is signed after the covers are in it, and its covers go on
// the iPod only after the song list they were numbered for.
describe('the Classic', () => {
  const usbOf = (productId: number, vendorId?: number) => async () => ({ vendor: 'Apple Inc.', productId, serial: 'S', ...(vendorId !== undefined ? { vendorId } : {}) })
  const blankIpod = async (sysInfo = ''): Promise<string> => {
    const mount = await mkdtemp(join(tmpdir(), 'jt-art-classic-'))
    await mkdir(join(mount, 'iPod_Control', 'Device'), { recursive: true })
    await writeFile(join(mount, 'iPod_Control', 'Device', 'SysInfo'), sysInfo)   // a Classic's is often empty
    return mount
  }
  const row = [{ id: 7, artist: 'A', album: 'B' }]
  const modelsFile = join(import.meta.dirname, '..', '..', '..', 'core', 'ipod_artwork_models.json')

  test('its USB id names its cover family, and a sync remembers and passes it', async () => {
    const mount = await blankIpod()
    assert.equal(await artworkFamilyByUsb(mount, usbOf(0x1261)), 'classic')
    const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
    const ipod = join(root, 'ipod-pools', 'classic')
    let asked = 0
    const usbFamily = (): Promise<string | null> => { asked++; return artworkFamilyByUsb(mount, usbOf(0x1261)) }
    const args = await prepareArtworkArgs(row, async () => '/art/b.jpg', join(root, 'art'), () => {}, { ipodStateDir: ipod, usbFamily })
    assert.deepEqual(args.slice(-2), ['--artwork-family', 'classic'])
    assert.equal(await rememberedArtworkFamily(ipod), 'classic')
    assert.equal(asked, 1, 'asked once on the sync that learns it')
    // Every later sync asks again: what is remembered is not enough for a Classic.
    const again = await prepareArtworkArgs(row, async () => '/art/b.jpg', join(root, 'art'), () => {}, { ipodStateDir: ipod, usbFamily })
    assert.deepEqual(again.slice(-2), ['--artwork-family', 'classic'])
    assert.equal(asked, 2)
  })

  test('remembered as a Classic, but the iPod plugged in does not say so: no covers at all this sync', async () => {
    const others: Array<(() => Promise<string | null>) | undefined> = [async () => 'video', async () => 'none', async () => null, async () => { throw new Error('system_profiler timed out') }, undefined]
    for (const usbFamily of others) {
      const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
      const ipod = join(root, 'ipod-pools', 'moved-card')
      await rememberArtworkFamily(ipod, 'classic', ['classic'])
      const lines: string[] = []
      const args = await prepareArtworkArgs(row, async () => '/art/b.jpg', join(root, 'art'), (l) => lines.push(l), { ipodStateDir: ipod, ...(usbFamily ? { usbFamily } : {}) })
      assert.deepEqual(args, [], 'no cover arguments, so db_reader changes no record')
      assert.ok(lines.some((l) => /does not say so by its USB id/.test(l)))
      assert.equal(existsSync(join(root, 'art.map.json')), false, 'and nothing is left behind')
    }
  })

  test('a Classic\'s sync (usbDecides): the USB id is the only answer, whatever the list remembers', async () => {
    const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
    const ipod = join(root, 'ipod-pools', 'list-from-a-video')
    await rememberArtworkFamily(ipod, 'video', ['video'])
    const args = await prepareArtworkArgs(row, async () => '/art/b.jpg', join(root, 'art'), () => {}, { ipodStateDir: ipod, usbFamily: async () => 'classic', usbDecides: true })
    assert.deepEqual(args.slice(-2), ['--artwork-family', 'classic'])
    assert.equal(await rememberedArtworkFamily(ipod), 'classic')
    for (const usbFamily of [async () => null, undefined]) {
      const none = await prepareArtworkArgs(row, async () => '/art/b.jpg', join(root, 'art'), () => {}, { ipodStateDir: ipod, ...(usbFamily ? { usbFamily } : {}), usbDecides: true })
      assert.deepEqual(none, [], 'no USB answer: no covers')
    }
  })

  test('the sync engine gives a Classic the cover resolver, and tells the sync its USB id decides', () => {
    const engine = readFileSync(join(import.meta.dirname, '..', 'sync-engine', 'index.ts'), 'utf-8')
    assert.match(engine, /\n\s+resolveArtworkFile: testing\.resolveArtworkFile \?\? resolveArtworkFile,\n\s+artworkUsbDecides: classicThisSync,\n/)
    assert.match(engine, /classicThisSync = model\.hardware === 'classic'/)
    assert.equal(/resolveArtworkFile: [^,\n]*\? undefined/.test(engine), false, 'no switch withholds covers')
    const activity = readFileSync(join(import.meta.dirname, '..', 'ipod-activity-engine.ts'), 'utf-8')
    assert.match(activity, /usbFamily: host\.artworkFamilyByUsb, usbDecides: host\.artworkUsbDecides === true/)
  })

  test('artworkFamilyByUsb: a Classic in SysInfo is still asked of the USB id; a device that isn’t Apple’s names nothing', async () => {
    const named = await blankIpod('ModelNumStr: MB029\n')
    assert.equal(await artworkFamilyByUsb(named, usbOf(0x1261)), 'classic')
    assert.equal(await artworkFamilyByUsb(named, usbOf(0x1209)), 'video', 'the USB id is the answer, not the file')
    assert.equal(await artworkFamilyByUsb(named, async () => null), null)
    const blank = await blankIpod()
    assert.equal(await artworkFamilyByUsb(blank, usbOf(0x1261, 0x05ac)), 'classic')
    assert.equal(await artworkFamilyByUsb(blank, usbOf(0x1261, 0x0781)), null)
  })

  test('the families only a USB id may name are the table’s `pickable: false` ones', () => {
    const table = JSON.parse(readFileSync(modelsFile, 'utf-8')) as { families: Array<{ family: string; pickable?: boolean }> }
    assert.deepEqual([...USB_ONLY_COVER_FAMILIES], table.families.filter((f) => f.pickable === false).map((f) => f.family))
  })

  test('an answer of "classic" is never kept: it is not among the families that may be picked', async () => {
    const pickable = (await artworkFamilies(modelsFile)).map((f) => f.family)
    assert.equal(pickable.includes('classic'), false)
    const root = await mkdtemp(join(tmpdir(), 'jt-art-'))
    // Both handlers ('ipod-artwork-remember', 'ipod-setup:covers') check an answer against that list.
    assert.equal(await rememberArtworkFamily(join(root, 'x'), 'classic', pickable), false)
    assert.equal(await rememberedArtworkFamily(join(root, 'x')), null)
  })

  test('coversFollowSongList reads db_reader’s answer', () => {
    assert.equal(coversFollowSongList(JSON.stringify({ ok: true, artwork: { model: 'classic', sparse: true, images: 3 } })), true)
    assert.equal(coversFollowSongList(JSON.stringify({ ok: true, artwork: { model: 'classic', sparse: true, error: 'x' } })), true, 'even when the covers failed')
    assert.equal(coversFollowSongList(JSON.stringify({ ok: true, artwork: { model: 'video', sparse: false, images: 3 } })), false)
    assert.equal(coversFollowSongList(JSON.stringify({ ok: true, artwork: { model: 'video', images: 3 } })), false)
    assert.equal(coversFollowSongList(JSON.stringify({ ok: true })), false)
    assert.equal(coversFollowSongList('not json'), false)
  })

  test('retireCoversIndex takes only the index off, and a missing one is fine', async () => {
    const mount = await blankIpod()
    const art = join(mount, 'iPod_Control', 'Artwork')
    await mkdir(art, { recursive: true })
    await writeFile(join(art, 'ArtworkDB'), 'index')
    await writeFile(join(art, 'F1060_1.ithmb'), 'pixels')
    const first = await retireCoversIndex(mount)
    assert.equal(first.ok, true)
    assert.deepEqual(await readdir(art), ['F1060_1.ithmb'])
    assert.equal((await retireCoversIndex(mount)).ok, true)
    assert.equal((await retireCoversIndex(join(mount, 'nowhere'))).ok, true)
  })

  test('both sync engines: covers into the song list, then the signature; the old index off before the list goes on, the new covers after it is proven', () => {
    const src = (rel: string) => readFileSync(join(import.meta.dirname, '..', rel), 'utf-8')
    const engines = [
      ['ipod-activity-engine.ts', 'host.finishSongList(localDb', 'CATALOG_TEMP_NAME)'],
      ['sync-engine/index.ts', 'finishThisSongList(localDb', 'await copyFile(localDb, ipodDb)'],
    ] as const
    for (const [rel, sign, listToCard] of engines) {
      const text = src(rel)
      const once = (needle: string): number => {
        const i = text.indexOf(needle)
        assert.ok(i > 0, `${rel}: ${needle}`)
        assert.equal(text.indexOf(needle, i + 1), -1, `${rel}: ${needle} appears once`)
        return i
      }
      const covers = once('await prepareArtworkArgs(')
      const write = once("'--write', localDb, '--template', ipodDb")
      const ids = once('await conformCatalogIdOrder(localDb)')
      const signed = once(sign)
      const retire = text.indexOf('retireCoversIndex(IPOD_MOUNT)', signed)
      const toCard = once(listToCard)   // the song list starts for the card here
      const proven = once('catalog never committed to the card')
      const after = text.indexOf('if (coversAfterList) {', proven)
      const install = text.indexOf('installArtworkOnIpod(localArt, IPOD_MOUNT)', after)
      assert.ok(covers < write && write < ids && ids < signed, `${rel}: covers, write, ids, signature`)
      assert.ok(signed < retire && retire < toCard, `${rel}: the old index comes off after the signature and before the list goes on`)
      assert.ok(proven < after && after < install && install - after < 900, `${rel}: the new covers go on right after the list is proven`)
      // Nothing writes the song list again once it is signed.
      assert.equal(/writeFile\(localDb|'--write', localDb/.test(text.slice(signed)), false, `${rel}: the song list is not written again after it is signed`)
      // The covers-first install is the other branch: never taken when coversAfterList.
      assert.match(text.slice(signed, toCard), /coversAfterList \? await retireCoversIndex\(IPOD_MOUNT\) : await installArtworkOnIpod|\} else if \(artArgs\.length > 0\) \{/, `${rel}: the two orders are alternatives`)
    }
  })

  test('core/tests/test_ipod_artwork_classic.py', () => {
    const script = join(import.meta.dirname, '..', '..', '..', 'core', 'tests', 'test_ipod_artwork_classic.py')
    const r = spawnSync('python3', [script], { encoding: 'utf8', timeout: 120_000 })
    if (r.error && (r.error as NodeJS.ErrnoException).code === 'ENOENT') return // no python3 on this runner
    assert.equal(r.status, 0, `${r.stdout.slice(-3000)}\n${r.stderr.slice(-2000)}`)
    assert.match(r.stdout, /all ok/)
    // On a runner without Pillow the parts that write a song list skip; CI's run-python-tests.sh fails on a skip.
  })
})
