import type { SampleCredit } from '../../common/sample-credit.ts'
import type { Passage } from './pairAudio.ts'
import type { Track } from '../types'
import { recordingKey } from './identity.ts'
import { powerCues, reference, startStudy } from './score.ts'
import { nameKey } from '../../common/fold-text.ts'

export interface Original {
  key: string
  artist: string
  title: string
  evidence: string
  owned: Track[]
}
export interface SamplingSong { key: string; song: Track; originals: Original[] }

const priority = (t: Track) => (t.playCount || 0) + 2 * (t.rating || 0)
const byPlays = (a: Track, b: Track) => priority(b) - priority(a) || a.id - b.id

/** The join runs locally. Library paths, personal play counts and ratings
 * are never part of a credits query. Keep only relevant tracks between batches. */
export async function discoverSamples(tracks: Track[], cached: SampleCredit[], signal: AbortSignal): Promise<SamplingSong[]> {
  signal.throwIfAborted()
  const { starter } = await import('./starter.ts')
  signal.throwIfAborted()
  const links = new Map<string, Map<string, Original>>()
  const recordings = new Map<string, Track[]>()
  function add(artist: string, title: string, a: string, t: string, evidence: string) {
    const key = recordingKey(artist, title)
    const source = recordingKey(a, t)
    if (!key || !source || key === source) return
    if (!links.has(key)) links.set(key, new Map())
    if (!recordings.has(key)) recordings.set(key, [])
    if (!recordings.has(source)) recordings.set(source, [])
    if (!links.get(key)!.has(source)) links.get(key)!.set(source,
      { key: source, artist: a, title: t, evidence, owned: recordings.get(source)! })
  }
  for (const c of powerCues) add('Kanye West', 'Power', c.artist, c.title, reference)
  add('Kanye West', 'Runaway', 'Pete Rock & C.L. Smooth', 'The Basement',
    'https://www.xxlmag.com/who-did-kanye-west-sample-on-runaway-beat-jacker/')
  const all = [...cached, ...starter]
  for (const [index, c] of all.entries()) {
    if (index && index % 400 === 0) {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
    }
    const url = /^Q\d+$/.test(c.recordingId) ? 'https://www.wikidata.org/wiki/' : 'https://musicbrainz.org/recording/'
    add(c.artist, c.title, c.originalArtist, c.originalTitle, url + c.recordingId)
  }
  for (let i = 0; i < tracks.length; i++) {
    if (i % 800 === 0) {
      signal.throwIfAborted()
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    }
    const song = tracks[i]
    if (song.path && !song.audioMissing) recordings.get(recordingKey(song.artist, song.title))?.push(song)
  }
  signal.throwIfAborted()
  for (const matches of recordings.values()) matches.sort(byPlays)
  const rows: SamplingSong[] = []
  for (const [key, sources] of links) {
    const song = recordings.get(key)![0]
    if (!song) continue
    const originals = Array.from(sources.values()).sort((a, b) => Number(!!a.owned.length) - Number(!!b.owned.length))
    rows.push({ key, song, originals })
  }
  return rows.sort((a, b) => byPlays(a.song, b.song))
}

/** Reuse known originals, never a store preview with an unknown offset.
 * A duplicate pressing needs manual selection before it becomes an edit. */
export function studyFor(row: SamplingSong, selectedKey?: string, cue?: Passage) {
  const local = row.originals.flatMap(o => o.owned)
  const study = startStudy(row.song, local)
  if (!study.power) {
    // When there are more sources than lanes, keep the one being compared.
    const available = row.originals.filter(o => o.owned.length === 1)
    available.sort((a, b) => Number(b.key === selectedKey) - Number(a.key === selectedKey))
    available.slice(0, 3).forEach((o, i) => {
      Object.assign(study.records[i + 1], { artist: o.artist, title: o.title, track: o.owned[0] })
      if (cue && o.key === selectedKey) {
        Object.assign(study.records[0], { start: cue.songStart, seconds: cue.seconds })
        Object.assign(study.records[i + 1], { start: cue.sourceStart, seconds: cue.seconds * cue.speed })
      }
    })
  }
  return study
}

export const modes = ['New to me', 'All', 'In library'] as const
export type Mode = typeof modes[number]

export function filterSamples(rows: SamplingSong[], mode: Mode, query: string): SamplingSong[] {
  const term = nameKey(query)
  return rows.flatMap(row => {
    const familiar = nameKey(row.song.artist + ' ' + row.song.title).includes(term)
    const originals = row.originals.filter(o => (mode === 'All' || (mode === 'In library') === !!o.owned.length)
      && (familiar || nameKey(o.artist + ' ' + o.title).includes(term)))
    return originals.length ? [{ ...row, originals }] : []
  })
}
