import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { getPreviewSnapshot, playPreview, previewTimeFor, seekPreview, stopPreview, subscribePreview } from '../previewPlayer'
import type { MatchedPassage } from './passage'
import { playhead, stamp, timeline, type Scene } from './passageTimeline'
import './passage.css'

interface RecordInfo { title: string; artist: string; sleeve: ReactNode; year?: number | string }
const current = () => getPreviewSnapshot().playingId
const labels = { source: 'Original', fitted: 'Speed change', song: 'Your song' }
const Trace = memo(function Trace({ peaks }: { peaks: number[] }) {
  const d = peaks.map((p, i) => {
    const h = Math.max(1, Math.round(p * 25))
    return 'M' + (i + 0.5) + ' ' + (26 - h) + 'v' + (2 * h)
  }).join('')
  return <svg viewBox={'0 0 ' + peaks.length + ' 52'} preserveAspectRatio="none" aria-hidden="true">
    <path d={d} stroke="currentColor" strokeWidth="0.74" />
  </svg>
})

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
  const record = scene === 'song' ? song : original
  const speed = Number((match.speed * 100 - 100).toFixed(1))
  const peaks = { source: pair.sourcePeaks, fitted: pair.fittedPeaks, song: pair.songPeaks }
  const name = scene === 'song' ? 'In your song' : scene === 'fitted' ?
    Math.abs(speed) + '% ' + (speed > 0 ? 'faster' : 'slower') : 'The original'
  return <section className="passage" aria-label="Sample comparison">
    <div className="passage-top">
      <button onClick={close}>‹ Both records</button>
      <span>{result.guided ? 'Listening guide · approximate times' :
        preview ? 'Matched in a preview' : 'Matched in your library'}</span>
    </div>
    <div className="passage-stage" key={scene}>
      <div className="passage-jacket">{record.sleeve}</div>
      <div>
        <h3>{name}</h3>
        <h2>{record.title}</h2>
        <p>{record.artist}{record.year ? ' · ' + record.year : ''}</p>
        <span className="passage-time">{scene !== 'song' && preview ? 'Preview ' : ''}{stamp(clock)}</span>
      </div>
    </div>
    <div className="passage-traces">
      {steps.map((c, i) => {
        const active = c.scene === scene
        const text = c.scene === 'fitted' ? match.speed.toFixed(2) + '×' : stamp(c.start)
        const item = c.scene === 'song' ? song : original
        return <button className="passage-row" data-lane={c.scene} key={c.scene}
          aria-label={'Play ' + labels[c.scene] + ' · ' + item.title} aria-current={active ? 'step' : undefined}
          title={'Listen to ' + item.title + ' from the same point'}
          onClick={() => play(c.scene, playing && !active && fraction < 0.95 ? fraction * c.duration : 0)}>
          <span className="passage-number">{i + 1}</span>
          <span className="passage-label"><b>{labels[c.scene]}</b><small>{preview && c.scene === 'source' ? 'Clip ' : ''}{text}</small></span>
          <span className="passage-wave">
            <Trace peaks={peaks[c.scene]} />
            {active && <span className="passage-played" style={{ width: (fraction * 100) + '%' }} />}
            <span className="passage-cursor" style={{ left: (fraction * 100) + '%' }} />
          </span>
        </button>
      })}
    </div>
    <div className="passage-controls">
      <button className="samples-hear" onClick={() => playing ? stop() : play()}>
        {playing ? 'Stop' : blocked || !started ? 'Play sample' : 'Replay sample'}
      </button>
      <span role="status">{blocked ? 'Playback didn’t start. Click Play sample to retry.' :
        playing ? 'Tap a waveform to switch at the same point.' : original.artist + ' → ' + song.artist}</span>
    </div>
  </section>
}
