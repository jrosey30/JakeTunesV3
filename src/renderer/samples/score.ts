import { recordingKey } from './identity.ts'
import type { Passage } from './pairAudio.ts'
import type { Track } from '../types'

export type Source = 0 | 1 | 2 | 3 | 'sub' | 'chords'
export interface Cut {
  at: number
  from: number
  length: number
  duration: number
  label?: string
  preservePitch?: boolean
}
export interface Lane { source: Source; name: string; cuts: Cut[]; gain: number }
export interface Chapter { kind?: 'record' | 'loop'; title: string; note: string; duration: number; lanes: Lane[] }

export interface RecordCue {
  track: Track | null
  title: string
  artist: string
  start: number
  seconds: number
  pattern?: string
}
export interface Study { power: boolean; bpm: number; records: RecordCue[] }

// Listening guides for full recordings. Offsets are approximate and playback
// stays at native speed. Preview excerpts have a different starting point.
const harder = recordingKey('Daft Punk', 'Harder, Better, Faster, Stronger')
const listeningGuides = [
  // https://cover.info/en/song/487900/I-Love-You-More/George-Duke
  // https://samplesamplesample.com/sample/digital-love-samples-i-love-you-more
  { source: recordingKey('George Duke', 'I Love You More'), song: recordingKey('Daft Punk', 'Digital Love'),
    sourceStart: 0, songStart: 8, seconds: 8 },
  // https://blog.directmusicservice.com/2012/08/music-who-sampled-16/
  { source: recordingKey('Edwin Birdsong', 'Cola Bottle Baby'), song: harder,
    sourceStart: 5, songStart: 0, seconds: 8 },
  // https://samplesamplesample.com/sample/stronger-samples-harder-better-faster-stronger
  { source: harder, song: recordingKey('Kanye West', 'Stronger'),
    sourceStart: 20, songStart: 0, seconds: 10 },
  // https://samplesamplesample.com/sample/one-more-time-samples-more-spell-on-you
  { source: recordingKey('Eddie Johns', 'More Spell on You'), song: recordingKey('Daft Punk', 'One More Time'),
    sourceStart: 18, songStart: 0, seconds: 10 },
  // https://samplesamplesample.com/sample/i-wonder-samples-my-song
  { source: recordingKey('Labi Siffre', 'My Song'), song: recordingKey('Kanye West', 'I Wonder'),
    sourceStart: 23, songStart: 24, seconds: 10 },
  // https://samplesamplesample.com/sample/runaway-samples-the-basement
  { source: recordingKey('Pete Rock & C.L. Smooth', 'The Basement'), song: recordingKey('Kanye West', 'Runaway'),
    sourceStart: 0, songStart: 36, seconds: 10 },
]

type Recording = { artist: string; title: string }
export function listeningCue(song: Recording, source: Recording): Passage | undefined {
  const songKey = recordingKey(song.artist, song.title)
  const sourceKey = recordingKey(source.artist, source.title)
  const guide = listeningGuides.find(g => g.song === songKey && g.source === sourceKey)
  if (!guide) return undefined
  const { songStart, sourceStart, seconds } = guide
  return { songStart, sourceStart, seconds, speed: 1 }
}

export const reference = 'https://x.com/mfd00mbr/status/2131729812775460921'
const chantPart = 120 / 77 * 1.19
export const powerCues = [
  { title: 'Afromerica', artist: 'Continent Number 6', start: 11, seconds: 4 * chantPart },
  { title: 'It’s Your Thing', artist: 'Cold Grits', start: 0, seconds: 2.4 },
  { title: '21st Century Schizoid Man', artist: 'King Crimson', start: 52, seconds: 10.39 },
]

// Only unique, exact recordings get a default. Multiple masters, live versions
// and remixes need a choice. Never dispatch a library action based on metadata.
export function startStudy(track: Track, library: Track[]): Study {
  const power = recordingKey(track.artist, track.title) === recordingKey('Kanye West', 'Power')
  const bpm = power ? 77 : Math.min(200, Math.max(50, Math.round(Number(track.bpm) || 96)))
  const hook = { track, title: track.title, artist: track.artist, start: 0, seconds: Number((480 / bpm).toFixed(3)) }
  const samples = powerCues.map(c => {
    if (!power) return { track: null, title: '', artist: '', start: 0, seconds: Number((480 / bpm).toFixed(3)), pattern: 'ABCDABCD' }
    const key = recordingKey(c.artist, c.title)
    const matches = library.filter(t => t.path && !t.audioMissing && recordingKey(t.artist, t.title) === key)
    return { ...c, track: matches.length === 1 ? matches[0] : null, pattern: 'ABABABCD' }
  })
  return { power, bpm, records: [hook, ...samples] }
}

export function cueProblem(cue: RecordCue, duration: number): string | null {
  if (!Number.isFinite(cue.start) || cue.start < 0) return 'Choose a start time of zero or later.'
  if (!Number.isFinite(cue.seconds) || cue.seconds < 0.5 || cue.seconds > 16) return 'Use a clip between 0.5 and 16 seconds.'
  if (duration > 0 && cue.start + cue.seconds > duration + 0.00001) return 'This cut runs past the end of the song.'
  if (cue.pattern !== undefined && (!/^[A-D-]{8}$/.test(cue.pattern) || !/[A-D]/.test(cue.pattern))) return 'Use eight steps with at least one cut.'
  return null
}

const cut = (at: number, from: number, length: number, duration = length, label?: string): Cut =>
  ({ at, from, length, duration, label })
const lane = (source: Source, name: string, cuts: Cut[], gain = 0.8): Lane => ({ source, name, cuts, gain })
const letters = 'ABCD'

function blocks(seconds: number, step: number, pattern: string): Cut[] {
  const size = seconds / 4
  return [...pattern].flatMap((letter, i) => letter === '-' ? [] :
    [cut(i * step, letters.indexOf(letter) * size, size, step, letter)])
}

// The video is an instrumental reconstruction. Its displayed timecodes are
// rounded. Source positions are editable because editions have different lead-ins.
export function score(study: Study, ready: ReadonlySet<number>): Chapter[] {
  const { records, bpm, power } = study
  const bar = 240 / bpm
  const chapters: Chapter[] = []
  const add = (title: string, note: string, duration: number, ...lanes: Lane[]) =>
    chapters.push({ title, note, duration, lanes })
  const original = (id: 0 | 1 | 2 | 3, name: string, note: string, pieces?: Cut[]) => {
    const { seconds, track } = records[id]
    add(track!.title, note, seconds, lane(id, name, pieces ?? [cut(0, 0, seconds)]))
    chapters[chapters.length - 1].kind = 'record'
  }
  if (ready.has(0)) original(0, 'Original', 'Listen for the part you want to follow through the other records.')
  const layers: Lane[] = []
  for (const id of [1, 2, 3] as const) {
    if (!ready.has(id)) continue
    const { seconds, pattern } = records[id]
    if (!power || id === 1) {
      const name = power ? 'Chant' : 'Sample ' + id
      original(id, name, power ? 'The handclaps are on the record. Listen to each of the four phrases.' :
        'These four equal cuts are the building blocks for the loop.', blocks(seconds, seconds / 4, letters))
      if (power) {
        add('Fit the chant', 'Hear A and B at their original speed, then 19% faster to fit one bar.',
          seconds / 2 + bar, lane(1, name, [
            ...blocks(seconds, seconds / 4, 'AB'),
            ...blocks(seconds, bar / 2, 'AB').map(c => ({ ...c, at: c.at + seconds / 2 })),
          ]))
      }
      const loop = lane(id, name, blocks(seconds, bar / 2, pattern!))
      add(power ? 'Flip the last bar' : name + ' in time', power ?
        'A and B repeat three times. C and D take the fourth bar.' : 'Each step takes two beats. A dash leaves that space open.',
        bar * 4, loop)
      layers.push({ ...loop, gain: power ? 0.34 : 0.55 })
    } else if (id === 2) {
      const hits = [['Snare', 0], ['Kick', 0.64], ['Hat', 1.28], ['Ghost', 1.74]] as const
      original(2, 'Break', 'The opening hits supply the whole drum pattern.')
      const hit = (i: number, at: number) => cut(at, hits[i][1], 0.15, 0.15, hits[i][0])
      const rhythm = [1, -1, 3, -1, 0, 2, 2, 1, 3, 1, 2, -1, 0, 3, 2, 1]
      const drums = (bars: number) => lane(2, 'Break', Array.from({ length: bars }, (_, b) =>
        rhythm.flatMap((n, i) => n < 0 ? [] : [hit(n, (b + i / 16) * bar)])).flat(), 0.48)
      add('Rebuild the break', 'Four hits on their own, then a new rhythm on a sixteenth-note grid.', 2 + bar,
        lane(2, 'Break', [...hits.map((_, i) => hit(i, i / 2)), ...drums(1).cuts.map(c => ({ ...c, at: c.at + 2 }))]))
      const sub = (bars: number) => lane('sub', 'Sub', drums(bars).cuts.filter(c => c.label === 'Kick')
        .map(c => cut(c.at, 0, 0.35, Math.min(0.35, bars * bar - c.at))), 0.26)
      const chords = (bars: number) => lane('chords', 'Chords', Array.from({ length: bars }, (_, b) =>
        [0, 0.25, 0.4375, 0.625, 0.75].map(f => cut((b + f) * bar, 0, 0.44))).flat(), 0.16)
      add('Under the kick', 'A synthesized bass note drops toward 50 Hz on each kick.', bar, drums(1), sub(1))
      add('Bring in the chords', 'A distorted synth plays against the drum break.', bar,
        ...layers.map(l => ({ ...l, cuts: l.cuts.slice(0, 2) })), drums(1), sub(1), chords(1))
      layers.push(drums(4), sub(4), chords(4))
    } else {
      const a = 0.41, b = 0.75
      add('King Crimson', 'Two short pieces of the vocal come from different points in the line.', 3,
        lane(3, 'Voice', [cut(0, 0, a, a, 'A'), cut(a, a, 1.28 - a), cut(1.28, 1.28, b, b, 'B'), cut(2.03, 2.03, 0.97)]))
      const voice = (bars: number) => lane(3, 'Voice', Array.from({ length: bars * 2 }, (_, i) => {
        const at = i * bar / 2
        const rate = bar / 2 / (2 * a + b)
        return [cut(at, 0, a, a * rate, 'A'), cut(at + a * rate, 1.28, b, b * rate, 'B'),
          cut(at + (a + b) * rate, 0, a, a * rate, 'A')]
      }).flat(), 0.38)
      add('Close the gap', 'Join A to B and repeat A to make a second hook.', bar, { ...voice(1), gain: 0.8 })
      const tail = { ...cut(0, 7, 3.39, bar), preservePitch: true }
      add('One bar, same pitch', 'Compare the 3.39 second phrase with the shorter edit.', 3.39 + bar,
        lane(3, 'Voice', [cut(0, 7, 3.39, 3.39, 'Original'), { ...tail, at: 3.39, label: 'One bar' }]))
      layers.push(voice(4))
      if (layers.length > 1) {
        // Two bars of the combined groove, then leave the last bar for the voice.
        const finale = layers.map(l => ({ ...l, cuts: l.cuts.filter(c => c.at < bar * 2 - 1e-6).map(c => ({ ...c, duration: Math.min(c.duration, 2 * bar - c.at) })) }))
        finale[finale.length - 1].cuts.push({ ...tail, at: 2 * bar })
        add('Drop the drums', 'The voice finishes alone. Mute or solo a row to hear how it fits.', 3 * bar, ...finale)
      }
    }
  }
  if (layers.length > 1 && (!power || !ready.has(3))) {
    add(power ? 'The reconstruction' : 'Combined loop', 'Mute or solo a row to hear what each part adds.', 4 * bar, ...layers)
  }
  return chapters
}
