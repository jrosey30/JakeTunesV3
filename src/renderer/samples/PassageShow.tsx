import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { getPreviewSnapshot, playPreview, previewTimeFor, seekPreview, stopPreview, subscribePreview } from '../previewPlayer'
import type { MatchedPassage } from './passage'
import { playhead, stamp, timeline, type Scene } from './passageTimeline'
import './passage.css'

export interface RecordInfo {
  title: string; artist: string; sleeve: ReactNode; year?: number | string; album?: string; bpm?: number; duration?: number
}
const current = () => getPreviewSnapshot().playingId
const labels = { source: 'Original', fitted: 'Speed change', song: 'Your song' }
const pct = (n: number) => Math.min(1, Math.max(0, n)) * 100 + '%'
const short = (seconds: number) => stamp(Math.round(seconds)).split('.')[0]
const tempo = (r: RecordInfo) => r.bpm && r.bpm > 0 ? Math.round(r.bpm) + ' BPM' : String(r.year || '')

export function SceneHeader({ label, detail, progress, peaks, fraction = 0 }: {
  label: string; detail: string; progress: number; peaks?: number[]; fraction?: number
}) {
  const pos = Math.floor(fraction * (peaks?.length || 0))
  return <>
    <div className="passage-header">
      <strong>{label}</strong>
      <span className="passage-lcd">
        <span className="passage-meter" aria-hidden="true">
          {Array.from({ length: 8 }, (_, i) => <i key={i} style={{ transform: 'scaleY(' + (.2 + .8 * (peaks?.[pos + i - 4] ?? .55)) + ')' }} />)}
        </span>
        {detail}
      </span>
    </div>
    <div className="passage-rule" aria-hidden="true"><i style={{ transform: 'scaleX(' + Math.min(1, Math.max(0, progress)) + ')' }} /></div>
  </>
}

type Region = { at: number; end: number; ink: string; label?: string }
const none: Region[] = []
// Ordinary matches have aligned time windows, not inferred producer edits.
// Breakdown supplies actual, possibly non-contiguous, cuts from the score.
const parts = ['#156ba2', '#956307', '#6d53b5', '#151515'].map((ink, i) =>
  ({ at: i / 4, end: (i + 1) / 4, ink, label: 'ABCD'[i] }))
const Trace = memo(function Trace({ peaks, ink, regions }: { peaks: number[]; ink: string; regions: Region[] }) {
  const paths: Record<string, string> = {}
  peaks.forEach((p, i) => {
    const t = (i + 0.5) / peaks.length
    const color = regions.find(r => r.at <= t && r.end > t)?.ink ?? ink
    const h = Math.max(.28, p * 49)
    paths[color] = (paths[color] ?? '') + 'M' + (i + .5) + ' ' + (50 - h) + 'v' + 2 * h
  })
  return <svg viewBox={'0 0 ' + peaks.length + ' 100'} preserveAspectRatio="none" aria-hidden="true">
    {Object.entries(paths).map(([color, d]) => <path key={color} d={d} stroke={color} strokeWidth=".78" />)}
  </svg>
})

export function PlayingWave({ peaks, ink = '#121212', fraction, regions = none, active = true }: {
  peaks: number[]; ink?: string; fraction: number; regions?: Region[]; active?: boolean
}) {
  return <span className="passage-wave" aria-hidden="true">
    {regions.map(({ at, end, ink: color, label }, i) =>
      <span key={i} className="passage-slice" data-live={active && fraction >= at && fraction < end}
        style={{ left: pct(at), width: pct(end - at), color }}>
        {label && <b>{label}</b>}
      </span>)}
    <Trace peaks={peaks} ink={ink} regions={regions} />
    {active && <>
      {/* Move the clipping window and its contents in opposite directions.
          The waveform stays registered with the grey copy without redrawing the paths. */}
      <span className="passage-ink" style={{ transform: 'translateX(-' + pct(1 - fraction) + ')' }}>
        <span style={{ transform: 'translateX(' + pct(1 - fraction) + ')' }}>
          <Trace peaks={peaks} ink={ink} regions={regions} />
        </span>
      </span>
      <span className="passage-headroom">
        <span className="passage-cursor" style={{ transform: 'translateX(' + pct(fraction) + ')' }} />
      </span>
    </>}
  </span>
}

export function RecordFace({ title, artist, detail, sleeve, seconds }: {
  title: string; artist: string; detail?: string; sleeve: ReactNode; seconds: number
}) {
  return <>
    <h2 className="passage-heading" data-wide={title.length > 20} title={title}>{title}</h2>
    <div className="passage-credit"><strong title={artist}>{artist}</strong><span title={detail}>{detail}</span></div>
    <div className="passage-jacket" key={artist + '\n' + title}>
      <div className="passage-disc" aria-hidden="true">
        <div className="passage-label-spin" style={{ transform: 'rotate(' + seconds * 200 + 'deg)' }}>
          {sleeve}
        </div>
      </div>
      {sleeve}
    </div>
  </>
}

export function RecordIntro({ song, original, songId, sourceId, store }: {
  song: RecordInfo; original: RecordInfo; songId: string; sourceId: string
  store?: { peaks: number[]; duration: number }
}) {
  const id = useSyncExternalStore(subscribePreview, current)
  const ours = id === songId || id === sourceId
  const [position, setPosition] = useState(0)
  useEffect(() => {
    if (!id || !ours) { setPosition(0); return }
    let frame: number
    function follow() {
      if (!id || current() !== id) return
      setPosition(previewTimeFor(id))
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [ours, id])
  const showSong = id === songId || (!store && id !== sourceId)
  const record = showSong ? song : original
  const clip = !showSong && store
  const seconds = ours ? position : 0
  const duration = clip ? clip.duration : (record.duration ?? 0) / 1000
  const fraction = duration ? seconds / duration : 0
  return <div className="passage-intro passage-layout">
    <SceneHeader label={showSong ? 'Your song' : clip ? 'Record Store preview' : 'Sample source'}
      detail={ours ? stamp(seconds) : tempo(record)} peaks={clip ? clip.peaks : undefined}
      progress={fraction} fraction={fraction} />
    <RecordFace {...record} detail={record.album} seconds={seconds} />
    {clip && <div className="passage-main-wave"><PlayingWave peaks={clip.peaks} fraction={fraction} /></div>}
  </div>
}

export default function PassageShow({ song, original, result, close, autoStart }: {
  song: RecordInfo; original: RecordInfo; result: MatchedPassage; close: () => void; autoStart: boolean
}) {
  const { match, pair, hasEdit, preview } = result
  const steps = useMemo(() => timeline(match, hasEdit, pair.gap), [match, hasEdit, pair])
  const [solo, setSolo] = useState<Scene>()
  const [time, setTime] = useState(0)
  const [blocked, setBlocked] = useState(false)
  const [started, setStarted] = useState(false)
  const id = useSyncExternalStore(subscribePreview, current)
  const url = useRef('')
  const mine = useRef('')
  const playing = !!id && id === mine.current
  function stop() {
    if (mine.current && current() === mine.current) stopPreview()
    if (url.current) URL.revokeObjectURL(url.current)
    url.current = mine.current = ''
  }
  function play(which?: Scene, offset = 0) {
    stop()
    setBlocked(false)
    setStarted(true)
    setTime(offset)
    setSolo(which)
    const clip = which ? pair[which] : pair.show
    url.current = URL.createObjectURL(clip)
    mine.current = 'samples/passage/' + url.current
    const record = which === 'song' ? song : original
    playPreview(mine.current, url.current, which ? record.title : original.title + ' → ' + song.title,
      which ? record.artist : original.artist + ' → ' + song.artist, () => setBlocked(true))
    if (offset) seekPreview(offset)
  }
  useEffect(() => {
    if (autoStart) play()
    return stop
  }, [result])
  useEffect(() => {
    if (!playing) return
    let frame: number
    function follow() {
      if (!mine.current || current() !== mine.current) return
      setTime(previewTimeFor(mine.current))
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [playing, id])

  const { scene, fraction, clock } = playhead(steps, time, solo)
  const speed = Number((match.speed * 100 - 100).toFixed(1))
  const peaks = { source: pair.sourcePeaks, fitted: pair.fittedPeaks, song: pair.songPeaks }
  const last = steps[steps.length - 1]
  const progress = solo ? fraction : time / (last.at + last.duration)
  const source = steps[0]
  const range = (start: number, length: number) => short(start) + ' – ' + short(start + length)
  const speedText = Math.abs(speed) + '% ' + (speed > 0 ? 'faster' : 'slower')
  const summary = result.guided ? 'Listening guide · approximate times' :
    preview ? 'Matched in a preview' : 'Matched in your library'
  const go = (target: Scene) => play(target, playing && scene !== target && fraction < .95 ?
    fraction * (target === 'source' ? source.duration : match.seconds) : 0)
  const label = scene === 'source' ? 'Sample source' : scene === 'fitted' ? 'Speed change' : 'In your song'
  const detail = scene === 'source' ? 'Original speed' : (tempo(song) || stamp(clock))
  return <section className="passage passage-layout" aria-label="Sample comparison">
    <div className="passage-stage" data-scene={scene}>
      <SceneHeader label={label} detail={detail} progress={progress} peaks={peaks[scene]} fraction={fraction} />
      <div key={scene} className="passage-scene">
        {scene === 'source' ?
          <>
            <RecordFace {...original} seconds={clock} detail={(preview ? 'Clip ' : '') + range(source.start, source.duration)} />
            <p className="passage-note">{result.guided ? 'Listen from the suggested cue in the original.' :
              'Listen for these four sections in “' + song.title + '.”'}</p>
            <div className="passage-main-wave">
              <PlayingWave peaks={pair.sourcePeaks} fraction={fraction} regions={result.guided ? none : parts} />
            </div>
          </> : scene === 'fitted' ?
          <>
            <h2 className="passage-heading">{speed > 0 ? 'Speed up' : 'Slow down'} the sample</h2>
            <p className="passage-note">{source.duration.toFixed(2)} seconds become {match.seconds.toFixed(2)} seconds.</p>
            {(['source', 'fitted'] as const).map(which =>
              <button key={which} className="passage-compare" onClick={() => go(which)}>
                <span><strong>{which === 'source' ? 'Original speed' : 'About ' + speedText}</strong>
                  {which === 'fitted' && playing && <b>●　Playing</b>}</span>
                <span className="passage-main-wave">
                  <PlayingWave peaks={peaks[which]} fraction={fraction} regions={parts} active={which === 'fitted'} />
                </span>
              </button>)}
          </> :
          <>
            <h2 className="passage-heading" data-wide={song.title.length > 20}>{song.title}</h2>
            <div className="passage-credit"><strong>{song.artist}</strong><span>{range(last.start, last.duration)}</span></div>
            <p className="passage-note">{result.guided ? 'Compare the two suggested passages.' :
              'Listen for “' + original.title + '” in the mix.'}</p>
            <div className="passage-main-wave">
              <PlayingWave peaks={pair.songPeaks} fraction={fraction} />
            </div>
            <div className="passage-stack">
              {steps.map(c =>
                <button key={c.scene} onClick={() => go(c.scene)} title={'Switch to ' + labels[c.scene]}>
                  <b>{c.scene === 'fitted' ? speedText : labels[c.scene]}</b>
                  <PlayingWave peaks={peaks[c.scene]} fraction={fraction}
                    ink={c.scene === 'song' ? '#101010' : c.scene === 'source' ? '#156ba2' : '#6d53b5'} />
                </button>)}
            </div>
          </>}
      </div>
    </div>
    <div className="passage-transport">
      <div className="passage-controls">
        <button className="passage-toggle" onClick={() => playing ? stop() : play()}
          aria-label={playing ? 'Stop' : blocked || !started ? 'Play sample' : 'Replay sample'}
          title={playing ? 'Stop' : blocked || !started ? 'Play sample' : 'Replay sample'}>
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
            <path fill="currentColor" d={playing ? 'M4 4h12v12H4z' : 'M5 2l13 8-13 8z'} />
          </svg>
        </button>
        {steps.map(c => <button className="passage-row" data-lane={c.scene} key={c.scene}
          aria-label={'Play ' + labels[c.scene] + ' · ' + (c.scene === 'song' ? song.title : original.title)}
          aria-current={c.scene === scene ? 'step' : undefined} onClick={() => go(c.scene)}>
          <b>{labels[c.scene]}</b>
          <small>{c.scene === 'fitted' ? match.speed.toFixed(2) + '×' :
            (preview && c.scene === 'source' ? 'Clip ' : '') + stamp(c.start)}</small>
        </button>)}
        <span role="status">{blocked ? 'Playback didn’t start. Click Play sample to retry.' : ''}</span>
      </div>
      <div className="passage-top"><button onClick={close}>‹ Both records</button><span>{summary}</span></div>
    </div>
  </section>
}
