/** The EQ's boost has somewhere to go (2027-01-01): 12 of 22 songs clipped at full volume through a mild curve. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { curvePeakDb, eqRoomDb, MASTER_OVER_DB } from '../../renderer/audio/eqRoom.ts'

const F = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
const flat = new Array(10).fill(0)
const near = (a: number, b: number, by = 0.03) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`)

describe('the room the EQ needs', () => {
  it('knows the loudest point of a curve: one band is its own gain, neighbours add up', () => {
    near(curvePeakDb(F, [0, 0, 0, 0, 0, 6, 0, 0, 0, 0]), 6)
    // The phone measures the same Deep curve at 6.17 dB (SafetyLimiterTests.swift).
    near(curvePeakDb(F, [5, 3, 2, 1, 3, 2, 1, 0, -2, -4]), 6.17)
    assert.equal(curvePeakDb(F, flat), 0)
    assert.equal(curvePeakDb(F, flat.map(() => -3)), 0)
  })

  it('a full-scale tone at that point, with a loud master’s overs, lands on the top and not past it', () => {
    for (const bands of [[5, 3, 2, 1, 3, 2, 1, 0, -2, -4], [0, 0, 0, 0, 0, 2, 4, 5, 6, 6]]) for (const preamp of [0, -2]) {
      const eq = { enabled: true, preamp, bands }
      near(curvePeakDb(F, bands) + preamp - eqRoomDb(eq, F) + MASTER_OVER_DB, 0, 1e-9)
    }
  })

  it('a preamp turned up is asking for louder, and is louder by that much', () => {
    const level = (preamp: number): number => preamp - eqRoomDb({ enabled: true, preamp, bands: [1, 1, 0, -1, 0, 1, 2, 1, 0, 2] }, F)
    near(level(3) - level(0), 3, 1e-9)
    near(level(-2), level(0), 1e-9)
  })

  it('a flat curve takes nothing, and a hair of boost only a hair', () => {
    assert.equal(eqRoomDb({ enabled: true, preamp: 0, bands: flat }, F), 0)
    assert.ok(eqRoomDb({ enabled: true, preamp: 0, bands: flat.map((_, i) => (i === 5 ? 0.2 : 0)) }, F) < 0.5)
  })

  it('a change glides, so it never jumps in the middle of a song', () => {
    const eq = readFileSync(join(import.meta.dirname, '../../renderer/audio/eq.ts'), 'utf-8')
    const apply = eq.slice(eq.indexOf('function applySettings'), eq.indexOf('export function setEqSettings'))
    assert.equal(apply.match(/glide\(/g)?.length, 2)
    assert.doesNotMatch(apply, /gain\.value =/)
  })

  it('takes nothing when there is room already, and nothing at all with the EQ off', () => {
    assert.equal(eqRoomDb({ enabled: true, preamp: -12, bands: [5, 3, 0, 0, 0, 0, 0, 0, 0, 0] }, F), 0)
    assert.equal(eqRoomDb({ enabled: false, preamp: 6, bands: [6, 6, 6, 6, 6, 6, 6, 6, 6, 6] }, F), 0)
  })

  it('is part of the preamp, the one place the level is set', () => {
    const eq = readFileSync(join(import.meta.dirname, '../../renderer/audio/eq.ts'), 'utf-8')
    assert.match(eq, /currentSettings\.preamp : 0\) - eqRoomDb\(currentSettings, EQ_BAND_FREQUENCIES, /)
    assert.match(eq, /glide\(preampNode\.gain, Math\.pow\(10, preampDb \/ 20\)\)/)
  })
})
