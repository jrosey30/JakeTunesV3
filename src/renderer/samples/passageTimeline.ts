import type { Passage } from './pairAudio.ts'

export type Scene = 'source' | 'fitted' | 'song'
export interface Cue { scene: Scene; start: number; duration: number; at: number; rate: number }

export function timeline(match: Passage, edit: boolean, gap: number): Cue[] {
  const sourceLength = match.seconds * match.speed
  const song = { scene: 'song' as const, start: match.songStart, duration: match.seconds, rate: 1 }
  const steps: Cue[] = [{ scene: 'source', start: match.sourceStart, duration: sourceLength, at: 0, rate: 1 }]
  let at = sourceLength + gap
  if (edit) {
    steps.push({ scene: 'fitted', start: match.sourceStart, duration: match.seconds, at, rate: match.speed })
    at += match.seconds + gap
  }
  steps.push({ ...song, at })
  return steps
}

export function playhead(steps: Cue[], time: number, solo?: Scene) {
  const cue = solo ? steps.find(c => c.scene === solo)! :
    steps.reduce((current, next) => time >= next.at ? next : current)
  const seconds = Math.min(cue.duration, Math.max(0, solo ? time : time - cue.at))
  return { scene: cue.scene, fraction: seconds / cue.duration, clock: cue.start + seconds * cue.rate }
}

export function stamp(t: number) {
  const cs = Math.round(t * 100)
  return Math.floor(cs / 6000) + ':' + String(Math.floor(cs / 100) % 60).padStart(2, '0') +
    '.' + String(cs % 100).padStart(2, '0')
}
