/**
 * JakeTunes Radio (2026-12-13; Jake: "jaketunes radio enters jaketunes under
 * full sets in side bar"). homemini's stations as presets, like the phone's
 * radio screen (JakeTunesMobile RadioView.swift / RadioScreen.swift): a click
 * tunes in live, a click on the station that's on turns it off. What's on now
 * shows above them. No skip, no queue, no thumbs: right-click the song to star
 * it or add it to a playlist. The player is renderer/jtRadio.ts.
 */
import { useEffect, useMemo, useState } from 'react'
import { useLibrary } from '../context/LibraryContext'
import { usePlayback } from '../context/PlaybackContext'
import { useAudio } from '../hooks/useAudio'
import { jtRadio, useJtRadio } from '../jtRadio'
import { stopPreview } from '../previewPlayer'
import { stopSnippet } from '../concertSnippet'
import AlbumArtImage from '../components/AlbumArtImage'
import ContextMenu, { type MenuEntry } from '../components/ContextMenu'
import { applyStarToggle } from '../components/StarRating'
import { addToPlaylistEntry } from '../utils/playlistMenu'
import { buildNormalizedArtworkIndex, lookupArtwork } from '../utils/artworkLookup'
import { presetsInOrder, type RadioStationInfo } from '../../common/jaketunes-radio'
import '../styles/jt-radio.css'

/** The last stations homemini named, so the presets paint at once on a return visit. */
let lastStations: RadioStationInfo[] | null = null

const channelLabel = (n: number): string => String(n).padStart(2, '0')

export default function RadioView(): JSX.Element {
  const radio = useJtRadio()
  const { state: pb } = usePlayback()
  const { togglePlayPause } = useAudio()
  const { state: lib, dispatch: libDispatch } = useLibrary()
  const [stations, setStations] = useState<RadioStationInfo[] | null>(lastStations)
  const [away, setAway] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      const r = await window.electronAPI.jtRadioStations?.().catch(() => null)
      if (!live) return
      if (r?.ok) {
        lastStations = presetsInOrder(r.stations)
        setStations(lastStations)
        setAway(false)
      } else if (lastStations === null) {
        setAway(true)
      }
    })()
    return () => { live = false }
  }, [])

  const tune = (id: string): void => {
    if (radio.stationId === id) { jtRadio.stop(); return }
    // One sound at a time: the library, a preview and a snippet stop first.
    stopPreview()
    stopSnippet()
    if (pb.isPlaying) togglePlayPause()
    void jtRadio.tune(id)
  }

  const track = radio.track
  const libTrack = useMemo(() => (track ? lib.tracks.find((t) => t.id === track.id) ?? null : null), [lib.tracks, track])
  const artIndex = useMemo(() => buildNormalizedArtworkIndex(lib.artworkMap), [lib.artworkMap])
  const art = track
    ? (libTrack ? lookupArtwork(lib.artworkMap, artIndex, libTrack.albumArtist || libTrack.artist, libTrack.album) : null) || track.artworkHash || null
    : null

  // By hand only: star it, or add it to a playlist.
  const menuItems: MenuEntry[] = libTrack ? [
    { label: Number(libTrack.rating) > 0 ? 'Unstar' : 'Star', onClick: () => { applyStarToggle([libTrack], libDispatch) } },
    addToPlaylistEntry([libTrack], lib.playlists, (pid, ids) => libDispatch({ type: 'ADD_TRACKS_TO_PLAYLIST', playlistId: pid, trackIds: ids })),
  ] : []

  let line: string | null = null
  if (radio.status === 'unreachable' || (away && stations === null)) line = 'Can’t reach homemini.'
  else if (radio.status === 'nothing') line = 'Nothing on right now.'
  else if (stations !== null && stations.length === 0) line = 'No stations right now.'

  return (
    <div className="jt-radio-view">
      <h1 className="jt-radio-title">JakeTunes Radio</h1>

      {radio.stationId !== null && track !== null && (
        <div
          className="jt-radio-now"
          onContextMenu={(e) => { if (libTrack) { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }) } }}
        >
          <div className="jt-radio-cover">
            {art ? <AlbumArtImage hash={art} alt={track.album} size={300} priority /> : <div className="jt-radio-cover-blank" />}
          </div>
          <div className="jt-radio-now-text">
            <div className="jt-radio-station">{radio.station ? `${channelLabel(radio.station.channel)} · ${radio.station.name}` : ''}</div>
            <div className="jt-radio-song">{track.title}</div>
            <div className="jt-radio-artist">{track.artist}</div>
            <button type="button" className="jt-radio-off" onClick={() => jtRadio.stop()}>Turn Off</button>
          </div>
        </div>
      )}
      {radio.status === 'tuning' && track === null && <p className="jt-radio-line">Tuning in…</p>}
      {line && <p className="jt-radio-line">{line}</p>}

      {stations !== null && stations.length > 0 && (
        <div className="jt-radio-presets">
          {stations.map((s) => {
            const on = radio.stationId === s.id
            return (
              <button
                key={s.id}
                type="button"
                className={`jt-radio-preset${on ? ' jt-radio-preset--on' : ''}`}
                aria-pressed={on}
                onClick={() => tune(s.id)}
              >
                <span className="jt-radio-channel">{channelLabel(s.channel)}</span>
                <span className="jt-radio-name">{s.name}</span>
              </button>
            )
          })}
        </div>
      )}

      {menu && menuItems.length > 0 && <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />}
    </div>
  )
}
