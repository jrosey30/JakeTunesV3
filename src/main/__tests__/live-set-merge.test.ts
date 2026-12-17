/**
 * The merge, end to end: real ffmpeg decode, the real concat, the real ALAC
 * encode and the real tagger, then the finished file decoded back and compared.
 * The seam functions have their own tests; none of them would have seen the
 * blip audit's findings of 2026-11-05, which all live in how the merge uses them:
 * encoder padding copied into the show (holes up to 22.9 ms at 90 joins), every
 * marker 8.000 s early in 8 shows, 24 crossfades the recording never asked for,
 * and 62-71% of every moov being zeros. Nor the review's: soft song edges still
 * notching the join, and a marker in the middle of an overlap the next song had
 * already taken over.
 *
 * Sources are synthetic with known lengths, so "the song's real frames" is a
 * fact here and not a reading of the same code under test.
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addSmpb, setSampleTotal } from './m4a-itunsmpb.ts'
import { bufferRmsDb, mixSeam } from '../live-set-seams.ts'

// `electron` -> a stub whose app root is the repo, so platform.ts's tag step
// runs the real core/tag_writer.py, as the headless merger does.
register('../../../scripts/concert/electron-hooks.mjs', import.meta.url)
const { mergeLiveSet, fullSetFileName } = await import('../live-set-merge.ts')
const { convertAudio, TAG_PYTHON_CMD } = await import('../platform.ts')

const RATE = 44100
const FRAME = 4
const FFMPEG_MISSING = (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0 || spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status !== 0) && 'ffmpeg or ffprobe is not on PATH'
// The merge refuses a file the tagger didn't name, so with no mutagen every merge would fail.
const NO_TAGGER = spawnSync(TAG_PYTHON_CMD, ['-c', 'import mutagen'], { stdio: 'ignore' }).status !== 0 && 'no Python with mutagen here'
const SKIP = FFMPEG_MISSING || NO_TAGGER

/** A deterministic bed of filtered noise: nothing repeats, so a misplaced
 *  sample can't compare equal by luck. `gain` is per frame. */
function bed(frames: number, seed: number, amp: number, gain: (frame: number) => number = () => 1): Buffer {
  const b = Buffer.alloc(frames * FRAME)
  let s = (seed * 2654435761) >>> 0
  const white = (): number => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2147483648 - 1 }
  let l = 0, r = 0
  const norm = (amp * 32767) / 0.164
  for (let i = 0; i < frames; i++) {
    l = 0.85 * l + 0.15 * white()
    r = 0.85 * r + 0.15 * white()
    const g = gain(i)
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l * g * norm / 32767)) * 32767), i * FRAME)
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r * g * norm / 32767)) * 32767), i * FRAME + 2)
  }
  return b
}

function encode(dir: string, name: string, pcm: Buffer, args: string[], rate = RATE): string {
  const raw = join(dir, `${name}.pcm`)
  const out = join(dir, name)
  writeFileSync(raw, pcm)
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 's16le', '-ar', String(rate), '-ac', '2', '-i', raw, ...args, out])
  rmSync(raw)
  return out
}
const AAC = ['-c:a', 'aac', '-b:a', '256k']
const FLAC = ['-c:a', 'flac']

/** The engine's own decode arguments. What a song's samples "are". */
function decode(path: string): Buffer {
  return execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', path, '-map', '0:a:0', '-ac', '2', '-ar', String(RATE), '-sample_fmt', 's16', '-f', 's16le', '-'], { maxBuffer: 2 ** 30 })
}

/** The same samples as a plain 16-bit stereo WAV. */
function wav(pcm: Buffer): Buffer {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0, 'latin1')
  h.writeUInt32LE(36 + pcm.length, 4)
  h.write('WAVEfmt ', 8, 'latin1')
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20)
  h.writeUInt16LE(2, 22)
  h.writeUInt32LE(RATE, 24)
  h.writeUInt32LE(RATE * FRAME, 28)
  h.writeUInt16LE(FRAME, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36, 'latin1')
  h.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([h, pcm])
}

/**
 * A decoder that leaves the encoder's padding in, whichever ffmpeg is installed: up to
 * 8.1 the real one did, 9.1 cuts it itself. `leavePadding` writes what the decoder answers
 * for a source (the song, then silence); while `work` runs, an `ffmpeg` ahead of the real
 * one on PATH hands that over, and every other call goes to the real ffmpeg. If the merge
 * ever stops asking this way it gets the source's own audio, and the test fails.
 */
function leavePadding(source: string, song: Buffer, paddingFrames: number): void {
  writeFileSync(`${source}.decoded.wav`, wav(Buffer.concat([song, Buffer.alloc(paddingFrames * FRAME)])))
}
async function withPaddingDecoder<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const real = execFileSync('/bin/sh', ['-c', 'command -v ffmpeg'], { encoding: 'utf8' }).trim()
  const bin = mkdtempSync(join(dir, 'bin-'))
  writeFileSync(join(bin, 'ffmpeg'), `#!/bin/sh
for out; do :; done
if [ "$2" = -i ] && [ -f "$3.decoded.wav" ]; then exec cp "$3.decoded.wav" "$out"; fi
exec "${real}" "$@"
`, { mode: 0o755 })
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  try {
    return await work()
  } finally {
    process.env.PATH = path
  }
}

async function merge(dir: string, sources: Array<{ path: string; frames: number }>) {
  const inputs = sources.map((s, i) => ({ id: i + 1, title: `Song ${i + 1}`, artist: 'Test Band', absPath: s.path, durationMs: (s.frames / RATE) * 1000 }))
  return mergeLiveSet(inputs, { name: 'Test Show', artist: 'Test Band' }, join(dir, 'scratch'), () => undefined)
}

const msOf = (frames: number): number => Math.round((frames / RATE) * 1000)

/** What the merge says while it works, for the things that only go in the log. */
async function warningsDuring<T>(work: () => Promise<T>): Promise<{ result: T; warnings: string[] }> {
  const warnings: string[] = []
  const original = console.warn
  console.warn = (...args: unknown[]): void => { warnings.push(args.join(' ')) }
  try {
    return { result: await work(), warnings }
  } finally {
    console.warn = original
  }
}

function assertSameBytes(actual: Buffer, expected: Buffer, label: string): void {
  assert.equal(actual.length / FRAME, expected.length / FRAME, `${label}: frame count`)
  if (actual.equals(expected)) return
  let i = 0
  while (actual[i] === expected[i]) i++
  assert.fail(`${label}: first different byte in frame ${Math.floor(i / FRAME)}`)
}

/** Every 1 ms against the median level: the deepest drop anywhere in the show. */
function deepestHoleDb(pcm: Buffer): { db: number; atMs: number } {
  const win = 44
  const levels: number[] = []
  for (let f = 0; f + win <= pcm.length / FRAME; f += win) {
    let acc = 0
    for (let i = 0; i < win; i++) {
      const l = pcm.readInt16LE((f + i) * FRAME), r = pcm.readInt16LE((f + i) * FRAME + 2)
      acc += l * l + r * r
    }
    levels.push(10 * Math.log10(Math.max(acc / (win * 2), 1e-3)))
  }
  const med = [...levels].sort((a, b) => a - b)[Math.floor(levels.length / 2)]
  let worst = 0, at = 0
  levels.forEach((v, i) => { if (v - med < worst) { worst = v - med; at = i } })
  return { db: worst, atMs: at }
}

/** Top-level and moov-level layout of an m4a. */
function atomMap(file: Buffer): { top: string[]; padding: string[]; firstChunk: number; mdat: number; moovEnd: number } {
  const padding: string[] = []
  const top: string[] = []
  let firstChunk = -1, mdat = -1, moovEnd = -1
  const walk = (start: number, end: number, path: string): void => {
    let pos = start
    while (pos + 8 <= end) {
      const size = file.readUInt32BE(pos)
      if (size < 8 || pos + size > end) return
      const name = file.toString('latin1', pos + 4, pos + 8)
      const here = path ? `${path}/${name}` : name
      if (!path) top.push(name)
      if (name === 'moov' && !path) moovEnd = pos + size
      if (name === 'mdat' && !path) mdat = pos
      if (path && (name === 'free' || name === 'skip')) padding.push(`${here}:${size}`)
      if (name === 'stco' && firstChunk < 0) firstChunk = file.readUInt32BE(pos + 16)
      if (['moov', 'udta', 'trak', 'mdia', 'minf', 'stbl'].includes(name)) walk(pos + 8, pos + size, here)
      if (name === 'meta') walk(pos + 12, pos + size, here)
      pos += size
    }
  }
  walk(0, file.length, '')
  return { top, padding, firstChunk, mdat, moovEnd }
}

// The real encoder and the real decoder. Up to ffmpeg 8.1 the decode runs past each song and
// the merge cuts it; 9.1 stops at the song by itself. The show is the same either way. The
// clamp has its own tests below, with padding no ffmpeg can take away.
describe('mergeLiveSet, ffmpeg-made AAC', { skip: SKIP }, () => {
  let dir = ''
  let result: Awaited<ReturnType<typeof merge>>
  let merged: Buffer
  let expected: Buffer
  const real = [881764, 926100, 970000]

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'jt-merge-aac-'))
    const sources = real.map((frames, i) => ({ path: encode(dir, `song${i}.m4a`, bed(frames, 11 + i, 0.1), AAC), frames }))
    const decoded = sources.map((s) => decode(s.path))
    decoded.forEach((d, i) => assert.ok(d.length / FRAME >= real[i], `fixture: song ${i} decodes whole (${d.length / FRAME} vs ${real[i]})`))
    expected = Buffer.concat(decoded.map((d, i) => d.subarray(0, real[i] * FRAME)))
    result = await merge(dir, sources)
    merged = decode(result.mergedPath)
  })
  after(() => { rmSync(dir, { recursive: true, force: true }) })

  test('no hole anywhere in the show', () => {
    const hole = deepestHoleDb(merged)
    assert.ok(hole.db > -20, `${hole.db.toFixed(1)} dB under the show's level at ${hole.atMs} ms`)
  })

  test('the show is exactly the songs, bit for bit, and only their real frames', () => {
    assertSameBytes(merged, expected, 'merged audio')
    assert.equal(result.totalDurationMs, msOf(real[0] + real[1] + real[2]))
  })

  test('markers land on each song\'s real first frame', () => {
    assert.deepEqual(result.cues.map((c) => c.startMs), [0, msOf(real[0]), msOf(real[0] + real[1])])
    assert.deepEqual(result.cues.map((c) => c.durationMs), [msOf(real[0]), msOf(real[0] + real[1]) - msOf(real[0]), result.totalDurationMs - msOf(real[0] + real[1])])
  })
})

describe('mergeLiveSet, sources that declare their own length', { skip: SKIP }, () => {
  const framesB = 882000
  /** One recording cut into two songs, so the join has no hole or click of its own to close. */
  const cutInTwo = (frames: number, seed: number): [Buffer, Buffer] => {
    const tape = bed(frames + framesB, seed, 0.1)
    return [tape.subarray(0, frames * FRAME), tape.subarray(frames * FRAME)]
  }

  test('the sample table decides where the song ends: the padding after it never reaches the show', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-table-'))
    try {
      const frames = 881764
      const [song, next] = cutInTwo(frames, 25)
      const a = encode(dir, 'a.m4a', song, AAC)
      setSampleTotal(a, 1024 + frames)
      leavePadding(a, song, 924)
      const b = encode(dir, 'b.flac', next, FLAC)
      const result = await withPaddingDecoder(dir, () => merge(dir, [{ path: a, frames }, { path: b, frames: framesB }]))
      assertSameBytes(decode(result.mergedPath), Buffer.concat([song, next]), 'merged audio')
      assert.deepEqual(result.cues.map((c) => c.startMs), [0, msOf(frames)])
      assert.equal(result.totalDurationMs, msOf(frames + framesB))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('iTunes AAC: the iTunSMPB count decides where the song ends', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-smpb-'))
    try {
      const frames = 881764
      const song = bed(frames, 21, 0.1)
      const a = encode(dir, 'a.m4a', song, AAC)
      // Not the sample table's answer: only the tag can say this count.
      const declared = frames - 777
      setSampleTotal(a, 1024 + frames)
      addSmpb(a, 1024, 777 + 924, declared)
      leavePadding(a, song, 924)
      const result = await withPaddingDecoder(dir, () => merge(dir, [{ path: a, frames }]))
      assertSameBytes(decode(result.mergedPath), song.subarray(0, declared * FRAME), 'merged audio')
      assert.equal(result.totalDurationMs, msOf(declared))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a song at another sample rate is clamped at the merge\'s rate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-rate-'))
    try {
      const frames48k = 960000 + 100
      const real = Math.round((frames48k * RATE) / 48000)
      const a = encode(dir, 'a.m4a', bed(frames48k, 31, 0.1), [...AAC, '-ar', '48000'], 48000)
      setSampleTotal(a, 1024 + frames48k)
      // What a decode to 44.1k is: the song at the merge's rate, then the padding.
      const [song, next] = cutInTwo(real, 33)
      leavePadding(a, song, 850)
      const b = encode(dir, 'b.flac', next, FLAC)
      const result = await withPaddingDecoder(dir, () => merge(dir, [{ path: a, frames: real }, { path: b, frames: framesB }]))
      assertSameBytes(decode(result.mergedPath), Buffer.concat([song, next]), 'merged audio')
      assert.equal(result.cues[1].startMs, msOf(real))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('lossless songs are not clamped: real silence at a song\'s end stays, and the marker after it is right', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-flac-'))
    try {
      const framesA = 882000 + 2205
      const a = encode(dir, 'a.flac', bed(framesA, 41, 0.1, (f) => (f < 882000 ? 1 : 0)), FLAC)
      const b = encode(dir, 'b.flac', bed(882000, 42, 0.1), FLAC)
      const c = encode(dir, 'c.flac', bed(882000, 43, 0.1), FLAC)
      const result = await merge(dir, [{ path: a, frames: framesA }, { path: b, frames: 882000 }, { path: c, frames: 882000 }])
      assert.deepEqual(result.cues.map((q) => q.startMs), [0, msOf(framesA), msOf(framesA + 882000)])
      assertSameBytes(decode(result.mergedPath), Buffer.concat([decode(a), decode(b), decode(c)]), 'merged audio')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('mergeLiveSet, the overlap rule', { skip: SKIP }, () => {
  test('a tail that drops 14 dB but stays in the room joins plainly, nothing laid over anything', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-false-'))
    try {
      const frames = 882000
      const drop = (f: number): number => {
        const left = (frames - f) / RATE
        return left > 3 ? 1 : left < 1.5 ? 0.2 : 0.2 + 0.8 * ((left - 1.5) / 1.5)
      }
      const a = encode(dir, 'a.flac', bed(frames, 51, 0.1, drop), FLAC)
      const b = encode(dir, 'b.flac', bed(frames, 52, 0.1), FLAC)
      const result = await merge(dir, [{ path: a, frames }, { path: b, frames }])
      assertSameBytes(decode(result.mergedPath), Buffer.concat([decode(a), decode(b)]), 'merged audio')
      assert.equal(result.cues[1].startMs, msOf(frames))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a real fade pair keeps its overlap: the marker sits at the crossover and everything outside it is the sources\' bits', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-fade-'))
    try {
      const frames = 882000
      const out = (f: number): number => {
        const left = (frames - f) / RATE
        return left > 3.5 ? 1 : left < 0.5 ? 0 : (left - 0.5) / 3
      }
      const inn = (f: number): number => {
        const t = f / RATE
        return t > 3.5 ? 1 : t < 0.5 ? 0 : (t - 0.5) / 3
      }
      const a = encode(dir, 'a.flac', bed(frames, 61, 0.1, out), FLAC)
      const b = encode(dir, 'b.flac', bed(frames, 62, 0.1, inn), FLAC)
      const c = encode(dir, 'c.flac', bed(frames, 63, 0.1), FLAC)
      const pa = decode(a), pb = decode(b), pc = decode(c)
      const result = await merge(dir, [{ path: a, frames }, { path: b, frames }, { path: c, frames }])
      const merged = decode(result.mergedPath)

      const overlapTotal = 3 * frames - merged.length / FRAME
      assert.ok(overlapTotal > 0, 'the fades overlapped')
      const overlap = overlapTotal   // only a->b: b runs flat straight into c
      assert.ok(overlap >= 0.6 * RATE && overlap <= 4 * RATE, `overlap ${overlap} frames`)

      const headOfB = frames - overlap
      // Two even fades cross near the middle (see the next tests for uneven ones).
      const middle = msOf(headOfB + Math.floor(overlap / 2))
      assert.ok(Math.abs(result.cues[1].startMs - middle) <= 300, `the marker sits at the crossing: ${result.cues[1].startMs}, middle ${middle}`)
      assert.equal(result.cues[2].startMs, msOf(2 * frames - overlap), 'the next marker is right too')
      assertSameBytes(merged.subarray(0, headOfB * FRAME), pa.subarray(0, headOfB * FRAME), 'before the overlap')
      assertSameBytes(merged.subarray(frames * FRAME), Buffer.concat([pb.subarray(overlap * FRAME), pc]), 'after the overlap')
      // The overlap itself: both fades tapered and summed, lifted toward the quieter of the
      // bodies, each read over the 2 s right outside it.
      const twoSeconds = 2 * RATE * FRAME
      const refDb = Math.min(
        bufferRmsDb(pa.subarray(headOfB * FRAME - twoSeconds, headOfB * FRAME)),
        bufferRmsDb(pb.subarray(overlap * FRAME, overlap * FRAME + twoSeconds)),
      )
      const mixed = mixSeam(pa.subarray(headOfB * FRAME, frames * FRAME), pb.subarray(0, overlap * FRAME), RATE * FRAME, FRAME, refDb)
      assertSameBytes(merged.subarray(headOfB * FRAME, frames * FRAME), mixed, 'the overlap')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('mergeLiveSet, where the marker goes in an overlap', { skip: SKIP }, () => {
  const frames = 882000
  const faded = (depthFrames: number, f: number): number => (f >= depthFrames ? 0 : 1 - f / depthFrames)

  test('a tail faded to nothing under a hard start: the marker is where the overlap starts', async () => {
    // Whole Lotta Love into The Ocean: the middle would land 2 s into the new song.
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-cue-hard-'))
    try {
      const fade = 3 * RATE
      const a = encode(dir, 'a.flac', bed(frames, 81, 0.05, (f) => faded(fade, f - (frames - fade - 22050))), FLAC)
      const b = encode(dir, 'b.flac', bed(frames, 82, 0.2), FLAC)
      const result = await merge(dir, [{ path: a, frames }, { path: b, frames }])
      const overlap = 2 * frames - decode(result.mergedPath).length / FRAME
      assert.ok(overlap > 0.6 * RATE, `it overlapped: ${overlap} frames`)
      assert.equal(result.cues[1].startMs, msOf(frames - overlap))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a hard end over a head fading in from nothing: the marker waits for the head', async () => {
    // The Rain Song into Dazed And Confused: the middle would flip 1.35 s early.
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-cue-late-'))
    try {
      const a = encode(dir, 'a.flac', bed(frames, 83, 0.1), FLAC)
      const silent = RATE / 2, rise = 3 * RATE
      const b = encode(dir, 'b.flac', bed(frames, 84, 0.1, (f) => (f < silent ? 0 : f >= silent + rise ? 1 : (f - silent) / rise)), FLAC)
      const result = await merge(dir, [{ path: a, frames }, { path: b, frames }])
      const overlap = 2 * frames - decode(result.mergedPath).length / FRAME
      assert.ok(overlap > 0.6 * RATE, `it overlapped: ${overlap} frames`)
      const start = msOf(frames - overlap), end = msOf(frames)
      // The head only reaches the tail's level once its fade-in is done, at 3.5 s: past
      // the 4 s cap's middle by far, and within a window or two of it either way.
      assert.ok(result.cues[1].startMs > start + (end - start) * 0.75, `marker ${result.cues[1].startMs} in ${start}..${end}`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('mergeLiveSet, joins that would leave a hole or a click', { skip: SKIP }, () => {
  const frames = 882000
  /** A bed whose edges curve up from nothing over 1-2 ms, as Nassau's songs do. */
  const softBed = (seed: number, tailRamp: number, headRamp: number): Buffer =>
    bed(frames, seed, 0.1, (f) => {
      if (f < headRamp) return (f / headRamp) ** 2
      if (frames - 1 - f < tailRamp) return ((frames - 1 - f) / tailRamp) ** 2
      return 1
    })

  test('soft edges back to back: no notch, and only those few frames differ from the sources', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-soft-'))
    try {
      const a = encode(dir, 'a.flac', softBed(91, 77, 88), FLAC)
      const b = encode(dir, 'b.flac', softBed(92, 88, 77), FLAC)
      const pa = decode(a), pb = decode(b)
      // Around the join only: each song's outer edge is soft too, and that one's real.
      const aroundJoin = (pcm: Buffer, at: number): Buffer => pcm.subarray((at - RATE) * FRAME, (at + RATE) * FRAME)
      const plainHole = deepestHoleDb(aroundJoin(Buffer.concat([pa, pb]), frames))
      assert.ok(plainHole.db < -20, `fixture: a plain join notches ${plainHole.db.toFixed(1)} dB`)

      const result = await merge(dir, [{ path: a, frames }, { path: b, frames }])
      const merged = decode(result.mergedPath)
      const overlap = 2 * frames - merged.length / FRAME
      assert.ok(overlap >= 100 && overlap <= 200, `${overlap} frames in common`)
      const hole = deepestHoleDb(aroundJoin(merged, frames - overlap))
      assert.ok(hole.db > -15, `${hole.db.toFixed(1)} dB under the show's level at ${hole.atMs} ms`)

      assertSameBytes(merged.subarray(0, (frames - overlap) * FRAME), pa.subarray(0, (frames - overlap) * FRAME), 'before the overlap')
      assertSameBytes(merged.subarray(frames * FRAME), pb.subarray(overlap * FRAME), 'after the overlap')
      const sum = Buffer.alloc(overlap * FRAME)
      for (let i = 0; i < overlap * FRAME; i += 2) {
        sum.writeInt16LE(Math.max(-32768, Math.min(32767, pa.readInt16LE((frames - overlap) * FRAME + i) + pb.readInt16LE(i))), i)
      }
      assertSameBytes(merged.subarray((frames - overlap) * FRAME, frames * FRAME), sum, 'the overlap is the two edges, summed')
      assert.equal(result.cues[1].startMs, msOf(frames - overlap + Math.floor(overlap / 2)))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a song the album cut hard: no click, and 2.5 ms is all it costs', async () => {
    // Unplugged 0:03:37: a -20.9 dBFS step, 17 times the local slope.
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-step-'))
    try {
      const sine = (count: number, phase: number): Buffer => {
        const b = Buffer.alloc(count * FRAME)
        for (let i = 0; i < count; i++) {
          const v = Math.round(9000 * Math.sin(2 * Math.PI * 50 * (i / RATE) + phase))
          b.writeInt16LE(v, i * FRAME)
          b.writeInt16LE(v, i * FRAME + 2)
        }
        return b
      }
      // Ends on a crest; the next song starts from zero, 9000 away.
      const tailFrames = 882 * 1000 + 220
      const a = encode(dir, 'a.flac', sine(tailFrames, 0), FLAC)
      const b = encode(dir, 'b.flac', sine(frames, 0), FLAC)
      const pa = decode(a), pb = decode(b)
      const result = await merge(dir, [{ path: a, frames: tailFrames }, { path: b, frames }])
      const merged = decode(result.mergedPath)
      const overlap = tailFrames + frames - merged.length / FRAME
      assert.equal(overlap, 110)
      let worst = 0
      for (let i = (tailFrames - overlap - 5) * FRAME; i < (tailFrames + 5) * FRAME; i += FRAME) {
        worst = Math.max(worst, Math.abs(merged.readInt16LE(i + FRAME) - merged.readInt16LE(i)))
      }
      assert.ok(worst < 200, `steepest step through the join: ${worst}`)
      assertSameBytes(merged.subarray(0, (tailFrames - overlap) * FRAME), pa.subarray(0, (tailFrames - overlap) * FRAME), 'before the ramp')
      assertSameBytes(merged.subarray(tailFrames * FRAME), pb.subarray(overlap * FRAME), 'after the ramp')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('the tape runs through a quiet room, then the band: nothing laid over anything', async () => {
    // Unplugged 0:12:28, which the first version overlapped by 4 s.
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-room-'))
    try {
      const under = Math.pow(10, -28 / 20)
      const a = encode(dir, 'a.flac', bed(frames, 93, 0.12, (f) => {
        const left = (frames - f) / RATE
        return left > 2 ? 1 : left < 0.5 ? under : Math.pow(10, (-28 * (2 - left)) / 1.5 / 20)
      }), FLAC)
      const b = encode(dir, 'b.flac', bed(frames, 94, 0.12, (f) => (f / RATE < 0.3 ? under : 1)), FLAC)
      const result = await merge(dir, [{ path: a, frames }, { path: b, frames }])
      assertSameBytes(decode(result.mergedPath), Buffer.concat([decode(a), decode(b)]), 'merged audio')
      assert.equal(result.cues[1].startMs, msOf(frames))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('mergeLiveSet, what it only says in the log', { skip: SKIP }, () => {
  /** A song that fades out and in as deep as any real pair, if anyone were measuring it. */
  const fading = (frames: number, seed: number): Buffer => bed(frames, seed, 0.1, (f) => {
    const fromEdge = Math.min(f, frames - 1 - f) / RATE
    return fromEdge >= 4 ? 1 : Math.pow(10, (-60 * (4 - fromEdge)) / 4 / 20)
  })

  test('a song of 16 s or less: the joins beside it are not measured, and that goes in the log', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-short-'))
    try {
      const lengths = [20 * RATE, 12 * RATE, 20 * RATE, 16 * RATE, 16 * RATE + 1, 20 * RATE]
      const sources = lengths.map((frames, i) => ({ path: encode(dir, `s${i}.flac`, fading(frames, 201 + i), FLAC), frames }))
      const decoded = sources.map((s) => decode(s.path))
      const { result, warnings } = await warningsDuring(() => merge(dir, sources))
      const merged = decode(result.mergedPath)
      const notMeasured = warnings.filter((w) => w.includes('not measured'))
      assert.deepEqual(notMeasured.map((w) => w.match(/"(.*)"/)?.[1]), ['Song 2', 'Song 3', 'Song 4', 'Song 5'])
      // Only the last join, between two songs over 16 s, was measured and overlapped.
      const before = lengths.slice(0, 5).reduce((a, b) => a + b, 0)
      const overlap = before + lengths[5] - merged.length / FRAME
      assert.ok(overlap > 0.6 * RATE && overlap <= 4 * RATE, `${overlap} frames in common`)
      assertSameBytes(merged.subarray(0, (before - overlap) * FRAME), Buffer.concat(decoded.slice(0, 5)).subarray(0, (before - overlap) * FRAME), 'everything before it')
      let at = 0
      for (let i = 0; i < 5; i++) {
        assert.equal(result.cues[i].startMs, msOf(at), `marker ${i}`)
        at += lengths[i]
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a one-sided gap the hole reader can\'t see stays as it is, and that goes in the log', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-gap-'))
    try {
      const frames = 20 * RATE
      const withGap = bed(frames, 211, 0.1)
      withGap.fill(0, withGap.length - 2646 * FRAME)   // 60 ms
      const a = encode(dir, 'a.flac', withGap, FLAC)
      const b = encode(dir, 'b.flac', bed(frames, 212, 0.1), FLAC)
      const { result, warnings } = await warningsDuring(() => merge(dir, [{ path: a, frames }, { path: b, frames }]))
      assertSameBytes(decode(result.mergedPath), Buffer.concat([decode(a), decode(b)]), 'merged audio')
      assert.equal(warnings.filter((w) => w.includes('60 ms of silence') && w.includes('"Song 2"')).length, 1, warnings.join(' | '))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a hole too long to close stays as it is, and that goes in the log', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-open-'))
    try {
      const frames = 20 * RATE
      const tail = bed(frames, 213, 0.1), head = bed(frames, 214, 0.1)
      tail.fill(0, tail.length - 882 * FRAME)
      head.fill(0, 0, 882 * FRAME)   // 40 ms in all
      const a = encode(dir, 'a.flac', tail, FLAC)
      const b = encode(dir, 'b.flac', head, FLAC)
      const { result, warnings } = await warningsDuring(() => merge(dir, [{ path: a, frames }, { path: b, frames }]))
      assertSameBytes(decode(result.mergedPath), Buffer.concat([decode(a), decode(b)]), 'merged audio')
      assert.equal(warnings.filter((w) => w.includes('keeps a fault') && w.includes('"Song 2"')).length, 1, warnings.join(' | '))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('mergeLiveSet, the finished file', { skip: SKIP }, () => {
  test('the moov carries no padding: audio, tags and moov-first all as they were', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-moov-'))
    try {
      const frames = 882000
      const a = encode(dir, 'a.flac', bed(frames, 71, 0.1), FLAC)
      const b = encode(dir, 'b.flac', bed(frames, 72, 0.1), FLAC)
      const result = await merge(dir, [{ path: a, frames }, { path: b, frames }])
      const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=title,album,artist,album_artist,track', '-of', 'json', result.mergedPath], { encoding: 'utf8' })) as { format?: { tags?: Record<string, string> } }
      const tags = probe.format?.tags ?? {}
      assert.equal(tags.title, 'Test Show — Full Set')
      assert.equal(tags.album, 'Test Show (Live Set)')
      assert.equal(tags.artist, 'Test Band')

      const file = readFileSync(result.mergedPath)
      const map = atomMap(file)
      assert.deepEqual(map.padding, [], 'no free or skip inside moov, udta or meta')
      assert.ok(map.top.indexOf('moov') < map.top.indexOf('mdat'), `moov first: ${map.top.join(',')}`)
      assert.ok(map.firstChunk > map.moovEnd && map.firstChunk >= map.mdat + 8, `chunk offsets land in mdat (${map.firstChunk}, mdat at ${map.mdat})`)
      assertSameBytes(decode(result.mergedPath), Buffer.concat([decode(a), decode(b)]), 'merged audio')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('mergeLiveSet, a Full Set with no name inside', { skip: FFMPEG_MISSING }, () => {
  // 2026-12-13: the tagger's Python had no mutagen. The merge handed back a file with no
  // tags, the import named it after its filename, and the declare waited 5 minutes for a
  // song called "<show> — Full Set" that never came. Now the merge says so at once.
  test('a merge whose tags never landed fails with a plain message, and leaves nothing behind', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-untagged-'))
    try {
      const frames = 20 * RATE
      const a = encode(dir, 'a.flac', bed(frames, 301, 0.1), FLAC)
      const b = encode(dir, 'b.flac', bed(frames, 302, 0.1), FLAC)
      const inputs = [a, b].map((path, i) => ({ id: i + 1, title: `Song ${i + 1}`, artist: 'Test Band', absPath: path, durationMs: (frames / RATE) * 1000 }))
      const scratch = join(dir, 'scratch')
      // The encoder as it ran that night: the audio, and no tags.
      const untagged: typeof convertAudio = (src, dest, fmt, _tags, opts) => convertAudio(src, dest, fmt, undefined, opts)
      await assert.rejects(
        mergeLiveSet(inputs, { name: 'Test Show', artist: 'Test Band' }, scratch, () => undefined, { convertAudio: untagged }),
        (err: Error) => {
          assert.match(err.message, /Test Show — Full Set/)
          assert.match(err.message, /tag/i)
          return true
        },
      )
      assert.equal(spawnSync('test', ['-e', scratch]).status, 1, 'the scratch dir is gone')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// 2026-12-13: every run wrote `<show> — Full Set.m4a`. The import queue skips a path it has
// handled once in a session, so a second declare of a show (after a failed one, say) could
// never import its file. Each run's file is its own now; the title inside stays the show's.
test('fullSetFileName: the show\'s name, made safe, and the run\'s own id', () => {
  assert.equal(fullSetFileName('A/B: "Live"', 'r1'), 'A_B_ _Live_ — Full Set r1.m4a')
  assert.notEqual(fullSetFileName('Test Show', 'r1'), fullSetFileName('Test Show', 'r2'))
})

describe('mergeLiveSet, the same show twice', { skip: SKIP }, () => {
  test('two runs give two different files, both titled "<show> — Full Set"', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-twice-'))
    try {
      const frames = 20 * RATE
      const a = encode(dir, 'a.flac', bed(frames, 311, 0.1), FLAC)
      const b = encode(dir, 'b.flac', bed(frames, 312, 0.1), FLAC)
      const sources = [{ path: a, frames }, { path: b, frames }]
      const first = (await merge(dir, sources)).mergedPath
      const keep = join(dir, 'first.m4a')
      execFileSync('cp', [first, keep])   // the next run wipes the scratch dir
      const second = (await merge(dir, sources)).mergedPath
      assert.notEqual(second, first)
      for (const f of [keep, second]) {
        const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=title', '-of', 'json', f], { encoding: 'utf8' })) as { format?: { tags?: { title?: string } } }
        assert.equal(probe.format?.tags?.title, 'Test Show — Full Set')
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// 2026-12-13, the GTA VI score: one song's library path was a link to the offload's empty
// `.jt-streamed`, ffmpeg decoded an empty file, and the declare said "tool-failed".
describe('mergeLiveSet, a show with an offloaded song', { skip: SKIP }, () => {
  test('the song is fetched to the scratch dir and merged from there; the library link stays', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-offloaded-'))
    try {
      const frames = 20 * RATE
      const a = encode(dir, 'a.flac', bed(frames, 321, 0.1), FLAC)
      const homeminis = encode(dir, 'homeminis-b.flac', bed(frames, 322, 0.1), FLAC)
      const sentinel = join(dir, '.jt-streamed')
      writeFileSync(sentinel, '')
      const b = join(dir, 'b.flac')
      symlinkSync(sentinel, b)
      const inputs = [a, b].map((path, i) => ({ id: i + 1, title: `Song ${i + 1}`, artist: 'Test Band', absPath: path, durationMs: (frames / RATE) * 1000 }))
      const asked: number[] = []
      const result = await mergeLiveSet(inputs, { name: 'Test Show', artist: 'Test Band' }, join(dir, 'scratch'), () => undefined, {
        fetchSong: async (song, dest) => { asked.push(song.id); copyFileSync(homeminis, dest); return { ok: true } },
      })
      assert.deepEqual(asked, [2])
      assertSameBytes(decode(result.mergedPath), Buffer.concat([decode(a), decode(homeminis)]), 'merged audio')
      assert.ok(lstatSync(b).isSymbolicLink(), 'the library entry is still a link')
      assert.equal(readlinkSync(b), sentinel)
      assert.equal(readFileSync(sentinel).length, 0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a song that can\'t be fetched fails the merge naming it, and leaves nothing behind', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-offloaded-fail-'))
    try {
      const frames = 20 * RATE
      const a = encode(dir, 'a.flac', bed(frames, 331, 0.1), FLAC)
      const sentinel = join(dir, '.jt-streamed')
      writeFileSync(sentinel, '')
      const b = join(dir, 'b.flac')
      symlinkSync(sentinel, b)
      const inputs = [a, b].map((path, i) => ({ id: i + 1, title: `Song ${i + 1}`, artist: 'Test Band', absPath: path, durationMs: (frames / RATE) * 1000 }))
      const scratch = join(dir, 'scratch')
      await assert.rejects(
        mergeLiveSet(inputs, { name: 'Test Show', artist: 'Test Band' }, scratch, () => undefined, { fetchSong: async () => ({ ok: false, error: 'homemini doesn’t have the file' }) }),
        (err: Error) => { assert.equal(err.name, 'LiveSetMergeError'); assert.match(err.message, /"Song 2".*homemini doesn’t have the file/); return true },
      )
      assert.equal(spawnSync('test', ['-e', scratch]).status, 1, 'the scratch dir is gone')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a song ffmpeg can\'t read fails naming the song, not "tool-failed"', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-merge-unreadable-'))
    try {
      const frames = 20 * RATE
      const a = encode(dir, 'a.flac', bed(frames, 341, 0.1), FLAC)
      const b = join(dir, 'b.m4a')
      writeFileSync(b, 'this is not audio at all')
      const inputs = [a, b].map((path, i) => ({ id: i + 1, title: `Song ${i + 1}`, artist: 'Test Band', absPath: path, durationMs: (frames / RATE) * 1000 }))
      await assert.rejects(mergeLiveSet(inputs, { name: 'Test Show', artist: 'Test Band' }, join(dir, 'scratch'), () => undefined), (err: Error) => {
        assert.equal(err.name, 'LiveSetMergeError')
        assert.match(err.message, /"Song 2"/)
        assert.doesNotMatch(err.message, /\//)
        return true
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
