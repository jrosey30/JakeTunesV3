/**
 * English names for Hebrew on the iPod (2026-12-13). Jake: the iPod classic shows Hebrew as
 * empty boxes; "need to find a way to make the hebrew characters work but im ok with english
 * translations". Only what is written to the iPod's song list changes: never library.json,
 * never a file's tags, never the library view.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  IPOD_NAME_TRANSLATIONS_FILE, hasHebrew, ipodName, namesForIpodDatabase, readIpodNameTranslations, transliterateHebrew,
} from '../ipod-hebrew-names.ts'

const ROOT = join(import.meta.dirname, '..', '..', '..')

describe('Hebrew letters into readable Latin', () => {
  test('letters map, niqqud goes, Latin, digits and punctuation stay as they are', () => {
    assert.equal(transliterateHebrew('זקני צפת 2'), 'Zkni Tzft 2')
    assert.equal(transliterateHebrew('שָׁלוֹם'), transliterateHebrew('שלום'), 'the vowel points are dropped')
    assert.equal(transliterateHebrew('שלום'), 'Shlom')
    assert.equal(transliterateHebrew('נחשי הפחד | Snakes of fear'), 'Nchshi Hfchd | Snakes of fear')
    assert.equal(transliterateHebrew('למה הים כחול?'), 'Lma Him Kchol?')
    assert.equal(transliterateHebrew('Ze Ma Yesh / זה מה יש'), 'Ze Ma Yesh / Za Ma Ysh')
    assert.equal(transliterateHebrew('ג׳ירפה'), 'Jirfa', 'a geresh makes ג a J')
    assert.equal(transliterateHebrew('רוק־אנד־רול'), 'Rok-And-Rol', 'a maqaf is a hyphen')
    assert.equal(transliterateHebrew('Plain English (1994)'), 'Plain English (1994)')
  })
  test('nothing Hebrew is ever left, and nothing that had letters comes out empty', () => {
    for (let c = 0x05d0; c <= 0x05ea; c++) {
      const out = transliterateHebrew(String.fromCodePoint(c))
      assert.ok(!hasHebrew(out), `U+${c.toString(16)}`)
    }
    for (const s of ['א', 'ע', 'אע', 'הא', 'עם']) assert.ok(transliterateHebrew(s).trim().length > 0, s)
  })
  test('Hebrew is U+0590 to U+05FF', () => {
    assert.equal(hasHebrew('abc'), false)
    assert.equal(hasHebrew('aְ'), true)
    assert.equal(hasHebrew('׿'), true)
    assert.equal(hasHebrew('؀'), false)
  })
})

describe('the name the iPod shows', () => {
  const names = { 'זקני צפת': 'Ziknei Tzfat', 'השכן': 'The Neighbor', 'טעות': 'עוד טעות' }
  test('an English name from the file, else the transliteration; anything with no Hebrew is untouched', () => {
    assert.equal(ipodName('זקני צפת', names), 'Ziknei Tzfat')
    assert.equal(ipodName('השכן', names), 'The Neighbor')
    assert.equal(ipodName('מי זה', names), 'Mi Za')
    assert.equal(ipodName('The Clash', names), 'The Clash')
    assert.equal(ipodName('', names), '')
  })
  test('a translation that still has Hebrew in it is transliterated, so no box ever reaches the iPod', () => {
    assert.ok(!hasHebrew(ipodName('טעות', names)))
  })
  test('the key is the exact original; a differently composed copy of it finds it too', () => {
    // The same pointed letter, its marks typed in another order: one name after NFC.
    const typedOneWay = '\u05e9\u05c1\u05b8'
    const typedTheOther = '\u05e9\u05b8\u05c1'
    assert.notEqual(typedOneWay, typedTheOther)
    assert.equal(ipodName(typedTheOther, { [typedOneWay]: 'Sha' }), 'Sha')
    assert.equal(ipodName(typedOneWay, { [typedOneWay]: 'Sha' }), 'Sha')
  })
})

describe('only the song list written to the iPod changes', () => {
  const row = () => ({
    id: 5418, title: 'השכן', artist: 'זקני צפת', albumArtist: 'זקני צפת', album: 'זקני צפת 2',
    sortArtist: 'זקני צפת', genre: 'Rock', path: ':iPod_Control:Music:F00:5418.m4a', fileSize: 1234,
  })
  test('title, artist, album, album artist and their sort fields are swapped in copies; the rows handed in are untouched', () => {
    const library = [row(), { id: 1, title: 'Plain', artist: 'Band', album: 'A', path: ':x' }]
    const before = JSON.stringify(library)
    const out = namesForIpodDatabase(library, { 'זקני צפת': 'Ziknei Tzfat', 'השכן': 'The Neighbor', 'זקני צפת 2': 'Ziknei Tzfat 2' })
    assert.equal(JSON.stringify(library), before, 'the library rows are never changed')
    assert.deepEqual(out[0], {
      ...row(), title: 'The Neighbor', artist: 'Ziknei Tzfat', albumArtist: 'Ziknei Tzfat', album: 'Ziknei Tzfat 2', sortArtist: 'Ziknei Tzfat',
    })
    assert.equal(out[1], library[1], 'a song with no Hebrew is handed on as it is')
    assert.notEqual(out[0], library[0])
  })
  test('with no translations file every Hebrew name is still readable Latin', () => {
    const [t] = namesForIpodDatabase([row()], {})
    for (const k of ['title', 'artist', 'albumArtist', 'album', 'sortArtist'] as const) assert.ok(!hasHebrew(String(t[k])), k)
  })
  test('both writers hand the song list its swapped names, and only there', async () => {
    const engine = await readFile(join(ROOT, 'src/main/ipod-activity-engine.ts'), 'utf-8')
    assert.match(engine, /JSON\.stringify\(\{ tracks: namesForIpodDatabase\(tracks, await ipodNameTranslations\(\)\), playlists, masterName: input\.ipodName \}\)/)
    const sync = await readFile(join(ROOT, 'src/main/sync-engine/index.ts'), 'utf-8')
    assert.match(sync, /const ipodNames = await readIpodNameTranslations\(STATE_DIR\)/)
    assert.match(sync, /JSON\.stringify\(\{ tracks: namesForIpodDatabase\(tracks, ipodNames\), playlists, masterName: ipodName \}\)/)
    assert.match(sync, /ipodNameTranslations: \(\) => readIpodNameTranslations\(STATE_DIR\)/)
    assert.equal((engine.match(/namesForIpodDatabase\(/g) ?? []).length, 1, 'nowhere else in the engine')
  })
})

describe('the translations file', () => {
  test('a missing file is no translations; a damaged one is none and says so; bad entries are dropped', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-ipod-names-'))
    assert.deepEqual(await readIpodNameTranslations(dir), {})
    writeFileSync(join(dir, IPOD_NAME_TRANSLATIONS_FILE), '{ not json')
    const said: string[] = []
    assert.deepEqual(await readIpodNameTranslations(dir, (m) => said.push(m)), {})
    assert.equal(said.length, 1)
    writeFileSync(join(dir, IPOD_NAME_TRANSLATIONS_FILE), JSON.stringify({ 'השכן': 'The Neighbor', 'x': 3, 'מי זה': '  ', 'about': 'English names' }))
    assert.deepEqual(await readIpodNameTranslations(dir), { 'השכן': 'The Neighbor', 'about': 'English names' })
    writeFileSync(join(dir, IPOD_NAME_TRANSLATIONS_FILE), '["a"]')
    assert.deepEqual(await readIpodNameTranslations(dir), {})
  })
})
