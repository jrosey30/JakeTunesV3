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
    for (const bands of [[5, 3, 2, 1, 3, 2, 1, 0, -2, -4], [0, 0, 0, 0, 0, 2, 4, 5, 6, 6]]) for (const preamp of [0, -2, 3]) {
      const eq = { enabled: true, preamp, bands }
      near(curvePeakDb(F, bands) + preamp - eqRoomDb(eq, F) + MASTER_OVER_DB, 0, 1e-9)
    }
  })

  it('takes nothing when there is room already, and nothing at all with the EQ off', () => {
    assert.equal(eqRoomDb({ enabled: true, preamp: -12, bands: [5, 3, 0, 0, 0, 0, 0, 0, 0, 0] }, F), 0)
    assert.equal(eqRoomDb({ enabled: false, preamp: 6, bands: [6, 6, 6, 6, 6, 6, 6, 6, 6, 6] }, F), 0)
  })

  it('is part of the preamp, the one place the level is set', () => {
    const eq = readFileSync(join(import.meta.dirname, '../../renderer/audio/eq.ts'), 'utf-8')
    assert.match(eq, /currentSettings\.preamp - eqRoomDb\(currentSettings, EQ_BAND_FREQUENCIES\)/)
    assert.equal(eq.match(/preampNode\.gain\.value = /g)?.length, 2)
  })
})
