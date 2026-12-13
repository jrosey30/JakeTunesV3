/**
 * Full Sets remember where Jake left off (2026-12-13; Jake: "full sets have no
 * memory of where i left off"). The rules are pure (common/fullset-resume.ts);
 * the renderer hook only feeds them what the player says and carries out what
 * they answer. These tests pin the rules, and that an ordinary song never gets
 * a seek, a save or a clear.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  planResume, isNearEnd, shouldSaveNow, newResumeTracker, stepResume, flushResume,
  parseFullSetPositions, withSpot, resumeLine, cleanSpot,
  RESUME_BACKUP_MS, NEAR_END_MS, SAVE_EVERY_MS,
  type ResumeObservation, type ResumeTracker, type ResumeEffect, type SavedSpot,
} from '../../common/fullset-resume.ts'

const HOUR = 3_600_000
const spot = (positionMs: number, durationMs = 2 * HOUR): SavedSpot => ({ positionMs, durationMs, savedAt: '2026-12-13T00:00:00.000Z' })

describe('planResume: where a Full Set starts', () => {
  it('nothing saved: from the top', () => {
    assert.deepEqual(planResume({ saved: null, durationMs: 2 * HOUR }), { startMs: 0, clear: false })
  })
  it('a saved spot: 3 seconds before it', () => {
    assert.equal(RESUME_BACKUP_MS, 3000)
    assert.deepEqual(planResume({ saved: spot(41 * 60_000 + 12_000), durationMs: 2 * HOUR }), { startMs: 41 * 60_000 + 9_000, clear: false })
  })
  it('a spot in the first 3 seconds: the top, never negative', () => {
    assert.deepEqual(planResume({ saved: spot(2_000), durationMs: 2 * HOUR }), { startMs: 0, clear: false })
  })
  it('a spot in the last 30 seconds: the top, and the spot is cleared', () => {
    assert.equal(NEAR_END_MS, 30_000)
    assert.deepEqual(planResume({ saved: spot(2 * HOUR - 29_000), durationMs: 2 * HOUR }), { startMs: 0, clear: true })
    assert.deepEqual(planResume({ saved: spot(2 * HOUR - 30_000), durationMs: 2 * HOUR }), { startMs: 0, clear: true })
  })
  it('a spot past the end (the file was re-cut shorter): the top, cleared', () => {
    assert.deepEqual(planResume({ saved: spot(3 * HOUR), durationMs: 2 * HOUR }), { startMs: 0, clear: true })
  })
  it('duration not known yet: the saved duration decides the near end', () => {
    assert.deepEqual(planResume({ saved: spot(HOUR - 10_000, HOUR), durationMs: 0 }), { startMs: 0, clear: true })
    assert.deepEqual(planResume({ saved: spot(HOUR / 2, HOUR), durationMs: 0 }), { startMs: HOUR / 2 - 3000, clear: false })
  })
  it('an explicit start (a cue, or Start from the beginning) wins over the saved spot', () => {
    assert.deepEqual(planResume({ saved: spot(HOUR), durationMs: 2 * HOUR, explicitStartMs: 0 }), { startMs: 0, clear: false })
    assert.deepEqual(planResume({ saved: spot(HOUR), durationMs: 2 * HOUR, explicitStartMs: 600_000 }), { startMs: 600_000, clear: false })
    assert.deepEqual(planResume({ saved: null, durationMs: 2 * HOUR, explicitStartMs: 600_000 }), { startMs: 600_000, clear: false })
  })
})

describe('isNearEnd / shouldSaveNow', () => {
  it('near end means within the last 30 seconds of a known length', () => {
    assert.equal(isNearEnd(HOUR - 30_000, HOUR), true)
    assert.equal(isNearEnd(HOUR - 30_001, HOUR), false)
    assert.equal(isNearEnd(HOUR, HOUR), true)
    assert.equal(isNearEnd(10_000, 0), false, 'an unknown length is never the end')
  })
  it('saves at most every 10 seconds', () => {
    assert.equal(SAVE_EVERY_MS, 10_000)
    assert.equal(shouldSaveNow(null, 5), true)
    assert.equal(shouldSaveNow(1_000, 10_999), false)
    assert.equal(shouldSaveNow(1_000, 11_000), true)
  })
})

// ── The tracker ─────────────────────────────────────────────────────────────

interface Step { obs: Partial<ResumeObservation>; saved?: SavedSpot | null; explicit?: number | null }
function run(steps: Step[], start: ResumeTracker = newResumeTracker()): { tracker: ResumeTracker; effects: ResumeEffect[][]; consumed: boolean[] } {
  let tracker = start
  const effects: ResumeEffect[][] = []
  const consumed: boolean[] = []
  for (const s of steps) {
    const obs: ResumeObservation = { trackId: null, isFullSet: false, isPlaying: false, positionMs: 0, durationMs: 0, nowMs: 0, ...s.obs }
    const r = stepResume(tracker, obs, { saved: s.saved ?? null, explicitStartMs: s.explicit ?? null })
    tracker = r.tracker
    effects.push(r.effects)
    consumed.push(r.consumedExplicit)
  }
  return { tracker, effects, consumed }
}
const SET = 77
const set = (o: Partial<ResumeObservation>): Partial<ResumeObservation> => ({ trackId: SET, isFullSet: true, durationMs: 2 * HOUR, ...o })
const song = (id: number, o: Partial<ResumeObservation>): Partial<ResumeObservation> => ({ trackId: id, isFullSet: false, durationMs: 200_000, ...o })

describe('stepResume: ordinary songs behave exactly as before', () => {
  it('no seek, no save, no clear for a song, whatever happens to it', () => {
    const { effects } = run([
      { obs: song(1, { isPlaying: true, positionMs: 0, nowMs: 0 }), saved: spot(50_000) },
      { obs: song(1, { isPlaying: true, positionMs: 12_000, nowMs: 12_000 }) },
      { obs: song(1, { isPlaying: true, positionMs: 25_000, nowMs: 25_000 }) },
      { obs: song(1, { isPlaying: false, positionMs: 25_000, nowMs: 26_000 }) },
      { obs: song(1, { isPlaying: true, positionMs: 190_000, nowMs: 30_000 }) },
      { obs: song(2, { isPlaying: true, positionMs: 0, nowMs: 31_000 }), explicit: 0 },
      { obs: { trackId: null, nowMs: 32_000 } },
    ])
    assert.deepEqual(effects.flat(), [])
  })
  it('an explicit request is never consumed by a song', () => {
    const { consumed } = run([{ obs: song(1, { isPlaying: true, nowMs: 0 }), explicit: 0 }])
    assert.deepEqual(consumed, [false])
  })
  it('flush on quit says nothing for a song', () => {
    const { tracker } = run([{ obs: song(1, { isPlaying: true, positionMs: 60_000, nowMs: 0 }) }])
    assert.deepEqual(flushResume(tracker), [])
  })
})

describe('stepResume: a Full Set', () => {
  it('starting with a saved spot seeks 3 s before it, once', () => {
    const { effects } = run([
      { obs: set({ isPlaying: true, positionMs: 0, nowMs: 0 }), saved: spot(HOUR) },
      { obs: set({ isPlaying: true, positionMs: 100, nowMs: 100 }), saved: spot(HOUR) },
    ])
    assert.deepEqual(effects[0], [{ kind: 'seek', trackId: SET, positionMs: HOUR - 3000 }])
    assert.deepEqual(effects[1], [])
  })
  it('waits for a known length before it seeks', () => {
    const { effects } = run([
      { obs: set({ isPlaying: true, positionMs: 0, durationMs: 0, nowMs: 0 }), saved: spot(HOUR) },
      { obs: set({ isPlaying: true, positionMs: 0, durationMs: 2 * HOUR, nowMs: 50 }), saved: spot(HOUR) },
    ])
    assert.deepEqual(effects[0], [])
    assert.deepEqual(effects[1], [{ kind: 'seek', trackId: SET, positionMs: HOUR - 3000 }])
  })
  it('never saves the 0:00 the player reports before the seek lands', () => {
    const { effects } = run([
      { obs: set({ isPlaying: true, positionMs: 0, nowMs: 0 }), saved: spot(HOUR) },
      { obs: set({ isPlaying: true, positionMs: 400, nowMs: 11_000 }) },
      { obs: song(5, { isPlaying: true, positionMs: 0, nowMs: 12_000 }) },
    ])
    assert.deepEqual(effects.flat().filter((e) => e.kind !== 'seek'), [])
  })
  it('once landed, saves every 10 s while playing, on pause, and on switching away', () => {
    const { effects } = run([
      { obs: set({ isPlaying: true, positionMs: 0, nowMs: 0 }), saved: spot(HOUR) },
      { obs: set({ isPlaying: true, positionMs: HOUR - 2900, nowMs: 1_000 }) },   // landed
      { obs: set({ isPlaying: true, positionMs: HOUR + 5_000, nowMs: 9_000 }) },  // < 10 s since landing
      { obs: set({ isPlaying: true, positionMs: HOUR + 7_000, nowMs: 11_000 }) }, // 10 s
      { obs: set({ isPlaying: false, positionMs: HOUR + 8_000, nowMs: 12_000 }) }, // pause
      { obs: set({ isPlaying: true, positionMs: HOUR + 8_000, nowMs: 13_000 }) },
      { obs: set({ isPlaying: true, positionMs: HOUR + 9_000, nowMs: 14_000 }) },
      { obs: song(5, { isPlaying: true, positionMs: 0, nowMs: 15_000 }) },        // switch
    ])
    const saves = effects.map((e) => e.filter((x) => x.kind === 'save').map((x) => (x as { positionMs: number }).positionMs))
    assert.deepEqual(saves, [[], [], [], [HOUR + 7_000], [HOUR + 8_000], [], [], [HOUR + 9_000]])
  })
  it('a fresh set with nothing saved starts at the top and saves as it goes', () => {
    const { effects } = run([
      { obs: set({ isPlaying: true, positionMs: 0, nowMs: 0 }) },
      { obs: set({ isPlaying: true, positionMs: 10_000, nowMs: 10_000 }) },
    ])
    assert.deepEqual(effects[0].filter((e) => e.kind === 'seek'), [])
    assert.deepEqual(effects[1], [{ kind: 'save', trackId: SET, positionMs: 10_000, durationMs: 2 * HOUR }])
  })
  it('the last 30 seconds clear the spot, once, and leaving then saves nothing', () => {
    const { effects } = run([
      { obs: set({ isPlaying: true, positionMs: 0, nowMs: 0 }) },
      { obs: set({ isPlaying: true, positionMs: 2 * HOUR - 29_000, nowMs: 1_000 }) },
      { obs: set({ isPlaying: true, positionMs: 2 * HOUR - 10_000, nowMs: 20_000 }) },
      { obs: song(5, { isPlaying: true, nowMs: 30_000 }) },
    ])
    assert.deepEqual(effects[1], [{ kind: 'clear', trackId: SET }])
    assert.deepEqual(effects[2], [])
    assert.deepEqual(effects[3], [])
  })
  it('a saved spot already near the end is cleared on start', () => {
    const { effects } = run([{ obs: set({ isPlaying: true, positionMs: 0, nowMs: 0 }), saved: spot(2 * HOUR - 5_000) }])
    assert.deepEqual(effects[0], [{ kind: 'clear', trackId: SET }])
  })
  it('an explicit start wins over the saved spot and is consumed', () => {
    const r = run([{ obs: set({ isPlaying: true, positionMs: 0, nowMs: 0 }), saved: spot(HOUR), explicit: 0 }])
    assert.deepEqual(r.effects[0], [])
    assert.deepEqual(r.consumed, [true])
  })
  it('Start from the beginning on the set that is already current seeks it to 0:00', () => {
    const r = run([
      { obs: set({ isPlaying: true, positionMs: 0, nowMs: 0 }) },
      { obs: set({ isPlaying: true, positionMs: 600_000, nowMs: 1_000 }) },
      { obs: set({ isPlaying: false, positionMs: 600_000, nowMs: 2_000 }), explicit: 0 },
    ])
    assert.deepEqual(r.effects[2].filter((e) => e.kind === 'seek'), [{ kind: 'seek', trackId: SET, positionMs: 0 }])
    assert.deepEqual(r.consumed, [false, false, true])
  })
  it('the paused launch restore is left to the restore: no seek, no save of the 0:00 before it lands', () => {
    const { effects } = run([
      { obs: set({ isPlaying: false, positionMs: HOUR, nowMs: 0 }), saved: spot(HOUR) },   // RESTORE_PLAYBACK
      { obs: set({ isPlaying: true, positionMs: 0, nowMs: 60_000 }) },                      // play: PLAY_TRACK at 0
      { obs: set({ isPlaying: true, positionMs: 200, nowMs: 60_500 }) },
      { obs: set({ isPlaying: true, positionMs: HOUR + 100, nowMs: 61_000 }) },              // the restore's seek landed
      { obs: set({ isPlaying: true, positionMs: HOUR + 10_100, nowMs: 71_000 }) },
    ])
    assert.deepEqual(effects.slice(0, 4).flat(), [])
    assert.deepEqual(effects[4], [{ kind: 'save', trackId: SET, positionMs: HOUR + 10_100, durationMs: 2 * HOUR }])
  })
  it('a set already well under way when it is first recognised is adopted, never seeked', () => {
    const { effects } = run([
      { obs: { trackId: SET, isFullSet: false, isPlaying: true, positionMs: 30_000, durationMs: 2 * HOUR, nowMs: 0 } },
      { obs: set({ isPlaying: true, positionMs: 31_000, nowMs: 1_000 }), saved: spot(HOUR) },
    ])
    assert.deepEqual(effects.flat().filter((e) => e.kind === 'seek'), [])
  })
  it('a seek that never lands stops holding saves after 15 seconds', () => {
    const { effects } = run([
      { obs: set({ isPlaying: true, positionMs: 0, nowMs: 0 }), saved: spot(HOUR) },
      { obs: set({ isPlaying: true, positionMs: 14_000, nowMs: 14_000 }) },
      { obs: set({ isPlaying: true, positionMs: 15_000, nowMs: 15_000 }) },
      { obs: set({ isPlaying: true, positionMs: 25_000, nowMs: 25_000 }) },
    ])
    assert.deepEqual(effects[1], [])
    assert.deepEqual(effects[3], [{ kind: 'save', trackId: SET, positionMs: 25_000, durationMs: 2 * HOUR }])
  })
  it('flush on quit saves where it is; near the end it was already cleared on the way in', () => {
    const a = run([
      { obs: set({ isPlaying: true, positionMs: 0, nowMs: 0 }) },
      { obs: set({ isPlaying: true, positionMs: 500_000, nowMs: 4_000 }) },
    ])
    assert.deepEqual(flushResume(a.tracker), [{ kind: 'save', trackId: SET, positionMs: 500_000, durationMs: 2 * HOUR }])
    const b = run([
      { obs: set({ isPlaying: true, positionMs: 0, nowMs: 0 }) },
      { obs: set({ isPlaying: true, positionMs: 2 * HOUR - 1_000, nowMs: 4_000 }) },
    ])
    assert.deepEqual(b.effects[1], [{ kind: 'clear', trackId: SET }])
    assert.deepEqual(flushResume(b.tracker), [])
  })
})

describe('the file: parse, update, the quiet line', () => {
  it('garbage reads as empty; bad rows are dropped', () => {
    assert.deepEqual(parseFullSetPositions(null), { version: 1, spots: {} })
    assert.deepEqual(parseFullSetPositions('x'), { version: 1, spots: {} })
    const p = parseFullSetPositions({ version: 1, spots: { '7': spot(1000), x: spot(5), '8': { positionMs: -1, durationMs: 5, savedAt: 'a' }, '9': { positionMs: 'a' } } })
    assert.deepEqual(Object.keys(p.spots), ['7'])
  })
  it('cleanSpot takes only finite non-negative numbers', () => {
    assert.equal(cleanSpot({ positionMs: NaN, durationMs: 1, savedAt: 'x' }), null)
    assert.deepEqual(cleanSpot({ positionMs: 1000.4, durationMs: 2000, savedAt: 'x' }), { positionMs: 1000, durationMs: 2000, savedAt: 'x' })
  })
  it('withSpot sets and clears by merged track id, without touching the input', () => {
    const a = parseFullSetPositions(null)
    const b = withSpot(a, 7, spot(1000))
    assert.deepEqual(a.spots, {})
    assert.deepEqual(b.spots['7'], spot(1000))
    const c = withSpot(b, 7, null)
    assert.deepEqual(c.spots, {})
    assert.equal(withSpot(c, 7, null), c, 'clearing what is not there changes nothing')
  })
  it('the quiet line names the song and the time', () => {
    const cues = [{ startMs: 0, title: 'Nutshell' }, { startMs: 2_400_000, title: 'Rooster (Live)' }]
    assert.equal(resumeLine(spot(41 * 60_000 + 12_000), cues, (t) => t.replace(/ \(Live\)$/, '')), 'Paused in ‘Rooster’ · 41:12')
    assert.equal(resumeLine(spot(HOUR + 65_000), cues), 'Paused in ‘Rooster (Live)’ · 1:01:05')
    assert.equal(resumeLine(spot(5_000), []), 'Paused at 0:05')
  })
})
