import assert from 'node:assert/strict'
import test from 'node:test'
import { makePair } from '../../renderer/samples/pairAudio.ts'

const rate = 44_100
const cue = { songStart: 0.125, sourceStart: 0.25, seconds: 0.5, speed: 1.25 }

async function read(blob: Blob) {
  const bytes = Buffer.from(await blob.arrayBuffer())
  assert.equal(blob.type, 'audio/wav')
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8)
  assert.equal(bytes.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(bytes.readUInt16LE(20), 1)
  assert.equal(bytes.readUInt16LE(22), 2)
  assert.equal(bytes.readUInt32LE(24), rate)
  assert.equal(bytes.readUInt16LE(34), 16)
  assert.equal(bytes.readUInt32LE(40), bytes.length - 44)
  return bytes.subarray(44)
}

test('matched WAVs use the two cue points and native speeds, with the original first and a frame-exact gap', async () => {
  const song = new Float32Array(rate)
  const source = new Float32Array(rate)
  song[Math.round(cue.songStart * rate) + 850] = 0.25
  source[Math.round(cue.sourceStart * rate) + 910] = -0.5
  const pair = makePair([song], [source, source.map(v => -v * 0.5)], cue)
  const [s, original, both] = await Promise.all([read(pair.song), read(pair.source), read(pair.both)])
  assert.equal(s.length, 4 * rate * cue.seconds)
  assert.equal(original.length, 4 * Math.round(rate * cue.seconds * cue.speed))
  assert.equal(s.readInt16LE(850 * 4), 8192)
  assert.equal(s.readInt16LE(850 * 4 + 2), 8192)
  assert.equal(original.readInt16LE(910 * 4), -16384)
  assert.equal(original.readInt16LE(910 * 4 + 2), 8192)
  assert.equal(pair.gap, 0.2)
  assert.deepEqual(both, Buffer.concat([original, Buffer.alloc(pair.gap * rate * 4), s]))
  assert.equal(pair.songPeaks.length, 320)
  assert.equal(pair.sourcePeaks.length, 320)
  assert.equal(pair.songPeaks[Math.floor(850 * 320 / (s.length / 4))], 1)
  assert.equal(pair.sourcePeaks[Math.floor(910 * 320 / (original.length / 4))], 1)
})

test('edges fade to silence and the output saturates without mutating samples or amplifying silence', async () => {
  const song = new Float32Array(rate).fill(1.2)
  const pair = makePair([song, song.map(v => -v)], [new Float32Array(rate)], cue)
  const s = await read(pair.song)
  assert.equal(s.readUInt32LE(0), 0)
  assert.equal(s.readUInt32LE(s.length - 4), 0)
  assert.ok(s.readInt16LE(4) > 0 && s.readInt16LE(4) < 1000)
  assert.equal(s.readInt16LE(4000), 32767)
  assert.equal(s.readInt16LE(4002), -32768)
  assert.ok(song.every(v => v > 1))
  assert.ok(pair.sourcePeaks.every(p => p === 0))
})

test('never pads, wraps or guesses a missing portion of either recording', () => {
  const one = [new Float32Array(rate)]
  for (const change of [{ sourceStart: -1 }, { songStart: NaN }, { speed: 0 }, { speed: 2 },
    { songStart: 0.51 }, { seconds: Infinity }, { seconds: 0 }]) {
    assert.throws(() => makePair(one, one, { ...cue, ...change }), RangeError)
  }
  assert.throws(() => makePair([], one, cue), RangeError)
  assert.throws(() => makePair(one, [...one, new Float32Array(50)], cue), RangeError)
  assert.doesNotThrow(() => makePair(one, one, { ...cue, songStart: 0.5, sourceStart: 0.375 }))
})

test('the walkthrough fits a turntable edit to the song before playing it in context', async () => {
  const source = Float32Array.from({ length: rate }, (_, i) => 0.6 * Math.sin(2 * Math.PI * 400 * i / rate))
  for (const speed of [1.25, 0.8, 1.015, 0.985]) {
    const pair = makePair([new Float32Array(rate)], [source], { ...cue, speed })
    const [s, original, edited, show] = await Promise.all([pair.song, pair.source, pair.fitted, pair.show].map(read))
    assert.equal(edited.length, s.length)
    const gap = Buffer.alloc(pair.gap * rate * 4)
    assert.deepEqual(show, Buffer.concat([original, gap, edited, gap, s]))
    let cycles = 0
    for (let i = 4; i < edited.length; i += 4) {
      if (edited.readInt16LE(i - 4) <= 0 && edited.readInt16LE(i) > 0) cycles++
    }
    assert.ok(Math.abs(cycles - 400 * cue.seconds * speed) <= 1)
    assert.equal(Math.max(...pair.fittedPeaks), 1)
  }
})

test('a close speed match plays the original and the song only once each', () => {
  const track = [new Float32Array(rate)]
  for (const speed of [1, 1.014, 0.986]) {
    const pair = makePair(track, track, { ...cue, speed })
    assert.equal(pair.show, pair.both)
    assert.equal(pair.fitted.size, pair.song.size)
  }
})
