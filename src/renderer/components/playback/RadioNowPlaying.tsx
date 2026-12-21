/**
 * The toolbar pill while the Radio is on (2026-12-13; Jake: "station should
 * appear in the now playing pill. with cant be redundant. cant be all over
 * the place"). The song and the artist are shown here, once, and nowhere else:
 * the Radio page is the receiver (dial, presets, lamps, the station's logo).
 * The station's logo is a 32 px mark at the pill's left (none when it has no
 * picture), its name is the third line, and the clock runs under it. No scrubber to drag: the radio is
 * live. Click the pill for the Radio page; right-click the song to star it or
 * add it to a playlist (by hand only, Jake's rule).
 *
 * Toolbar.tsx shows this in the pill's place while the radio is on and the
 * library's pill (NowPlaying.tsx, Do-Not-Touch, kept mounted underneath)
 * otherwise. The pill's buttons act on the radio (renderer/jtRadio.ts
 * radioTransportNow): play/pause is power, previous / next tune the station.
 * Same pill markup and classes, so the name ticker (lcdTicker.ts) and the
 * pill's look carry over.
 */
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLibrary } from '../../context/LibraryContext'
import { jtRadio, useJtRadio, radioPresetsNow } from '../../jtRadio'
import { formatScrubberClock } from '../../../common/scrubber-clock'
import RadioStationLogo from '../RadioStationLogo'
import { radioLogoSrc } from '../../radioLogos'
import ContextMenu, { type MenuEntry } from '../ContextMenu'
import { applyStarToggle } from '../StarRating'
import { addToPlaylistEntry } from '../../utils/playlistMenu'
import '../../styles/jt-radio-logo.css'

/** How often the clock is read while the radio plays. */
const CLOCK_EVERY_MS = 500

export default function RadioNowPlaying(): JSX.Element {
  const radio = useJtRadio()
  const { state: lib, dispatch } = useLibrary()
  const [clock, setClock] = useState(() => jtRadio.clock())
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    setClock(jtRadio.clock())
    const h = window.setInterval(() => setClock(jtRadio.clock()), CLOCK_EVERY_MS)
    return () => window.clearInterval(h)
  }, [radio.track, radio.status])

  const station = radio.station ?? radioPresetsNow().find((p) => p.id === radio.stationId) ?? null
  const marked = station !== null && radioLogoSrc(station) !== null
  const track = radio.status === 'on' ? radio.track : null
  const libTrack = useMemo(() => (track ? lib.tracks.find((t) => t.id === track.id) ?? null : null), [lib.tracks, track])
  const shown = clock && track ? formatScrubberClock(clock.elapsedMs / 1000, clock.durationMs / 1000) : null
  // A real station (2026-12-21): its call letters, what it is, and its number; no song, no clock.
  const live = radio.live ?? null
  const progress = clock && clock.durationMs > 0 ? Math.min(100, (clock.elapsedMs / clock.durationMs) * 100) : 0

  const menuItems: MenuEntry[] = libTrack ? [
    { label: Number(libTrack.rating) > 0 ? 'Unstar' : 'Star', onClick: () => { applyStarToggle([libTrack], dispatch) } },
    addToPlaylistEntry([libTrack], lib.playlists, (pid, ids) => dispatch({ type: 'ADD_TRACKS_TO_PLAYLIST', playlistId: pid, trackIds: ids })),
  ] : []

  return (
    <div
      className={`now-playing-pill now-playing-pill--backlit jt-radio-pill${marked ? ' jt-radio-pill--marked' : ''}`}
      onClick={(e) => {
        // A click in the song menu (a portal) bubbles here through React: not a click on the pill.
        if (!e.currentTarget.contains(e.target as Node)) return
        if (lib.currentView !== 'radio') dispatch({ type: 'SET_VIEW', view: 'radio' })
      }}
      onContextMenu={(e) => { if (libTrack) { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }) } }}
    >
      {marked && station ? <span className="jt-radio-pill-mark"><RadioStationLogo station={station} size="mark" /></span> : null}
      <div className="now-playing-info now-playing-info--stacked">
        <div className="now-playing-line-primary">
          <span className="now-playing-title">{live ? live.call : track?.title ?? ' '}</span>
        </div>
        <div className="now-playing-line-secondary">
          <span className="now-playing-artist">{live ? live.name : track?.artist ?? ' '}</span>
        </div>
        <div className="now-playing-line-tertiary">
          <span className="now-playing-album jt-radio-pill-station">{live ? `${live.number} ${live.band}` : track?.voice ? ' ' : station?.name ?? ' '}</span>
        </div>
      </div>
      <div className="scrubber-row">
        <span className="scrubber-time">{live ? (radio.status === 'on' ? 'LIVE' : ' ') : shown?.elapsed ?? '0:00'}</span>
        <div className="scrubber-track jt-radio-pill-track">
          <div className="scrubber-fill" style={{ width: `${live ? 0 : progress}%` }} />
        </div>
        <span className="scrubber-time">{live ? ' ' : `-${shown?.remaining ?? '0:00'}`}</span>
      </div>
      {menu && menuItems.length > 0 && createPortal(
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />,
        document.body,
      )}
    </div>
  )
}
