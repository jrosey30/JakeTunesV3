import { usePlayback } from '../../context/PlaybackContext'
import { useAudio } from '../../hooks/useAudio'
import PlayIcon from '../../assets/icons/PlayIcon'
import PauseIcon from '../../assets/icons/PauseIcon'
import PrevIcon from '../../assets/icons/PrevIcon'
import NextIcon from '../../assets/icons/NextIcon'
import RepeatIcon from '../../assets/icons/RepeatIcon'
import ShuffleIcon from '../../assets/icons/ShuffleIcon'
import { subscribeMixtapes, getTapeSession } from '../../mixtapes'
import { useSyncExternalStore } from 'react'
import { useJtRadio, radioTransportNow } from '../../jtRadio'
import type { RepeatMode } from '../../types'
import { noteControl } from '../../listening'

export default function TransportControls() {
  const { state, dispatch } = usePlayback()
  const { togglePlayPause, nextTrack: skipOn, prevTrack: skipBack } = useAudio()
  const nextTrack = () => { noteControl('next'); skipOn() }
  const prevTrack = () => { noteControl('previous'); skipBack() }
  // NO SKIPPING ON A TAPE (Jake, 2026-08-08: "you cant skip"). While a tape
  // is running, prev/next and shuffle are dead — a tape plays start to
  // finish. Disabled rather than silently ignored so the reason is visible
  // in the UI instead of feeling like a broken button. Play/pause stays:
  // stopping the tape is allowed, jumping around inside it is not.
  useSyncExternalStore(subscribeMixtapes, getTapeSession)
  const onTape = !!getTapeSession()
  // Radio on (2026-12-13): these act on the radio. Play/pause is power,
  // previous / next tune the station before / after; a song is never skipped.
  const radioOn = useJtRadio().stationId !== null
  const prev = () => { if (!radioTransportNow('previous')) prevTrack() }
  const playPause = () => { if (!radioTransportNow('play-pause')) togglePlayPause() }
  const next = () => { if (!radioTransportNow('next')) nextTrack() }
  const showPause = radioOn || state.isPlaying

  const cycleRepeat = () => {
    const modes: RepeatMode[] = ['off', 'all', 'one']
    const idx = modes.indexOf(state.repeat)
    dispatch({ type: 'SET_REPEAT', mode: modes[(idx + 1) % 3] })
  }

  return (
    <div className="transport-controls">
      <div className="transport-main">
        <button className="transport-btn" onClick={prev} disabled={onTape && !radioOn}
          title={radioOn ? 'Previous station' : onTape ? 'A tape plays start to finish — no skipping' : 'Previous'}>
          <PrevIcon size={18} />
        </button>
        <button className="transport-btn transport-btn--play" onClick={playPause} title={radioOn ? 'Turn off the Radio' : state.isPlaying ? 'Pause' : 'Play'}>
          {showPause ? <PauseIcon size={22} /> : <PlayIcon size={22} />}
        </button>
        <button className="transport-btn" onClick={next} disabled={onTape && !radioOn}
          title={radioOn ? 'Next station' : onTape ? 'A tape plays start to finish — no skipping' : 'Next'}>
          <NextIcon size={18} />
        </button>
      </div>
      <div className="transport-modes">
        <button className={`transport-toggle ${state.repeat !== 'off' ? 'transport-toggle--active' : ''}`} onClick={cycleRepeat} title={`Repeat: ${state.repeat}`}>
          <RepeatIcon active={state.repeat !== 'off'} one={state.repeat === 'one'} />
        </button>
        <button className={`transport-toggle ${state.shuffle ? 'transport-toggle--active' : ''}`} disabled={onTape}
          onClick={() => dispatch({ type: 'TOGGLE_SHUFFLE' })}
          title={onTape ? 'Not on a tape — it plays in order' : 'Shuffle'}>
          <ShuffleIcon active={state.shuffle} />
        </button>
      </div>
    </div>
  )
}
