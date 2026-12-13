// The Radio stations' logos (2026-12-13; Jake: "put the logos in"): one
// bundled SVG for each of the phone's twelve stations, mapped in one place
// (renderer/radioLogos.ts), each a plain drawing.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { RADIO_LINEUP } from '../../common/jaketunes-radio.ts'

const R = join(import.meta.dirname, '..', '..', 'renderer')
const DIR = join(R, 'assets', 'radio-logos')
const map = readFileSync(join(R, 'radioLogos.ts'), 'utf-8')
const imports = new Map([...map.matchAll(/^import (\w+) from '\.\/assets\/radio-logos\/(\d\d)-([\w-]+)\.svg'$/gm)]
  .map((m) => [m[1], { channel: Number(m[2]), id: m[3], file: `${m[2]}-${m[3]}.svg` }]))
const entries = [...map.matchAll(/^ {2}'([\w-]+)': (\w+),$/gm)].map((m) => ({ id: m[1], v: m[2] }))

describe('Radio logos', () => {
  it('every station on the phone\'s twelve has a logo file, at its own channel', () => {
    const files = new Set(readdirSync(DIR))
    for (const s of RADIO_LINEUP) {
      const file = `${String(s.channel).padStart(2, '0')}-${s.id}.svg`
      assert.ok(files.has(file), `${s.name}: ${file}`)
      const e = entries.find((x) => x.id === s.id)
      assert.ok(e, `${s.id} is in the map`)
      assert.deepEqual(imports.get(e.v), { channel: s.channel, id: s.id, file }, `${s.id} maps to its own file`)
    }
  })

  it('the map and the folder hold no extra ids', () => {
    const ids = RADIO_LINEUP.map((s) => s.id).sort()
    assert.deepEqual(entries.map((e) => e.id).sort(), ids)
    assert.equal(imports.size, ids.length)
    assert.equal(readdirSync(DIR).filter((f) => f.endsWith('.svg')).length, ids.length)
  })

  for (const f of readdirSync(DIR).filter((x) => x.endsWith('.svg'))) {
    it(`${f} is a plain drawing: no script, no outside link, no embedded picture`, () => {
      const svg = readFileSync(join(DIR, f), 'utf-8')
      assert.match(svg, /^<svg\b/)
      assert.doesNotMatch(svg, /<script/i)
      assert.doesNotMatch(svg, /<image\b/i)
      assert.doesNotMatch(svg, /<foreignObject/i)
      assert.doesNotMatch(svg, /\son\w+\s*=/i, 'no event handlers')
      // Only same-file references (#id); nothing that reaches outside.
      for (const m of svg.matchAll(/(?:xlink:)?href\s*=\s*["']([^"']*)["']/gi)) assert.match(m[1], /^#/, `${f}: ${m[1]}`)
      assert.doesNotMatch(svg, /url\(\s*["']?(?!#)/i, 'url() only to #ids')
      assert.doesNotMatch(svg, /@import|https?:\/\/(?!www\.w3\.org\/)/i)
    })
  }
})
