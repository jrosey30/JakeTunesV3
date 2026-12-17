import { memo, useEffect, useMemo, useRef, useState } from 'react'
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
import { reference, startStudy, type Study, type Lane } from './score'
import './breakdown.css'

const clock = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
const colors: Record<string, string> = { A: '#17679c', B: '#95640f', C: '#7251ad', D: '#242422' }

// Each peak is measured from the rendered lane, including silence between cuts.
const Wave = memo(function Wave({ lane, peaks, duration }: { lane: Lane; peaks: number[]; duration: number }) {
  const paths: Record<string, string> = {}
  const labels = lane.cuts.some(c => c.label) && lane.cuts.length <= 8
  let cut = 0
  peaks.forEach((p, i) => {
    const t = (i + 0.5) * duration / peaks.length
    while (lane.cuts[cut + 1]?.at <= t) cut++
    const ink = colors[lane.cuts[cut]?.label ?? ''] || '#242422'
    const h = Math.round(49 * p)
    paths[ink] = (paths[ink] || '') + 'M' + (i + 0.5) + ' ' + (50 - h) + 'v' + (h * 2)
  })
  return <>
    <svg viewBox={'0 0 ' + peaks.length + ' 100'} preserveAspectRatio="none" aria-hidden="true">
      {Object.entries(paths).map(([color, d]) => <path key={color} d={d} stroke={color} strokeWidth="0.86" />)}
    </svg>
    {labels && lane.cuts.map((c, i) => c.label && <small key={i} style={{
      left: c.at / duration * 100 + '%', color: colors[c.label],
    }}>{c.label}</small>)}
  </>
})

function Sleeve({ track, hash }: { track: Track; hash?: string }) {
  const [failed, setFailed] = useState(false)
  return <div className="sb-sleeve" aria-hidden="true">
    <div className="sb-disc" />
    {hash && !failed ? <img src={albumArtUrl(hash, 600)} alt="" onError={() => setFailed(true)} /> :
      <div className="sb-cover"><b>{track.artist.slice(0, 1)}{track.title.slice(0, 1)}</b></div>}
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
  const stacked = lanes.length > 1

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
      {lesson.chapters.map((ch, i) => <button key={i} ref={i === index ? active : undefined}
        aria-current={i === index ? 'step' : undefined} onClick={() => move({ index: i, time: 0 }, true)}>
        <span>{String(i + 1).padStart(2, '0')}</span>
        <div>{ch.title}{ch.kind === 'record' && <small>{study.records[Number(ch.lanes[0].source)].track?.artist}</small>}</div>
      </button>)}
    </nav>
    <div className="sb-main">
      <section className="sb-stage">
        <div className="sb-kicker">{chapter.kind === 'record' ? (lanes[0].source === 0 ? 'Your song' : 'Source recording') :
          study.power ? 'Reconstruction' : 'Your loop'}
          {chapter.kind === 'record' && <span>{clock(record.start)} – {clock(record.start + record.seconds)}</span>}
        </div>
        <h2>{chapter.title}</h2>
        {chapter.kind === 'record' && <p><strong>{shown.artist}</strong>{shown.album && ' · ' + shown.album}</p>}
        {!stacked && <Sleeve key={shown.id} track={shown} hash={lib.artworkMap[albumKeyOf(shown)]} />}
        <p>{!study.power && chapter.kind === 'record'
          ? 'Choose Edit cues to hear a different passage.'
          : chapter.note}</p>
        <div className={'sb-lanes' + (stacked ? ' sb-stacked' : '')}>
          {lanes.map((lane, i) => <div className="sb-row" key={i}>
            {stacked && <div className="sb-strip">
              <strong>{lane.name}</strong>
              <button aria-label={'Mute ' + lane.name} aria-pressed={muted.includes(i)}
                onClick={() => { setSolo(null); setMuted(muted.includes(i) ? muted.filter(n => n !== i) : [...muted, i]) }}>M</button>
              <button aria-label={'Solo ' + lane.name} aria-pressed={solo === i} onClick={() => setSolo(solo === i ? null : i)}>S</button>
            </div>}
            <div className="sb-wave" data-quiet={solo === null ? muted.includes(i) : solo !== i}
              onClick={e => {
                const { left, width } = e.currentTarget.getBoundingClientRect()
                move({ index, time: Math.min(0.999, Math.max(0, (e.clientX - left) / width)) * duration })
              }}>
              <Wave lane={lane} peaks={lesson.sounds[index][i].peaks} duration={duration} />
              <div className="sb-head" style={{ left: time / duration * 100 + '%' }} />
            </div>
          </div>)}
        </div>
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
