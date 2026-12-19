/**
 * Radio (2026-12-13; Jake: "jaketunes radio enters jaketunes under full sets
 * in side bar", "make it take up more space and make it like a fucking
 * radio", "'jaketunes radio' should just say 'Radio'"). A hi-fi receiver that
 * fills the page, after the phone's mockup A (JakeTunesMobile Dr. Claude/
 * radio-A-receiver.png):
 *   - a lit display: the station's number in seven-segment digits and the station's
 *     logo (its name in the dial's type until it has one);
 *   - a glass dial with the stations' numbers printed across it and a needle
 *     that glides to the station tuned;
 *   - a big knob: drag it (the needle drifts with it, quiet between stations)
 *     and it snaps to the nearest station when let go; scroll it a station at
 *     a time;
 *   - the presets under the dial, in the dial's order, FM then AM
 *     (RADIO_NUMBERS), the ones homemini doesn't serve dimmed;
 *   - POWER, and the TUNED and STEREO lamps.
 * The song and artist are NOT here: they are shown once, in the toolbar pill
 * (components/playback/RadioNowPlaying.tsx; Jake: "cant be redundant").
 * ← / → tune the station before / after; Space is power. No skip, no queue,
 * no thumbs. The rules are common/radio-dial.ts; the player is renderer/jtRadio.ts.
 */
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { usePlayback } from '../context/PlaybackContext'
import { useAudio } from '../hooks/useAudio'
import { jtRadio, useJtRadio, useRadioStations, refreshRadioStations } from '../jtRadio'
import { stopPreview } from '../previewPlayer'
import { stopSnippet } from '../concertSnippet'
import { addKeyLayer, focusStateOf } from '../keyboard'
import RadioStationLogo from '../components/RadioStationLogo'
import { radioLineup, radioDigits } from '../../common/jaketunes-radio'
import {
  dialPosition, dialNearest, dialPlace, dialStep, dialSnap, dialFromDrag, dialFromWheel,
  isOnStation, knobAngle, sevenSegment, DIAL_LAST,
} from '../../common/radio-dial'
import '../styles/jt-radio.css'

/** Where the needle was left, so the dial opens where Jake left it. */
let lastNeedle = dialPosition(1)
/** A scroll or an arrow waits this long for the next before tuning in. */
const SETTLE_MS = 250

/** One seven-segment digit, unlit segments ghosted behind the lit ones. */
function Digit({ ch }: { ch: string }): JSX.Element {
  const lit = sevenSegment(ch[0])
  // a top, b top right, c bottom right, d bottom, e bottom left, f top left, g middle
  const seg: Record<string, string> = {
    a: 'M14 4 L50 4 L44 10 L20 10 Z',
    b: 'M52 6 L52 46 L46 42 L46 12 Z',
    c: 'M52 54 L52 94 L46 88 L46 58 Z',
    d: 'M14 96 L50 96 L44 90 L20 90 Z',
    e: 'M12 54 L18 58 L18 88 L12 94 Z',
    f: 'M12 6 L18 12 L18 42 L12 46 Z',
    g: 'M15 50 L20 46 L44 46 L49 50 L44 54 L20 54 Z',
  }
  return (
    <svg className="jt-rx-digit" viewBox="0 0 64 100" aria-hidden="true">
      {Object.entries(seg).map(([k, d]) => (
        <path key={k} d={d} className={lit.includes(k) ? 'jt-rx-seg jt-rx-seg--on' : 'jt-rx-seg'} transform="skewX(-6) translate(6 0)" />
      ))}
      <circle cx={61} cy={93} r={4.5} className={ch.endsWith('.') ? 'jt-rx-seg jt-rx-seg--on' : 'jt-rx-seg'} />
    </svg>
  )
}

export default function RadioView(): JSX.Element {
  const radio = useJtRadio()
  const { state: pb } = usePlayback()
  const { togglePlayPause } = useAudio()
  const { stations, away } = useRadioStations()
  const [needle, setNeedleState] = useState(lastNeedle)
  const [scanning, setScanning] = useState(false)
  const dialRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; pos: number; wasOn: boolean } | null>(null)
  const wheel = useRef(0)
  const settle = useRef<number | null>(null)

  const setNeedle = (pos: number): void => { lastNeedle = pos; setNeedleState(pos) }

  useEffect(() => {
    void refreshRadioStations()
    return () => { if (settle.current !== null) window.clearTimeout(settle.current) }
  }, [])

  const presets = useMemo(() => radioLineup(stations ?? []), [stations])
  const served = useMemo(() => presets.filter((p) => p.served).map((p) => p.place), [presets])
  const powered = radio.stationId !== null
  const tunedPlace = presets.find((p) => p.id === radio.stationId || p.channel === radio.station?.channel)?.place ?? null

  // The needle goes to the station that's on (a preset, the knob let go, the phone's lineup).
  useEffect(() => {
    if (!scanning && tunedPlace !== null) setNeedle(dialPosition(tunedPlace))
  }, [tunedPlace, scanning])

  const start = (id: string): void => {
    // One sound at a time: the library, a preview and a snippet stop first.
    stopPreview()
    stopSnippet()
    if (pb.isPlaying) togglePlayPause()
    void jtRadio.tune(id)
  }

  /** Tune a place on the dial: a served one plays; one homemini doesn't serve is quiet. */
  const tunePlace = (place: number): void => {
    if (settle.current !== null) { window.clearTimeout(settle.current); settle.current = null }
    setNeedle(dialPosition(place))
    const p = presets.find((x) => x.place === place)
    if (!p?.served) { jtRadio.stop(); return }
    if (radio.stationId === p.id && radio.status !== 'unreachable') return
    start(p.id)
  }

  /** The needle moves at once; the station comes on when the scrolling stops. */
  const tuneSoon = (place: number): void => {
    setNeedle(dialPosition(place))
    if (settle.current !== null) window.clearTimeout(settle.current)
    settle.current = window.setTimeout(() => { settle.current = null; tunePlace(place) }, SETTLE_MS)
  }

  const fromPlace = (): number | null => {
    if (tunedPlace !== null) return tunedPlace
    return isOnStation(needle) ? dialNearest(needle).place : dialPlace(needle)
  }

  const power = (): void => {
    if (powered) { jtRadio.stop(); return }
    const ch = dialSnap(served, needle)
    if (ch !== null) tunePlace(ch)
  }

  // ← / → the station before / after; Space is power. Not while typing in a field.
  const keys = useRef({ step: (_d: 1 | -1) => {}, power: () => {} })
  keys.current = {
    step: (d) => { const ch = dialStep(served, fromPlace(), d); if (ch !== null) tuneSoon(ch) },
    power,
  }
  useEffect(() => addKeyLayer('jt-radio', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || focusStateOf(e.target) !== 'none') return false
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      keys.current.step(e.key === 'ArrowRight' ? 1 : -1)
      return true
    }
    if (e.key === ' ' && !e.repeat) {
      e.preventDefault()
      keys.current.power()
      return true
    }
    return false
  }), [])

  // The knob: drag it and the needle drifts with it, quiet between stations; let go and it snaps.
  const span = (): number => (dialRef.current?.getBoundingClientRect().width ?? 800) * 0.6
  const knobDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, pos: needle, wasOn: powered }
    setScanning(true)
  }
  const knobMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d = drag.current
    if (!d) return
    const pos = dialFromDrag(d.pos, e.clientX - d.x, e.clientY - d.y, span())
    setNeedle(pos)
    if (powered && (!isOnStation(pos) || dialNearest(pos).place !== tunedPlace)) jtRadio.stop()
  }
  const knobUp = (): void => {
    const d = drag.current
    drag.current = null
    setScanning(false)
    if (!d) return
    const ch = dialSnap(served, lastNeedle)
    if (ch === null) return
    setNeedle(dialPosition(ch))
    if (d.wasOn) tunePlace(ch)
  }
  const knobWheel = (e: WheelEvent): void => {
    wheel.current += e.deltaY
    const ch = dialFromWheel(served, fromPlace(), wheel.current)
    if (ch === null || ch === fromPlace()) {
      if (Math.abs(wheel.current) >= 100) wheel.current = 0
      return
    }
    wheel.current = 0
    tuneSoon(ch)
  }
  // A scroll on the knob tunes; it must never scroll the page under it.
  // React's onWheel is passive and can't stop that, so the listener is the
  // element's own, not passive, and always reads this render's knobWheel.
  const knobRef = useRef<HTMLDivElement>(null)
  const onKnobWheel = useRef(knobWheel)
  onKnobWheel.current = knobWheel
  useEffect(() => {
    const el = knobRef.current
    if (!el) return
    const on = (e: WheelEvent): void => { e.preventDefault(); onKnobWheel.current(e) }
    el.addEventListener('wheel', on, { passive: false })
    return () => el.removeEventListener('wheel', on)
  }, [])
  // A click on the glass: the needle to the nearest station there.
  const dialClick = (e: ReactMouseEvent<HTMLDivElement>): void => {
    const r = dialRef.current?.getBoundingClientRect()
    if (!r || r.width <= 0) return
    const ch = dialSnap(served, (e.clientX - r.left) / r.width)
    if (ch !== null) tunePlace(ch)
  }

  const onAir = powered && radio.status === 'on' && !scanning
  const shownPlace = scanning ? (isOnStation(needle) ? dialNearest(needle).place : null) : (tunedPlace ?? null)
  const shownStation = shownPlace !== null ? presets.find((p) => p.place === shownPlace) ?? null : null
  // The song on air, beside the logo (Jake: "song artist info etc should appear in that dead space").
  const onAirSong = onAir && radio.track && shownStation?.id === radio.stationId ? radio.track : null
  let line: string | null = null
  if (radio.status === 'unreachable' || (away && stations === null)) line = 'Can’t reach homemini'
  else if (radio.status === 'nothing') line = 'Nothing on right now'
  const lit = powered || scanning || line !== null
  const digits = lit ? radioDigits(shownStation?.number) : [' ', ' ', ' ', ' ']

  return (
    <div className="jt-radio-view">
      <div className="jt-rx" role="group" aria-label="Radio">
        <div className="jt-rx-top">
          <div className={`jt-rx-display${lit ? ' jt-rx-display--lit' : ''}`}>
            <div className="jt-rx-display-head">
              <div className="jt-rx-digits" aria-label={shownStation ? `${shownStation.number} ${shownStation.band}` : undefined}>
                {digits.map((ch, i) => <Digit key={i} ch={ch} />)}
              </div>
              <div className="jt-rx-station">
                <span className="jt-rx-ch">{shownStation?.band ?? 'FM'}</span>
                <span className="jt-rx-station-logo">{lit && shownStation ? <RadioStationLogo station={shownStation} size="display" /> : '\u00a0'}</span>
              </div>
              <div className="jt-rx-song" aria-live="polite">
                {onAirSong && (
                  <>
                    <div className="jt-rx-song-title">{onAirSong.title}</div>
                    <div className="jt-rx-song-artist">{onAirSong.artist}</div>
                    {onAirSong.album && <div className="jt-rx-song-album">{onAirSong.album}</div>}
                  </>
                )}
              </div>
            </div>
            <div className="jt-rx-rule" />
            <div className="jt-rx-line">{line ?? '\u00a0'}</div>
          </div>

          <div className="jt-rx-controls">
            <div className="jt-rx-lamps">
              <span className={`jt-rx-lamp${onAir ? ' jt-rx-lamp--on' : ''}`}><i />TUNED</span>
              <span className={`jt-rx-lamp${onAir && radio.track ? ' jt-rx-lamp--on' : ''}`}><i />STEREO</span>
            </div>
            <button type="button" className={`jt-rx-power${powered ? ' jt-rx-power--on' : ''}`} aria-pressed={powered} onClick={power}>
              <span className="jt-rx-power-lamp" />
              POWER
            </button>
          </div>
        </div>

        <div
          ref={dialRef}
          className="jt-rx-dial"
          role="slider"
          aria-label="Tuning"
          aria-valuemin={1}
          aria-valuemax={DIAL_LAST}
          aria-valuenow={Math.round(dialPlace(needle))}
          aria-valuetext={shownStation ? `${shownStation.number} ${shownStation.band}, ${shownStation.name}` : undefined}
          onClick={dialClick}
        >
          <svg className="jt-rx-scale" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
            {Array.from({ length: 111 }, (_, i) => {
              const pos = dialPosition(1) + (i / 110) * (dialPosition(DIAL_LAST) - dialPosition(1))
              const major = i % 10 === 0
              return <line key={i} x1={pos * 1000} x2={pos * 1000} y1={major ? 58 : 66} y2={78} className={major ? 'jt-rx-tick jt-rx-tick--major' : 'jt-rx-tick'} />
            })}
            <line x1={dialPosition(1) * 1000} x2={dialPosition(DIAL_LAST) * 1000} y1={80} y2={80} className="jt-rx-tick" />
          </svg>
          {presets.map((p) => (
            <span key={p.channel} className={`jt-rx-mark${p.served ? '' : ' jt-rx-mark--dim'}`} style={{ left: `${dialPosition(p.place) * 100}%` }}>
              {p.number}
            </span>
          ))}
          <div className={`jt-rx-needle${scanning ? ' jt-rx-needle--scanning' : ''}`} style={{ left: `${needle * 100}%` }} />
          <div className="jt-rx-glass" />
        </div>

        <div className="jt-rx-bottom">
          <div className="jt-rx-presets">
            {presets.map((p) => {
              const on = powered && radio.stationId === p.id
              return (
                <button
                  key={p.channel}
                  type="button"
                  className={`jt-rx-preset${on ? ' jt-rx-preset--on' : ''}`}
                  aria-pressed={on}
                  disabled={!p.served}
                  onClick={() => tunePlace(p.place)}
                >
                  <span className="jt-rx-preset-lamp" />
                  <span className="jt-rx-preset-ch">{p.number}</span>
                  <span className="jt-rx-preset-name">{p.name}</span>
                </button>
              )
            })}
          </div>
          <div
            ref={knobRef}
            className={`jt-rx-knob${scanning ? ' jt-rx-knob--turning' : ''}`}
            role="presentation"
            onPointerDown={knobDown}
            onPointerMove={knobMove}
            onPointerUp={knobUp}
            onPointerCancel={knobUp}
          >
            <div className="jt-rx-knob-cap" style={{ transform: `rotate(${knobAngle(needle)}deg)` }}>
              <span className="jt-rx-knob-mark" />
            </div>
          </div>
        </div>
      </div>

    </div>
  )
}
