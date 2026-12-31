/**
 * Which music Jake chooses (Brief 278): the rule, the state machine and what may be written down.
 *
 * `Player` below does to its state what PlaybackContext's reducer and useAudio do to theirs (the last
 * describe pins the lines it copies), and hands every state to the tracker as the watcher does.
 * Every song here is made up.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  actEvent, cleanListenEvent, createListeningTracker, deliberate, foundIn, listenEvent,
  CAUSES, type ListenRecord, type PlayerStep, type StartNote,
} from '../../common/listening-context.ts'

const SRC = join(import.meta.dirname, '../..')
const DUR = 200

class Player {
  n = 0
  got: ListenRecord[] = []
  tracker = createListeningTracker(() => `00000000-0000-4000-8000-${String(++this.n).padStart(12, '0')}`)
  now = Date.parse('2030-01-01T12:00:00Z')
  s: PlayerStep = { at: 0, id: null, playing: false, pos: 0, dur: 0, queue: [], index: -1, shuffle: false, repeat: 'off', plays: [], crossfade: 0 }
  constructor() { this.look() }

  look(): void { this.got.push(...this.tracker.step({ ...this.s, at: this.now })) }
  set(o: Partial<PlayerStep>): void { this.s = { ...this.s, ...o }; this.look() }

  // ── what the app does ──
  playTrack(id: number, queue: { id: number }[], index: number): void {
    this.set({ id, playing: true, pos: 0, dur: 0, queue, index, plays: [] })
    this.now += 50
    this.set({ dur: DUR })
  }
  /** Seconds of music, ten looks a second. */
  hear(sec: number): void {
    for (let i = 0; i < Math.round(sec * 10); i++) { this.now += 100; this.set({ pos: this.s.pos + 0.1 }) }
  }
  wait(ms: number): void { this.now += ms }
  /** The song runs out and the player moves on by itself. */
  runOut(): void {
    this.hear(this.s.dur - this.s.pos - 0.05)
    this.now += 60
    if (this.s.repeat === 'one') { this.set({ pos: 0.02 }); return }
    let i = this.s.index + 1
    if (i >= this.s.queue.length) {
      if (this.s.repeat !== 'all') { this.set({ id: null, playing: false, pos: 0, dur: 0 }); return }
      i = 0
    }
    this.set({ id: this.s.queue[i]!.id, index: i, playing: true, pos: 0.05, dur: DUR, plays: [] })
  }
  next(): void { this.playTrack(this.s.queue[this.s.index + 1]!.id, this.s.queue, this.s.index + 1) }
  pause(): void { this.set({ playing: false }) }
  resume(): void { this.set({ playing: true }) }
  playNext(...ids: number[]): void {
    const q = [...this.s.queue]
    q.splice(this.s.index + 1, 0, ...ids.map((id) => ({ id })))
    this.set({ queue: q })
  }
  addToQueue(...ids: number[]): void { this.set({ queue: [...this.s.queue, ...ids.map((id) => ({ id }))] }) }

  // ── what he does, with the note a handler leaves ──
  tap(id: number, queue: { id: number }[], o: Omit<StartNote, 'id'> = {}): void {
    this.tracker.start({ id, ...o }, this.now)
    this.playTrack(id, queue, queue.findIndex((t) => t.id === id))
  }
  pressNext(): void { this.tracker.control('next', this.now); this.next() }
  quit(): ListenRecord[] { this.got.push(...this.tracker.flush()); return this.got }
}

const list = (...ids: number[]): { id: number }[] => ids.map((id) => ({ id }))
const near = (a: number | undefined, b: number, slack = 0.6): void => assert.ok(a !== undefined && Math.abs(a - b) <= slack, `${a} is not about ${b}`)
const all = (p: Player): Record<number, ListenRecord> => Object.fromEntries(p.quit().map((r) => [r.id, r]))

describe('what counts as choosing', () => {
  test('a tap, a queue tap, a replay, or an entry he put there; nothing else', () => {
    for (const cause of CAUSES) {
      assert.equal(deliberate({ cause }), cause === 'tap' || cause === 'queue-tap' || cause === 'replay', cause)
      assert.equal(deliberate({ cause, hand: true }), true, `${cause} by hand`)
    }
  })
})

describe('why a song started', () => {
  test('a tap in Songs, then the list runs on by itself', () => {
    const p = new Player()
    const began = p.now
    p.tap(1, list(1, 2, 3), { sel: 'song', from: 'songs' })
    p.runOut(); p.runOut(); p.hear(30)
    const [a, b, c] = p.quit()
    assert.equal(a!.startedAt, began, 'the time it started, not the time it was written')
    assert.deepEqual([a!.id, a!.cause, a!.sel, a!.from, a!.end], [1, 'tap', 'song', 'songs', 'finished'])
    near(a!.heard, DUR)
    near(a!.dur, DUR, 0)
    assert.equal(a!.seek, undefined)
    assert.deepEqual([b!.id, b!.cause, b!.end, b!.prev], [2, 'advance', 'finished', 1])
    assert.deepEqual([c!.id, c!.cause, c!.end], [3, 'advance', 'interrupted'])
    near(c!.heard, 30)
    assert.ok(a!.pick && a!.pick === b!.pick && b!.pick === c!.pick, 'one tap, one pick')
    assert.equal(new Set([a!.occ, b!.occ, c!.occ]).size, 3)
    assert.equal(a!.run, c!.run)
    assert.deepEqual(p.got.map(deliberate), [true, false, false])
  })

  test('an album picked: seven songs later it is still that pick, and only the first was chosen', () => {
    const p = new Player()
    p.tap(11, list(11, 12, 13, 14, 15, 16, 17), { sel: 'album', from: 'album' })
    for (let i = 0; i < 6; i++) p.runOut()
    const r = all(p)
    assert.deepEqual([r[17]!.cause, r[17]!.sel, r[17]!.pick === r[11]!.pick], ['advance', 'album', true])
    assert.deepEqual(p.got.filter(deliberate).map((x) => x.id), [11])
  })

  test('a search result', () => {
    const p = new Player()
    p.tap(5, list(4, 5, 6), { sel: 'song', from: 'search' })
    assert.deepEqual([all(p)[5]!.cause, p.got[0]!.from], ['tap', 'search'])
  })

  test('a row of Up Next: his choice, and the songs after it go back to the first pick', () => {
    const p = new Player()
    const q = list(1, 2, 3, 4)
    p.tap(1, q, { sel: 'playlist', selId: 'pl-1', from: 'playlist' })
    p.hear(20)
    p.tap(3, q, { cause: 'queue-tap', sel: 'queue', from: 'queue' })
    p.runOut()
    const r = all(p)
    assert.equal(r[1]!.end, 'replaced')
    assert.deepEqual([r[3]!.cause, r[3]!.sel, deliberate(r[3]!)], ['queue-tap', 'queue', true])
    assert.notEqual(r[3]!.pick, r[1]!.pick)
    assert.deepEqual([r[4]!.cause, r[4]!.sel, r[4]!.selId, r[4]!.pick], ['advance', 'playlist', 'pl-1', r[1]!.pick])
  })

  test('the same song again is a replay, and it is its own record', () => {
    const p = new Player()
    p.tap(1, list(1, 2), { sel: 'song' })
    p.hear(50)
    p.tap(1, list(1, 2), { sel: 'song' })
    p.hear(5)
    assert.deepEqual(p.quit().map((r) => [r.id, r.cause, r.end]), [[1, 'tap', 'replaced'], [1, 'replay', 'interrupted']])
  })

  test('a Shuffle button: the app picked the song', () => {
    const p = new Player()
    p.tap(3, list(3, 1, 2), { cause: 'shuffle', sel: 'album' })
    p.runOut()
    assert.deepEqual(p.quit().map((r) => [r.cause, deliberate(r)]), [['shuffle', false], ['advance', false]])
  })

  test('shuffle on: the tap is his, the songs after it are not', () => {
    const p = new Player()
    p.set({ shuffle: true })
    p.tap(2, list(2, 9, 4), { sel: 'song', from: 'songs' })
    p.runOut()
    const r = all(p)
    assert.deepEqual([r[2]!.cause, r[2]!.shuf, r[9]!.cause, r[9]!.shuf], ['tap', true, 'advance', true])
  })

  test('Next and Previous', () => {
    const p = new Player()
    p.tap(1, list(1, 2, 3), { sel: 'song' })
    p.hear(20); p.pressNext(); p.hear(4)
    p.tracker.control('previous', p.now)
    p.playTrack(1, p.s.queue, 0)
    p.hear(1)
    assert.deepEqual(p.quit().map((r) => [r.id, r.cause, r.end]), [[1, 'tap', 'skip'], [2, 'next', 'previous'], [1, 'previous', 'interrupted']])
    near(p.got[0]!.heard, 20)
  })

  test('repeat one: each time round is a record, and only the first was chosen', () => {
    const p = new Player()
    p.set({ repeat: 'one' })
    p.tap(1, list(1, 2), { sel: 'song', from: 'songs' })
    p.runOut(); p.runOut(); p.hear(10)
    const got = p.quit()
    assert.deepEqual(got.map((r) => [r.id, r.cause, r.end, r.rep]), [[1, 'tap', 'finished', 'one'], [1, 'repeat', 'finished', 'one'], [1, 'repeat', 'interrupted', 'one']])
    near(got[1]!.heard, DUR)
    assert.equal(got[1]!.seek, undefined)
    assert.equal(got[1]!.pick, got[0]!.pick)
  })

  test('repeat all: round to the top, one song or many', () => {
    const p = new Player()
    p.set({ repeat: 'all' })
    p.tap(1, list(1, 2), { sel: 'song' })
    p.runOut(); p.runOut()
    assert.deepEqual(p.quit().map((r) => [r.id, r.cause]), [[1, 'tap'], [2, 'advance'], [1, 'repeat']])
    const one = new Player()
    one.set({ repeat: 'all' })
    one.tap(1, list(1), { sel: 'song' })
    one.runOut()
    assert.deepEqual(one.quit().map((r) => [r.id, r.cause, r.end]), [[1, 'tap', 'finished'], [1, 'repeat', 'interrupted']])
  })

  test('a start nobody noted, in the middle of a song, is unknown and never a tap', () => {
    const p = new Player()
    p.tap(1, list(1, 2, 3), { sel: 'song' })
    p.hear(40)
    p.next()                                  // the next in the queue, but the song had not ended
    p.hear(5)
    p.playTrack(77, list(77, 78), 0)          // a whole new queue
    p.runOut()
    const r = all(p)
    assert.deepEqual([r[2]!.cause, r[1]!.end], ['unknown', 'unknown'])
    assert.deepEqual([r[77]!.cause, r[77]!.sel, r[77]!.pick], ['unknown', undefined, undefined])
    assert.deepEqual([r[78]!.cause, r[78]!.pick], ['advance', undefined])
  })

  test('the end of a song, but not the next one in the queue: unknown', () => {
    const p = new Player()
    p.tap(1, list(1, 2, 3), { sel: 'song' })
    p.hear(DUR - 0.2)
    p.set({ id: 3, index: 2, pos: 0, dur: DUR, plays: [] })
    const r = all(p)
    assert.deepEqual([r[1]!.end, r[3]!.cause], ['finished', 'unknown'])
  })

  test('a note about another song is dropped, and the start is unknown even at a natural end', () => {
    const p = new Player()
    p.tap(1, list(1, 2, 3), { sel: 'song' })
    p.hear(DUR - 1)
    p.tracker.start({ id: 99, sel: 'album' }, p.now)
    p.runOut()
    p.runOut()
    const r = all(p)
    assert.deepEqual([r[2]!.cause, r[3]!.cause], ['unknown', 'advance'])
  })

  test('a note that waited too long is not used', () => {
    const p = new Player()
    p.tracker.start({ id: 1, sel: 'song' }, p.now)
    p.wait(6000)
    p.playTrack(1, list(1), 0)
    assert.equal(all(p)[1]!.cause, 'unknown')
  })

  test('the app starts a song by itself (DJ Mode, a Year in Review card): never a tap', () => {
    const p = new Player()
    p.tap(50, list(50, 51), { cause: 'auto', sel: 'mix', from: 'year-in-review' })
    p.hear(12)
    p.tap(60, list(60), { cause: 'auto', sel: 'mix', from: 'year-in-review' })
    const r = all(p)
    assert.deepEqual([r[50]!.cause, r[50]!.from, r[60]!.cause], ['unknown', 'year-in-review', 'unknown'])
    assert.equal(p.got.some(deliberate), false)
  })

  test('DJ Mode talks between two songs: the set runs on by itself', () => {
    const p = new Player()
    const q = list(1, 2)
    p.tap(1, q, { cause: 'auto', sel: 'mix', from: 'dj' })
    p.hear(DUR - 0.05)
    p.set({ playing: false })
    p.wait(9000)
    p.tap(2, q, { cause: 'auto' })
    const r = all(p)
    assert.deepEqual([r[1]!.end, r[2]!.cause, r[2]!.from, r[2]!.pick === r[1]!.pick], ['finished', 'advance', 'dj', true])
  })
})

describe('songs he put in Up Next himself', () => {
  test('Play Next: his when it comes, once, and then the list goes on as before', () => {
    const p = new Player()
    p.tap(1, list(1, 2, 3), { sel: 'album', from: 'album' })
    p.hear(5)
    p.tracker.queued({ ids: [40], at: 'next', sel: 'song', from: 'search' })
    p.playNext(40)
    p.runOut(); p.runOut()
    const r = all(p)
    assert.deepEqual([r[40]!.cause, r[40]!.hand, r[40]!.sel, r[40]!.from, deliberate(r[40]!)], ['advance', true, 'song', 'search', true])
    assert.notEqual(r[40]!.pick, r[1]!.pick)
    assert.deepEqual([r[2]!.cause, r[2]!.hand, r[2]!.sel, r[2]!.pick], ['advance', undefined, 'album', r[1]!.pick])
  })

  test('with repeat on, the second time round it is not his again', () => {
    const p = new Player()
    p.set({ repeat: 'all' })
    p.tap(1, list(1), { sel: 'song' })
    p.tracker.queued({ ids: [40], at: 'end', sel: 'song' })
    p.addToQueue(40)
    p.runOut(); p.runOut(); p.runOut()
    assert.deepEqual(p.quit().map((r) => [r.id, r.cause, r.hand ?? false]), [[1, 'tap', false], [40, 'advance', true], [1, 'repeat', false], [40, 'advance', false]])
  })

  test('Next onto it is still his', () => {
    const p = new Player()
    p.tap(1, list(1, 2), { sel: 'song' })
    p.tracker.queued({ ids: [40], at: 'next', sel: 'song' })
    p.playNext(40)
    p.pressNext()
    assert.deepEqual([all(p)[40]!.cause, p.got.at(-1)!.hand], ['next', true])
  })

  test('the same song twice, one of them his: each keeps its own story', () => {
    const p = new Player()
    p.tap(1, list(1, 2, 3), { sel: 'album' })
    p.tracker.queued({ ids: [3], at: 'next', sel: 'song' })
    p.playNext(3)                               // 1, [3], 2, 3
    p.runOut(); p.runOut(); p.runOut()
    assert.deepEqual(p.quit().map((r) => [r.id, r.cause, r.hand ?? false]), [[1, 'tap', false], [3, 'advance', true], [2, 'advance', false], [3, 'advance', false]])
  })

  test('two copies from different places, then the queue is shuffled: unknown', () => {
    const p = new Player()
    p.tap(1, list(1, 2, 3, 4), { sel: 'album' })
    p.tracker.queued({ ids: [3], at: 'end', sel: 'song' })
    p.addToQueue(3)
    p.set({ queue: list(1, 3, 4, 3, 2) })
    p.runOut(); p.runOut()
    const [, first, other] = p.quit()
    assert.deepEqual([first!.id, first!.cause, first!.hand], [3, 'unknown', undefined])
    assert.deepEqual([other!.id, other!.cause], [4, 'advance'])
  })

  test('taking a song out, or moving one, leaves the others who they were', () => {
    const p = new Player()
    p.tap(1, list(1, 2, 3), { sel: 'album' })
    p.tracker.queued({ ids: [40, 41], at: 'end', sel: 'song' })
    p.addToQueue(40, 41)                        // 1 2 3 40 41
    p.set({ queue: list(1, 3, 40, 41) })        // 2 taken out
    p.set({ queue: list(1, 40, 3, 41) })        // 40 moved up
    p.runOut(); p.runOut(); p.runOut()
    assert.deepEqual(p.quit().map((r) => [r.id, r.hand ?? false]), [[1, false], [40, true], [3, false], [41, true]])
  })

  test('a record queued whole is one choice', () => {
    const p = new Player()
    p.tap(1, list(1), { sel: 'song' })
    p.tracker.queued({ ids: [20, 21], at: 'end', sel: 'album' })
    p.addToQueue(20, 21)
    p.runOut(); p.runOut()
    const r = all(p)
    assert.deepEqual([r[20]!.hand, r[20]!.sel, r[21]!.hand, r[21]!.sel, r[20]!.pick === r[21]!.pick], [true, 'album', undefined, 'album', true])
  })

  test('songs that came into the queue with no note are nobody\'s', () => {
    const p = new Player()
    p.tap(1, list(1), { sel: 'song' })
    p.addToQueue(30)
    p.runOut()
    const r = all(p)
    assert.deepEqual([r[30]!.cause, r[30]!.hand, r[30]!.pick, r[30]!.sel], ['advance', undefined, undefined, undefined])
  })

  test('a new pick forgets what was queued before', () => {
    const p = new Player()
    p.tap(1, list(1, 2), { sel: 'song' })
    p.tracker.queued({ ids: [40], at: 'next', sel: 'song' })
    p.playNext(40)
    p.tap(7, list(7, 8), { sel: 'album' })
    p.runOut()
    assert.deepEqual([all(p)[8]!.hand, p.got.at(-1)!.sel], [undefined, 'album'])
  })
})

describe('how it ended, and what was heard', () => {
  test('dragged to the end: finished, but only seconds of it sounded', () => {
    const p = new Player()
    p.tap(1, list(1, 2), { sel: 'song' })
    p.hear(10)
    p.now += 100; p.set({ pos: DUR - 5 })
    p.runOut()
    const r = all(p)[1]!
    assert.deepEqual([r.end, r.seek], ['finished', true])
    near(r.heard, 15)
    near(r.pos, DUR)
  })

  test('back and forth: every second that sounded, and the needle where it was', () => {
    const p = new Player()
    p.tap(1, list(1), { sel: 'song' })
    p.hear(60)
    p.now += 100; p.set({ pos: 20 })
    p.hear(10)
    const r = p.quit()[0]!
    near(r.heard, 70); near(r.pos, 30)
    assert.equal(r.seek, true)
  })

  test('paused: nothing is added; dragged while paused: it is a move of his', () => {
    const p = new Player()
    p.tap(1, list(1), { sel: 'song' })
    p.hear(10); p.pause(); p.wait(60_000); p.look(); p.resume(); p.hear(10)
    near(p.quit()[0]!.heard, 20)
    assert.equal(p.got[0]!.seek, undefined)
    const q = new Player()
    q.tap(1, list(1), { sel: 'song' })
    q.hear(10); q.pause(); q.wait(60_000); q.set({ pos: 90 })
    const r = q.quit()[0]!
    near(r.heard, 10)
    assert.deepEqual([r.seek, r.end], [true, 'stop'])
  })

  test('the player stopped looking for a while (a long hitch): the time is not made up', () => {
    const p = new Player()
    p.tap(1, list(1), { sel: 'song' })
    p.hear(10); p.now += 60_000; p.set({ pos: p.s.pos + 60 })
    near(p.quit()[0]!.heard, 10)
  })

  test('the last song runs out: finished. The song is taken away: not', () => {
    const p = new Player()
    p.tap(1, list(1), { sel: 'song' })
    p.runOut()
    assert.deepEqual(p.got.map((r) => r.end), ['finished'])
    assert.deepEqual(p.quit().length, 1, 'closed once')
    for (const [why, want] of [['interrupted', 'interrupted'], [null, 'unknown'], ['tape', 'tape']] as const) {
      const q = new Player()
      q.tap(1, list(1), { sel: 'song' })
      q.hear(30)
      if (why) q.tracker.ending(why, q.now)
      q.set({ id: null, playing: false, pos: 0, dur: 0 })
      assert.equal(q.got[0]!.end, want)
    }
  })

  test('a tape turns over: the first side ends as a tape does', () => {
    const p = new Player()
    p.tap(1, list(1, 2), { sel: 'tape', from: 'mix' })
    p.hear(30)
    p.tracker.ending('tape', p.now)
    p.set({ id: 2, index: 1, pos: 0, dur: 0 })
    assert.deepEqual(p.quit().map((r) => [r.end, r.cause]), [['tape', 'tap'], ['interrupted', 'advance']])
  })

  test('the app paused it for a call and then closed', () => {
    const p = new Player()
    p.tap(1, list(1), { sel: 'song' })
    p.hear(30); p.tracker.autoPause(); p.pause()
    assert.equal(p.quit()[0]!.end, 'interrupted')
  })

  test('crossfade: the old song finished, the new one counts from the moment it came in', () => {
    const p = new Player()
    p.set({ crossfade: 6 })
    p.tap(1, list(1, 2, 3), { sel: 'album' })
    p.hear(DUR - 6)
    const began = p.now
    p.now += 50; p.set({ pos: 0.05, dur: 150 })          // the clock is already the new song's
    p.hear(6)
    p.set({ id: 2, index: 1, plays: [] })
    p.hear(10)
    const [a, b] = p.quit()
    assert.deepEqual([a!.end, a!.seek], ['finished', undefined])
    near(a!.heard, DUR - 6); near(a!.dur, DUR, 0)
    assert.deepEqual([b!.cause, b!.dur], ['advance', 150])
    near(b!.heard, 16)
    assert.ok(Math.abs(b!.startedAt - began) < 200)
  })

  test('crossfade on, and he goes back to the start near the end: a move of his', () => {
    const p = new Player()
    p.set({ crossfade: 6 })
    p.tap(1, list(1, 2), { sel: 'song' })
    p.hear(DUR - 5)
    p.now += 100; p.set({ pos: 0 })
    p.hear(30)
    const r = p.quit()[0]!
    assert.equal(r.seek, true)
    near(r.heard, DUR + 25)
  })
})

describe('crossfade on, in the middle of a song', () => {
  test('back to the start, then another song: a move of his, and not an end', () => {
    const p = new Player()
    p.set({ crossfade: 6 })
    p.tap(1, list(1, 2), { sel: 'song' })
    p.hear(90)
    p.now += 100; p.set({ pos: 0 })
    p.hear(3)
    p.tap(2, list(1, 2), { sel: 'song' })
    assert.deepEqual([p.got[0]!.end, p.got[0]!.seek], ['replaced', true])
    near(p.got[0]!.heard, 93)
  })
})

describe('put back by the launch, and sittings', () => {
  test('a song put back and never played writes nothing', () => {
    const p = new Player()
    p.set({ id: 1, queue: list(1, 2), index: 0, pos: 80, dur: DUR })
    p.look()
    assert.deepEqual(p.quit(), [])
  })

  test('Play on it: resumed, not chosen, and going back to his place is not a move of his', () => {
    const p = new Player()
    p.set({ id: 1, queue: list(1, 2), index: 0, pos: 80, dur: DUR })
    p.wait(60_000)
    p.playTrack(1, p.s.queue, 0)
    p.now += 200; p.set({ pos: 80 })
    p.runOut(); p.hear(3)
    const [a, b] = p.quit()
    assert.deepEqual([a!.cause, a!.sel, a!.pick, a!.seek, a!.end], ['resume', undefined, undefined, undefined, 'finished'])
    near(a!.heard, 120)
    assert.equal(b!.cause, 'advance')
  })

  test('a stuck song started again by the player is the same playback', () => {
    const p = new Player()
    p.tap(1, list(1, 2), { sel: 'song' })
    p.hear(50)
    p.playTrack(1, p.s.queue, 0)
    p.now += 200; p.set({ pos: 50 })
    p.hear(10)
    const got = p.quit()
    assert.equal(got.length, 1)
    assert.deepEqual([got[0]!.cause, got[0]!.seek], ['tap', undefined])
    near(got[0]!.heard, 60)
  })

  test('half an hour without music is a new sitting', () => {
    const p = new Player()
    p.tap(1, list(1, 2), { sel: 'song' })
    p.hear(10); p.pause(); p.wait(29 * 60_000); p.resume(); p.hear(1)
    p.pause(); p.wait(31 * 60_000); p.resume(); p.hear(5)
    p.pause(); p.wait(31 * 60_000)
    p.tap(2, list(1, 2), { sel: 'song' })
    const got = p.quit()
    assert.deepEqual(got.map((r) => [r.id, r.cause, r.end]), [[1, 'tap', 'stop'], [1, 'resume', 'replaced'], [2, 'tap', 'interrupted']])
    assert.equal(new Set(got.map((r) => r.run)).size, 3)
  })

  test('made-up ids are never recorded', () => {
    const p = new Player()
    p.tap(-5, list(-5, 2), { sel: 'song' })
    p.runOut()
    assert.deepEqual(p.quit().map((r) => r.id), [2])
  })

  test('song 0 is a song: it is recorded like any other', () => {
    const p = new Player()
    p.tap(0, list(0, 2), { sel: 'song' })
    p.hear(5)
    p.quit()
    assert.deepEqual(p.got.map((r) => [r.id, r.cause]), [[0, 'tap']])
  })
})

describe('what may be written down', () => {
  const rec: ListenRecord = {
    startedAt: Date.parse('2030-01-01T12:00:00Z'), occ: '00000000-0000-4000-8000-00000000000a', id: 5, sel: 'playlist', selId: 'pl-1', from: 'playlist',
    cause: 'tap', pick: '00000000-0000-4000-8000-00000000000b', end: 'skip', dur: 200, heard: 12.34, pos: 12.34, run: '00000000-0000-4000-8000-00000000000c',
  }
  test('a record comes out whole', () => {
    const e = cleanListenEvent(listenEvent(rec))!
    assert.equal(e.t, '2030-01-01T12:00:00.000Z')
    const { startedAt: _t, ...want } = rec
    assert.deepEqual(e.detail, { v: 1, ...want, heard: 12.3, pos: 12.3 })
  })
  test('unknown words and keys are left out; a title is never an id', () => {
    const e = cleanListenEvent({ ...listenEvent(rec), detail: { ...listenEvent(rec).detail, sel: 'mood', selId: 'A Made Up Album', cause: 'guess', end: 7, title: 'X', words: 'y', heard: -4, prev: 'z' } })!
    assert.deepEqual([e.detail['cause'], e.detail['end']], ['unknown', 'unknown'])
    for (const k of ['sel', 'selId', 'title', 'words', 'heard', 'prev']) assert.equal(k in e.detail, false, k)
  })
  test('no playback id, no song, another kind: nothing', () => {
    const d = listenEvent(rec)
    for (const bad of [null, {}, { ...d, kind: 'play' }, { ...d, name: 'listen.other' }, { ...d, t: 'soon' }, { ...d, detail: { ...d.detail, occ: 'x' } }, { ...d, detail: { ...d.detail, id: -3 } }]) {
      assert.equal(cleanListenEvent(bad), null)
    }
    assert.equal(cleanListenEvent({ ...d, detail: { ...d.detail, id: 0 } })!.detail['id'], 0)
  })
  test('what he did by hand', () => {
    assert.deepEqual(cleanListenEvent(actEvent('star', 5, 0, { from: 'songs' }))!.detail, { v: 1, act: 'star', id: 5, from: 'songs' })
    assert.deepEqual(cleanListenEvent(actEvent('star', 0, 0, { from: 'songs' }))!.detail, { v: 1, act: 'star', id: 0, from: 'songs' })
    assert.deepEqual(cleanListenEvent(actEvent('remove', 7, 0, { from: 'playlist', undo: true }))!.detail, { v: 1, act: 'remove', id: 7, from: 'playlist', undo: true })
    // A store record's id is its artist and title: never written.
    assert.equal(cleanListenEvent({ t: new Date(0).toISOString(), kind: 'listen', name: 'listen.act', detail: { v: 1, act: 'save', id: 'song:nirvana:polly' } }), null)
    assert.doesNotMatch(readFileSync(join(SRC, 'renderer/views/RecordStoreView.tsx'), 'utf8'), /noteAct/)
    assert.equal(cleanListenEvent({ ...actEvent('star', 5, 0), detail: { v: 1, act: 'like', id: 5 } }), null)
  })
  test('where a list is, from its key alone', () => {
    const at = (k: string, s = false): string | undefined => foundIn(k, s)
    assert.deepEqual(['songs', 'album:x|y', 'playlist:pl-1', 'smart:recent', 'smart:top-1000', 'smart:listen-more-weekly', 'smart:ipod-list-1', 'ipod-playlist:1:2', 'genres:a||', 'other'].map((k) => at(k)),
      ['songs', 'album', 'playlist', 'playlist', 'top1000', 'weekly', 'ipod', 'ipod', 'genre', undefined])
    assert.equal(at('songs', true), 'search')
  })
})

describe('what it counts on in the protected player', () => {
  const context = readFileSync(join(SRC, 'renderer/context/PlaybackContext.tsx'), 'utf8')
  const audio = readFileSync(join(SRC, 'renderer/hooks/useAudio.ts'), 'utf8')
  test('recentlyPlayed is a new array on every PLAY_TRACK and on nothing else', () => {
    assert.match(context, /const rp = \[action\.track\.id, \.\.\.state\.recentlyPlayed/)
    assert.deepEqual(context.match(/^\s+recentlyPlayed: .*$/gm)?.map((l) => l.trim()), ['recentlyPlayed: number[]', 'recentlyPlayed: [],', 'recentlyPlayed: rp,'])
  })
  test('Play Next goes after the song that plays, Add to Up Next at the end', () => {
    assert.match(context, /case 'PLAY_NEXT': \{\s*const insertAt = state\.queueIndex \+ 1/)
    assert.match(context, /case 'ADD_TO_QUEUE': \{\s*const newQueue = \[\.\.\.state\.queue, \.\.\.action\.tracks\]/)
  })
  test('the two lines that count a play and a skip are as they were', () => {
    assert.equal(audio.match(/window\.electronAPI\.recordSkip\?\.\(\{ title: s\.nowPlaying\.title, artist: s\.nowPlaying\.artist, pct: Math\.round\(completionFrac \* 100\) \}\)/g)?.length, 1)
    assert.equal(audio.match(/window\.electronAPI\.recordPlay\?\.\(\{ title: track\.title, artist: track\.artist, album: track\.album, genre: track\.genre, pct: 100 \}\)/g)?.length, 1)
    for (const f of [audio, context]) assert.doesNotMatch(f, /listening-context|renderer\/listening|\.\.\/listening'|noteStart/)
  })
})
