/**
 * The library save's timing (Project Fluidity, 2026-12-02): a change waits 1 s for the changes
 * that come with it, but never more than 2 s in all — while changes kept coming less than a
 * second apart, the old wait restarted forever and nothing was saved (the rig measured an edit
 * waiting 15.9 s; a crash then loses all of it). tools/renderer-rig/scenarios/sustained-edits.mjs
 * measures the real renderer.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { saveDelay, SAVE_DEBOUNCE_MS, SAVE_MAX_WAIT_MS } from '../../renderer/librarySaveTiming.ts'

/** App.tsx's scheduling, replayed on a clock: changes at `at`, returns when each save went out and what it carried. */
function replay(changeTimes: number[]): Array<{ sentAt: number; carried: number[] }> {
  const sends: Array<{ sentAt: number; carried: number[] }> = []
  let pendingSince: number | null = null
  let timerAt: number | null = null
  let carried: number[] = []
  const events = [...changeTimes]
  let now = 0
  while (events.length || timerAt !== null) {
    const next = events.length ? events[0] : Infinity
    if (timerAt !== null && timerAt <= next) {
      now = timerAt
      sends.push({ sentAt: now, carried })
      carried = []
      pendingSince = null
      timerAt = null
      continue
    }
    now = events.shift()!
    if (pendingSince === null) pendingSince = now
    carried.push(now)
    timerAt = now + saveDelay(now, pendingSince)
  }
  return sends
}

describe('library save timing', () => {
  test('one change: saved 1 s later, as before', () => {
    assert.equal(saveDelay(5000, 5000), SAVE_DEBOUNCE_MS)
    assert.deepEqual(replay([0]), [{ sentAt: 1000, carried: [0] }])
  })

  test('changes 400 ms apart for 15 s: a save at least every 2 s, no change waits longer than 2 s', () => {
    const changes = Array.from({ length: 38 }, (_, i) => i * 400)
    const sends = replay(changes)
    assert.ok(sends.length >= 7, `${sends.length} saves`)
    for (const s of sends) for (const c of s.carried) assert.ok(s.sentAt - c <= SAVE_MAX_WAIT_MS, `a change at ${c} waited until ${s.sentAt}`)
    assert.deepEqual(sends.flatMap((s) => s.carried), changes, 'every change is in exactly one save, in order')
  })

  test('changes 1.5 s apart: each saved 1 s later (the wait never stretches)', () => {
    const sends = replay([0, 1500, 3000])
    assert.deepEqual(sends.map((s) => s.sentAt), [1000, 2500, 4000])
  })

  test('App.tsx schedules with it and the quit flush resets it', () => {
    const app = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'App.tsx'), 'utf-8')
    assert.match(app, /librarySaveRef\.current = setTimeout\(fire, saveDelay\(now, savePendingSince\.current\)\)/)
    assert.match(app, /saveTimerFire\.current = null\n\s*savePendingSince\.current = null/)
  })
})
