import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { Track } from '../types'
import { useLibrary } from '../context/LibraryContext'
import { usePlayback } from '../context/PlaybackContext'
import { useAudio } from '../hooks/useAudio'
import { useEscape, useKeyLayer } from '../hooks/useKeyboard'
import { getPreviewSnapshot, subscribePreview } from '../previewPlayer'
import { albumArtUrl } from '../artRevision'
import { albumKeyOf } from '../utils/albumKey'
import { CueEditor } from './CueEditor'
import { loadLesson, SamplePlayer, type Lesson, type Position } from './player'
import { reference, startStudy, type Study, type Chapter, type Lane, type Cut } from './score'
import type { Sound } from './render'
import { PlayingWave, RecordFace, SceneHeader } from './PassageShow'
import './breakdown.css'

const clock = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
const letters = 'ABCD'
const colors: Record<string, string> = {
  A: '#156ba2', B: '#956307', C: '#6d53b5', D: '#151515',
  Kick: '#156ba2', Snare: '#956307', Hat: '#6d53b5', Ghost: '#151515',
}
const laneInk = { 0: colors.D, 1: colors.A, 2: colors.D, 3: colors.B, sub: colors.C, chords: colors.A }

// Mix the rendered samples before measuring peaks. The individual lane
// drawings are normalized, so adding their peaks would misrepresent the mix.
function mixPeaks(sounds: Sound[], muted: number[], solo: number | null) {
  const rows = sounds.filter((_, i) => solo === null ? !muted.includes(i) : i === solo)
  if (rows.length === 1) return rows[0].peaks
  const peaks = sounds[0].peaks.map(() => 0)
  for (let channel = 0; channel < 2; channel++) {
    const audio = rows.map(s => s.channels[channel])
    if (!audio.length) break
    const frames = audio[0].length
    for (let i = 0; i < frames; i++) {
      let sample = 0
      for (let n = 0; n < audio.length; n++) sample += audio[n][i]
      const bucket = Math.floor(i * peaks.length / frames)
      peaks[bucket] = Math.max(peaks[bucket], Math.abs(sample))
    }
  }
  const max = Math.max(...peaks) || 1
  return peaks.map(p => p / max)
}

function regionsFor(cues: Cut[], start: number, end: number) {
  return cues.flatMap(({ at, duration, label }) => {
    if (!label || !colors[label] || at < start || at >= end) return []
    // In the dense drum pattern, label the downbeat and backbeats only.
    const dense = label.length > 1 && start > 0 && at !== start && label !== 'Snare'
    return [{ at: (at - start) / (end - start), end: (at + duration - start) / (end - start),
      ink: colors[label], label: dense ? undefined : label }]
  })
}

function recordChapter(chapter: Chapter) {
  const [lane] = chapter.lanes
  // The vocal source has gaps between the two marked fragments.
  return chapter.kind === 'record' || (chapter.lanes.length === 1 && lane.source === 3 &&
    lane.cuts.some(c => !c.label))
}

// Every row keeps its own chapter and time bounds so clicking either
// waveform seeks to the corresponding sample in the original schedule.
function sceneFor(lesson: Lesson, index: number, power: boolean) {
  const chapter = lesson.chapters[index]
  const { lanes, duration } = chapter
  const [{ source, cuts: cues }] = lanes
  function row(label: string, start: number, end: number, i = index) {
    const peaks = lesson.sounds[i][0].peaks
    const { duration, lanes } = lesson.chapters[i]
    return { label, start, end, index: i, regions: regionsFor(lanes[0].cuts, start, end),
      peaks: peaks.slice(Math.round(start / duration * peaks.length), Math.round(end / duration * peaks.length)) }
  }
  if (recordChapter(chapter)) {
    // Map the isolated hits back to their positions on the unedited record.
    const marks = power && source === 2 ? lesson.chapters[index + 1].lanes[0].cuts.slice(0, 4)
      .map(c => ({ ...c, at: c.from })) : cues
    return { record: true, regions: regionsFor(marks, 0, duration) }
  }
  if (lanes.length > 1) return { stacked: true }
  if (!power || (source === 1 && cues.length === 8)) return { grid: true, regions: regionsFor(cues, 0, duration) }
  if (source === 3 && !cues.at(-1)?.preservePitch) {
    return { compare: [row('Two fragments', 0, lesson.chapters[index - 1].duration, index - 1),
      row(cues.map(c => c.label).join(' · '), 0, duration)] }
  }
  const split = cues[source === 1 ? 2 : source === 2 ? 4 : 1].at
  const labels = source === 1 ? ['Original speed', 'About ' + Math.round((split / (duration - split) - 1) * 100) + '% faster'] :
    source === 2 ? ['Four isolated hits', 'New rhythm'] :
      ['From the record · ' + split.toFixed(2) + ' s', 'One bar · ' + (duration - split).toFixed(2) + ' s']
  return { compare: [row(labels[0], 0, split), row(labels[1], split, duration)] }
}

function BeatGrid({ lane, time, duration, seek }: {
  lane: Lane; time: number; duration: number; seek: (event: MouseEvent<HTMLElement>) => void
}) {
  return <div className="sb-grid" aria-label="Four bars, two beats per cut">
    <div className="sb-grid-labels">{[...letters].map(letter =>
      <b key={letter} style={{ color: colors[letter] }}>{letter}</b>)}</div>
    <div className="sb-sequence" onClick={seek}>
      <div className="sb-beats">{Array.from({ length: 16 }, (_, i) => <span key={i}>{i % 4 + 1}</span>)}</div>
      {lane.cuts.map(({ at, duration: length, label }, i) => label && <span key={i}
        data-played={time >= at} data-active={time >= at && time < at + length}
        style={{ top: letters.indexOf(label) * 25 + '%', left: at / duration * 100 + '%',
          width: length / duration * 100 + '%', color: colors[label] }} />)}
      <i style={{ transform: 'translateX(' + time / duration * 88 + 'cqw)' }} />
    </div>
  </div>
}

function Listen({ lesson, study }: { lesson: Lesson; study: Study }) {
  const { state: lib } = useLibrary()
  const { state: pb } = usePlayback()
  const { togglePlayPause } = useAudio()
  const [pos, setPos] = useState<Position>({ index: 0, time: 0 })
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(false)
  const [muted, setMuted] = useState<number[]>([])
  const [solo, setSolo] = useState<number | null>(null)
  const [error, setError] = useState('')
  const player = useRef<SamplePlayer | null>(null)
  const paused = useRef<typeof pb | null>(null)
  const current = useRef(pb)
  current.current = pb
  const attempt = useRef(0)
  const active = useRef<HTMLButtonElement>(null)
  const scrub = useRef(false)
  const { index, time } = pos
  const chapter = lesson.chapters[index]
  const { lanes, duration } = chapter
  const record = study.records[Number(lanes[0].source)] ?? study.records[0]
  const shown = record.track!
  const hash = lib.artworkMap[albumKeyOf(shown)]
  const sleeve = <span className="samples-cover" aria-hidden="true">
    {hash && <img key={hash} src={albumArtUrl(hash, 600)} alt="" onError={e => { e.currentTarget.hidden = true }} />}
  </span>
  const scene = useMemo(() => sceneFor(lesson, index, study.power), [lesson, index, study.power])
  const sounds = lesson.sounds[index]
  const master = useMemo(() => mixPeaks(sounds, muted, solo), [sounds, muted, solo])
  const fraction = time / duration
  const progress = lesson.chapters.reduce((sum, c, i) => i < index ? sum + c.duration : sum, time) /
    lesson.chapters.reduce((sum, c) => sum + c.duration, 0)

  function seek(i = index, start = 0, end = duration) {
    return (e: MouseEvent<HTMLElement>) => {
      const { left, width } = e.currentTarget.getBoundingClientRect()
      const at = Math.min(0.999, Math.max(0, (e.clientX - left) / width))
      move({ index: i, time: start + at * (end - start) })
    }
  }

  function pause() {
    attempt.current++
    player.current?.stop()
    setPlaying(false)
    scrub.current = false
  }
  function move(next: Position, start = playing, repeat = loop) {
    setPos(next)
    const changed = next.index !== index
    if (changed) { setMuted([]); setSolo(null) }
    if (!start) return
    const token = ++attempt.current
    const failed = () => {
      if (token !== attempt.current) return
      pause()
      setError('Could not play the clip. Try again.')
    }
    try {
      const audio = player.current ??= new SamplePlayer(lesson)
      if (pb.isPlaying) {
        paused.current = pb
        togglePlayPause()
      }
      audio.volume(pb.volume)
      void audio.play(next, repeat).catch(failed)
      audio.mix(next.index, changed ? [] : muted, changed ? null : solo)
      setError('')
      setPlaying(true)
    } catch { failed() }
  }
  function toggle() {
    if (playing) pause()
    else move(time >= duration ? { index: 0, time: 0 } : pos, true)
  }
  useKeyLayer('sample-breakdown', true, e => {
    if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    e.preventDefault()
    if (!e.repeat) toggle()
  }, { modal: true })

  useEffect(() => {
    const unsubscribe = subscribePreview(() => {
      if (getPreviewSnapshot().playingId) { paused.current = null; pause() }
    })
    return () => {
      unsubscribe()
      attempt.current++
      player.current?.close()
      player.current = null
      const before = paused.current, now = current.current
      if (before?.nowPlaying && !now.isPlaying && before.nowPlaying === now.nowPlaying &&
        before.queue === now.queue && before.position === now.position) togglePlayPause()
    }
  }, [togglePlayPause])
  useEffect(() => {
    if (pb.isPlaying) { paused.current = null; pause() }
    player.current?.volume(pb.volume)
  }, [pb.isPlaying, pb.volume])
  useEffect(() => { active.current?.scrollIntoView({ block: 'nearest' }) }, [index])
  useEffect(() => { player.current?.mix(index, muted, solo) }, [index, muted, solo])
  useEffect(() => {
    if (!playing) return
    let frame: number
    const tick = () => {
      const next = player.current?.position()
      if (!next) {
        const last = lesson.chapters.length - 1
        pause()
        setPos({ index: last, time: lesson.chapters[last].duration })
        return
      }
      if (next.index !== index) { setMuted([]); setSolo(null) }
      setPos(next)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, index, lesson])

  return <div className="sb-listen">
    <nav aria-label="Chapters">
      {lesson.chapters.map((ch, i) => {
        const track = recordChapter(ch) && study.records[Number(ch.lanes[0].source)].track
        return <button key={i} ref={i === index ? active : undefined}
          aria-current={i === index ? 'step' : undefined} onClick={() => move({ index: i, time: 0 }, true)}>
          <span>{String(i + 1).padStart(2, '0')}</span>
          <div>{track ? <>{track.title}<small>{track.artist}</small></> : ch.title}</div>
        </button>
      })}
    </nav>
    <div className="sb-main">
      <section className="sb-stage passage-layout passage-scene" key={index}>
        <SceneHeader label={scene.record ? (lanes[0].source === 0 ? 'Original recording' : 'Sample source') :
          scene.compare ? 'Isolated cut' : study.power ? 'Reconstruction' : 'Your loop'}
          detail={scene.record && lanes[0].source !== 0 ? 'Original speed' : study.bpm + ' BPM'}
          progress={progress} peaks={master} fraction={fraction} />
        {scene.record ?
          <RecordFace title={shown.title} artist={shown.artist} sleeve={sleeve} seconds={time}
            detail={lanes[0].source === 0 ? shown.album : clock(record.start) + ' – ' + clock(record.start + duration)} /> :
          <h2 className="passage-heading">{chapter.title}</h2>}
        <p className="passage-note">{!study.power && scene.record
          ? 'Choose Edit cues to hear a different passage.' : chapter.note}</p>
        {scene.compare ? <>
          <div className="sb-compare">
            {scene.compare.map(({ label, start, end, index: i, peaks, regions }, n) => {
              const live = i === index && time >= start && (n === 1 || time < end)
              return <div key={n} data-live={live}>
                <div className="sb-compare-label"><strong>{label}</strong>{live && playing && <span>●　Playing</span>}</div>
                <div className="sb-wave" onClick={seek(i, start, end)}>
                  <PlayingWave peaks={peaks} regions={regions} active={live} fraction={live ? (time - start) / (end - start) : 0} />
                </div>
              </div>
            })}
          </div>
          <div className="sb-source">{sleeve}<strong>{shown.artist}</strong><span>{shown.title}</span></div>
        </> : <>
          <div className="sb-wave sb-master" onClick={seek()} data-labels={!!scene.regions?.length}>
            <PlayingWave peaks={master} fraction={fraction} regions={scene.regions} />
          </div>
          {scene.grid && <BeatGrid lane={lanes[0]} time={time} duration={duration} seek={seek()} />}
          {scene.stacked && <div className="sb-lanes">
            {lanes.map((lane, i) => <div className="sb-row" key={i}>
              <div className="sb-strip">
                <strong>{lane.name}</strong>
                <button aria-label={'Mute ' + lane.name} aria-pressed={muted.includes(i)}
                  onClick={() => { setSolo(null); setMuted(muted.includes(i) ? muted.filter(n => n !== i) : [...muted, i]) }}>M</button>
                <button aria-label={'Solo ' + lane.name} aria-pressed={solo === i} onClick={() => setSolo(solo === i ? null : i)}>S</button>
              </div>
              <div className="sb-wave" data-quiet={solo === null ? muted.includes(i) : solo !== i} onClick={seek()}>
                <PlayingWave peaks={sounds[i].peaks} ink={laneInk[lane.source]} fraction={fraction} />
              </div>
            </div>)}
          </div>}
        </>}
        {error && <p role="alert">{error}</p>}
      </section>
      <div className="sb-transport">
        <button aria-label="Previous chapter" disabled={!index} onClick={() => move({ index: index - 1, time: 0 })}>
          <svg viewBox="0 0 20 20"><path d="M3 3h2v14H3z M5 10l12-7v14z" /></svg>
        </button>
        <button className="sb-play" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
          <svg viewBox="0 0 20 20"><path d={playing ? 'M4 3h4v14H4z M12 3h4v14h-4z' : 'M5 2l13 8-13 8z'} /></svg>
        </button>
        <button aria-label="Next chapter" disabled={index === lesson.chapters.length - 1} onClick={() => move({ index: index + 1, time: 0 })}>
          <svg viewBox="0 0 20 20"><path d="M15 3h2v14h-2z M15 10L3 3v14z" /></svg>
        </button>
        <span>{time.toFixed(2)}</span>
        <input aria-label="Seek" type="range" min={0} max={duration} step={0.01} value={time}
          onPointerDown={() => { if (playing) { pause(); scrub.current = true } }}
          onChange={e => move({ index, time: e.target.valueAsNumber }, !scrub.current && playing)}
          onPointerCancel={() => { scrub.current = false }}
          onPointerUp={() => { if (scrub.current) { scrub.current = false; move(pos, true) } }} />
        <span>{duration.toFixed(2)} s</span>
        <button aria-pressed={loop} aria-label="Repeat chapter" title="Repeat chapter" onClick={() => { setLoop(!loop); move(pos, playing, !loop) }}>
          <svg viewBox="0 0 20 20"><path fill="none" stroke="currentColor" strokeWidth="1.8" d="M2 10V8q0-3 3-3h11m-3-3 3 3-3 3M18 10v2q0 3-3 3H4m3 3-3-3 3-3"/></svg>
        </button>
      </div>
    </div>
  </div>
}

export default function SampleBreakdown({ track, onClose, study: source }: {
  track: Track; onClose: () => void; study?: Study
}) {
  const { state: lib } = useLibrary()
  const [study, setStudy] = useState(() => source ?? startStudy(track, lib.tracks))
  const [editing, setEditing] = useState(!source && !study.power)
  const [loops, setLoops] = useState(false)
  const [lesson, setLesson] = useState<Lesson | null>(null)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const selection = useMemo(() => {
    if (!lesson || study.power) return lesson
    const included = (i: number) => (lesson.chapters[i].kind !== 'record') === loops
    return { ...lesson, chapters: lesson.chapters.filter((_, i) => included(i)), sounds: lesson.sounds.filter((_, i) => included(i)) }
  }, [lesson, loops, study.power])
  useEscape('sample-breakdown', true, onClose)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  useEffect(() => {
    if (editing || lesson) return
    const abort = new AbortController()
    setError('')
    void loadLesson(study, abort.signal, setStatus).then(result => {
      if (!abort.signal.aborted) setLesson(result)
    }).catch(() => { if (!abort.signal.aborted) setError('Audio unavailable. Check your records and try again.') })
    return () => abort.abort()
  }, [study, editing, lesson])
  return <dialog ref={dialog} className="sb-dialog" aria-label="Sample breakdown" aria-modal="true"
    onCancel={e => { e.preventDefault(); onClose() }} onMouseDown={e => { if (e.target === dialog.current) onClose() }}>
    <header>
      <b>Sample Breakdown</b>
      <span>{!editing && study.bpm + ' BPM'}</span>
      {!editing && !study.power && lesson?.chapters.some(ch => ch.kind !== 'record') && <>
        <button aria-pressed={!loops} onClick={() => setLoops(false)}>Records</button>
        <button aria-pressed={loops} onClick={() => setLoops(true)}>Try a loop</button>
      </>}
      {!editing && <button onClick={() => setEditing(true)}>Edit cues</button>}
      <button onClick={onClose}>Done</button>
    </header>
    {editing ? <CueEditor initial={study} library={lib.tracks} cancel={lesson ? () => setEditing(false) : undefined}
      apply={next => { setLesson(null); setStudy(next); setEditing(false); setLoops(false) }} /> :
      <>
        {selection?.chapters.length ? <Listen key={String(loops)} lesson={selection} study={study} /> :
          <div className="sb-wait" role="status">{error || (lesson ? 'No playable records. Check the cues.' : status)}</div>}
        {!!lesson?.issues.length && <div className="sb-issues" role="status">{lesson.issues.join(' · ')}</div>}
        {study.power && <footer>
          <span role="status">{lesson && error || 'Approximate edits from the original breakdown'}</span>
          <button onClick={() => { void window.electronAPI.openExternalUrl(reference).then(r => {
            setError(r.ok ? '' : 'Could not open the video.')
          }).catch(() => setError('Could not open the video.')) }}>Watch on X</button>
        </footer>}
      </>}
  </dialog>
}
