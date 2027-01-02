/**
 * Mixtapes — a group of songs becomes a REAL cassette (Jake, 2026-07-18).
 *
 * Full cassette fantasy: pick a tape (C60/C90/C120), Music Man sequences
 * the songs into a Side A and Side B that each FIT the tape, names it,
 * writes J-card liner notes; Jake can record his own spoken intro which
 * gets processed to sound like it was taped onto ferric oxide in 1979.
 *
 * REVIEW-GATE pattern (matches workout-sync-ipc): `build-mixtape` is a
 * PROPOSAL — nothing persists until the renderer explicitly calls
 * `mixtape-save`. Cancelling a build leaves no trace.
 *
 * Store: userData/mixtapes.json (array of Mixtape). Intro audio:
 * userData/mixtape-intros/<stamp>.m4a, played in the renderer through the
 * same ipod-audio:// protocol the library uses.
 */

import { app, shell } from 'electron'
import type { IpcRegistrar } from './ipc-register.ts'
import { REFUSED_SENDER } from './ipc-register.ts'
import { safeIpcError } from './safe-ipc-error.ts'
import { stripStageDirections } from '../common/stage-directions.ts'
import { readFile, writeFile, mkdir, unlink, stat, rename } from 'fs/promises'
import { homedir } from 'os'
import { join } from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import type { MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages'
import type { Message } from '@anthropic-ai/sdk/resources/messages'
import { fitSide, tapeTracks, MAX_TAPE_SONGS } from '../common/tape-physics'
import { RADIO_CAST } from './cast'
import { currentCastId } from '../common/cohost.ts'
import { isSkitOrIntro, isIntroTitled } from './workout-sync.ts'
// Tombstone primitives are structural ({id, name, deletedAt}) — the same
// machinery playlists use, pointed at mixtape-tombstones.json, so a tape
// deleted on either machine stays deleted everywhere (the harvest unions
// and applies both files). "Existence is not memory."
import { scheduleMixtapeHubConverge } from './mixtape-hub-sync.ts'
// Every LOCAL write of the shelf goes through mixtape-store-writes.ts: one lock
// shared with the hub client, plus the generations it checks before adopting a
// hub reply (audit A02, 2026-10-22) — a tape saved, edited or deleted during a
// sync request can no longer be undone by the older answer.
import { upsertMixtape, removeMixtape, mutateMixtapeStore } from './mixtape-store-writes.ts'
import { MODEL_SMART } from '../common/ai-models.ts'
import { toSongId, tracksBySongId } from '../common/song-id.ts'
import { pitchShiftMp3, pitchSemitonesFromEnv, speedFromEnv } from './voice-pitch'

/** Hub accessors — the mixtape hub client converges through these. */
export async function readMixtapesForHub(): Promise<Mixtape[]> {
  return loadMixtapes()
}
export async function writeMixtapesFromHub(tapes: Mixtape[]): Promise<void> {
  await saveMixtapes(tapes)
}
export const mixtapeTombstonesFile = (): string => MIXTAPE_TOMBSTONES_FILE()
export const mixtapeIntrosDir = (): string => INTROS_DIR()

const execP = promisify(execFile)

type ClaudeCall = (callKey: string, params: MessageCreateParamsNonStreaming) => Promise<Message>

export interface MixtapesHost {
  ipc: IpcRegistrar
  claudeCall: ClaudeCall
  musicManCore: string
  /** Season tapes: real listening data, supplied by index.ts. */
  loadLibraryTracks?: () => Promise<Array<Record<string, unknown>>>
  loadPlayEvents?: () => Promise<Array<{ id: number; ts: number }>>
  /** Pull an evicted track's audio back from homemini (activity-sync's
   *  materializer) — the dub needs LOCAL files and eviction is design. */
  materializeTrack?: (colonPath: string, trackId: number | string) => Promise<{ ok: boolean; error?: string }>
}

export interface MixtapeLinerNote { id: number; note: string }

export interface Mixtape {
  id: string
  title: string
  commentary: string
  dedication?: string
  /**
   * The tape, in play order. THE field as of 2026-08-08 — read it through
   * tapeTracks(), never directly, so two-sided tapes recorded under the old
   * rules keep working (Jake: "old mixtapes i made already should be
   * grandfathered in"). Capped at MAX_TAPE_SONGS.
   */
  tracks?: number[]
  /** Legacy, two-sided era. Kept so old tapes still read; never written anew. */
  tapeLength: 60 | 90 | 120
  sideA: number[]
  sideB: number[]
  /** Tape ran out mid-song: ms into the LAST song of the side where the
   *  cassette ends. Playback stops the song right there. */
  sideACutMs?: number
  sideBCutMs?: number
  linerNotes: MixtapeLinerNote[]
  introPath?: string
  /** Voice laid down WITH the music while recording — plays over the
   *  song at atMs into that side during tape playback. */
  talkovers?: Array<{ side: 'A' | 'B'; atMs: number; path: string }>
  /** REC pressed mid-song: that song recorded FROM this ms — the tape
   *  only has its tail. Sparse, keyed by track id. */
  startOffsets?: Record<string, number>
  createdAt: string
  /** Hub stamp (2026-08-28): set on every save — the mixtape hub's
   *  newest-wholesale merge keys on it. */
  modifiedAt?: string
  /** J-card ink color the renderer drew the label with (stable per tape). */
  inkColor?: string
  /** Season tape marker ('YYYY-MM') — auto-dubbed monthly, deduped by this. */
  seasonal?: string
}

interface MixtapeInputTrack {
  id: number
  title?: string
  artist?: string
  album?: string
  genre?: string
  bpm?: number | null
  duration?: number // ms
  playCount?: number
  rating?: number
}

const MIXTAPES_FILE = () => join(app.getPath('userData'), 'mixtapes.json')
const MIXTAPE_TOMBSTONES_FILE = () => join(app.getPath('userData'), 'mixtape-tombstones.json')
const INTROS_DIR = () => join(app.getPath('userData'), 'mixtape-intros')
/** The shelf as mixtape-store-writes.ts sees it. */
const MIXTAPE_STORE_IO = () => ({ load: loadMixtapes, save: saveMixtapes, tombstonesFile: MIXTAPE_TOMBSTONES_FILE() })
const MAX_INPUT_SONGS = 150
// TRUE tape limits (Jake: "absolutely true time limits... if i run out of
// space, too bad"). The physics live in src/common/tape-physics.ts — the
// SAME function the renderer's mixing deck uses for its live counter.

async function loadMixtapes(): Promise<Mixtape[]> {
  // Missing file = genuinely empty shelf. But an EXISTING file that
  // fails to read/parse must THROW — returning [] here and then saving
  // would silently wipe every tape (the torn-write landmine that has
  // bitten library.json before). Callers that mutate handle the throw.
  const { existsSync } = await import('fs')
  if (!existsSync(MIXTAPES_FILE())) return []
  const raw = await readFile(MIXTAPES_FILE(), 'utf-8')
  const arr = JSON.parse(raw)
  if (!Array.isArray(arr)) throw new Error('mixtapes.json is not an array — refusing to touch it')
  // A saved note can carry the voice's "[scoff]"; a tape is read.
  return arr.map((t: Mixtape) => (typeof t?.commentary === 'string' ? { ...t, commentary: stripStageDirections(t.commentary) } : t))
}

async function saveMixtapes(all: Mixtape[]): Promise<void> {
  // Atomic: tmp + rename, so a killed write can never leave a torn file.
  const tmp = MIXTAPES_FILE() + '.tmp'
  await writeFile(tmp, JSON.stringify(all, null, 2))
  const { rename } = await import('fs/promises')
  await rename(tmp, MIXTAPES_FILE())
}

function fmtDur(ms: number): string {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function extractJson(text: string): Record<string, unknown> | null {
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    return JSON.parse(m[0]) as Record<string, unknown>
  } catch {
    return null
  }
}

export interface TapeSides {
  sideA: number[]
  sideB: number[]
  /** When set, the LAST song of that side gets cut off this many ms in —
   *  the tape ran out. Playback stops the song right there. */
  sideACutMs?: number
  sideBCutMs?: number
}

/**
 * Enforce the physics of the tape regardless of what the model said:
 * only known ids, no dupes across sides, and ABSOLUTELY TRUE side
 * lengths. The song that crosses the end of the side is kept and CUT
 * at the boundary (if at least MIN_CUT_MS of tape remains) — exactly
 * like a real cassette running out mid-chorus. Everything after it on
 * that side falls off.
 */
function enforceTape(
  rawA: unknown,
  rawB: unknown,
  byId: Map<number, MixtapeInputTrack>,
  sideBudgetMs: number,
): TapeSides {
  const seen = new Set<number>()
  const clean = (raw: unknown): number[] => {
    if (!Array.isArray(raw)) return []
    const out: number[] = []
    for (const v of raw) {
      const id = toSongId(v)
      if (id === null || !byId.has(id) || seen.has(id)) continue
      seen.add(id)
      out.push(id)
    }
    return out
  }
  const dur = (id: number) => Number(byId.get(id)?.duration) || undefined
  const a = fitSide(clean(rawA), dur, sideBudgetMs)
  const b = fitSide(clean(rawB), dur, sideBudgetMs)
  return { sideA: a.ids, sideB: b.ids, sideACutMs: a.cutMs, sideBCutMs: b.cutMs }
}

/**
 * The tape's rules, applied to whatever came back — known ids only, no
 * duplicates, order preserved, capped at MAX_TAPE_SONGS. Same discipline
 * enforceTape() applied to the two-sided era: the model proposes, code
 * decides. (2026-08-08)
 */
function cleanSequence(raw: unknown, byId: Map<number, MixtapeInputTrack>): number[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<number>()
  const out: number[] = []
  for (const v of raw) {
    const id = toSongId(v)
    if (id === null || !byId.has(id) || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= MAX_TAPE_SONGS) break
  }
  return out
}

/** Deterministic fallback when the model reply is unusable: keep the
 *  given order, fill Side A then Side B — same true-limit physics.
 *  LEGACY (two-sided era) — kept for tapes recorded under the old rules. */
function fallbackTape(
  tracks: MixtapeInputTrack[],
  sideBudgetMs: number,
): TapeSides {
  return enforceTape(
    tracks.map((t) => t.id),
    // Side B gets whatever Side A's fit() didn't consume — enforceTape's
    // seen-set dedupe makes passing the full list here safe.
    tracks.map((t) => t.id),
    tracksBySongId(tracks),
    sideBudgetMs,
  )
}

/**
 * Build a tape proposal (review-gate: nothing persists until mixtape-save).
 *
 * 2026-08-08 rules — Jake: "all mixtapes are no longer doing side a side b.
 * 25 songs max." So this sequences ONE run of songs with a COUNT limit, and
 * the minutes budget, the A/B split and the boundary cut are all gone. The
 * old two-sided path stays only in enforceTape()/fitSide(), which now exist
 * purely to read tapes recorded before this.
 */
async function buildMixtapeProposal(
  host: MixtapesHost,
  tracks: MixtapeInputTrack[],
  dedication?: string,
  note?: string,
): Promise<{
  ok: true
  title: string
  commentary: string
  tracks: number[]
  linerNotes: MixtapeLinerNote[]
  leftovers: number[]
} | { ok: false; error: string }> {
  if (!Array.isArray(tracks) || tracks.length < 2) {
    return { ok: false, error: 'Pick at least 2 songs for a mixtape.' }
  }
  // Warehouse-drift gate (2026-09-01, Jake: "no intros should ever be on
  // a mixtape... usually, no songs less than 1 minute"): the season
  // picker has refused skits/intros/fragments all along; this AI builder
  // never did — a 37s Drake "Intro" shipped at slot 23 of Warehouse
  // Drift Inward. Same shared gate, applied to the INPUTS so the model
  // never even sees them. Manual tape edits stay ungated — a human
  // choosing a fragment on purpose is not drift.
  // Refined mid-review: an INTRO-titled track is legitimate — but only
  // as the tape's opener. Skits/interludes/fragments stay banned outright;
  // intro-titled tracks pass this input gate and are position-locked below.
  tracks = tracks.filter((t) => isIntroTitled(t.title) || !isSkitOrIntro(t))
  if (tracks.length < 2) {
    return { ok: false, error: 'After removing skits/fragments there are fewer than 2 real songs.' }
  }
  if (tracks.length > MAX_INPUT_SONGS) {
    return { ok: false, error: `That's ${tracks.length} songs — narrow it down (${MAX_INPUT_SONGS} max).` }
  }
  const byId = tracksBySongId(tracks)

  const list = tracks.map((t) =>
    `${t.id} | ${t.title || '?'} | ${t.artist || '?'} | ${t.album || ''} | ${t.genre || ''} | ${t.bpm || ''} | ${fmtDur(Number(t.duration) || 0)}`
  ).join('\n')

  const user = [
    `Make a mixtape from these songs. ONE continuous run — no sides, no flip. HARD LIMIT: ${MAX_TAPE_SONGS} songs. Fewer is fine and often better; never more. An intro-titled track may ONLY be track 1 — anywhere else it will be removed.`,
    '',
    `Songs (id | title | artist | album | genre | bpm | length):`,
    list,
    '',
    dedication ? `The tape is dedicated: "${dedication}" — let that shape the mood and the title.` : '',
    note ? `Maker's note: ${note}` : '',
    '',
    'Sequence for FLOW like someone who has made a hundred tapes: open with a grabber, let the middle dig deeper, and make the last song the goodbye. Energy and key changes should feel intentional. It plays start to finish with no skipping, so every transition has to earn itself.',
    'Use ONLY the ids above.',
    '',
    'Return ONLY JSON:',
    // No linerNotes: nothing renders them since 2026-08-09 ("i highly dislike
    // the comments under the songs"), so asking for 25 of them per tape was
    // paying for output that went straight in the bin.
    '{"title":"the tape\'s name, like it was written on the label","commentary":"2-3 sentences in your voice for the inside of the J-card","tracks":[ids in play order]}',
  ].filter(Boolean).join('\n')

  let title = ''
  let commentary = ''
  let seq: number[] | null = null
  let linerNotes: MixtapeLinerNote[] = []
  try {
    const reply = await host.claudeCall('mixtape-build', {
      model: MODEL_SMART,
      max_tokens: 3000,
      system: host.musicManCore,
      messages: [{ role: 'user', content: user }],
    })
    const block = reply.content[0]
    const text = block && block.type === 'text' ? block.text : ''
    const parsed = extractJson(text)
    if (parsed) {
      title = String(parsed.title || '').trim()
      commentary = String(parsed.commentary || '').trim()
      // Enforce the rules in CODE, never on trust: known ids only, no
      // duplicates, order preserved, hard-capped at MAX_TAPE_SONGS.
      seq = cleanSequence(parsed.tracks, byId)
      if (Array.isArray(parsed.linerNotes)) {
        linerNotes = (parsed.linerNotes as Array<Record<string, unknown>>)
          .flatMap((n) => {
            const id = toSongId(n?.id)
            return id === null ? [] : [{ id, note: String(n?.note || '').trim() }]
          })
          .filter((n) => byId.has(n.id) && n.note)
      }
    }
  } catch (err) {
    console.warn('[mixtapes] build call failed, using fallback sequencing:', err)
  }

  // Fallback: keep the given order, take the first MAX_TAPE_SONGS.
  if (!seq || seq.length < 2) seq = cleanSequence(tracks.map((t) => t.id), byId)
  // Position lock: an intro-titled track may ONLY open the tape.
  seq = seq.filter((id, i) => i === 0 || !isIntroTitled(byId.get(id)?.title))
  if (!title) title = `Mixtape · ${new Date().toLocaleDateString([], { month: 'short', day: 'numeric' })}`
  if (!commentary) commentary = 'Dubbed with love. Play loud, rewind with a pencil.'

  const onTape = new Set(seq)
  const leftovers = tracks.flatMap((t) => {
    const id = toSongId(t.id)
    return id === null || onTape.has(id) ? [] : [id]
  })
  linerNotes = linerNotes.filter((n) => onTape.has(n.id))

  return { ok: true, title, commentary, tracks: seq, linerNotes, leftovers }
}

/**
 * 1979 cassette voice chain. The mic capture (webm/opus) becomes a mono
 * AAC that sounds like it was spoken onto a well-used cassette: tape
 * bandwidth (150Hz–4.8kHz), soft saturation, wow (slow pitch wobble),
 * compression, and a pink-noise hiss bed. One ffmpeg pass.
 */
async function process1979(rawPath: string, outPath: string): Promise<void> {
  await execP('ffmpeg', [
    '-y',
    '-i', rawPath,
    '-filter_complex',
    '[0:a]aresample=44100,highpass=f=150,lowpass=f=4800,asoftclip=type=tanh,' +
    'vibrato=f=0.55:d=0.12,' +
    'acompressor=threshold=-20dB:ratio=3:attack=8:release=150,volume=1.15[v];' +
    'anoisesrc=colour=pink:amplitude=0.012:sample_rate=44100[n];' +
    '[v][n]amix=inputs=2:duration=first:dropout_transition=0[out]',
    '-map', '[out]',
    '-ac', '1',
    '-c:a', 'aac',
    '-b:a', '96k',
    outPath,
  ], { timeout: 30_000 })
}

/**
 * Voice changer for talkovers (Jake: "ANY VOICE WE HAVE") — ElevenLabs
 * speech-to-speech re-renders HIS take (timing, attitude, emphasis) in a
 * station voice; the 1979 chain runs after, so it still sounds like it
 * went to tape. 'me' (default) skips the swap entirely.
 */
function mixtapeVoiceRoster(): Array<{ id: string; name: string; voiceId?: string }> {
  const mmVoice = process.env.ELEVENLABS_VOICE_ID || 'ljX1ZrXuDIIRVcmiVSyR'
  return [
    { id: 'me', name: 'My voice' },
    ...RADIO_CAST.map((m) => ({
      id: m.id,
      name: m.name,
      voiceId: m.voiceId || (m.id === 'mm' ? mmVoice : undefined),
    })).filter((m) => !!m.voiceId),
  ]
}

async function speechToSpeech(rawWebmPath: string, voiceId: string): Promise<string> {
  // ElevenLabs STS wants a clean audio file; decode the MediaRecorder
  // webm to wav first (also normalizes weird opus headers).
  const wav = rawWebmPath + '.wav'
  await execP('ffmpeg', ['-nostdin', '-y', '-i', rawWebmPath, '-ar', '44100', '-ac', '1', wav], { timeout: 60_000 })
  try {
    const bytes = await readFile(wav)
    const form = new FormData()
    form.append('audio', new Blob([new Uint8Array(bytes)], { type: 'audio/wav' }), 'take.wav')
    form.append('model_id', 'eleven_multilingual_sts_v2')
    const res = await fetch(`https://api.elevenlabs.io/v1/speech-to-speech/${voiceId}`, {
      method: 'POST',
      headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY || '' },
      body: form,
    })
    if (!res.ok) throw new Error(`elevenlabs sts ${res.status}: ${(await res.text()).slice(0, 200)}`)
    const out = rawWebmPath + '.sts.mp3'
    let audio: Buffer = Buffer.from(await res.arrayBuffer())
    if (voiceId === (process.env.ELEVENLABS_VOICE_ID || 'ljX1ZrXuDIIRVcmiVSyR')) {
      // The Music Man sounds the same everywhere (voice-pitch.ts).
      audio = await pitchShiftMp3(audio, pitchSemitonesFromEnv(process.env.MUSIC_MAN_PITCH_SEMITONES), speedFromEnv(process.env.MUSIC_MAN_SPEED))
    }
    await writeFile(out, new Uint8Array(audio))
    return out
  } finally {
    await unlink(wav).catch(() => {})
  }
}

/**
 * Season tapes — on the first days of each month, Music Man quietly dubs
 * the HONEST tape of the month that just ended: the songs Jake actually
 * played, ranked by real play events, sequenced by MM onto a C90 with
 * liner notes. Lands on the shelf like any other tape. Skips thin months
 * and never dubs the same month twice.
 */
const INKS_SEASON = ['#1d3f8f', '#8f1d1d', '#1d6f3f', '#3f1d8f', '#8f5f1d']

/**
 * Which months have EVER been dubbed — a tombstone, kept apart from the tapes.
 *
 * Jake, 2026-08-09: "i dont know why this mixtape keeps appearing i have
 * deleted it a million times. why does it keep showing up???"
 *
 * Because deletion left no trace. The old guard was
 *
 *     if (all.some((m) => m.seasonal === key)) return
 *
 * which uses EXISTENCE as memory: delete the tape and the check can no longer
 * tell "never dubbed" from "dubbed and thrown away", so the next run dubs it
 * again. And the next run is 90 seconds after every app launch — so every
 * restart handed it back. The comment above it promised "never dubs the same
 * month twice"; that promise was only ever kept by the tape surviving.
 *
 * A season key written here is permanent. Deleting the tape is now final,
 * which is what deleting has always looked like it meant.
 *
 * Its own file because mixtapes.json is a bare ARRAY and loadMixtapes refuses
 * to touch it if it isn't.
 */
const SEASONS_FILE = () => join(app.getPath('userData'), 'mixtape-seasons.json')

async function loadDubbedSeasons(): Promise<Set<string>> {
  try {
    const raw = await readFile(SEASONS_FILE(), 'utf-8')
    const o = JSON.parse(raw) as { dubbed?: string[] }
    return new Set(Array.isArray(o?.dubbed) ? o.dubbed : [])
  } catch {
    return new Set()   // no file yet = nothing dubbed
  }
}

async function rememberDubbedSeason(key: string): Promise<void> {
  const set = await loadDubbedSeasons()
  if (set.has(key)) return
  set.add(key)
  const tmp = SEASONS_FILE() + '.tmp'
  await writeFile(tmp, JSON.stringify({ dubbed: [...set] }, null, 2))
  await rename(tmp, SEASONS_FILE())
}

async function maybeDubSeasonTape(host: MixtapesHost): Promise<void> {
  if (!host.loadLibraryTracks || !host.loadPlayEvents) return
  const now = new Date()
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const prevEnd = new Date(now.getFullYear(), now.getMonth(), 1)
  const key = `${prevStart.getFullYear()}-${String(prevStart.getMonth() + 1).padStart(2, '0')}`
  let all: Mixtape[]
  try { all = await loadMixtapes() } catch { return } // torn store — never write

  // A month is dubbed ONCE, ever — whether or not its tape is still on the
  // shelf. Existing seasonal tapes seed the tombstone on first run, so a tape
  // made before this existed is never re-dubbed after it is deleted either.
  const dubbed = await loadDubbedSeasons()
  for (const m of all) {
    if (m.seasonal && !dubbed.has(m.seasonal)) await rememberDubbedSeason(m.seasonal)
  }
  if (dubbed.has(key)) return
  if (all.some((m) => m.seasonal === key)) { await rememberDubbedSeason(key); return }

  const events = await host.loadPlayEvents()
  const counts = new Map<number, number>()
  for (const e of events) {
    if (e.ts >= prevStart.getTime() && e.ts < prevEnd.getTime()) {
      counts.set(e.id, (counts.get(e.id) || 0) + 1)
    }
  }
  if (counts.size < 12) {
    console.log(`[mixtapes] season ${key}: only ${counts.size} distinct plays — month too thin, no tape`)
    return
  }
  const lib = await host.loadLibraryTracks()
  const byId = tracksBySongId(lib)
  const ranked = [...counts.entries()]
    .sort((x, y) => y[1] - x[1])
    .map(([id]) => byId.get(id))
    .filter((t): t is Record<string, unknown> => !!t)
    .flatMap((t) => {
      const id = toSongId(t.id)
      return id === null ? [] : [{
        id, title: String(t.title || ''), artist: String(t.artist || ''),
        album: String(t.album || ''), genre: String(t.genre || ''),
        bpm: typeof t.bpm === 'number' ? t.bpm : null,
        duration: typeof t.duration === 'number' ? t.duration : undefined,
        playCount: typeof t.playCount === 'number' ? t.playCount : undefined,
        rating: typeof t.rating === 'number' ? t.rating : undefined,
      }]
    })
    .filter((t) => !isSkitOrIntro(t))
    .slice(0, 30)
  if (ranked.length < 12) return

  const monthName = prevStart.toLocaleString('en-US', { month: 'long' })
  const yy = String(prevStart.getFullYear()).slice(2)
  const r = await buildMixtapeProposal(
    host, ranked,
    `${monthName} ${prevStart.getFullYear()} — the month that actually happened`,
    `This is the HONEST tape of ${monthName} ${prevStart.getFullYear()} — the songs Jake actually lived in, ranked by his real plays this month. Title it "${monthName} '${yy}" or riff very close. Sequence for MEMORY — how the month felt — not for a gym.`,
  )
  if (!r.ok) { console.warn('[mixtapes] season dub failed:', r.error); return }
  const id = `mix-season-${key}`
  const tape: Mixtape = {
    id,
    title: r.title,
    commentary: r.commentary,
    tracks: r.tracks,
    // Legacy fields the type still carries for old tapes; a tape made now
    // is one sequence, so the sides stay empty and nothing reads them.
    tapeLength: 90,
    sideA: [],
    sideB: [],
    linerNotes: r.linerNotes,
    createdAt: new Date().toISOString(),
    inkColor: INKS_SEASON[prevStart.getMonth() % INKS_SEASON.length],
    seasonal: key,
  }
  const wrote = await mutateMixtapeStore(MIXTAPE_TOMBSTONES_FILE(), async () => {
    const cur = await loadMixtapes()
    if (cur.some((m) => m.seasonal === key)) return false // raced another writer
    cur.unshift(tape)
    await saveMixtapes(cur)
    return true
  })
  if (!wrote) return
  // Written AFTER the tape lands: a crash between the two costs a re-dub,
  // which is recoverable. The other order would lose the month silently.
  await rememberDubbedSeason(key)
  console.log(`[mixtapes] season tape dubbed: "${r.title}" (${key}) — ${r.tracks.length} songs`)
}

export function registerMixtapesIpc(host: MixtapesHost): void {
  const { ipc } = host
  // Season tapes: check shortly after boot (let the app settle), then daily.
  setTimeout(() => { void maybeDubSeasonTape(host).catch(() => {}) }, 90_000)
  setInterval(() => { void maybeDubSeasonTape(host).catch(() => {}) }, 24 * 60 * 60 * 1000)

  ipc.handle('mixtape-voices', async () => {
    return { ok: true, voices: mixtapeVoiceRoster().map((v) => ({ id: v.id, name: v.name })) }
  }, { public: true })

  ipc.handle('mixtapes-list', async () => {
    try {
      const mixtapes = await loadMixtapes()
      return { ok: true, mixtapes }
    } catch (err) {
      console.error('[mixtapes] refusing to serve a possibly-torn store:', err)
      return { ok: false, mixtapes: [] }
    }
  }, { public: true })

  ipc.handle('build-mixtape', async (
    _e,
    tracks: MixtapeInputTrack[],
    tapeLength: 60 | 90 | 120,
    dedication?: string,
    note?: string,
  ) => {
    try {
      return await buildMixtapeProposal(host, tracks, dedication, note)
    } catch (err) {
      return { ok: false, error: 'api-failed' }
    }
  }, { refuse: REFUSED_SENDER })

  // Upsert by id. The renderer sends the full record (from a confirmed
  // build proposal, or an edit like attaching an intro).
  ipc.handle('mixtape-save', async (_e, tape: Mixtape) => {
    try {
      // A tape is valid if it has EITHER shape: `tracks` (2026-08-08 rules)
      // or the two side arrays (everything Jake recorded before that).
      // Requiring both would have rejected every new tape outright.
      const hasNew = Array.isArray(tape?.tracks)
      const hasOld = Array.isArray(tape?.sideA) && Array.isArray(tape?.sideB)
      if (!tape?.id || (!hasNew && !hasOld)) {
        return { ok: false, error: 'Malformed mixtape.' }
      }
      if (hasNew && (tape.tracks as number[]).length > MAX_TAPE_SONGS) {
        return { ok: false, error: `A tape holds ${MAX_TAPE_SONGS} songs.` }
      }
      // Locked read-modify-write + tombstone clear (a saved tape is alive by the
      // owner's word, so a deliberate re-creation isn't re-deleted by the next
      // sync) — mixtape-store-writes.ts.
      await upsertMixtape(MIXTAPE_STORE_IO(), tape)
      scheduleMixtapeHubConverge()
      return { ok: true }
    } catch (err) {
      return { ok: false, error: safeIpcError(err, 'io-failed') }
    }
  }, { refuse: REFUSED_SENDER })

  // Delete gates on the stable mixtape id (identity, not text). The
  // renderer confirms with the user first (ConfirmDialog).
  ipc.handle('mixtape-delete', async (_e, id: string) => {
    try {
      // Durable record of the deletion — the hub and the harvest union it so
      // the tape stays dead everywhere and can never be resurrected by a sync
      // ("existence is not memory"). Locked, and a hub reply computed before
      // this can't undo it (mixtape-store-writes.ts).
      const removed = await removeMixtape(MIXTAPE_STORE_IO(), id)
      if (!removed) return { ok: false, error: 'No mixtape with that id.' }
      const { gone } = removed
      scheduleMixtapeHubConverge()
      if (gone?.introPath) await unlink(gone.introPath).catch(() => {})
      // The merged tape audio goes with the tape — otherwise every deleted
      // tape leaves a few hundred MB of ALAC behind forever. Identity-gated
      // on the tape's own id inside OUR directory, so this can never aim at
      // library audio.
      return { ok: true }
    } catch (err) {
      return { ok: false, error: safeIpcError(err, 'io-failed') }
    }
  }, { refuse: REFUSED_SENDER })

  // ── Dub to cassette (Jake: "that tape is recorded onto an actual
  // cassette tape") — render each side as ONE continuous audio file:
  // songs in order at full quality, the boundary song truncated at the
  // tape cut, Jake's intro at the head of Side A, talkovers mixed OVER
  // the music at their pinned spots. Play the file out the headphone
  // jack into a real deck; the cassette adds its own character.
  ipc.handle('dub-mixtape', async (
    _e,
    payload: {
      title: string
      sides: Array<{
        label: 'A' | 'B'
        songs: Array<{ absPath: string; cutMs?: number; startMs?: number; id?: number; colonPath?: string }>
        talkovers: Array<{ atMs: number; path: string }>
        introPath?: string
      }>
    },
  ) => {
    try {
      const safe = (payload.title || 'Mixtape').replace(/[\/:*?"<>|]/g, '_').slice(0, 60)
      const outDir = join(homedir(), 'Desktop', 'JakeTunes Dubs', safe)
      await mkdir(outDir, { recursive: true })
      const outputs: string[] = []
      for (const side of payload.sides) {
        if (side.songs.length === 0) continue
        // Pre-flight: every source must exist locally. An EVICTED track
        // (local copy retired by design — pass-through storage) is pulled
        // back from homemini first; only a track homemini can't serve
        // either fails, loudly, by name.
        for (const sng of side.songs) {
          let st = await stat(sng.absPath).catch(() => null)
          if (!st && sng.colonPath && sng.id != null && host.materializeTrack) {
            console.log(`[dub] "${sng.colonPath}" evicted — pulling from homemini for the dub`)
            const m = await host.materializeTrack(sng.colonPath, sng.id).catch(() => ({ ok: false }))
            if (m.ok) st = await stat(sng.absPath).catch(() => null)
          }
          if (!st) return { ok: false, error: `Missing audio for Side ${side.label}: ${sng.absPath.split('/').pop()}.` }
        }
        const inputs: string[] = []
        const chains: string[] = []
        let idx = 0
        const bedRefs: string[] = []
        // Talkover pins are music-relative; an intro at the head of the
        // side shifts everything after it by its own length.
        let introMs = 0
        if (side.introPath) {
          try {
            const { stdout } = await execP('ffprobe', [
              '-v', 'error', '-show_entries', 'format=duration',
              '-of', 'default=nw=1:nk=1', side.introPath,
            ], { timeout: 10_000 })
            introMs = Math.round(parseFloat((stdout || '0').trim()) * 1000) || 0
          } catch { /* unknown intro length — pins stay music-relative */ }
        }
        if (side.introPath) {
          inputs.push('-i', side.introPath)
          chains.push(`[${idx}:a]aresample=44100,aformat=channel_layouts=stereo[s${idx}]`)
          bedRefs.push(`[s${idx}]`)
          idx++
        }
        for (const sng of side.songs) {
          inputs.push('-i', sng.absPath)
          // A mid-song landing plays from startMs; a boundary song ends
          // cutMs of TAPE time after it starts — i.e. start + cut.
          const st = (sng.startMs || 0) / 1000
          let trim = ''
          if (sng.cutMs) trim = `atrim=${st.toFixed(3)}:${(st + sng.cutMs / 1000).toFixed(3)},`
          else if (st > 0) trim = `atrim=start=${st.toFixed(3)},`
          chains.push(`[${idx}:a]${trim}aresample=44100,aformat=channel_layouts=stereo[s${idx}]`)
          bedRefs.push(`[s${idx}]`)
          idx++
        }
        chains.push(`${bedRefs.join('')}concat=n=${bedRefs.length}:v=0:a=1[bed]`)
        let mixRef = '[bed]'
        if (side.talkovers.length > 0) {
          const tvRefs: string[] = []
          for (const tv of side.talkovers) {
            inputs.push('-i', tv.path)
            const delay = Math.max(0, Math.round(tv.atMs + introMs))
            chains.push(`[${idx}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${delay}|${delay}[tv${idx}]`)
            tvRefs.push(`[tv${idx}]`)
            idx++
          }
          chains.push(`[bed]${tvRefs.join('')}amix=inputs=${tvRefs.length + 1}:duration=first:normalize=0[mix]`)
          mixRef = '[mix]'
        }
        const outPath = join(outDir, `Side ${side.label}.m4a`)
        await execP('ffmpeg', [
          '-y', ...inputs,
          '-filter_complex', chains.join(';'),
          '-map', mixRef,
          '-c:a', 'aac', '-b:a', '256k',
          outPath,
        ], { timeout: 600_000, maxBuffer: 1024 * 1024 * 32 })
        outputs.push(outPath)
      }
      if (outputs.length === 0) return { ok: false, error: 'Nothing on the tape to dub.' }
      shell.showItemInFolder(outputs[0])
      return { ok: true, outputs, dir: outDir }
    } catch (err) {
      console.warn('[mixtapes] dub failed:', err)
      return { ok: false, error: safeIpcError(err, 'io-failed') }
    }
  }, { refuse: REFUSED_SENDER })

  // Raw mic capture in → 1979 cassette voice out. Returns the processed
  // path; the renderer previews it via ipod-audio:// and attaches it to
  // the tape with mixtape-save.
  ipc.handle('save-mixtape-intro', async (_e, data: ArrayBuffer | Uint8Array, voiceId?: string) => {
    const stamp = Date.now()
    const dir = INTROS_DIR()
    const rawPath = join(dir, `raw-${stamp}.webm`)
    let stsPath: string | null = null
    try {
      await mkdir(dir, { recursive: true })
      const buf = data instanceof Uint8Array ? data : new Uint8Array(data)
      if (buf.byteLength < 1000) return { ok: false, error: 'Recording too short — try again.' }
      await writeFile(rawPath, buf)
      // Voice changer: swap Jake's take into a station voice BEFORE the
      // tape treatment, so the character still goes through 1979.
      let sourcePath = rawPath
      if (voiceId && voiceId !== 'me') {
        const v = mixtapeVoiceRoster().find((x) => x.id === currentCastId(voiceId))
        if (v?.voiceId) {
          stsPath = await speechToSpeech(rawPath, v.voiceId)
          sourcePath = stsPath
        }
      }
      const outPath = join(dir, `intro-${stamp}.m4a`)
      await process1979(sourcePath, outPath)
      return { ok: true, path: outPath }
    } catch (err) {
      console.warn('[mixtapes] intro processing failed:', err)
      return { ok: false, error: safeIpcError(err, 'io-failed') }
    } finally {
      await unlink(rawPath).catch(() => {})
      if (stsPath) await unlink(stsPath).catch(() => {})
    }
  }, { refuse: REFUSED_SENDER })
}
