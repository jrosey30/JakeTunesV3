import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pixWidth, pixLines, pixFit, ARTIST_NAME_STEPS, ALBUM_TITLE_STEPS } from '../../common/pix-chicago.ts'
// @ts-expect-error a plain script, no types
import { readPixChicago, tableModule, TABLE_PATH } from '../../../scripts/pix-chicago-widths.mjs'

describe('pix Chicago widths', () => {
  test('the table is the bundled font\'s own (regenerate: node scripts/pix-chicago-widths.mjs --write)', () => {
    assert.equal(readFileSync(TABLE_PATH, 'utf-8'), tableModule(readPixChicago()))
  })

  test('a width is the sum of the letters\' advances at the size', () => {
    assert.equal(pixWidth('Nirvana', 84), 472.5)
    assert.equal(pixWidth('Nirvana', 42), 236.25)
    assert.equal(pixWidth('', 84), 0)
    assert.equal(pixWidth('i', 1000), 375)
    assert.equal(pixWidth('\u{1F600}', 1000), 500, 'a character the font lacks counts as its blank box, once')
  })
})

describe('a name is never cut', () => {
  test('lines break only between words', () => {
    assert.equal(pixLines('Nirvana', 84, 480), 1)
    assert.equal(pixLines('Nirvana', 84, 470), Infinity, 'one word that does not fit is not a fit')
    assert.equal(pixLines('David Bowie', 84, 500), 2)
    assert.equal(pixLines('  ', 84, 500), 0)
  })

  test('the artist\'s name: 84 on one line, then smaller, then two lines, then three', () => {
    assert.deepEqual(pixFit('Nirvana', 640, ARTIST_NAME_STEPS), { size: 84, lines: 1 })
    assert.deepEqual(pixFit('David Bowie', 640, ARTIST_NAME_STEPS), { size: 72, lines: 1 })
    const qotsa = pixFit('Queens of the Stone Age', 640, ARTIST_NAME_STEPS)
    assert.deepEqual(qotsa, { size: 50, lines: 2 })
    const long = pixFit('Godspeed You! Black Emperor and the Thee Silver Mt. Zion Memorial Orchestra', 640, ARTIST_NAME_STEPS)
    assert.ok(long.lines <= 3 || long.size === 22)
    // Every name fits its box at the size chosen: no line is wider than the box.
    for (const name of ['Nirvana', 'A Tribe Called Quest', 'Queens of the Stone Age', '!!!', 'Einstürzende Neubauten', 'The Jon Spencer Blues Explosion']) {
      for (const width of [420, 520, 640, 780]) {
        const fit = pixFit(name, width, ARTIST_NAME_STEPS)
        const longest = Math.max(...name.split(/\s+/).map((w) => pixWidth(w, fit.size)))
        assert.ok(longest <= width, `${name} at ${fit.size} in ${width}`)
        assert.equal(pixLines(name, fit.size, width), fit.lines)
      }
    }
  })

  test('a narrower window steps the name down, never up', () => {
    let last = Infinity
    for (const width of [900, 760, 640, 520, 420]) {
      const { size } = pixFit('Queens of the Stone Age', width, ARTIST_NAME_STEPS)
      assert.ok(size <= last)
      last = size
    }
  })

  test('the album title in its 404 px column', () => {
    assert.deepEqual(pixFit('Nevermind', 404, ALBUM_TITLE_STEPS), { size: 44, lines: 1 })
    const ziggy = pixFit('The Rise and Fall of Ziggy Stardust and the Spiders from Mars', 404, ALBUM_TITLE_STEPS)
    assert.ok(ziggy.size >= 16 && ziggy.lines >= 3, JSON.stringify(ziggy))
    assert.equal(pixLines('The Rise and Fall of Ziggy Stardust and the Spiders from Mars', ziggy.size, 404), ziggy.lines)
  })

  test('one word wider than the box at the smallest size still gets a size and a line count', () => {
    const fit = pixFit('Supercalifragilisticexpialidocious', 120, ALBUM_TITLE_STEPS)
    assert.equal(fit.size, 16)
    assert.ok(fit.lines >= 2)
  })
})
