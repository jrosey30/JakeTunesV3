/**
 * The Home's "New Music, Month by Month" row (2026-12-13; Jake: "playlists by release month....i
 * dont think they should be in the sidebar but they should be in home"). This year's month
 * playlists as homemini's drawn covers, newest first, then Best of <year>, then "Earlier Years"
 * (once there are any), which opens a row per earlier year under it. A click opens the playlist, ▶ plays it. Order:
 * common/home-month-row.ts. Right-click and drag work as on a mix card. The months are homemini's release months (renderer/releaseMonths.ts).
 */
import { useMemo, useRef, useState } from 'react'
import Card from './Card'
import { useHomeItemMenus } from './HomeItemMenus'
import { useReleaseMonths } from '../releaseMonths'
import { usePeriodPlaylistCover } from '../utils/periodCovers'
import { smartPlaylistCover } from '../utils/playlistCovers'
import { BEST_OF_YEAR, BEST_OF_YEAR_NAME } from '../utils/smartPlaylists'
import { useScrollPersistence } from '../hooks/useScrollPersistence'
import { monthPlaylistId, monthPlaylistName, monthTrackIds } from '../../common/release-months'
import { EARLIER_YEARS, MONTH_ROW_TITLE, monthRow } from '../../common/home-month-row'
import type { SmartPlaylistId, Track } from '../types'
import { noteStart } from '../listening'

type Play = (track: Track, queue?: Track[], queueIndex?: number, djTransition?: boolean, freshContext?: boolean, preserveOrder?: boolean) => void

/** Earlier Years stays open while you go into a month and come back. */
let earlierOpen = false

interface Props {
  tracks: Track[]
  dispatch: (action: { type: 'VIEW_SMART_PLAYLIST'; id: SmartPlaylistId }) => void
  playTrack: Play
}

function Cover({ id, alt }: { id: string; alt: string }): JSX.Element {
  const src = usePeriodPlaylistCover(id) ?? smartPlaylistCover(id as SmartPlaylistId)
  return src
    ? <img className="home-album-art-img home-album-art-loaded" src={src} alt={alt} draggable={false} />
    : <div className="home-album-art-placeholder" aria-hidden="true" />
}

function MonthCard({ ym, songs, open, play }: { ym: string; songs: Track[]; open: () => void; play: () => void }): JSX.Element {
  const name = monthPlaylistName(ym)
  const menus = useHomeItemMenus()
  return (
    <Card kind="playlist" role="listitem" name={name} className="home-album-card home-album-card--shelf" artClassName="home-album-art"
      onOpen={open}
      onPlay={songs.length ? play : undefined} playTitle={`Play ${name}`}
      onMenu={(e) => menus?.openPlaylistMenu(e, name, songs, open)}
      dragIds={() => songs.map((t) => t.id)} title={name} art={<Cover id={monthPlaylistId(ym)} alt={name} />}>
      <div className="home-album-info">
        <div className="home-album-title">{name}</div>
        <div className="home-album-artist">{songs.length === 1 ? '1 song' : `${songs.length} songs`}</div>
      </div>
    </Card>
  )
}

function Row({ title, scrollKey, children }: { title: string; scrollKey: string; children: React.ReactNode }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useScrollPersistence(scrollKey, ref)
  return (
    <section className="home-section home-shelves-row home-month-row" aria-label={title}>
      <div className="home-section-header"><h2 className="home-section-title">{title}</h2></div>
      <div className="home-card-row" role="list" ref={ref}>{children}</div>
    </section>
  )
}

export default function HomeMonthRow({ tracks, dispatch, playTrack }: Props): JSX.Element | null {
  const rm = useReleaseMonths()
  const [showEarlier, setShowEarlier] = useState(earlierOpen)
  const byId = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks])
  const layout = useMemo(() => monthRow(rm?.months ?? [], new Date().getFullYear()), [rm])
  // Worked out once per library: the Home draws again many times a second while a song plays.
  const songsByMonth = useMemo(() => new Map((rm?.months ?? []).map((ym) =>
    [ym, monthTrackIds(rm, ym).map((id) => byId.get(id)).filter((t): t is Track => t !== undefined)])), [rm, byId])
  const card = (ym: string): JSX.Element => {
    const songs = songsByMonth.get(ym) ?? []
    return (
      <MonthCard key={ym} ym={ym} songs={songs}
        open={() => dispatch({ type: 'VIEW_SMART_PLAYLIST', id: monthPlaylistId(ym) as SmartPlaylistId })}
        play={() => {
          if (!songs[0]) return
          noteStart(songs[0], { sel: 'playlist', selId: monthPlaylistId(ym), from: 'home' })
          playTrack(songs[0], songs, 0, undefined, true, true)
        }} />
    )
  }
  if (layout.thisYear.length === 0 && layout.earlier.length === 0) return null
  const openBestOf = (): void => dispatch({ type: 'VIEW_SMART_PLAYLIST', id: 'best-of-year' })
  const flipEarlier = (): void => { earlierOpen = !showEarlier; setShowEarlier(earlierOpen) }
  const bestOfHere = layout.rowYear === String(BEST_OF_YEAR)
  return (
    <>
      <Row title={MONTH_ROW_TITLE} scrollKey="home-row-months">
        {layout.thisYear.map(card)}
        {bestOfHere && (
          <Card kind="playlist" role="listitem" name={BEST_OF_YEAR_NAME} className="home-album-card home-album-card--shelf" artClassName="home-album-art"
            onOpen={openBestOf}
            title={BEST_OF_YEAR_NAME}
            art={<Cover id="best-of-year" alt={BEST_OF_YEAR_NAME} />}>
            <div className="home-album-info"><div className="home-album-title">{BEST_OF_YEAR_NAME}</div></div>
          </Card>
        )}
        {layout.earlier.length > 0 && (
          <Card kind="playlist" role="listitem" name={EARLIER_YEARS} className="home-album-card home-album-card--shelf home-month-earlier" artClassName="home-album-art"
            onOpen={flipEarlier}
            title={showEarlier ? `Hide ${EARLIER_YEARS.toLowerCase()}` : EARLIER_YEARS}
            art={<div className="home-album-art-placeholder home-month-earlier-art" aria-hidden="true">{layout.earlier[0]!.year}</div>}>
            <div className="home-album-info"><div className="home-album-title">{EARLIER_YEARS}</div></div>
          </Card>
        )}
      </Row>
      {showEarlier && layout.earlier.map((y) => (
        <Row key={y.year} title={y.year} scrollKey={`home-row-months-${y.year}`}>{y.months.map(card)}</Row>
      ))}
    </>
  )
}
